import { ABILITIES, ABILITY_IDS, STRIKE_SPEC } from './game-config.js';

export function createDefaultSaveData() {
  return {
    coins: 120,
    selectedHero: 'mask_blue',
    unlockedStage: 1,
    stars: {},
    abilityLevels: {
      cloak: 1,
      dash: 1,
      frost: 1,
      shield: 1,
    },
  };
}

export function computeAbilityStats(abilityId, level = 1) {
  const def = ABILITIES[abilityId];
  if (!def) throw new Error(`Unknown ability: ${abilityId}`);
  const lv = Math.max(1, Math.min(5, Math.floor(level)));
  const bonusLv = lv - 1;
  return {
    id: def.id,
    level: lv,
    maxLevel: 5,
    manaCost: Math.max(10, def.manaCost - bonusLv * 2),
    duration: Number((def.baseDuration + def.durationStep * bonusLv).toFixed(2)),
    cooldown: Number(Math.max(2.2, def.baseCooldown - def.cooldownStep * bonusLv).toFixed(2)),
    power: Number((def.basePower + def.powerStep * bonusLv).toFixed(2)),
    upgradeCost: lv >= 5 ? null : 70 + bonusLv * 65,
  };
}

export function upgradeAbilityInSave(saveData, abilityId) {
  const curLv = saveData.abilityLevels?.[abilityId] || 1;
  const stats = computeAbilityStats(abilityId, curLv);
  if (!stats.upgradeCost || saveData.coins < stats.upgradeCost) {
    return { ok: false, reason: stats.upgradeCost ? 'Not enough coins' : 'Max level', saveData };
  }
  const next = {
    ...saveData,
    coins: saveData.coins - stats.upgradeCost,
    abilityLevels: {
      ...saveData.abilityLevels,
      [abilityId]: curLv + 1,
    },
  };
  return { ok: true, saveData: next };
}

export function isPointInCircle(px, pz, cx, cz, r) {
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz <= r * r;
}

export function isPointInCover(px, pz, bushes = []) {
  return bushes.some((b) => isPointInCircle(px, pz, b.x, b.z, b.r * 0.92));
}

function segmentIntersectsCircle(x1, z1, x2, z2, cx, cz, r) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return false;
  let t = ((cx - x1) * dx + (cz - z1) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const nearX = x1 + t * dx;
  const nearZ = z1 + t * dz;
  const ox = nearX - cx;
  const oz = nearZ - cz;
  return ox * ox + oz * oz <= r * r;
}

export function isPointInVisionCone(
  guardPos,
  guardAngleRad,
  fovDeg,
  range,
  targetPos,
  pillars = []
) {
  const dx = targetPos.x - guardPos.x;
  const dz = targetPos.z - guardPos.z;
  const distSq = dx * dx + dz * dz;
  if (distSq > range * range) return false;
  if (distSq < 1e-4) return true;

  const dist = Math.sqrt(distSq);
  const fx = Math.sin(guardAngleRad);
  const fz = Math.cos(guardAngleRad);
  const dot = (dx * fx + dz * fz) / dist;
  const halfCos = Math.cos(((fovDeg * Math.PI) / 180) * 0.5);
  if (dot < halfCos) return false;

  for (const p of pillars) {
    if (segmentIntersectsCircle(guardPos.x, guardPos.z, targetPos.x, targetPos.z, p.x, p.z, p.r * 0.85)) {
      return false;
    }
  }
  return true;
}

export function clampAndResolveObstacles(pos, radius, arenaRadius, pillars = []) {
  let x = pos.x;
  let z = pos.z;

  for (const p of pillars) {
    const dx = x - p.x;
    const dz = z - p.z;
    const minDist = radius + p.r;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDist * minDist) {
      const d = Math.max(Math.sqrt(dSq), 0.001);
      const push = minDist - d;
      x += (dx / d) * push;
      z += (dz / d) * push;
    }
  }

  const limit = arenaRadius - radius - 0.35;
  x = Math.max(-limit, Math.min(limit, x));
  z = Math.max(-limit, Math.min(limit, z));
  return { x, z };
}

