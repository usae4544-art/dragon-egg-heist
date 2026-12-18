import * as THREE from '../vendor/three/build/three.module.js';
import {
  ABILITIES,
  ABILITY_IDS,
  DEMON_BOSS_GLB_MODEL,
  ESCAPE_CAR_MODEL,
  HEROES,
  LEVELS,
  SENTINEL_GLB_MODEL,
  STORAGE_SAVE_KEY,
  STRIKE_SPEC,
} from './game-config.js';
import {
  applyDamageToPlayer,
  clampAndResolveObstacles,
  computeAbilityStats,
  computeStageStars,
  createDefaultSaveData,
  createMatchSession,
  getObjectiveDirection,
  isPointInCircle,
  isPointInCover,
  performMeleeStrike,
  stepGuardAi,
  tryActivateAbility,
  upgradeAbilityInSave,
} from './game-logic.js';
import {
  attachGlbToGuard,
  attachHeroAuras,
  buildDragonEggMesh,
  buildDragonGuard,
  buildEnvironmentMesh,
  buildEscapePortalMesh,
  buildProceduralHero,
  loadGlbCharacter,
  preloadSophiaCharacter,
} from './models-3d.js';
import { soundFx } from './sound.js';

class EggHeistApp {
  constructor() {
    this.saveData = this.loadSaveData();
    this.selectedStageId = Math.min(LEVELS.length, this.saveData.unlockedStage || 1);
    this.screen = 'lobby'; // 'lobby' | 'playing'

    this.session = null;
    this.levelCfg = LEVELS[0];
    this.paused = false;

    this.joyVec = { x: 0, y: 0 };
    this.joyPointerId = null;
    this.camOrbitPointerId = null;
    this.camLastX = 0;
    this.camYaw = 0;
    this.camDist = 11.4;
    this.camHeight = 9.0;
    this.shakeTimer = 0;
    this.slashAnimTimer = 0;
    this.runCycle = 0;
    this.stepDustTimer = 0;
    this.smoothSpeedRatio = 0;
    this.velX = 0;
    this.velZ = 0;
    this.keysDown = new Set();

    this.three = null;
    this.heroVisual = null;
    this.heroAuras = null;
    this.sophiaMixer = null;
    this.guardVisuals = [];
    this.eggVisuals = [];
    this.crystalVisuals = [];
    this.coinVisuals = [];
    this.portalVisual = null;
    this.envVisual = null;
    this.particles = [];
    this.clock = new THREE.Clock();
    this.elapsedAnim = 0;

    this.cacheDom();
    this.initThreeScene();
    this.bindUiEvents();
    this.bindInputEvents();
    this.loadLevelVisuals(this.selectedStageId, true);
    this.renderLobby();
    this.animateLoop();
  }

  loadSaveData() {
    try {
      const raw = localStorage.getItem(STORAGE_SAVE_KEY);
      if (!raw) return createDefaultSaveData();
      const parsed = JSON.parse(raw);
      return {
        ...createDefaultSaveData(),
        ...parsed,
        abilityLevels: {
          ...createDefaultSaveData().abilityLevels,
          ...(parsed.abilityLevels || {}),
        },
        stars: { ...(parsed.stars || {}) },
      };
    } catch {
      return createDefaultSaveData();
    }
  }

  persistSave() {
    try {
      localStorage.setItem(STORAGE_SAVE_KEY, JSON.stringify(this.saveData));
    } catch {}
  }

  cacheDom() {
    this.canvas = document.getElementById('gameCanvas');
    this.lobbyOverlay = document.getElementById('lobbyOverlay');
    this.gameHud = document.getElementById('gameHud');

    this.lobbyCoinsEl = document.getElementById('lobbyCoinsText');
    this.heroGridEl = document.getElementById('heroCardsGrid');
    this.stagesGridEl = document.getElementById('stagesGrid');
    this.btnStartHeist = document.getElementById('btnStartHeist');
    this.btnMuteLobby = document.getElementById('btnMuteLobby');
    this.btnMuteHud = document.getElementById('btnMuteHud');

    this.hudEggsEl = document.getElementById('hudEggsText');
    this.hudHpEl = document.getElementById('hudHpHearts');
    this.hudStealthEl = document.getElementById('hudStealthBadge');
    this.hudManaFillEl = document.getElementById('hudManaFill');
    this.hudManaTextEl = document.getElementById('hudManaText');
    this.hudCoinsEl = document.getElementById('hudCoinsText');
    this.hudToastEl = document.getElementById('hudCalloutToast');
    this.radarCanvas = document.getElementById('radarCanvas');
    this.radarCtx = this.radarCanvas.getContext('2d');

    this.joyZoneEl = document.getElementById('joyZone');
    this.joyKnobEl = document.getElementById('joyKnob');
    this.abilityBtnsWrap = document.getElementById('abilitiesCluster');
    this.btnStrike = document.getElementById('btnStrikeAttack');
    this.strikeCdEl = document.getElementById('strikeCdText');
    this.strikeSweepEl = document.getElementById('strikeSweep');

    this.modalUpgrades = document.getElementById('modalUpgrades');
    this.upgradesListEl = document.getElementById('upgradesList');
    this.upgradeCoinsEl = document.getElementById('upgradeCoinsText');

    this.modalResult = document.getElementById('modalResult');
    this.resultTitleEl = document.getElementById('resultTitle');
    this.resultSubEl = document.getElementById('resultSub');
    this.resultStarsEl = document.getElementById('resultStars');
    this.resultStatsEl = document.getElementById('resultStats');
    this.btnResultNext = document.getElementById('btnResultNext');

    this.loaderBanner = document.getElementById('sophiaLoadPill');
  }

  initThreeScene() {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0ea5e9);
    scene.fog = new THREE.FogExp2(0x38bdf8, 0.0075);

