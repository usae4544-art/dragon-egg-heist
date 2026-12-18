import * as THREE from '../vendor/three/build/three.module.js';
import { FBXLoader } from '../vendor/three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';

let cachedSophiaPromise = null;
const cachedGlbPromises = new Map();

export function loadGlbCharacter(url, targetHeight = 1.95, targetLength = null) {
  const key = `${url}|${targetHeight}|${targetLength || ''}`;
  if (!cachedGlbPromises.has(key)) {
    const loader = new GLTFLoader();
    const prom = new Promise((resolve, reject) => {
      loader.load(
        url,
        (gltf) => {
          const model = gltf.scene;
          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const scale = targetLength
            ? targetLength / Math.max(size.x, size.z, 0.01)
            : targetHeight / Math.max(size.y, 0.01);
          model.scale.setScalar(scale);

          const scaledBox = new THREE.Box3().setFromObject(model);
          const center = scaledBox.getCenter(new THREE.Vector3());
          model.position.set(-center.x, -scaledBox.min.y, -center.z);
          resolve(model);
        },
        undefined,
        (err) => {
          cachedGlbPromises.delete(key);
          reject(err);
        }
      );
    });
    cachedGlbPromises.set(key, prom);
  }

  return cachedGlbPromises.get(key).then((template) => {
    const cloned = template.clone(true);
    cloned.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (child.material) {
          const mats = Array.isArray(child.material)
            ? child.material.map((m) => m.clone())
            : child.material.clone();
          const list = Array.isArray(mats) ? mats : [mats];
          list.forEach((m) => {
            m.transparent = true;
            m.opacity = 1;
          });
          child.material = mats;
        }
      }
    });
    return cloned;
  });
}

export function preloadSophiaCharacter(onProgress) {
  if (cachedSophiaPromise) return cachedSophiaPromise;

  cachedSophiaPromise = new Promise((resolve, reject) => {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      const clean = String(url).replace(/\\/g, '/').toLowerCase();
      if (clean.includes('dif')) return './assets/sophia/dif.jpg';
      if (clean.includes('norm')) return './assets/sophia/norm.jpg';
      return url;
    });

    const texLoader = new THREE.TextureLoader(manager);
    const difTex = texLoader.load('./assets/sophia/dif.jpg');
    difTex.colorSpace = THREE.SRGBColorSpace;
    const normTex = texLoader.load('./assets/sophia/norm.jpg');

    const loader = new FBXLoader(manager);
    loader.load(
      './assets/sophia/sophia.fbx',
      (fbx) => {
        const box = new THREE.Box3().setFromObject(fbx);
        const size = box.getSize(new THREE.Vector3());
        const scale = 1.92 / Math.max(size.y, 0.01);
        fbx.scale.setScalar(scale);

        const scaledBox = new THREE.Box3().setFromObject(fbx);
        const center = scaledBox.getCenter(new THREE.Vector3());
        fbx.position.set(-center.x, -scaledBox.min.y, -center.z);

        fbx.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            const stdMat = new THREE.MeshStandardMaterial({
              map: difTex,
              normalMap: normTex,
              normalScale: new THREE.Vector2(0.7, 0.7),
              roughness: 0.6,
              metalness: 0.05,
              transparent: true,
              opacity: 1,
            });
            child.material = stdMat;
          }
        });

        resolve(fbx);
      },
      onProgress,
      (err) => {
        cachedSophiaPromise = null;
        reject(err);
      }
    );
  });

  return cachedSophiaPromise;
}