export function createMatchSession(level, saveData, heroDef) {
  const baseHp = 3 + (heroDef?.extraHp || 0);
  const cooldowns = {};
  for (const id of ABILITY_IDS) cooldowns[id] = 0;

  return {
    levelId: level.id,
    status: 'PLAYING', // 'PLAYING' | 'WON' | 'LOST'
    elapsedSec: 0,
    hp: baseHp,
    maxHp: baseHp,
    mana: 100,
    maxMana: 100,
    manaRegenRate: heroDef?.id === 'sophia' ? 14.5 : 11.5,
    player: {
      x: level.playerStart.x,
      z: level.playerStart.z,
      angle: Math.PI, // facing up (-Z)
      speed: 6.4 * (heroDef?.speedBonus || 1),
      carryingEggIdx: null,
      inCover: false,
      invulnTimer: 0,
      cloakTimer: 0,
      dashTimer: 0,
      dashBoost: 1,
      shieldTimer: 0,
    },
    cooldowns,
    strikeCooldown: 0,
    abilityLevels: { ...(saveData?.abilityLevels || { cloak: 1, dash: 1, frost: 1, shield: 1 }) },
    eggs: level.eggs.map((e, idx) => ({
      id: idx,
      homeX: e.x,
      homeZ: e.z,
      x: e.x,
      z: e.z,
      state: 'NEST', // 'NEST' | 'CARRIED' | 'DROPPED' | 'BANKED'
    })),
    crystals: level.crystals.map((c, idx) => ({ id: idx, x: c.x, z: c.z, respawn: 0 })),
    coins: level.coins.map((c, idx) => ({ id: idx, x: c.x, z: c.z, collected: false })),
    bankedEggs: 0,
    targetEggs: level.targetEggs,
    coinsEarned: 0,
    alertsTriggered: 0,
    globalAlertTimer: 0,
    guards: level.guards.map((g, idx) => {
      const start = g.waypoints[0];
      const next = g.waypoints[1] || start;
      const angle = Math.atan2(next.x - start.x, next.z - start.z);
      return {
        id: idx,
        kind: g.kind,
        useSentinelGlb: Boolean(g.useSentinelGlb),
        useDemonBoss: Boolean(g.useDemonBoss),
        x: start.x,
        z: start.z,
        angle,
        baseSpeed: g.speed,
        visionRange: g.visionRange,
        visionFovDeg: g.visionFovDeg,
        waypoints: g.waypoints,
        wpIdx: 1 % g.waypoints.length,
        frozenTimer: 0,
        stunTimer: 0,
        alertState: 'PATROL', // 'PATROL' | 'SUSPICIOUS' | 'CHASE'
        alertMeter: 0,
        chaseTargetX: start.x,
        chaseTargetZ: start.z,
        searchTimer: 0,
        attackCooldown: 0,
      };
    }),
  };
}

export function tryActivateAbility(session, abilityId) {
  if (!session || session.status !== 'PLAYING') {
    return { used: false, reason: 'Inactive match' };
  }
  const lv = session.abilityLevels?.[abilityId] || 1;
  const stats = computeAbilityStats(abilityId, lv);

  if ((session.cooldowns[abilityId] || 0) > 0.05) {
    return { used: false, reason: 'Recharging' };
  }
  if (session.mana < stats.manaCost) {
    return { used: false, reason: 'Low Energy' };
  }

  session.mana = Math.max(0, session.mana - stats.manaCost);
  session.cooldowns[abilityId] = stats.cooldown;

  const p = session.player;
  if (abilityId === 'cloak') {
    p.cloakTimer = stats.duration;
    // Drop immediate visual chase lock if active
    for (const g of session.guards) {
      if (g.alertState === 'CHASE') {
        g.alertState = 'SUSPICIOUS';
        g.searchTimer = 2.0;
      }
    }
    return { used: true, abilityId, duration: stats.duration };
  }

  if (abilityId === 'dash') {
    p.dashTimer = stats.duration;
    p.dashBoost = stats.power;
    p.invulnTimer = Math.max(p.invulnTimer, stats.duration);
    return { used: true, abilityId, duration: stats.duration };
  }

  if (abilityId === 'frost') {
    let frozenCount = 0;
    for (const g of session.guards) {
      if (isPointInCircle(g.x, g.z, p.x, p.z, stats.power)) {
        g.frozenTimer = Math.max(g.frozenTimer, stats.duration);
        g.alertState = 'PATROL';
        g.alertMeter = 0;
        frozenCount += 1;
      }
    }
    return { used: true, abilityId, radius: stats.power, frozenCount };
  }

  if (abilityId === 'shield') {
    p.shieldTimer = stats.duration;
    // Knock back very close pursuing monsters slightly
    for (const g of session.guards) {
      if (isPointInCircle(g.x, g.z, p.x, p.z, 3.8)) {
        const dx = g.x - p.x;
        const dz = g.z - p.z;
        const d = Math.max(Math.hypot(dx, dz), 0.1);
        g.x += (dx / d) * 2.2;
        g.z += (dz / d) * 2.2;
      }
    }
    return { used: true, abilityId, duration: stats.duration };
  }

  return { used: false, reason: 'Unknown ability' };
}

