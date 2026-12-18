import * as THREE from '../vendor/three/build/three.module.js';
import { FBXLoader } from '../vendor/three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {
  createGroundTexture,
  createPortalRuneTexture,
  createSkyDomeMesh,
  createStonePillarTexture,
} from './textures-procedural.js';

let cachedSophiaPromise = null;
const cachedGlbPromises = new Map();

export function applyLocomotionShader(material, meta, uniforms) {
  const minY = Number(meta.minY ?? -0.95);
  const height = Number(Math.max(meta.height ?? 1.9, 0.2));
  const swapXZ = meta.swapXZ ? 1.0 : 0.0;
  const keyTag = `loco_${swapXZ}_${minY.toFixed(2)}`;
  material.customProgramCacheKey = () => keyTag;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRunPhase = uniforms.uRunPhase;
    shader.uniforms.uMoveAmt = uniforms.uMoveAmt;
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uMinY = { value: minY };
    shader.uniforms.uHeight = { value: height };
    shader.uniforms.uSwapXZ = { value: swapXZ };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform float uRunPhase;
      uniform float uMoveAmt;
      uniform float uTime;
      uniform float uMinY;
      uniform float uHeight;
      uniform float uSwapXZ;
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      {
        float ny = clamp((transformed.y - uMinY) / uHeight, 0.0, 1.0);
        float sideCoord = mix(transformed.x, transformed.z, uSwapXZ);
        float absSide = abs(sideCoord);

        // Strictly increasing smoothstep edges for full WebGL ES mobile compatibility
        float seamLo = uHeight * 0.012;
        float seamHi = uHeight * 0.048;
        float sideSign = smoothstep(seamLo, seamHi, absSide) * sign(sideCoord);

        // Leg stride deformation below waist (ny < 0.49)
        float legW = 1.0 - smoothstep(0.18, 0.49, ny);
        float legSwing = sin(uRunPhase) * sideSign * legW * uMoveAmt * (uHeight * 0.155);
        float kneeLift = max(0.0, sin(uRunPhase) * sideSign) * legW * uMoveAmt * (uHeight * 0.055);

        // Opposite arm swing (outer shoulders/arms between ny 0.42..0.86)
        float armMask = smoothstep(uHeight * 0.11, uHeight * 0.21, absSide)
          * smoothstep(0.42, 0.56, ny)
          * (1.0 - smoothstep(0.72, 0.86, ny));
        float armSwing = -sin(uRunPhase) * sideSign * armMask * uMoveAmt * (uHeight * 0.105);

        // Forward sprint lean & playful stride bob + idle chest breath
        float lean = smoothstep(0.45, 0.95, ny) * uMoveAmt * (uHeight * 0.065);
        float breath = sin(uTime * 2.5) * smoothstep(0.50, 0.85, ny) * (uHeight * 0.008) * (1.0 - uMoveAmt * 0.5);
        float deltaFwd = legSwing + armSwing + lean;

        if (uSwapXZ > 0.5) {
          transformed.x -= deltaFwd;
        } else {
          transformed.z += deltaFwd;
        }
        transformed.y += kneeLift + breath;
      }
      `
    );
  };
  material.needsUpdate = true;
}

export function loadGlbCharacter(url, targetHeight = 1.95, targetLength = null, enableLocomotion = true) {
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

          // Record geometry bounds for locomotion shader alignment
          let meta = { minY: -0.95, height: 1.9, swapXZ: false };
          model.traverse((c) => {
            if (c.isMesh && c.geometry) {
              c.geometry.computeBoundingBox();
              const gb = c.geometry.boundingBox;
              const gx = gb.max.x - gb.min.x;
              const gy = gb.max.y - gb.min.y;
              const gz = gb.max.z - gb.min.z;
              meta = {
                minY: gb.min.y,
                height: gy,
                swapXZ: gz > gx * 1.45,
              };
            }
          });
          resolve({ model, meta });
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

  return cachedGlbPromises.get(key).then(({ model: template, meta }) => {
    const cloned = template.clone(true);
    const locoUniforms = {
      uRunPhase: { value: 0 },
      uMoveAmt: { value: 0 },
      uTime: { value: 0 },
    };
    cloned.userData.locoUniforms = locoUniforms;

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
            if (enableLocomotion) {
              applyLocomotionShader(m, meta, locoUniforms);
            }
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

  // Direction Compass Chevron pointing at Egg or Escape Portal
  const compassGrp = new THREE.Group();
  const arrowTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.42, 4),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 })
  );
  arrowTip.rotation.x = Math.PI / 2;
  arrowTip.position.set(0, 0.14, 0.96);
  compassGrp.add(arrowTip);
  heroGroup.add(compassGrp);

  // Crescent Sword/Energy Slash Wave VFX on Melee Strike
  const slashMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0,
  });
  const slashWave = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 3.35, 28, 1, -Math.PI * 0.6, Math.PI * 1.2),
    slashMat
  );
  slashWave.rotation.x = -Math.PI / 2;
  slashWave.rotation.z = -Math.PI / 2;
  slashWave.position.y = 0.72;
  slashWave.visible = false;
  heroGroup.add(slashWave);

  return { ring, ringMat, shieldDome, carryEgg, compassGrp, arrowTip, slashWave, slashMat };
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

  // Spinning Stun Stars Halo (shown when Melee Strike stuns guard)
  const stunRing = new THREE.Group();
  stunRing.position.y = 2.18 * (guardCfg.kind === 'boss' ? 1.2 : 1.0);
  const starMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  for (let s = 0; s < 3; s += 1) {
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), starMat);
    const a = (s * Math.PI * 2) / 3;
    star.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
    stunRing.add(star);
  }
  stunRing.visible = false;
  root.add(stunRing);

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
  // Rotate +90 deg on X so theta=PI/2 maps directly to +Z
  visionCone.rotation.x = Math.PI / 2;
  visionCone.position.y = 0.04;
  root.add(visionCone);

  return { root, bodyGrp, wingL, wingR, tail, iceCube, stunRing, visionCone, coneMat, scaleMat };
}

export function attachGlbToGuard(guardVisual, url, height = 2.05) {
  loadGlbCharacter(url, height, null, true)
    .then((model) => {
      while (guardVisual.bodyGrp.children.length > 0) {
        guardVisual.bodyGrp.remove(guardVisual.bodyGrp.children[0]);
      }
      guardVisual.bodyGrp.scale.setScalar(1);
      guardVisual.bodyGrp.add(model);
      guardVisual.locoUniforms = model.userData.locoUniforms;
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
  const runeTex = createPortalRuneTexture();

  const floorDisc = new THREE.Mesh(
    new THREE.CircleGeometry(2.1, 32),
    new THREE.MeshBasicMaterial({
      map: runeTex,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  floorDisc.rotation.x = -Math.PI / 2;
  floorDisc.position.y = 0.04;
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
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 })
  );
  floatRing.rotation.x = Math.PI / 2;
  floatRing.position.y = 1.1;
  grp.add(floatRing);

  return { grp, outerRing, floatRing, floorDisc };
}

export function buildEnvironmentMesh(level) {
  const group = new THREE.Group();
  const size = level.arenaRadius * 2;
  const th = level.theme;

  // 1. Vibrant Gradient Sky Dome + Sun/Moon Glow Disc
  const skyDome = createSkyDomeMesh(
    th.skyTop || '#0284c7',
    th.skyMid || '#38bdf8',
    th.skyBot || '#bae6fd'
  );
  group.add(skyDome);

  const sunOrb = new THREE.Mesh(
    new THREE.SphereGeometry(5.5, 18, 18),
    new THREE.MeshBasicMaterial({ color: th.sunColor || 0xfef08a, fog: false })
  );
  sunOrb.position.set(-28, 34, -46);
  group.add(sunOrb);

  // 2. Vast Surrounding Sanctuary Sea / Magma Lake + Cliff Platform Base
  const seaMesh = new THREE.Mesh(
    new THREE.CircleGeometry(90, 40),
    new THREE.MeshStandardMaterial({
      color: th.seaColor || 0x0369a1,
      roughness: 0.25,
      metalness: 0.35,
    })
  );
  seaMesh.rotation.x = -Math.PI / 2;
  seaMesh.position.y = -3.4;
  group.add(seaMesh);

  const cliffBase = new THREE.Mesh(
    new THREE.BoxGeometry(size + 2.8, 3.6, size + 2.8),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.88 })
  );
  cliffBase.position.y = -1.82;
  group.add(cliffBase);

  // 3. Textured Fortress Sanctuary Arena Deck
  const groundTex = createGroundTexture(th.texKind || 'emerald');
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 8, 8),
    new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.82,
      metalness: 0.08,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // Glowing Ancient Walkway Path from Portal toward Nest Center
  const pathLen = Math.max(8, level.arenaRadius * 1.45);
  const walkway = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, pathLen),
    new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: th.rim,
      emissiveIntensity: 0.14,
      roughness: 0.72,
      transparent: true,
      opacity: 0.55,
    })
  );
  walkway.rotation.x = -Math.PI / 2;
  walkway.position.set(0, 0.015, 2.2);
  walkway.receiveShadow = true;
  group.add(walkway);

  // 4. Ornate Border Battlement Walls & Corner Torch Towers
  const wallTex = createStonePillarTexture(th.accent || '#34d399');
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.75 });
  const trimMat = new THREE.MeshStandardMaterial({
    color: th.rim,
    emissive: th.rim,
    emissiveIntensity: 0.55,
  });

  const half = level.arenaRadius;
  [
    [0, -half - 0.45, size + 1.6, 0.8],
    [0, half + 0.45, size + 1.6, 0.8],
    [-half - 0.45, 0, 0.8, size + 1.6],
    [half + 0.45, 0, 0.8, size + 1.6],
  ].forEach(([x, z, w, d]) => {
    const wMesh = new THREE.Mesh(new THREE.BoxGeometry(w, 1.35, d), wallMat);
    wMesh.position.set(x, 0.67, z);
    wMesh.receiveShadow = true;
    group.add(wMesh);

    const tMesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, d), trimMat);
    tMesh.position.set(x, 1.42, z);
    group.add(tMesh);
  });

  const torchMeshes = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: th.sunColor || 0xfde047 });
  [
    [-half, -half], [half, -half], [-half, half], [half, half],
    [-half, 0], [half, 0], [0, -half],
  ].forEach(([tx, tz]) => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 3.2, 8), wallMat);
    post.position.set(tx, 1.6, tz);
    post.castShadow = true;
    group.add(post);

    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), flameMat);
    crystal.position.set(tx, 3.55, tz);
    group.add(crystal);
    torchMeshes.push(crystal);
  });

  // 5. Distant Mountain Peaks Ring + Drifting Clouds + Outer Stylized Trees (Rich World Depth!)
  const mtnMat = new THREE.MeshStandardMaterial({
    color: th.texKind === 'frost' ? 0x38bdf8 : th.texKind === 'lava' ? 0x451a1a : 0x1e3a5f,
    roughness: 0.92,
  });
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    const dist = half + 18 + (i % 3) * 6;
    const mh = 10 + (i % 4) * 5;
    const mtn = new THREE.Mesh(new THREE.ConeGeometry(5.5 + (i % 3) * 2, mh, 6), mtnMat);
    mtn.position.set(Math.cos(a) * dist, mh * 0.5 - 3.4, Math.sin(a) * dist);
    group.add(mtn);
  }

  const cloudMeshes = [];
  const cloudMat = new THREE.MeshBasicMaterial({
    color: th.texKind === 'lava' ? 0xfca5a5 : 0xffffff,
    transparent: true,
    opacity: 0.72,
    fog: false,
  });
  for (let i = 0; i < 10; i += 1) {
    const cGrp = new THREE.Group();
    const ang = (i / 10) * Math.PI * 2;
    const rad = half + 14 + (i % 3) * 7;
    cGrp.position.set(Math.cos(ang) * rad, 11 + (i % 3) * 3, Math.sin(ang) * rad);
    for (let b = 0; b < 3; b += 1) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1 - b * 0.35, 1), cloudMat);
      puff.position.set((b - 1) * 1.8, (b % 2) * 0.5, 0);
      puff.scale.set(1.4, 0.7, 1.0);
      cGrp.add(puff);
    }
    group.add(cGrp);
    cloudMeshes.push({ mesh: cGrp, angle: ang, rad, speed: 0.03 + (i % 3) * 0.01 });
  }

  // Stylized Trees bordering just outside fortress cliff corners
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: th.treeColor || 0x15803d, roughness: 0.75 });
  for (let i = 0; i < 14; i += 1) {
    const a = (i / 14) * Math.PI * 2 + 0.2;
    const tx = Math.cos(a) * (half + 2.3);
    const tz = Math.sin(a) * (half + 2.3);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 1.6, 6), trunkMat);
    trunk.position.set(tx, -0.2, tz);
    group.add(trunk);

    const crown = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.0, 7), leafMat);
    crown.position.set(tx, 1.65, tz);
    crown.castShadow = true;
    group.add(crown);
  }

  // 6. Textured Stone Ruin Pillars (with Flame Crystal Tops — block guard sight!)
  const pillarMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.78 });
  level.pillars.forEach((p) => {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.86, p.r, 2.8, 10), pillarMat);
    col.position.set(p.x, 1.4, p.z);
    col.castShadow = true;
    col.receiveShadow = true;
    group.add(col);

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 1.04, p.r * 0.86, 0.35, 10), trimMat);
    topCap.position.set(p.x, 2.9, p.z);
    group.add(topCap);

    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), flameMat);
    gem.position.set(p.x, 3.45, p.z);
    group.add(gem);
    torchMeshes.push(gem);
  });

  // 7. Dragon Egg Nest Pedestals underneath each Egg location
  const nestRingMat = new THREE.MeshStandardMaterial({
    color: 0x92400e,
    emissive: 0x713f12,
    emissiveIntensity: 0.25,
    roughness: 0.8,
  });
  level.eggs.forEach((e) => {
    const nest = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.16, 8, 18), nestRingMat);
    nest.rotation.x = Math.PI / 2;
    nest.position.set(e.x, 0.1, e.z);
    group.add(nest);
  });

  // 8. Lush Layered Stealth Foliage Bushes + Glowing Firefly Cover Ring
  const bushMat = new THREE.MeshStandardMaterial({
    color: 0x059669,
    emissive: 0x047857,
    emissiveIntensity: 0.32,
    transparent: true,
    opacity: 0.82,
    roughness: 0.72,
  });
  level.bushes.forEach((b) => {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(b.r * 0.84, b.r * 0.98, 28),
      new THREE.MeshBasicMaterial({ color: 0x4ade80, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(b.x, 0.035, b.z);
    group.add(ring);

    for (let i = 0; i < 5; i += 1) {
      const a = (i * Math.PI * 2) / 5;
      const orb = new THREE.Mesh(new THREE.DodecahedronGeometry(b.r * 0.44, 0), bushMat);
      orb.position.set(b.x + Math.cos(a) * b.r * 0.3, 0.65 + (i % 2) * 0.15, b.z + Math.sin(a) * b.r * 0.3);
      group.add(orb);
    }
  });

  // 9. Pulsing Magma / Spike Trap Pits
  const hazardMeshes = [];
  level.hazards.forEach((h) => {
    const outer = new THREE.Mesh(
      new THREE.CylinderGeometry(h.r * 1.06, h.r * 1.12, 0.06, 20),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 })
    );
    outer.position.set(h.x, 0.03, h.z);
    group.add(outer);

    const hMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(h.r * 0.92, h.r * 0.96, 0.09, 20),
      new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0xef4444,
        emissiveIntensity: 1.15,
      })
    );
    hMesh.position.set(h.x, 0.05, h.z);
    group.add(hMesh);
    hazardMeshes.push(hMesh);
  });

  return { group, hazardMeshes, torchMeshes, cloudMeshes };
}