export function buildProceduralHero(heroId) {
  const root = new THREE.Group();
  const isKnight = heroId === 'knight';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: isKnight ? 0x059669 : 0x0f172a,
    roughness: 0.45,
    metalness: isKnight ? 0.55 : 0.15,
    transparent: true,
    opacity: 1,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: isKnight ? 0xfacc15 : 0x38bdf8,
    emissive: isKnight ? 0x713f12 : 0x0284c7,
    emissiveIntensity: 0.35,
    roughness: 0.3,
    transparent: true,
    opacity: 1,
  });
  const visorMat = new THREE.MeshBasicMaterial({
    color: isKnight ? 0xfef08a : 0x7dd3fc,
    transparent: true,
    opacity: 1,
  });

  const rig = new THREE.Group();
  root.add(rig);

  // Legs
  const legGeo = new THREE.CapsuleGeometry(0.11, 0.32, 4, 8);
  const legL = new THREE.Mesh(legGeo, bodyMat);
  legL.position.set(-0.15, 0.34, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, bodyMat);
  legR.position.set(0.15, 0.34, 0);
  legR.castShadow = true;
  rig.add(legL, legR);

  // Torso
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.72, 12), bodyMat);
  torso.position.y = 0.88;
  torso.castShadow = true;
  rig.add(torso);

  // Trim belt
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.04, 8, 18), trimMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 0.68;
  rig.add(belt);

  // Arms
  const armGeo = new THREE.CapsuleGeometry(0.08, 0.34, 4, 8);
  const armL = new THREE.Mesh(armGeo, bodyMat);
  armL.position.set(-0.34, 0.88, 0);
  armL.castShadow = true;
  const armR = new THREE.Mesh(armGeo, bodyMat);
  armR.position.set(0.34, 0.88, 0);
  armR.castShadow = true;
  rig.add(armL, armR);

  if (isKnight) {
    const miniShield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.34), trimMat);
    miniShield.position.set(-0.44, 0.84, 0.14);
    rig.add(miniShield);
  }

  // Head + hood/helm
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 14), bodyMat);
  head.position.y = 1.44;
  head.castShadow = true;
  rig.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.12), visorMat);
  visor.position.set(0, 1.45, 0.19);
  rig.add(visor);

  // Scarf / Plume
  const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.46), trimMat);
  scarf.position.set(0, 1.24, -0.26);
  scarf.rotation.x = 0.25;
  rig.add(scarf);

  return {
    root,
    rig,
    parts: { legL, legR, armL, armR, scarf },
    setOpacity(op) {
      bodyMat.opacity = op;
      trimMat.opacity = op;
      visorMat.opacity = op;
    },
  };
}

export function attachHeroAuras(heroGroup) {
  // Ground stealth halo ring
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.72,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.62, 28), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  heroGroup.add(ring);

  // Aegis Shield protective 3D bubble
  const shieldMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xeab308,
    emissiveIntensity: 0.55,
    wireframe: true,
    transparent: true,
    opacity: 0.55,
  });
  const shieldDome = new THREE.Mesh(new THREE.IcosahedronGeometry(1.18, 1), shieldMat);
  shieldDome.position.y = 0.95;
  shieldDome.visible = false;
  heroGroup.add(shieldDome);

  // Carried Dragon Egg orb displayed above back/hand when carrying!
  const carryEgg = buildDragonEggMesh(0.62);
  carryEgg.position.set(0, 2.15, 0);
  carryEgg.visible = false;
  heroGroup.add(carryEgg);

  return { ring, ringMat, shieldDome, carryEgg };
}