export function performMeleeStrike(session, level) {
  if (!session || session.status !== 'PLAYING') {
    return { hit: false, stunnedCount: 0, reason: 'Inactive' };
  }
  if ((session.strikeCooldown || 0) > 0.05) {
    return { hit: false, stunnedCount: 0, reason: 'Recovering' };
  }

  session.strikeCooldown = STRIKE_SPEC.cooldown;
  const p = session.player;
  let stunnedCount = 0;

  for (const g of session.guards) {
    if (isPointInCircle(g.x, g.z, p.x, p.z, STRIKE_SPEC.range)) {
      const dx = g.x - p.x;
      const dz = g.z - p.z;
      const d = Math.max(Math.hypot(dx, dz), 0.05);
      const pushDist = g.kind === 'boss' ? STRIKE_SPEC.knockback * 0.55 : STRIKE_SPEC.knockback;
      const pushed = clampAndResolveObstacles(
        { x: g.x + (dx / d) * pushDist, z: g.z + (dz / d) * pushDist },
        g.kind === 'boss' ? 1.0 : 0.65,
        level.arenaRadius,
        level.pillars
      );
      g.x = pushed.x;
      g.z = pushed.z;
      g.stunTimer = Math.max(g.stunTimer || 0, g.kind === 'boss' ? STRIKE_SPEC.stunDuration * 0.6 : STRIKE_SPEC.stunDuration);
      g.alertState = 'PATROL';
      g.alertMeter = 0;
      stunnedCount += 1;
    }
  }

  if (stunnedCount > 0) {
    session.coinsEarned += stunnedCount * 10;
  }
  return { hit: stunnedCount > 0, stunnedCount, coinsBonus: stunnedCount * 10 };
}

export function getObjectiveDirection(session, level) {
  if (!session || !level) return null;
  const p = session.player;
  if (p.carryingEggIdx !== null) {
    return {
      targetType: 'PORTAL',
      angle: Math.atan2(level.portal.x - p.x, level.portal.z - p.z),
      dist: Math.hypot(level.portal.x - p.x, level.portal.z - p.z),
    };
  }
  let best = null;
  let bestD = Infinity;
  for (const egg of session.eggs) {
    if (egg.state === 'NEST' || egg.state === 'DROPPED') {
      const d = Math.hypot(egg.x - p.x, egg.z - p.z);
      if (d < bestD) {
        bestD = d;
        best = egg;
      }
    }
  }
  if (!best) return null;
  return {
    targetType: 'EGG',
    angle: Math.atan2(best.x - p.x, best.z - p.z),
    dist: bestD,
  };
}

