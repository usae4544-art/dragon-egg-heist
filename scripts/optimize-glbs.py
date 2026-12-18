import io
import json
import os
import struct
import sys
import numpy as np
from PIL import Image


def read_glb(path):
    with open(path, 'rb') as fp:
        magic, version, total_len = struct.unpack('<III', fp.read(12))
        assert magic == 0x46546C67, f'Invalid GLB magic in {path}'
        jlen, jtype = struct.unpack('<II', fp.read(8))
        assert jtype == 0x4E4F534A
        gltf = json.loads(fp.read(jlen).decode('utf-8'))
        blen, btype = struct.unpack('<II', fp.read(8))
        assert btype == 0x004E4942
        bin_buf = fp.read(blen)
    return gltf, bin_buf


def accessor_to_numpy(gltf, bin_buf, acc_idx):
    acc = gltf['accessors'][acc_idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    count = acc['count']
    comp = acc['componentType']
    atype = acc['type']
    ncomp = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[atype]
    dtype_map = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    dt = dtype_map[comp]
    stride = bv.get('byteStride', 0)
    elem_bytes = np.dtype(dt).itemsize * ncomp
    if stride and stride != elem_bytes:
        arr = np.empty((count, ncomp), dtype=dt)
        for i in range(count):
            start = offset + i * stride
            arr[i] = np.frombuffer(bin_buf, dtype=dt, count=ncomp, offset=start)
    else:
        arr = np.frombuffer(bin_buf, dtype=dt, count=count * ncomp, offset=offset).copy()
        if ncomp > 1:
            arr = arr.reshape((count, ncomp))
    return arr


def decimate_vertex_cluster(pos, norm, uv, indices, target_tris=32000):
    n_tris = len(indices) // 3
    if n_tris <= target_tris:
        return pos, norm, uv, indices

    bmin = pos.min(axis=0)
    bmax = pos.max(axis=0)
    span = np.maximum(bmax - bmin, 1e-6)

    # Iteratively tune spatial grid resolution until triangles are cleanly near target_tris
    lo_res, hi_res = 28, 260
    best_res = 88
    for _ in range(8):
        mid = (lo_res + hi_res) // 2
        q = np.floor((pos - bmin) / span * mid).astype(np.int64)
        quv = np.floor(np.clip(uv, 0.0, 1.0) * 64).astype(np.int64)
        # Pack (qx, qy, qz, qu, qv) into unique 64-bit hash key
        keys = (q[:, 0] << 44) | (q[:, 1] << 28) | (q[:, 2] << 12) | ((quv[:, 0] & 63) << 6) | (quv[:, 1] & 63)
        _, inv = np.unique(keys, return_inverse=True)
        tris = inv[indices.reshape(-1, 3)]
        valid = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 2] != tris[:, 0])
        kept = int(valid.sum())
        best_res = mid
        if kept > target_tris:
            hi_res = mid - 1
        else:
            lo_res = mid + 1
        if abs(kept - target_tris) < target_tris * 0.15:
            break

    q = np.floor((pos - bmin) / span * best_res).astype(np.int64)
    quv = np.floor(np.clip(uv, 0.0, 1.0) * 64).astype(np.int64)
    keys = (q[:, 0] << 44) | (q[:, 1] << 28) | (q[:, 2] << 12) | ((quv[:, 0] & 63) << 6) | (quv[:, 1] & 63)
    _, inv = np.unique(keys, return_inverse=True)
    n_clust = int(inv.max()) + 1

    # Average vertex attributes per cluster
    counts = np.bincount(inv, minlength=n_clust).astype(np.float32)[:, None]
    new_pos = np.column_stack([
        np.bincount(inv, weights=pos[:, c], minlength=n_clust) for c in range(3)
    ]).astype(np.float32) / counts
    new_norm = np.column_stack([
        np.bincount(inv, weights=norm[:, c], minlength=n_clust) for c in range(3)
    ]).astype(np.float32)
    nlen = np.maximum(np.linalg.norm(new_norm, axis=1, keepdims=True), 1e-6)
    new_norm /= nlen
    new_uv = np.column_stack([
        np.bincount(inv, weights=uv[:, c], minlength=n_clust) for c in range(2)
    ]).astype(np.float32) / counts

    tris = inv[indices.reshape(-1, 3)]
    valid = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 2] != tris[:, 0])
    tris = tris[valid]

    # Deduplicate identical triangles with normalized orientation
    if len(tris) > 0:
        sorted_t = np.sort(tris, axis=1)
        _, uniq_idx = np.unique(sorted_t, axis=0, return_index=True)
        tris = tris[np.sort(uniq_idx)]

    # Compact unused vertices
    used_verts, compact_inv = np.unique(tris.reshape(-1), return_inverse=True)
    new_pos = np.ascontiguousarray(new_pos[used_verts], dtype=np.float32)
    new_norm = np.ascontiguousarray(new_norm[used_verts], dtype=np.float32)
    new_uv = np.ascontiguousarray(new_uv[used_verts], dtype=np.float32)
    new_idx = np.ascontiguousarray(compact_inv, dtype=np.uint32)
    return new_pos, new_norm, new_uv, new_idx