export function buildDragonGuard(guardCfg) {
  const root = new THREE.Group();
  const isBoss = guardCfg.kind === 'boss';
  const isBrute = guardCfg.kind === 'brute';
  const scale = isBoss ? 1.48 : isBrute ? 1.15 : 0.92;

  const scaleMat = new THREE.MeshStandardMaterial({
    color: isBoss ? 0x7c3aed : isBrute ? 0xe11d2e : 0xf97316,
    roughness: 0.38,
    metalness: 0.25,
  });
  const bellyMat = new THREE.MeshStandardMaterial({
    color: isBoss ? 0xfacc15 : 0xfdba74,
    roughness: 0.5,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

  const bodyGrp = new THREE.Group();
  bodyGrp.scale.setScalar(scale);
  root.add(bodyGrp);

  const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), scaleMat);
  torso.position.y = 0.72;
  torso.scale.set(1.0, 1.25, 1.15);
  torso.castShadow = true;
  bodyGrp.add(torso);

  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), bellyMat);
  chest.position.set(0, 0.70, 0.22);
  bodyGrp.add(chest);

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 6), scaleMat);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, 1.26, 0.26);
  head.castShadow = true;
  bodyGrp.add(head);

  // Horns
  const hornGeo = new THREE.ConeGeometry(0.07, 0.32, 5);
  const hornL = new THREE.Mesh(hornGeo, bellyMat);
  hornL.position.set(-0.14, 1.48, 0.10);
  hornL.rotation.z = 0.35;
  hornL.rotation.x = -0.3;
  const hornR = new THREE.Mesh(hornGeo, bellyMat);
  hornR.position.set(0.14, 1.48, 0.10);
  hornR.rotation.z = -0.35;
  hornR.rotation.x = -0.3;
  bodyGrp.add(hornL, hornR);

  // Glowing Eyes
  const eyeGeo = new THREE.SphereGeometry(0.055, 8, 8);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.11, 1.32, 0.34);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeR.position.set(0.11, 1.32, 0.34);
  bodyGrp.add(eyeL, eyeR);

  // Wings
  const wingGeo = new THREE.ConeGeometry(0.42, 0.85, 3);
  const wingL = new THREE.Mesh(wingGeo, scaleMat);
  wingL.position.set(-0.48, 0.96, -0.18);
  wingL.rotation.z = 1.1;
  wingL.rotation.y = 0.4;
  const wingR = new THREE.Mesh(wingGeo, scaleMat);
  wingR.position.set(0.48, 0.96, -0.18);
  wingR.rotation.z = -1.1;
  wingR.rotation.y = -0.4;
  bodyGrp.add(wingL, wingR);

  // Tail
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.72, 6), scaleMat);
  tail.rotation.x = -Math.PI * 0.58;
  tail.position.set(0, 0.46, -0.58);
  bodyGrp.add(tail);

  // Frozen Ice Block Cube (hidden until Frost Nova freezes this guard!)
  const iceCube = new THREE.Mesh(
    new THREE.BoxGeometry(1.45 * scale, 1.85 * scale, 1.45 * scale),
    new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.4,
      roughness: 0.15,
      transparent: true,
      opacity: 0.58,
    })
  );
  iceCube.position.y = 0.92 * scale;
  iceCube.visible = false;
  root.add(iceCube);

  // Floor Vision Cone aligned along local +Z
  const halfRad = ((guardCfg.visionFovDeg * Math.PI) / 180) * 0.5;
  const coneGeo = new THREE.CircleGeometry(
    guardCfg.visionRange,
    24,
    Math.PI * 0.5 - halfRad,
    halfRad * 2
  );
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const visionCone = new THREE.Mesh(coneGeo, coneMat);
  // Rotate -90 deg on X and align +X/+Y disk arc so theta=PI/2 maps directly to +Z
  visionCone.rotation.x = Math.PI / 2;
  visionCone.position.y = 0.04;
  root.add(visionCone);

  return { root, bodyGrp, wingL, wingR, tail, iceCube, visionCone, coneMat, scaleMat };
}

export function attachGlbToGuard(guardVisual, url, height = 2.05) {
  loadGlbCharacter(url, height)
    .then((model) => {
      // Remove procedural drake children while keeping iceCube and floor visionCone intact!
      while (guardVisual.bodyGrp.children.length > 0) {
        guardVisual.bodyGrp.remove(guardVisual.bodyGrp.children[0]);
      }
      guardVisual.bodyGrp.scale.setScalar(1);
      guardVisual.bodyGrp.add(model);
      guardVisual.hasGlbModel = true;
    })
    .catch(() => {});
}