export function stepGuardAi(guard, session, level, dt) {
  if (guard.attackCooldown > 0) guard.attackCooldown = Math.max(0, guard.attackCooldown - dt);

  if (guard.frozenTimer > 0) {
    guard.frozenTimer = Math.max(0, guard.frozenTimer - dt);
    return { event: null };
  }
  if ((guard.stunTimer || 0) > 0) {
    guard.stunTimer = Math.max(0, guard.stunTimer - dt);
    return { event: null };
  }

  const p = session.player;
  const visible = p.cloakTimer <= 0 &&
    !p.inCover &&
    isPointInVisionCone(
      guard,
      guard.angle,
      guard.visionFovDeg,
      guard.visionRange,
      p,
      level.pillars
    );

  // Very close proximity sense even in bush if hero runs without cloak
  const nearSense = p.cloakTimer <= 0 && isPointInCircle(guard.x, guard.z, p.x, p.z, p.inCover ? 1.35 : 2.25);

  if (visible || nearSense) {
    guard.alertMeter = Math.min(1, guard.alertMeter + dt * (visible ? 3.2 : 2.4));
    guard.chaseTargetX = p.x;
    guard.chaseTargetZ = p.z;
    guard.searchTimer = 4.2;
    if (guard.alertMeter >= 0.45 && guard.alertState !== 'CHASE') {
      guard.alertState = 'CHASE';
      session.alertsTriggered += 1;
      session.globalAlertTimer = Math.max(session.globalAlertTimer, 5.0);
    }
  } else {
    guard.alertMeter = Math.max(0, guard.alertMeter - dt * 0.55);
    if (guard.alertState === 'CHASE') {
      guard.searchTimer -= dt;
      if (guard.searchTimer <= 0) {
        guard.alertState = 'PATROL';
      }
    } else if (guard.alertState === 'SUSPICIOUS') {
      guard.searchTimer -= dt;
      if (guard.searchTimer <= 0) {
        guard.alertState = 'PATROL';
      }
    }
  }

  // If alarm blaring globally after egg snatch, boss/guards lean closer
  let destX = guard.chaseTargetX;
  let destZ = guard.chaseTargetZ;
  let moveSpeed = guard.baseSpeed;

  if (guard.alertState === 'CHASE') {
    moveSpeed = guard.baseSpeed * (guard.kind === 'boss' ? 1.32 : 1.28);
  } else if (guard.alertState === 'SUSPICIOUS') {
    moveSpeed = guard.baseSpeed * 0.85;
  } else {
    const wp = guard.waypoints[guard.wpIdx];
    destX = wp.x;
    destZ = wp.z;
    if (isPointInCircle(guard.x, guard.z, wp.x, wp.z, 0.55)) {
      guard.wpIdx = (guard.wpIdx + 1) % guard.waypoints.length;
      const nextWp = guard.waypoints[guard.wpIdx];
      destX = nextWp.x;
      destZ = nextWp.z;
    }
  }

  const dx = destX - guard.x;
  const dz = destZ - guard.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 0.08) {
    const targetAngle = Math.atan2(dx, dz);
    let diff = targetAngle - guard.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    guard.angle += diff * Math.min(1, dt * 8.5);

    const step = Math.min(dist, moveSpeed * dt);
    const next = clampAndResolveObstacles(
      { x: guard.x + (dx / dist) * step, z: guard.z + (dz / dist) * step },
      guard.kind === 'boss' ? 1.0 : 0.65,
      level.arenaRadius,
      level.pillars
    );
    guard.x = next.x;
    guard.z = next.z;
  }

  // Attack / catch check
  const catchDist = guard.kind === 'boss' ? 1.55 : 1.18;
  if (guard.attackCooldown <= 0 && p.cloakTimer <= 0 && isPointInCircle(guard.x, guard.z, p.x, p.z, catchDist)) {
    if (p.shieldTimer > 0) {
      guard.attackCooldown = 1.1;
      const px = p.x - guard.x;
      const pz = p.z - guard.z;
      const pd = Math.max(Math.hypot(px, pz), 0.05);
      guard.x -= (px / pd) * 2.1;
      guard.z -= (pz / pd) * 2.1;
      return { event: 'BLOCKED' };
    }
    if (p.invulnTimer <= 0) {
      guard.attackCooldown = 1.5;
      return { event: 'HIT' };
    }
  }

  return { event: null };
}

export function applyDamageToPlayer(session, damage = 1) {
  const p = session.player;
  if (p.shieldTimer > 0 || p.invulnTimer > 0 || session.status !== 'PLAYING') {
    return { damaged: false, blocked: p.shieldTimer > 0 };
  }

  session.hp = Math.max(0, session.hp - damage);
  p.invulnTimer = 1.8;

  // Drop carried egg on spot if hit!
  if (p.carryingEggIdx !== null) {
    const egg = session.eggs[p.carryingEggIdx];
    if (egg) {
      egg.state = 'DROPPED';
      egg.x = p.x;
      egg.z = p.z;
    }
    p.carryingEggIdx = null;
  }

  if (session.hp <= 0) {
    session.status = 'LOST';
  }
  return { damaged: true, gameOver: session.status === 'LOST' };
}

export function computeStageStars(hp, maxHp, alertsTriggered, elapsedSec) {
  if (hp <= 0) return 0;
  let stars = 1;
  if (hp >= maxHp || alertsTriggered <= 2) stars += 1;
  if (alertsTriggered === 0 || (hp === maxHp && elapsedSec < 75)) stars += 1;
  return Math.min(3, stars);
}
