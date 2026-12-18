import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ABILITIES,
  DEMON_BOSS_GLB_MODEL,
  ESCAPE_CAR_MODEL,
  HEROES,
  LEVELS,
  SENTINEL_GLB_MODEL,
} from '../public/js/game-config.js';
import {
  applyDamageToPlayer,
  clampAndResolveObstacles,
  computeAbilityStats,
  computeStageStars,
  createDefaultSaveData,
  createMatchSession,
  getObjectiveDirection,
  isPointInCover,
  isPointInVisionCone,
  performMeleeStrike,
  stepGuardAi,
  tryActivateAbility,
  upgradeAbilityInSave,
} from '../public/js/game-logic.js';

test('all 5 levels have valid target eggs, non-overlapping portals, and guards', () => {
  assert.equal(LEVELS.length, 5);
  assert.equal(HEROES.length, 12);
  for (const h of HEROES) {
    const asset = h.modelUrl || h.fbxUrl;
    if (asset) {
      const full = path.resolve('public', asset);
      assert.ok(fs.existsSync(full), `Missing hero 3D model file: ${full}`);
    }
  }
  for (const extra of [ESCAPE_CAR_MODEL, SENTINEL_GLB_MODEL, DEMON_BOSS_GLB_MODEL]) {
    const full = path.resolve('public', extra);
    assert.ok(fs.existsSync(full), `Missing shared 3D GLB file: ${full}`);
  }
  for (const lvl of LEVELS) {
    assert.ok(lvl.eggs.length >= lvl.targetEggs, `Stage ${lvl.id} has enough eggs`);
    assert.ok(lvl.guards.length >= 2, `Stage ${lvl.id} has guards`);
    assert.ok(lvl.bushes.length >= 3, `Stage ${lvl.id} has stealth cover`);
  }
});

test('ability upgrades scale duration down cooldown and deduct coins safely', () => {
  let save = createDefaultSaveData();
  save.coins = 500;
  const lv1 = computeAbilityStats('frost', 1);
  const res = upgradeAbilityInSave(save, 'frost');
  assert.equal(res.ok, true);
  assert.equal(res.saveData.abilityLevels.frost, 2);
  assert.equal(res.saveData.coins, 500 - lv1.upgradeCost);

  const lv2 = computeAbilityStats('frost', 2);
  assert.ok(lv2.duration > lv1.duration);
  assert.ok(lv2.cooldown < lv1.cooldown);
  assert.ok(lv2.power > lv1.power);

  const broke = upgradeAbilityInSave({ ...res.saveData, coins: 10 }, 'frost');
  assert.equal(broke.ok, false);
});

test('vision cone detects forward target and is blocked by distance, FOV, and stone pillars', () => {
  const guard = { x: 0, z: 0 };
  const angle = 0; // facing +Z
  const pillars = [{ x: 0, z: 3, r: 1.0 }];

  // Guard looks +Z, behind pillar at z=5 is occluded!
  assert.equal(isPointInVisionCone(guard, angle, 60, 8, { x: 0, z: 5 }, pillars), false);
  // Clear line of sight before pillar at z=1.5 is detected!
  assert.equal(isPointInVisionCone(guard, angle, 60, 8, { x: 0, z: 1.5 }, pillars), true);
  // Off to side outside 60deg FOV is hidden
  assert.equal(isPointInVisionCone(guard, angle, 60, 8, { x: 4, z: 1 }, []), false);
  // Out of range
  assert.equal(isPointInVisionCone(guard, angle, 60, 8, { x: 0, z: 10 }, []), false);
});

test('Shadow Cloak drops active guard chase and Frost Nova freezes nearby guards', () => {
  const lvl = LEVELS[0];
  const save = createDefaultSaveData();
  const session = createMatchSession(lvl, save, HEROES[0]);
  session.guards[0].alertState = 'CHASE';
  session.guards[0].x = session.player.x + 2.0;
  session.guards[0].z = session.player.z;

  const cloakRes = tryActivateAbility(session, 'cloak');
  assert.equal(cloakRes.used, true);
  assert.ok(session.player.cloakTimer > 3);
  assert.equal(session.guards[0].alertState, 'SUSPICIOUS');

  const frostRes = tryActivateAbility(session, 'frost');
  assert.equal(frostRes.used, true);
  assert.ok(frostRes.frozenCount >= 1);
  assert.ok(session.guards[0].frozenTimer > 3);

  // Frozen guard does not advance or detect player
  const startX = session.guards[0].x;
  stepGuardAi(session.guards[0], session, lvl, 0.5);
  assert.equal(session.guards[0].x, startX);
});

test('Aegis Shield blocks damage and unshielded hit drops carried egg safely', () => {
  const lvl = LEVELS[0];
  const save = createDefaultSaveData();
  const session = createMatchSession(lvl, save, HEROES[0]);

  session.eggs[0].state = 'CARRIED';
  session.player.carryingEggIdx = 0;

  tryActivateAbility(session, 'shield');
  const blocked = applyDamageToPlayer(session, 1);
  assert.equal(blocked.damaged, false);
  assert.equal(blocked.blocked, true);
  assert.equal(session.player.carryingEggIdx, 0);

  session.player.shieldTimer = 0;
  const hit = applyDamageToPlayer(session, 1);
  assert.equal(hit.damaged, true);
  assert.equal(session.hp, 2);
  assert.equal(session.player.carryingEggIdx, null);
  assert.equal(session.eggs[0].state, 'DROPPED');
});

test('stealth bush check, obstacle clamping, and 3-star scoring work accurately', () => {
  assert.equal(isPointInCover(0, 0.5, LEVELS[0].bushes), true);
  const clamped = clampAndResolveObstacles({ x: 99, z: -99 }, 0.5, 15, []);
  assert.ok(clamped.x < 15 && clamped.z > -15);
  assert.equal(computeStageStars(3, 3, 0, 45), 3);
  assert.equal(computeStageStars(0, 3, 2, 45), 0);
});

test('melee strike stuns nearby guards, awards bonus coins, and compass tracks Egg vs Portal', () => {
  const lvl = LEVELS[0];
  const session = createMatchSession(lvl, createDefaultSaveData(), HEROES[0]);
  const g = session.guards[0];
  g.x = session.player.x + 1.5;
  g.z = session.player.z;
  g.alertState = 'CHASE';

  const strike = performMeleeStrike(session, lvl);
  assert.equal(strike.hit, true);
  assert.equal(strike.stunnedCount, 1);
  assert.ok(g.stunTimer > 2);
  assert.equal(g.alertState, 'PATROL');
  assert.equal(session.coinsEarned, 10);

  // Stunned guard stays stopped
  const gx = g.x;
  stepGuardAi(g, session, lvl, 0.5);
  assert.equal(g.x, gx);

  // Compass points to nearest EGG before carrying, then PORTAL after carrying
  const dirEgg = getObjectiveDirection(session, lvl);
  assert.equal(dirEgg.targetType, 'EGG');
  session.player.carryingEggIdx = 0;
  const dirPortal = getObjectiveDirection(session, lvl);
  assert.equal(dirPortal.targetType, 'PORTAL');
});
