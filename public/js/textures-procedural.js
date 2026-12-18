import * as THREE from '../vendor/three/build/three.module.js';

function makeCanvas(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d'), size };
}

export function createGroundTexture(themeKind = 'emerald') {
  const { canvas, ctx, size } = makeCanvas(512);

  const palettes = {
    emerald: { base: '#215732', alt: '#2a6b3e', line: '#174023', speck: '#4ade80', stone: '#3b5249' },
    sunset: { base: '#7c4a2d', alt: '#8f5938', line: '#4a2b18', speck: '#fbbf24', stone: '#a1623b' },
    frost: { base: '#1e4a6e', alt: '#295e87', line: '#11304a', speck: '#7dd3fc', stone: '#3c6e91' },
    lava: { base: '#2b1b1d', alt: '#3b2426', line: '#140c0d', speck: '#fb7185', stone: '#472d2f' },
    royal: { base: '#2d1e54', alt: '#3b286b', line: '#1c1138', speck: '#fde047', stone: '#4e3882' },
  };
  const pal = palettes[themeKind] || palettes.emerald;

  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, size, size);

  // Checker stone + organic texture patches
  const step = 64;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const alt = ((x / step) + (y / step)) % 2 === 0;
      ctx.fillStyle = alt ? pal.alt : pal.base;
      ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, step - 2, step - 2);
    }
  }

  // Organic flecks (grass blades / ice glints / gold dust)
  for (let i = 0; i < 420; i += 1) {
    const px = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1 * size;
    const py = (Math.sin(i * 78.233) * 19341.231 % 1 + 1) % 1 * size;
    const r = 1.5 + (i % 4);
    ctx.fillStyle = i % 5 === 0 ? pal.speck : pal.stone;
    ctx.globalAlpha = i % 5 === 0 ? 0.35 : 0.28;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 7);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createStonePillarTexture(rimHex = '#34d399') {
  const { canvas, ctx, size } = makeCanvas(256);
  ctx.fillStyle = '#475569';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 32) {
    const offset = ((y / 32) % 2) * 32;
    for (let x = -32; x < size + 32; x += 64) {
      ctx.fillStyle = ((x + y) % 96 === 0) ? '#64748b' : '#4b5563';
      ctx.fillRect(x + offset + 2, y + 2, 60, 28);
    }
  }

  // Glowing carved rune band
  ctx.fillStyle = rimHex;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(0, 112, size, 16);
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSkyDomeMesh(topHex, midHex, botHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, topHex);
  grad.addColorStop(0.48, midHex);
  grad.addColorStop(0.85, botHex);
  grad.addColorStop(1.0, botHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.SphereGeometry(85, 28, 18);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  return new THREE.Mesh(geo, mat);
}

export function createPortalRuneTexture() {
  const { canvas, ctx, size } = makeCanvas(256);
  const c = size / 2;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(c, c, 12, c, c, 120);
  grad.addColorStop(0, 'rgba(167, 243, 208, 0.95)');
  grad.addColorStop(0.5, 'rgba(16, 185, 129, 0.55)');
  grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, 120, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 10]);
  ctx.beginPath();
  ctx.arc(c, c, 94, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(c, c, 64, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