def pad4(b):
    rem = len(b) % 4
    return b if rem == 0 else b + b'\x00' * (4 - rem)


def pad4_str(b):
    rem = len(b) % 4
    return b if rem == 0 else b + b' ' * (4 - rem)


def optimize_glb(src_path, dst_path, target_tris=32000, max_tex_dim=1024, jpeg_quality=85):
    gltf, bin_buf = read_glb(src_path)
    prim = gltf['meshes'][0]['primitives'][0]
    attrs = prim['attributes']

    pos = accessor_to_numpy(gltf, bin_buf, attrs['POSITION']).astype(np.float32)
    norm = accessor_to_numpy(gltf, bin_buf, attrs['NORMAL']).astype(np.float32)
    uv = accessor_to_numpy(gltf, bin_buf, attrs['TEXCOORD_0']).astype(np.float32)
    if 'indices' in prim:
        indices = accessor_to_numpy(gltf, bin_buf, prim['indices']).astype(np.uint32)
    else:
        indices = np.arange(len(pos), dtype=np.uint32)

    orig_tris = len(indices) // 3
    pos, norm, uv, indices = decimate_vertex_cluster(pos, norm, uv, indices, target_tris=target_tris)
    new_tris = len(indices) // 3
    n_verts = len(pos)

    use_u16 = n_verts <= 65535
    idx_bytes = indices.astype(np.uint16 if use_u16 else np.uint32).tobytes()
    pos_bytes = pos.tobytes()
    norm_bytes = norm.tobytes()
    uv_bytes = uv.tobytes()

    # Optimize embedded textures
    chunks = []
    new_views = []
    cur_off = 0

    def push_chunk(data_bytes, target=None):
        nonlocal cur_off
        raw = pad4(data_bytes)
        bv = {'buffer': 0, 'byteOffset': cur_off, 'byteLength': len(data_bytes)}
        if target is not None:
            bv['target'] = target
        new_views.append(bv)
        chunks.append(raw)
        cur_off += len(raw)
        return len(new_views) - 1

    bv_pos = push_chunk(pos_bytes, 34962)
    bv_norm = push_chunk(norm_bytes, 34962)
    bv_uv = push_chunk(uv_bytes, 34962)
    bv_idx = push_chunk(idx_bytes, 34963)

    new_images = []
    for i, im in enumerate(gltf.get('images', [])):
        old_bv = gltf['bufferViews'][im['bufferView']]
        raw_img = bin_buf[old_bv.get('byteOffset', 0):old_bv.get('byteOffset', 0) + old_bv['byteLength']]
        dim = max_tex_dim if i == 0 else min(512, max_tex_dim)
        try:
            pim = Image.open(io.BytesIO(raw_img))
            if max(pim.size) > dim:
                pim.thumbnail((dim, dim), Image.Resampling.LANCZOS)
            out_buf = io.BytesIO()
            # Preserve RGB as compressed JPEG (massive savings over raw PNG without transparency)
            has_alpha = pim.mode in ('RGBA', 'LA') and (pim.getextrema()[3][0] < 255 if pim.mode == 'RGBA' else pim.getextrema()[1][0] < 255)
            if has_alpha:
                pim.save(out_buf, format='PNG', optimize=True)
                mime = 'image/png'
            else:
                if pim.mode != 'RGB':
                    pim = pim.convert('RGB')
                pim.save(out_buf, format='JPEG', quality=jpeg_quality, optimize=True)
                mime = 'image/jpeg'
            img_bytes = out_buf.getvalue()
        except Exception:
            img_bytes = raw_img
            mime = im.get('mimeType', 'image/jpeg')

        bv_im = push_chunk(img_bytes)
        new_im = {'bufferView': bv_im, 'mimeType': mime}
        if 'name' in im:
            new_im['name'] = im['name']
        new_images.append(new_im)

    pmin = pos.min(axis=0).tolist()
    pmax = pos.max(axis=0).tolist()

    new_gltf = {
        'asset': gltf.get('asset', {'version': '2.0'}),
        'scene': gltf.get('scene', 0),
        'scenes': gltf.get('scenes', [{'nodes': [0]}]),
        'nodes': gltf.get('nodes', [{'mesh': 0}]),
        'materials': gltf.get('materials', []),
        'textures': gltf.get('textures', []),
        'images': new_images,
        'samplers': gltf.get('samplers', [{'magFilter': 9729, 'minFilter': 9987}]),
        'meshes': [{
            'name': gltf['meshes'][0].get('name', 'model'),
            'primitives': [{
                'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2},
                'indices': 3,
                'mode': 4,
                'material': prim.get('material', 0),
            }],
        }],
        'accessors': [
            {'bufferView': bv_pos, 'componentType': 5126, 'count': n_verts, 'type': 'VEC3', 'min': pmin, 'max': pmax},
            {'bufferView': bv_norm, 'componentType': 5126, 'count': n_verts, 'type': 'VEC3'},
            {'bufferView': bv_uv, 'componentType': 5126, 'count': n_verts, 'type': 'VEC2'},
            {'bufferView': bv_idx, 'componentType': 5123 if use_u16 else 5125, 'count': len(indices), 'type': 'SCALAR'},
        ],
        'bufferViews': new_views,
        'buffers': [{'byteLength': cur_off}],
    }
    if not new_gltf['samplers']:
        new_gltf.pop('samplers')

    json_bytes = pad4_str(json.dumps(new_gltf, separators=(',', ':')).encode('utf-8'))
    bin_all = b''.join(chunks)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_all)

    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    with open(dst_path, 'wb') as out:
        out.write(struct.pack('<III', 0x46546C67, 2, total_len))
        out.write(struct.pack('<II', len(json_bytes), 0x4E4F534A))
        out.write(json_bytes)
        out.write(struct.pack('<II', len(bin_all), 0x004E4942))
        out.write(bin_all)

    in_mb = os.path.getsize(src_path) / (1024 * 1024)
    out_mb = os.path.getsize(dst_path) / (1024 * 1024)
    return in_mb, out_mb, orig_tris, new_tris, n_verts


if __name__ == '__main__':
    src_dir, dst_dir = sys.argv[1], sys.argv[2]
    import glob
    total_in = total_out = 0.0
    for f in sorted(glob.glob(os.path.join(src_dir, '*', '*.glb'))):
        name = os.path.basename(f)
        out = os.path.join(dst_dir, name)
        in_mb, out_mb, t0, t1, nv = optimize_glb(f, out, target_tris=28000, max_tex_dim=1024)
        total_in += in_mb
        total_out += out_mb
        print(f'{name}: {in_mb:.2f}MB -> {out_mb:.2f}MB | tris {t0} -> {t1} | verts={nv}')
    print(f'TOTAL: {total_in:.2f} MB -> {total_out:.2f} MB')