    const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 160);
    camera.position.set(0, 12, 16);

    const hemiLight = new THREE.HemisphereLight(0xfffbeb, 0x334155, 1.35);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xfff7ed, 2.05);
    dirLight.position.set(12, 22, 14);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 45;
    dirLight.shadow.camera.left = -22;
    dirLight.shadow.camera.right = 22;
    dirLight.shadow.camera.top = 22;
    dirLight.shadow.camera.bottom = -22;
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-10, 7, -10);
    scene.add(rimLight);

    const worldRoot = new THREE.Group();
    scene.add(worldRoot);

    this.three = { renderer, scene, camera, worldRoot, dirLight };

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  async spawnHeroVisual(heroId) {
    const { worldRoot } = this.three;
    const spawnToken = ++this._heroSpawnSeq || (this._heroSpawnSeq = 1);
    const heroDef = HEROES.find((h) => h.id === heroId) || HEROES[0];

    const mountVisual = (visualObj) => {
      if (this._heroSpawnSeq !== spawnToken) return;
      if (this.heroVisual?.root) worldRoot.remove(this.heroVisual.root);
      if (this.sophiaMixer) {
        this.sophiaMixer.stopAllAction();
        this.sophiaMixer = null;
      }
      const auras = attachHeroAuras(visualObj.root);
      worldRoot.add(visualObj.root);
      this.heroVisual = visualObj;
      this.heroAuras = auras;
    };

    // Instant placeholder so gameplay starts with 0ms frame drop
    const fallback = buildProceduralHero(heroId === 'blonde_dress' ? 'knight' : 'raider');
    mountVisual({ id: heroId, ...fallback });

    if (heroDef.fbxUrl) {
      this.loaderBanner.textContent = `⏳ Loading ${heroDef.name}...`;
      this.loaderBanner?.classList.remove('hidden');
      try {
        const fbx = await preloadSophiaCharacter();
        const root = new THREE.Group();
        const cloneWrap = new THREE.Group();
        cloneWrap.add(fbx);
        root.add(cloneWrap);

        mountVisual({
          id: heroId,
          isModelHero: true,
          root,
          rig: cloneWrap,
          setOpacity: (op) => {
            fbx.traverse((c) => {
              if (c.isMesh && c.material) {
                c.material.opacity = op;
                c.material.needsUpdate = true;
              }
            });
          },
        });
        if (fbx.animations && fbx.animations.length > 0) {
          this.sophiaMixer = new THREE.AnimationMixer(fbx);
          this.sophiaMixer.clipAction(fbx.animations[0]).play();
        }
      } catch (err) {
        console.warn('Sophia load error:', err);
      } finally {
        this.loaderBanner?.classList.add('hidden');
      }
      return;
    }

    if (heroDef.modelUrl) {
      this.loaderBanner.textContent = `⏳ Loading ${heroDef.name}...`;
      this.loaderBanner?.classList.remove('hidden');
      try {
        const glbModel = await loadGlbCharacter(heroDef.modelUrl, 2.02, null, true);
        const root = new THREE.Group();
        const rig = new THREE.Group();
        rig.add(glbModel);
        root.add(rig);

        mountVisual({
          id: heroId,
          isModelHero: true,
          locoUniforms: glbModel.userData.locoUniforms,
          root,
          rig,
          setOpacity: (op) => {
            glbModel.traverse((c) => {
              if (c.isMesh && c.material) {
                const mats = Array.isArray(c.material) ? c.material : [c.material];
                mats.forEach((m) => {
                  m.opacity = op;
                  m.needsUpdate = true;
                });
              }
            });
          },
        });
      } catch (err) {
        console.warn('Hero GLB load error:', err);
      } finally {
        this.loaderBanner?.classList.add('hidden');
      }
    }
  }

  loadLevelVisuals(stageId, demoPreview = false) {
    const level = LEVELS.find((l) => l.id === stageId) || LEVELS[0];
    this.levelCfg = level;
    const loadToken = ++this._levelLoadSeq || (this._levelLoadSeq = 1);

    const { scene, worldRoot } = this.three;
    scene.background.setHex(level.theme.sky);
    scene.fog.color.setHex(level.theme.sky);

    while (worldRoot.children.length > 0) {
      worldRoot.remove(worldRoot.children[0]);
    }
    this.particles = [];

    this.envVisual = buildEnvironmentMesh(level);
    worldRoot.add(this.envVisual.group);

    this.portalVisual = buildEscapePortalMesh();
    this.portalVisual.grp.position.set(level.portal.x, 0, level.portal.z);
    worldRoot.add(this.portalVisual.grp);

    // Park 3D Modified Dark-Blue Anime Sedan Getaway Car with Neon Underglow next to Portal!
    loadGlbCharacter(ESCAPE_CAR_MODEL, null, 4.3, false)
      .then((carMesh) => {
        if (this._levelLoadSeq !== loadToken) return;
        const carWrap = new THREE.Group();
        carWrap.add(carMesh);
        const glowPad = new THREE.Mesh(
          new THREE.PlaneGeometry(2.4, 4.6),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36, side: THREE.DoubleSide })
        );
        glowPad.rotation.x = -Math.PI / 2;
        glowPad.position.y = 0.03;
        carWrap.add(glowPad);
        carWrap.position.set(level.portal.x + 3.6, 0.02, level.portal.z);
        carWrap.rotation.y = -0.32;
        worldRoot.add(carWrap);
      })
      .catch(() => {});

    const heroDef = HEROES.find((h) => h.id === this.saveData.selectedHero) || HEROES[0];
    this.session = createMatchSession(level, this.saveData, heroDef);
    if (demoPreview) {
      this.session.status = 'PREVIEW';
    }

    this.spawnHeroVisual(heroDef.id);

    // Guards (includes Cyber Mask Sentinels & Horned Demon Mask Bosses)
    this.guardVisuals = this.session.guards.map((g) => {
      const vis = buildDragonGuard(g);
      vis.root.position.set(g.x, 0, g.z);
      vis.root.rotation.y = g.angle;
      worldRoot.add(vis.root);
      if (g.useDemonBoss) {
        attachGlbToGuard(vis, DEMON_BOSS_GLB_MODEL, 2.45);
      } else if (g.useSentinelGlb) {
        attachGlbToGuard(vis, SENTINEL_GLB_MODEL, 2.0);
      }
      return vis;
    });

    // Eggs
    this.eggVisuals = this.session.eggs.map((egg) => {
      const mesh = buildDragonEggMesh(1.0);
      mesh.position.set(egg.x, 0, egg.z);
      worldRoot.add(mesh);
      return mesh;
    });

    // Mana Crystals
    const cryGeo = new THREE.OctahedronGeometry(0.42, 0);
    const cryMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.75,
      roughness: 0.15,
    });
    this.crystalVisuals = this.session.crystals.map((c) => {
      const m = new THREE.Mesh(cryGeo, cryMat);
      m.position.set(c.x, 0.72, c.z);
      worldRoot.add(m);
      return m;
    });

    // Gold Coins
    const coinGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16);
    const coinMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.5,
      metalness: 0.75,
      roughness: 0.25,
    });
    this.coinVisuals = this.session.coins.map((c) => {
      const m = new THREE.Mesh(coinGeo, coinMat);
      m.rotation.z = Math.PI / 2;
      m.position.set(c.x, 0.58, c.z);
      worldRoot.add(m);
      return m;
    });
  }

  spawnBurst(x, z, colorHex, count = 14) {
    const geo = new THREE.SphereGeometry(0.11, 6, 6);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(geo, mat);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.0 + Math.random() * 4.5;
      mesh.position.set(x, 0.7, z);
      this.three.worldRoot.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 3.0,
        vz: Math.sin(ang) * spd,
        life: 0.55 + Math.random() * 0.3,
        maxLife: 0.85,
      });
    }
  }

  spawnShockwaveRing(x, z, maxRadius, colorHex) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.9, 32),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.08, z);
    this.three.worldRoot.add(ring);
    this.particles.push({
      mesh: ring,
      isRing: true,
      maxRadius,
      life: 0.48,
      maxLife: 0.48,
    });
  }

  bindUiEvents() {
    this.btnStartHeist.addEventListener('click', () => {
      soundFx.ensureCtx();
      this.startMatch(this.selectedStageId);
    });

    const toggleMute = () => {
      soundFx.muted = !soundFx.muted;
      const txt = soundFx.muted ? '🔇' : '🔊';
      this.btnMuteLobby.textContent = txt;
      this.btnMuteHud.textContent = txt;
    };
    this.btnMuteLobby.addEventListener('click', toggleMute);
    this.btnMuteHud.addEventListener('click', toggleMute);

    document.getElementById('btnOpenUpgrades').addEventListener('click', () => this.openUpgradesModal());
    document.getElementById('btnCloseUpgrades').addEventListener('click', () => {
      this.modalUpgrades.classList.add('hidden');
      this.renderLobby();
    });

    document.getElementById('btnHudHome').addEventListener('click', () => this.returnToLobby());
    document.getElementById('btnResultHome').addEventListener('click', () => {
      this.modalResult.classList.add('hidden');
      this.returnToLobby();
    });
    document.getElementById('btnResultRetry').addEventListener('click', () => {
      this.modalResult.classList.add('hidden');
      this.startMatch(this.selectedStageId);
    });
    document.getElementById('btnResultUpgrades').addEventListener('click', () => {
      this.modalResult.classList.add('hidden');
      this.returnToLobby();
      this.openUpgradesModal();
    });
    this.btnResultNext.addEventListener('click', () => {
      this.modalResult.classList.add('hidden');
      const nextId = Math.min(LEVELS.length, this.selectedStageId + 1);
      this.selectedStageId = nextId;
      this.startMatch(nextId);
    });

    // Build Ability HUD Buttons
    this.abilityBtnsWrap.innerHTML = ABILITY_IDS.map((id) => {
      const def = ABILITIES[id];
      return `
        <button type="button" class="ability-btn" data-ab="${id}" style="--ab-col:${def.color}; --ab-glow:${def.glow}">
          <span class="ab-sweep" id="abSweep-${id}"></span>
          <span class="ab-ico">${def.icon}</span>
          <span class="ab-name">${def.name.split(' ')[0]}</span>
          <span class="ab-cd hidden" id="abCd-${id}"></span>
          <span class="ab-cost" id="abCost-${id}">⚡${def.manaCost}</span>
        </button>
      `;
    }).join('');

    this.abilityBtnsWrap.querySelectorAll('[data-ab]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.triggerAbility(btn.dataset.ab);
      });
    });

    this.btnStrike?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.triggerStrike();
    });
  }

  triggerStrike() {
    if (!this.session || this.session.status !== 'PLAYING') return;
    const res = performMeleeStrike(this.session, this.levelCfg);
    if (!res.hit && res.reason) {
      this.showHudToast(`⚔️ ${res.reason}!`);
      return;
    }
    const p = this.session.player;
    this.slashAnimTimer = 0.28;
    soundFx.playSlash();
    this.spawnShockwaveRing(p.x, p.z, STRIKE_SPEC.range, 0x38bdf8);
    if (res.stunnedCount > 0) {
      soundFx.playStun();
      this.shakeTimer = 0.22;
      this.spawnBurst(p.x, p.z, 0xfacc15, 18);
      this.showHudToast(`💥 ${res.stunnedCount} Stunned! (+${res.coinsBonus} 🪙)`);
    } else {
      this.showHudToast('⚔️ Energy Slash!');
    }
  }

  bindInputEvents() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      this.keysDown.add(k);
      if (this.screen !== 'playing') return;
      if (k === '1' || k === 'q') this.triggerAbility('cloak');
      if (k === '2' || k === ' ') this.triggerAbility('dash');
      if (k === '3' || k === 'e') this.triggerAbility('frost');
      if (k === '4' || k === 'r') this.triggerAbility('shield');
      if (k === 'f' || k === 'k') this.triggerStrike();
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.key.toLowerCase());
    });

    // Multi-touch safe Virtual Analog Joystick
    const maxR = 44;
    const updateJoy = (clientX, clientY) => {
      const rect = this.joyZoneEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      this.joyKnobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      this.joyVec.x = dx / maxR;
      this.joyVec.y = dy / maxR;
    };

    const resetJoy = () => {
      this.joyPointerId = null;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      this.joyKnobEl.style.transform = 'translate(-50%, -50%)';
    };

    this.joyZoneEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      this.joyZoneEl.setPointerCapture?.(e.pointerId);
      updateJoy(e.clientX, e.clientY);
    });
    this.joyZoneEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      updateJoy(e.clientX, e.clientY);
    });
    this.joyZoneEl.addEventListener('pointerup', (e) => {
      if (e.pointerId === this.joyPointerId) resetJoy();
    });
    this.joyZoneEl.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.joyPointerId) resetJoy();
    });

    // Camera orbit drag on canvas background
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerId === this.joyPointerId) return;
      this.camOrbitPointerId = e.pointerId;
      this.camLastX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.camOrbitPointerId) return;
      const dx = e.clientX - this.camLastX;
      this.camLastX = e.clientX;
      this.camYaw -= dx * 0.0065;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerId === this.camOrbitPointerId) this.camOrbitPointerId = null;
    });
    this.canvas.addEventListener('wheel', (e) => {
      this.camDist = Math.max(7, Math.min(18, this.camDist + e.deltaY * 0.01));
    }, { passive: true });
  }

  triggerAbility(abilityId) {
    if (!this.session || this.session.status !== 'PLAYING') return;
    const res = tryActivateAbility(this.session, abilityId);
    if (!res.used) {
      this.showHudToast(`${ABILITIES[abilityId].icon} ${res.reason}!`);
      return;
    }

    const p = this.session.player;
    if (abilityId === 'cloak') {
      soundFx.playCloak();
      this.spawnBurst(p.x, p.z, 0xa855f7, 16);
      this.showHudToast(`👻 Invisible! (${res.duration}s)`);
    } else if (abilityId === 'dash') {
      soundFx.playDash();
      this.spawnBurst(p.x, p.z, 0x38bdf8, 12);
      this.showHudToast('⚡ Phantom Dash!');
    } else if (abilityId === 'frost') {
      soundFx.playFrost();
      this.spawnShockwaveRing(p.x, p.z, res.radius, 0x22d3ee);
      this.spawnBurst(p.x, p.z, 0x67e8f9, 20);
      this.showHudToast(res.frozenCount > 0 ? `❄️ ${res.frozenCount} Guard(s) Frozen!` : '❄️ Frost Nova!');
    } else if (abilityId === 'shield') {
      soundFx.playShield();
      this.spawnShockwaveRing(p.x, p.z, 4.0, 0xfacc15);
      this.showHudToast(`🛡️ Aegis Shield! (${res.duration}s)`);
    }
  }

  showHudToast(msg) {
    this.hudToastEl.textContent = msg;
    this.hudToastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.hudToastEl.classList.remove('show');
    }, 2000);
  }

  startMatch(stageId) {
    this.selectedStageId = stageId;
    this.screen = 'playing';
    this.camYaw = 0;
    this.lobbyOverlay.classList.add('hidden');
    this.gameHud.classList.remove('hidden');
    this.loadLevelVisuals(stageId, false);
    this.updateAbilityCostBadges();
    this.showHudToast(`🥚 Steal ${this.session.targetEggs} Dragon Eggs & Escape!`);
  }

  returnToLobby() {
    this.screen = 'lobby';
    this.lobbyOverlay.classList.remove('hidden');
    this.gameHud.classList.add('hidden');
    this.loadLevelVisuals(this.selectedStageId, true);
    this.renderLobby();
  }

  renderLobby() {
    this.lobbyCoinsEl.textContent = String(this.saveData.coins || 0);

    this.heroGridEl.innerHTML = HEROES.map((h) => {
      const sel = this.saveData.selectedHero === h.id;
      return `
        <button type="button" class="hero-card ${sel ? 'active' : ''}" data-hero="${h.id}">
          <span class="hero-ico">${h.icon}</span>
          <span class="hero-name">${h.name}</span>
          <span class="hero-tag">${h.tag}</span>
        </button>
      `;
    }).join('');

    this.heroGridEl.querySelectorAll('[data-hero]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.saveData.selectedHero = btn.dataset.hero;
        this.persistSave();
        this.loadLevelVisuals(this.selectedStageId, true);
        this.renderLobby();
      });
    });

    this.stagesGridEl.innerHTML = LEVELS.map((lvl) => {
      const unlocked = lvl.id <= (this.saveData.unlockedStage || 1);
      const active = this.selectedStageId === lvl.id;
      const stars = this.saveData.stars?.[lvl.id] || 0;
      const starStr = stars > 0 ? '⭐'.repeat(stars) : `🥚×${lvl.targetEggs}`;
      return `
        <button type="button" class="stage-btn ${active ? 'active' : ''} ${unlocked ? '' : 'locked'}" data-stage="${lvl.id}" ${unlocked ? '' : 'disabled'}>
          <span class="stage-num">${unlocked ? `Stage ${lvl.id}` : '🔒'}</span>
          <span class="stage-title">${lvl.name.split(' ')[0]}</span>
          <span class="stage-meta">${starStr}</span>
        </button>
      `;
    }).join('');

    this.stagesGridEl.querySelectorAll('[data-stage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedStageId = Number(btn.dataset.stage);
        this.loadLevelVisuals(this.selectedStageId, true);
        this.renderLobby();
      });
    });
  }

  openUpgradesModal() {
    this.renderUpgradesModal();
    this.modalUpgrades.classList.remove('hidden');
  }

  renderUpgradesModal() {
    this.upgradeCoinsEl.textContent = String(this.saveData.coins || 0);
    this.upgradesListEl.innerHTML = ABILITY_IDS.map((id) => {
      const def = ABILITIES[id];
      const lv = this.saveData.abilityLevels?.[id] || 1;
      const stats = computeAbilityStats(id, lv);
      const canBuy = Boolean(stats.upgradeCost) && this.saveData.coins >= stats.upgradeCost;
      return `
        <div class="up-card">
          <div class="up-left">
            <div class="up-ico" style="background:${def.glow}; border-color:${def.color}">${def.icon}</div>
            <div>
              <div class="up-title">${def.name} <span class="up-lv">Lv.${lv}/5</span></div>
              <div class="up-desc">${def.desc}</div>
              <div class="up-stats">Dur: ${stats.duration}s • CD: ${stats.cooldown}s • ⚡${stats.manaCost}</div>
            </div>
          </div>
          <button type="button" class="up-buy-btn ${canBuy ? '' : 'dim'}" data-up-ab="${id}" ${canBuy ? '' : 'disabled'}>
            ${stats.upgradeCost ? `🪙 ${stats.upgradeCost}` : 'MAX'}
          </button>
        </div>
      `;
    }).join('');

    this.upgradesListEl.querySelectorAll('[data-up-ab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = upgradeAbilityInSave(this.saveData, btn.dataset.upAb);
        if (res.ok) {
          soundFx.playCrystal();
          this.saveData = res.saveData;
          this.persistSave();
          this.renderUpgradesModal();
        }
      });
    });
  }

  updateAbilityCostBadges() {
    if (!this.session) return;
    ABILITY_IDS.forEach((id) => {
      const lv = this.session.abilityLevels?.[id] || 1;
      const stats = computeAbilityStats(id, lv);
      const costEl = document.getElementById(`abCost-${id}`);
      if (costEl) costEl.textContent = `⚡${stats.manaCost}`;
    });
  }

  finishStage(won) {
    const s = this.session;
    const bonusCoins = won
      ? (55 + this.levelCfg.id * 25 + (s.alertsTriggered === 0 ? 45 : 0))
      : Math.max(15, s.bankedEggs * 20);
    const totalCoins = bonusCoins + s.coinsEarned;
    this.saveData.coins = (this.saveData.coins || 0) + totalCoins;

    const stars = won ? computeStageStars(s.hp, s.maxHp, s.alertsTriggered, s.elapsedSec) : 0;
    if (won) {
      soundFx.playWin();
      this.saveData.stars[this.levelCfg.id] = Math.max(this.saveData.stars?.[this.levelCfg.id] || 0, stars);
      if (this.levelCfg.id >= (this.saveData.unlockedStage || 1) && this.levelCfg.id < LEVELS.length) {
        this.saveData.unlockedStage = this.levelCfg.id + 1;
      }
      this.resultTitleEl.textContent = '🏆 HEIST COMPLETE!';
      this.resultSubEl.textContent = `${this.levelCfg.name} cleared!`;
      this.btnResultNext.classList.toggle('hidden', this.levelCfg.id >= LEVELS.length);
    } else {
      soundFx.playLose();
      this.resultTitleEl.textContent = '🔥 DRAGON CAUGHT YOU!';
      this.resultSubEl.textContent = 'Upgrade Cloak / Freeze / Shield abilities & try again!';
      this.btnResultNext.classList.add('hidden');
    }
    this.persistSave();

    this.resultStarsEl.textContent = won ? '⭐'.repeat(stars) + '☆'.repeat(3 - stars) : '💥';
    this.resultStatsEl.innerHTML = `
      <div><span>🥚 Eggs Escaped</span><strong>${s.bankedEggs} / ${s.targetEggs}</strong></div>
      <div><span>🕵️ Guard Alerts</span><strong>${s.alertsTriggered === 0 ? '0 (Ghost Bonus!)' : s.alertsTriggered}</strong></div>
      <div><span>⏱️ Time</span><strong>${Math.round(s.elapsedSec)}s</strong></div>
      <div><span>🪙 Coins Earned</span><strong style="color:#fde047">+${totalCoins}</strong></div>
    `;
    this.modalResult.classList.remove('hidden');
  }

  getInputMoveVector() {
    let x = this.joyVec.x;
    let y = this.joyVec.y;
    if (this.keysDown.has('a') || this.keysDown.has('arrowleft')) x -= 1;
    if (this.keysDown.has('d') || this.keysDown.has('arrowright')) x += 1;
    if (this.keysDown.has('w') || this.keysDown.has('arrowup')) y -= 1;
    if (this.keysDown.has('s') || this.keysDown.has('arrowdown')) y += 1;

    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    // Rotate input by camera yaw so W/Up always moves "into" current camera screen!
    const cos = Math.cos(this.camYaw);
    const sin = Math.sin(this.camYaw);
    return {
      dx: x * cos + y * sin,
      dz: -x * sin + y * cos,
      mag: Math.min(1, len),
    };
  }

  stepGameplay(dt) {
    const s = this.session;
    const lvl = this.levelCfg;
    if (!s || s.status !== 'PLAYING') return;

    s.elapsedSec += dt;
    s.mana = Math.min(s.maxMana, s.mana + s.manaRegenRate * dt);
    if (s.globalAlertTimer > 0) s.globalAlertTimer = Math.max(0, s.globalAlertTimer - dt);

    for (const id of ABILITY_IDS) {
      if (s.cooldowns[id] > 0) s.cooldowns[id] = Math.max(0, s.cooldowns[id] - dt);
    }
    if ((s.strikeCooldown || 0) > 0) s.strikeCooldown = Math.max(0, s.strikeCooldown - dt);
    if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    if (this.slashAnimTimer > 0) this.slashAnimTimer = Math.max(0, this.slashAnimTimer - dt);

    const p = s.player;
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.cloakTimer > 0) p.cloakTimer = Math.max(0, p.cloakTimer - dt);
    if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);
    if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - dt);

    const mv = this.getInputMoveVector();
    const dashMult = p.dashTimer > 0 ? p.dashBoost : 1;
    const carryPenalty = p.carryingEggIdx !== null ? 0.90 : 1.0;
    const maxSpd = p.speed * dashMult * carryPenalty;

    const targetVx = mv.mag > 0.05 ? mv.dx * maxSpd : 0;
    const targetVz = mv.mag > 0.05 ? mv.dz * maxSpd : 0;
    const accel = mv.mag > 0.05 ? 16 : 14;
    this.velX += (targetVx - this.velX) * Math.min(1, dt * accel);
    this.velZ += (targetVz - this.velZ) * Math.min(1, dt * accel);

    const curSpeed = Math.hypot(this.velX, this.velZ);
    this.smoothSpeedRatio = Math.min(1.5, curSpeed / Math.max(p.speed, 0.1));

    if (curSpeed > 0.18) {
      const next = clampAndResolveObstacles(
        { x: p.x + this.velX * dt, z: p.z + this.velZ * dt },
        0.55,
        lvl.arenaRadius,
        lvl.pillars
      );
      p.x = next.x;
      p.z = next.z;

      const targetAngle = Math.atan2(this.velX, this.velZ);
      let diff = targetAngle - p.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.angle += diff * Math.min(1, dt * 13);

      this.runCycle += dt * (8.5 + curSpeed * 0.95);
      this.stepDustTimer -= dt;
      if (this.stepDustTimer <= 0) {
        this.stepDustTimer = p.dashTimer > 0 ? 0.07 : 0.19;
        this.spawnBurst(p.x, p.z, p.dashTimer > 0 ? 0x38bdf8 : 0xe2e8f0, p.dashTimer > 0 ? 3 : 2);
      }
    } else {
      this.smoothSpeedRatio = Math.max(0, this.smoothSpeedRatio - dt * 6);
    }

    p.inCover = isPointInCover(p.x, p.z, lvl.bushes);

    // Pick up Eggs
    if (p.carryingEggIdx === null) {
      for (const egg of s.eggs) {
        if ((egg.state === 'NEST' || egg.state === 'DROPPED') && isPointInCircle(p.x, p.z, egg.x, egg.z, 1.35)) {
          egg.state = 'CARRIED';
          p.carryingEggIdx = egg.id;
          soundFx.playEggGrab();
          this.spawnBurst(egg.x, egg.z, 0xfacc15, 18);
          this.showHudToast('🥚 Egg Stolen! Escape to Green Portal!');
          // Nearby guards hear nest alarm briefly
          for (const g of s.guards) {
            if (isPointInCircle(g.x, g.z, p.x, p.z, 9.5) && g.frozenTimer <= 0 && p.cloakTimer <= 0) {
              g.alertState = 'SUSPICIOUS';
              g.chaseTargetX = p.x;
              g.chaseTargetZ = p.z;
              g.searchTimer = 3.2;
            }
          }
          break;
        }
      }
    }

    // Bank Egg at Escape Portal
    if (p.carryingEggIdx !== null && isPointInCircle(p.x, p.z, lvl.portal.x, lvl.portal.z, 1.95)) {
      const egg = s.eggs[p.carryingEggIdx];
      if (egg) egg.state = 'BANKED';
      p.carryingEggIdx = null;
      s.bankedEggs += 1;
      soundFx.playPortalBank();
      this.spawnBurst(lvl.portal.x, lvl.portal.z, 0x34d399, 24);
      if (s.bankedEggs >= s.targetEggs) {
        s.status = 'WON';
        this.finishStage(true);
        return;
      }
      this.showHudToast(`🌀 Egg Saved! (${s.bankedEggs}/${s.targetEggs})`);
    }

    // Collect Coins
    for (const coin of s.coins) {
      if (!coin.collected && isPointInCircle(p.x, p.z, coin.x, coin.z, 1.15)) {
        coin.collected = true;
        s.coinsEarned += 15;
        soundFx.playCoin();
        this.spawnBurst(coin.x, coin.z, 0xfacc15, 8);
      }
    }

    // Collect Mana Crystals
    for (const cry of s.crystals) {
      if (cry.respawn > 0) {
        cry.respawn = Math.max(0, cry.respawn - dt);
      } else if (isPointInCircle(p.x, p.z, cry.x, cry.z, 1.2)) {
        cry.respawn = 12;
        s.mana = Math.min(s.maxMana, s.mana + 45);
        soundFx.playCrystal();
        this.spawnBurst(cry.x, cry.z, 0x38bdf8, 12);
        this.showHudToast('💎 +45 Energy!');
      }
    }

    // Magma Hazard Traps (Dash / Shield bypasses safely!)
    if (p.dashTimer <= 0) {
      for (const hz of lvl.hazards) {
        if (isPointInCircle(p.x, p.z, hz.x, hz.z, hz.r * 0.92)) {
          const hit = applyDamageToPlayer(s, 1);
          if (hit.damaged) {
            soundFx.playHit();
            this.spawnBurst(p.x, p.z, 0xef4444, 16);
            this.showHudToast('🔥 Lava Trap! Watch your step!');
            if (hit.gameOver) {
              this.finishStage(false);
              return;
            }
          }
        }
      }
    }

    // Update Dragon Guards AI
    let prevChasers = s.guards.filter((g) => g.alertState === 'CHASE').length;
    for (const g of s.guards) {
      const res = stepGuardAi(g, s, lvl, dt);
      if (res.event === 'BLOCKED') {
        soundFx.playShield();
        this.spawnBurst(g.x, g.z, 0xfacc15, 14);
        this.showHudToast('🛡️ Shield Blocked Dragon!');
      } else if (res.event === 'HIT') {
        const dmg = applyDamageToPlayer(s, 1);
        if (dmg.damaged) {
          this.shakeTimer = 0.30;
          soundFx.playHit();
          this.spawnBurst(p.x, p.z, 0xef4444, 18);
          this.showHudToast(p.carryingEggIdx === null ? '💥 Guard Hit You!' : '💥 Hit!');
          if (dmg.gameOver) {
            this.finishStage(false);
            return;
          }
        }
      }
    }
    const nowChasers = s.guards.filter((g) => g.alertState === 'CHASE').length;
    if (nowChasers > prevChasers) {
      soundFx.playAlert();
    }

    this.syncHudAndRadar(mv.mag);
  }

  syncHudAndRadar(moveMag) {
    const s = this.session;
    const p = s.player;

    this.hudEggsEl.textContent = p.carryingEggIdx !== null
      ? `🥚 ${s.bankedEggs}/${s.targetEggs} • CARRYING!`
      : `🥚 ${s.bankedEggs} / ${s.targetEggs}`;
    this.hudEggsEl.classList.toggle('carrying', p.carryingEggIdx !== null);

    this.hudHpEl.textContent = '❤️'.repeat(s.hp) + '🖤'.repeat(Math.max(0, s.maxHp - s.hp));
    this.hudCoinsEl.textContent = `🪙 ${(this.saveData.coins || 0) + s.coinsEarned}`;
    this.hudManaFillEl.style.width = `${Math.round((s.mana / s.maxMana) * 100)}%`;
    this.hudManaTextEl.textContent = `⚡ ${Math.round(s.mana)}`;

    const anyChasing = s.guards.some((g) => g.alertState === 'CHASE');
    if (p.cloakTimer > 0) {
      this.hudStealthEl.textContent = `👻 INVISIBLE ${p.cloakTimer.toFixed(1)}s`;
      this.hudStealthEl.className = 'stealth-badge cloak';
    } else if (anyChasing) {
      this.hudStealthEl.textContent = '⚠️ SPOTTED!';
      this.hudStealthEl.className = 'stealth-badge danger';
    } else if (p.inCover) {
      this.hudStealthEl.textContent = '🌿 HIDDEN';
      this.hudStealthEl.className = 'stealth-badge hidden-cover';
    } else {
      this.hudStealthEl.textContent = '🕵️ SNEAKING';
      this.hudStealthEl.className = 'stealth-badge';
    }

    // Ability button sweep & availability
    for (const id of ABILITY_IDS) {
      const btn = this.abilityBtnsWrap.querySelector(`[data-ab="${id}"]`);
      const cdEl = document.getElementById(`abCd-${id}`);
      const sweepEl = document.getElementById(`abSweep-${id}`);
      const lv = s.abilityLevels?.[id] || 1;
      const stats = computeAbilityStats(id, lv);
      const cd = s.cooldowns[id] || 0;
      const noMana = s.mana < stats.manaCost;

      btn?.classList.toggle('disabled', cd > 0.05 || noMana);
      btn?.classList.toggle('no-mana', noMana && cd <= 0.05);
      if (cd > 0.05) {
        cdEl.textContent = `${cd.toFixed(1)}s`;
        cdEl.classList.remove('hidden');
        const pct = Math.min(100, Math.round((cd / stats.cooldown) * 100));
        sweepEl.style.height = `${pct}%`;
      } else {
        cdEl.classList.add('hidden');
        sweepEl.style.height = '0%';
      }
    }

    if (this.btnStrike && this.strikeCdEl && this.strikeSweepEl) {
      const scd = s.strikeCooldown || 0;
      this.btnStrike.classList.toggle('disabled', scd > 0.05);
      if (scd > 0.05) {
        this.strikeCdEl.textContent = `${scd.toFixed(1)}s`;
        this.strikeCdEl.classList.remove('hidden');
        this.strikeSweepEl.style.height = `${Math.min(100, Math.round((scd / STRIKE_SPEC.cooldown) * 100))}%`;
      } else {
        this.strikeCdEl.classList.add('hidden');
        this.strikeSweepEl.style.height = '0%';
      }
    }

    // Render Circular Stealth Radar Mini-Map
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const r = w / 2;
    const scale = (r - 6) / this.levelCfg.arenaRadius;
    ctx.clearRect(0, 0, w, w);

    ctx.fillStyle = 'rgba(6, 14, 39, 0.88)';
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.fill();

    // Portal green marker
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(r + this.levelCfg.portal.x * scale, r + this.levelCfg.portal.z * scale, 5, 0, Math.PI * 2);
    ctx.fill();

    // Remaining Eggs gold dots
    for (const egg of s.eggs) {
      if (egg.state === 'NEST' || egg.state === 'DROPPED') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(r + egg.x * scale, r + egg.z * scale, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Guards
    for (const g of s.guards) {
      ctx.fillStyle = g.frozenTimer > 0 ? '#67e8f9' : g.alertState === 'CHASE' ? '#ef4444' : '#fb923c';
      ctx.beginPath();
      ctx.arc(r + g.x * scale, r + g.z * scale, g.kind === 'boss' ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player cyan dot
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(r + p.x * scale, r + p.z * scale, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    this.lastMoveMag = moveMag;
  }

  updateVisuals(dt) {
    this.elapsedAnim += dt;
    const t = this.elapsedAnim;
    const s = this.session;
    if (!s) return;

    // Portal & Ambient World Animations (Clouds, Torches, Magma Traps)
    if (this.portalVisual) {
      this.portalVisual.outerRing.rotation.z = t * 1.4;
      this.portalVisual.floorDisc.rotation.z = -t * 0.65;
      this.portalVisual.floatRing.position.y = 0.95 + Math.sin(t * 3.0) * 0.25;
      this.portalVisual.floatRing.rotation.z = -t * 2.1;
    }
    if (this.envVisual) {
      this.envVisual.torchMeshes?.forEach((c, idx) => {
        c.rotation.y = t * 2.0 + idx;
        c.position.y = 3.45 + Math.sin(t * 3.4 + idx) * 0.14;
      });
      this.envVisual.cloudMeshes?.forEach((cl) => {
        cl.angle += cl.speed * dt;
        cl.mesh.position.x = Math.cos(cl.angle) * cl.rad;
        cl.mesh.position.z = Math.sin(cl.angle) * cl.rad;
      });
      this.envVisual.hazardMeshes?.forEach((hz, idx) => {
        const glow = 0.85 + Math.sin(t * 4.5 + idx) * 0.35;
        hz.material.emissiveIntensity = glow;
      });
    }

    // Hero visual sync + GPU Locomotion Shader Stride!
    if (this.heroVisual && this.heroAuras) {
      const p = s.player;
      this.heroVisual.root.position.set(p.x, 0, p.z);
      this.heroVisual.root.rotation.y = p.angle;

      const moveAmt = this.screen === 'playing' ? Math.min(1.25, this.smoothSpeedRatio || 0) : 0;
      const isMoving = moveAmt > 0.08;
      if (this.sophiaMixer) {
        this.sophiaMixer.update(dt);
        this.heroVisual.rig.position.y = isMoving ? Math.abs(Math.sin(this.runCycle)) * 0.12 : 0;
        this.heroVisual.rig.rotation.x = moveAmt * 0.12;
      } else if (this.heroVisual.isModelHero) {
        if (this.heroVisual.locoUniforms) {
          this.heroVisual.locoUniforms.uRunPhase.value = this.runCycle;
          this.heroVisual.locoUniforms.uMoveAmt.value = moveAmt;
          this.heroVisual.locoUniforms.uTime.value = t;
        }
        this.heroVisual.rig.position.y = isMoving ? Math.abs(Math.sin(this.runCycle)) * 0.10 : 0;
        this.heroVisual.rig.rotation.z = isMoving ? Math.sin(this.runCycle) * 0.04 * moveAmt : 0;
      } else if (this.heroVisual.parts) {
        const stride = isMoving ? Math.sin(this.runCycle) * 0.62 * moveAmt : 0;
        const { legL, legR, armL, armR, scarf } = this.heroVisual.parts;
        legL.rotation.x = stride;
        legR.rotation.x = -stride;
        armL.rotation.x = -stride * 0.85;
        armR.rotation.x = stride * 0.85;
        scarf.rotation.y = Math.sin(t * 6) * 0.25;
      }

      // Objective Directional Compass Chevron around Hero's feet
      const objDir = this.screen === 'playing' ? getObjectiveDirection(s, this.levelCfg) : null;
      if (objDir) {
        this.heroAuras.compassGrp.visible = true;
        this.heroAuras.compassGrp.rotation.y = objDir.angle - p.angle;
        this.heroAuras.arrowTip.material.color.setHex(
          objDir.targetType === 'PORTAL' ? 0x34d399 : 0xfacc15
        );
      } else {
        this.heroAuras.compassGrp.visible = false;
      }

      // Sword / Energy Slash Arc VFX
      if (this.slashAnimTimer > 0) {
        this.heroAuras.slashWave.visible = true;
        const prog = 1 - this.slashAnimTimer / 0.28;
        this.heroAuras.slashWave.scale.setScalar(0.55 + prog * 0.85);
        this.heroAuras.slashWave.rotation.z = -Math.PI / 2 + prog * 1.4;
        this.heroAuras.slashMat.opacity = (1 - prog) * 0.9;
      } else {
        this.heroAuras.slashWave.visible = false;
      }

      // Opacity & Aura states
      const flashHide = p.invulnTimer > 0 && Math.floor(t * 16) % 2 === 0;
      const op = p.cloakTimer > 0 ? 0.30 : (flashHide ? 0.45 : (p.inCover ? 0.65 : 1.0));
      this.heroVisual.setOpacity(op);

      this.heroAuras.shieldDome.visible = p.shieldTimer > 0;
      if (p.shieldTimer > 0) this.heroAuras.shieldDome.rotation.y = t * 2.8;

      this.heroAuras.carryEgg.visible = p.carryingEggIdx !== null;
      if (p.carryingEggIdx !== null) this.heroAuras.carryEgg.rotation.y = t * 2.5;

      this.heroAuras.ringMat.color.setHex(
        p.cloakTimer > 0 ? 0xa855f7 : (p.inCover ? 0x34d399 : (p.carryingEggIdx !== null ? 0xfacc15 : 0x38bdf8))
      );
    }

    // Guards visual sync + GPU Stride Shader + Stun Stars Halo
    this.guardVisuals.forEach((vis, i) => {
      const g = s.guards[i];
      if (!g) return;
      vis.root.position.set(g.x, 0, g.z);
      vis.root.rotation.y = g.angle;

      const frozen = g.frozenTimer > 0;
      const stunned = (g.stunTimer || 0) > 0;
      vis.iceCube.visible = frozen;
      if (vis.stunRing) {
        vis.stunRing.visible = stunned && !frozen;
        if (stunned) vis.stunRing.rotation.y = t * 5.2;
      }
      vis.visionCone.visible = !frozen && !stunned;
      if (!frozen && !stunned) {
        if (vis.hasGlbModel) {
          if (vis.locoUniforms) {
            vis.locoUniforms.uRunPhase.value = t * (g.alertState === 'CHASE' ? 11 : 7) + i;
            vis.locoUniforms.uMoveAmt.value = g.alertState === 'CHASE' ? 1.05 : 0.72;
            vis.locoUniforms.uTime.value = t;
          }
          vis.bodyGrp.position.y = Math.abs(Math.sin(t * 7 + i)) * 0.05;
        } else {
          const flap = Math.sin(t * 7 + i) * 0.24;
          vis.wingL.rotation.z = 1.1 + flap;
          vis.wingR.rotation.z = -1.1 - flap;
          vis.tail.rotation.y = Math.sin(t * 5 + i) * 0.3;
        }

        vis.coneMat.color.setHex(
          g.alertState === 'CHASE' ? 0xef4444 : g.alertState === 'SUSPICIOUS' ? 0xfacc15 : 0xf97316
        );
        vis.coneMat.opacity = g.alertState === 'CHASE' ? 0.38 : 0.24;
      }
    });

    // Eggs, Crystals, Coins animations
    this.eggVisuals.forEach((m, i) => {
      const e = s.eggs[i];
      const show = e && (e.state === 'NEST' || e.state === 'DROPPED');
      m.visible = show;
      if (show) {
        m.position.set(e.x, Math.sin(t * 2.6 + i) * 0.14, e.z);
        m.rotation.y = t * 1.3;
      }
    });

    this.crystalVisuals.forEach((m, i) => {
      const c = s.crystals[i];
      m.visible = c && c.respawn <= 0;
      if (m.visible) {
        m.rotation.y = t * 2.2;
        m.position.y = 0.72 + Math.sin(t * 3 + i) * 0.14;
      }
    });

    this.coinVisuals.forEach((m, i) => {
      const c = s.coins[i];
      m.visible = c && !c.collected;
      if (m.visible) {
        m.rotation.y = t * 3.1;
        m.position.y = 0.56 + Math.sin(t * 3.4 + i) * 0.08;
      }
    });

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.three.worldRoot.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      const prog = 1 - pt.life / pt.maxLife;
      if (pt.isRing) {
        const sc = 1 + prog * pt.maxRadius;
        pt.mesh.scale.set(sc, sc, 1);
        pt.mesh.material.opacity = (1 - prog) * 0.85;
      } else {
        pt.vy -= 9.5 * dt;
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.y = Math.max(0.08, pt.mesh.position.y + pt.vy * dt);
        pt.mesh.position.z += pt.vz * dt;
        pt.mesh.material.opacity = 1 - prog;
      }
    }

    // Camera follow (+ shake) vs Hero Turntable Showcase in Lobby!
    const cam = this.three.camera;
    if (this.screen === 'playing') {
      const p = s.player;
      const shakeX = this.shakeTimer > 0 ? (Math.random() - 0.5) * 0.45 : 0;
      const shakeY = this.shakeTimer > 0 ? (Math.random() - 0.5) * 0.35 : 0;
      const desiredX = p.x + Math.sin(this.camYaw) * this.camDist + shakeX;
      const desiredZ = p.z + Math.cos(this.camYaw) * this.camDist;
      cam.position.x += (desiredX - cam.position.x) * Math.min(1, dt * 7.2);
      cam.position.y += (this.camHeight + shakeY - cam.position.y) * Math.min(1, dt * 7.2);
      cam.position.z += (desiredZ - cam.position.z) * Math.min(1, dt * 7.2);
      cam.lookAt(p.x, 0.9, p.z - 0.5);
    } else {
      // Frame the selected Hero & Escape Sedan cleanly in center sky-stage behind docked Lobby!
      const p = s.player;
      const angle = t * 0.45;
      cam.position.set(p.x + Math.sin(angle) * 4.9, 2.55, p.z + Math.cos(angle) * 4.9);
      cam.lookAt(p.x + 0.4, 1.05, p.z - 0.3);
      if (this.heroVisual?.isModelHero && this.heroVisual.locoUniforms) {
        this.heroVisual.locoUniforms.uTime.value = t;
        this.heroVisual.locoUniforms.uMoveAmt.value = 0;
      }
    }
  }

  animateLoop() {
    requestAnimationFrame(() => this.animateLoop());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (this.screen === 'playing' && !this.paused) {
      this.stepGameplay(dt);
    }
    this.updateVisuals(dt);
    this.three.renderer.render(this.three.scene, this.three.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__eggHeistApp = new EggHeistApp();
});