export function buildDragonEggMesh(scale = 1) {
  const grp = new THREE.Group();
  grp.scale.setScalar(scale);

  const eggGeo = new THREE.SphereGeometry(0.42, 16, 16);
  eggGeo.scale(1, 1.38, 1);
  const eggMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xca8a04,
    emissiveIntensity: 0.45,
    roughness: 0.22,
    metalness: 0.72,
  });
  const egg = new THREE.Mesh(eggGeo, eggMat);
  egg.position.y = 0.62;
  egg.castShadow = true;
  grp.add(egg);

  const auraRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.045, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.78 })
  );
  auraRing.rotation.x = Math.PI / 2;
  auraRing.position.y = 0.12;
  grp.add(auraRing);

  return grp;
}

export function buildEscapePortalMesh() {
  const grp = new THREE.Group();

  const floorDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.75, 32),
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
    })
  );
  floorDisc.rotation.x = -Math.PI / 2;
  floorDisc.position.y = 0.035;
  grp.add(floorDisc);

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.75, 0.11, 10, 36),
    new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.85,
    })
  );
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = 0.09;
  grp.add(outerRing);

  const floatRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.07, 8, 28),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.8 })
  );
  floatRing.rotation.x = Math.PI / 2;
  floatRing.position.y = 1.1;
  grp.add(floatRing);

  return { grp, outerRing, floatRing };
}

export function buildEnvironmentMesh(level) {
  const group = new THREE.Group();
  const size = level.arenaRadius * 2;

  // Floor Arena
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 12, 12),
    new THREE.MeshStandardMaterial({
      color: level.theme.ground,
      roughness: 0.78,
      metalness: 0.1,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle floor grid markings for tactical movement readability
  const grid = new THREE.GridHelper(size, Math.round(size / 2), level.theme.rim, 0x334155);
  grid.position.y = 0.015;
  grid.material.opacity = 0.25;
  grid.material.transparent = true;
  group.add(grid);

  // Border Arena Walls
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.6,
    metalness: 0.3,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: level.theme.rim,
    emissive: level.theme.rim,
    emissiveIntensity: 0.45,
  });

  const half = level.arenaRadius;
  [
    [0, -half - 0.3, size + 1.2, 0.6],
    [0, half + 0.3, size + 1.2, 0.6],
    [-half - 0.3, 0, 0.6, size + 1.2],
    [half + 0.3, 0, 0.6, size + 1.2],
  ].forEach(([x, z, w, d]) => {
    const wMesh = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), wallMat);
    wMesh.position.set(x, 0.7, z);
    wMesh.receiveShadow = true;
    group.add(wMesh);

    const tMesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.16, d), trimMat);
    tMesh.position.set(x, 1.44, z);
    group.add(tMesh);
  });

  // Stone Ruin Pillars (block guard sight lines!)
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.72 });
  level.pillars.forEach((p) => {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.88, p.r, 2.7, 10), pillarMat);
    col.position.set(p.x, 1.35, p.z);
    col.castShadow = true;
    col.receiveShadow = true;
    group.add(col);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.94, p.r * 0.94, 0.22, 10), trimMat);
    band.position.set(p.x, 1.85, p.z);
    group.add(band);
  });

  // Stealth Bushes (Shadow Cover Zones)
  const bushMat = new THREE.MeshStandardMaterial({
    color: 0x047857,
    emissive: 0x064e3b,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.78,
    roughness: 0.8,
  });
  level.bushes.forEach((b) => {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(b.r * 0.82, b.r * 0.95, 24),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(b.x, 0.03, b.z);
    group.add(ring);

    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      const orb = new THREE.Mesh(new THREE.DodecahedronGeometry(b.r * 0.44, 0), bushMat);
      orb.position.set(b.x + Math.cos(a) * b.r * 0.32, 0.68, b.z + Math.sin(a) * b.r * 0.32);
      group.add(orb);
    }
  });

  // Magma / Fire Traps
  const hazardMeshes = [];
  level.hazards.forEach((h) => {
    const hMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(h.r, h.r * 1.05, 0.09, 20),
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 0.95,
      })
    );
    hMesh.position.set(h.x, 0.045, h.z);
    group.add(hMesh);
    hazardMeshes.push(hMesh);
  });

  return { group, hazardMeshes };
}
