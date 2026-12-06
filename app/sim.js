// Ballistics simulation core — ported from the implementation spec (behavior only).
// Formulas: hn (RR/CF), gn (penetration chance), ricochet ramp, Box-Muller random pen,
// the Mn hit-resolution pipeline, the c() body-damage walk, Fn HP application.

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const clamp01 = (x) => clamp(x, 0, 1);
export const lerp = (a, b, t) => a + (b - a) * t;

export const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vLen = (a) => Math.hypot(a[0], a[1], a[2]);
export const vNorm = (a) => { const l = vLen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const vDist = (a, b) => vLen(vSub(a, b));
export function randomUnit(rand) {
  const t = rand() * 2 - 1, a = rand() * 2 * Math.PI, r = Math.sqrt(Math.max(0, 1 - t * t));
  return [r * Math.cos(a), r * Math.sin(a), t];
}
export function angleBetweenDeg(a, b) {
  return Math.acos(clamp(vDot(vNorm(a), vNorm(b)), -1, 1)) * 180 / Math.PI;
}

// ---- built-in ballistics defaults (SPEC App. A) ----
// Used when data/ballistics.json fails to load, so boot never bricks on a null
// ballistics object (R-02). Values are verbatim from SPEC Appendix A.
export const DEFAULT_BALLISTICS = {
  degradation: 0.5,
  bluntSoftMod: 0.6,
  classRes: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  materials: {
    Aluminium: 0.45, Aramid: 0.1875, ArmoredSteel: 0.525, Ceramic: 0.6,
    Combined: 0.375, Glass: 0.6, Titan: 0.4125, UHMWPE: 0.3375,
  },
  health: {
    Chest: { max: 85, overRecv: 0.7 }, Head: { max: 35, overRecv: 0.7 },
    LeftArm: { max: 60, overRecv: 0.7 }, LeftLeg: { max: 65, overRecv: 0.7 },
    RightArm: { max: 60, overRecv: 0.7 }, RightLeg: { max: 65, overRecv: 0.7 },
    Stomach: { max: 70, overRecv: 0.7 },
  },
  overdamage: {
    Chest: 1, Head: 1, LeftArm: 0.7, LeftLeg: 1, RightArm: 0.7, RightLeg: 1, Stomach: 1.5,
  },
};
// Resolve a possibly-null ballistics object to the built-in defaults.
export const balOrDefault = (bal) => bal || DEFAULT_BALLISTICS;

// ---- drag table (Mach -> Cd), 79 [Mach, Cd] pairs (bundle gr()) ----
// Mach column is NOT uniformly spaced: it skips 0.65 and steps 0.10 above 2.50,
// so interpolation must be on the Mach axis (R-04), not on the table index.
export const DRAG_TABLE = [
  [0, 0.2629], [0.05, 0.2558], [0.10, 0.2487], [0.15, 0.2413], [0.20, 0.2344],
  [0.25, 0.2278], [0.30, 0.2214], [0.35, 0.2155], [0.40, 0.2104], [0.45, 0.2061],
  [0.50, 0.2032], [0.55, 0.2020], [0.60, 0.2034], [0.70, 0.2165], [0.725, 0.2230],
  [0.75, 0.2313], [0.775, 0.2417], [0.80, 0.2546], [0.825, 0.2706], [0.85, 0.2901],
  [0.875, 0.3136], [0.90, 0.3415], [0.925, 0.3734], [0.95, 0.4084], [0.975, 0.4448],
  [1.00, 0.4805], [1.025, 0.5136], [1.05, 0.5427], [1.075, 0.5677], [1.10, 0.5883],
  [1.125, 0.6053], [1.15, 0.6191], [1.20, 0.6393], [1.25, 0.6518], [1.30, 0.6589],
  [1.35, 0.6621], [1.40, 0.6625], [1.45, 0.6607], [1.50, 0.6573], [1.55, 0.6528],
  [1.60, 0.6474], [1.65, 0.6413], [1.70, 0.6347], [1.75, 0.6280], [1.80, 0.6210],
  [1.85, 0.6141], [1.90, 0.6072], [1.95, 0.6003], [2.00, 0.5934], [2.05, 0.5867],
  [2.10, 0.5804], [2.15, 0.5743], [2.20, 0.5685], [2.25, 0.5630], [2.30, 0.5577],
  [2.35, 0.5527], [2.40, 0.5481], [2.45, 0.5438], [2.50, 0.5397], [2.60, 0.5325],
  [2.70, 0.5264], [2.80, 0.5211], [2.90, 0.5168], [3.00, 0.5133], [3.10, 0.5105],
  [3.20, 0.5084], [3.30, 0.5067], [3.40, 0.5054], [3.50, 0.5040], [3.60, 0.5030],
  [3.70, 0.5022], [3.80, 0.5016], [3.90, 0.5010], [4.00, 0.5006], [4.20, 0.4998],
  [4.40, 0.4995], [4.60, 0.4992], [4.80, 0.4990], [5.00, 0.4988],
];
export function dragCoefficient(speed) {
  const t = Math.floor(speed / 343 / 0.05);
  if (t <= 0) return 0;
  if (t > DRAG_TABLE.length - 1) return DRAG_TABLE[DRAG_TABLE.length - 1][1];
  const n = DRAG_TABLE[t - 1][0] * 343, r = DRAG_TABLE[t][0] * 343, i = DRAG_TABLE[t - 1][1];
  return (DRAG_TABLE[t][1] - i) / (r - n) * (speed - n) + i;
}

// ---- hn / gn / ricochet / random pen ----
export function hn(bal, dur, maxDur, armorClass, pen) {
  bal = balOrDefault(bal);
  const a = maxDur > 0 ? (dur / maxDur) * 100 : 0;
  const o = bal.classRes[armorClass] ?? 0;
  const RR = (121 - 5000 / (45 + 2 * a)) * o * 0.01;
  const CF = clamp(pen / (RR + 12), 0.6, 1);
  return { RR, classRes: o, CF };
}

// gn: penetration chance of one layer, 0-100 (NOT a block chance).
export function gn(RR, pen) {
  if (RR >= pen + 15) return 0;
  if (RR >= pen) return 0.4 * (RR - pen - 15) * (RR - pen - 15);
  if (RR <= pen - 15) return 100;
  return 100 + pen / (0.9 * RR - pen);
}

// Ammo-picker per-class column: gn at full durability (bundle's go()).
export function classPenChance(bal, cls, pen) {
  return Math.round(gn(hn(bal, 100, 100, cls, pen).RR, pen));
}

export function ricochetChance(params, angleDeg) {
  const { x, y, z } = params || { x: 0, y: 0, z: 0 };
  if (!(x > 0) || !(angleDeg > z)) return 0;
  // Bundle _n(): lerp(x, y, (90 - angle) / (90 - z)) — grazing (angle -> 90)
  // is the HIGHEST chance, not the lowest (R-05). Unclamped: angle > 90 can exceed 1.
  return lerp(x, y, (90 - angleDeg) / (90 - z));
}

export function rollPen(ammoProps, randomPen, rand) {
  const pen = ammoProps.PenetrationPower ?? 0;
  const dev = ammoProps.PenetrationPowerDiviation ?? 0;
  if (!randomPen || !(dev > 0)) return pen;
  const u1 = Math.max(rand(), 1e-9), u2 = rand();
  return pen + dev * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// ---- bullet ----
export function makeBullet(ammoProps, pen) {
  return {
    damage: ammoProps.Damage ?? 0,
    pen,
    speed: ammoProps.InitialSpeed ?? 0,
    initialSpeed: ammoProps.InitialSpeed ?? 0,
    penChance: ammoProps.PenetrationChanceObstacle ?? 0,
    ricochetChance: ammoProps.RicochetChance ?? 0,
    fragChance: ammoProps.FragmentationChance ?? 0,
    deviationChance: 1,
    minFrag: ammoProps.MinFragmentsCount ?? 0,
    maxFrag: ammoProps.MaxFragmentsCount ?? 0,
    armorDamage: (ammoProps.ArmorDamage ?? 0) / 100,
    pdm: ammoProps.PenetrationDamageMod ?? 0,
    blockedBy: null, deflectedBy: null, parent: null, hit: null, ricoCount: 0,
  };
}

export function childBullet(parent, overrides) {
  const c = { ...parent, blockedBy: null, deflectedBy: null, hit: null, parent, ...overrides };
  return c;
}

// ---- trajectory integrator (§1.5) ----
const DT = 0.01;
const GRAV = [0, -9.81, 0];

export class Trajectory {
  constructor(origin, vel, ammoProps) {
    this.ammo = ammoProps;
    const massG = ammoProps.BulletMassGram ?? 1;
    const diaMm = ammoProps.BulletDiameterMilimeters ?? 1;
    this.massKg = massG / 1000;
    this.massKgX2 = this.massKg * 2;
    const diaM = diaMm / 1000;
    let bc;
    if (ammoProps.BulletMassGram != null && ammoProps.BulletDiameterMilimeters != null) {
      bc = ammoProps.BallisticCoeficient ?? 1;
    } else {
      bc = Infinity;
    }
    this.bulletBC = this.massKg * 0.0014223 / (diaM * diaM * bc);
    this.slowdown = 1.2 * diaM * diaM * Math.PI / 4;
    this.lifetime = ammoProps.AmmoLifeTimeSec ?? 2;
    this.samples = [{ time: 0, pos: [...origin], vel: [...vel] }];
  }
  step() {
    const last = this.samples[this.samples.length - 1];
    const speed = vLen(last.vel);
    // Bundle yr(): accel uses Cd * bulletBC (R-03) — drag without the
    // ballistic-coefficient factor was 1/bulletBC too strong.
    const Cd = dragCoefficient(speed) * this.bulletBC;
    const accelFactor = speed > 0 ? this.slowdown * (-Cd) * speed * speed / this.massKgX2 / speed : 0;
    const accel = vAdd(GRAV, vScale(last.vel, accelFactor));
    const newPos = vAdd(vAdd(last.pos, vScale(last.vel, DT)), vScale(accel, 0.00005));
    const newVel = vAdd(last.vel, vScale(accel, DT));
    this.samples.push({ time: last.time + DT, pos: newPos, vel: newVel });
    return this.samples[this.samples.length - 1];
  }
  ensure(t) {
    while (this.samples[this.samples.length - 1].time < t && this.samples.length <= 1300) this.step();
  }
  sample(t) {
    if (t <= 0) return this.samples[0];
    if (t <= 13) {
      this.ensure(t);
      const idx = Math.min(Math.floor(t / DT), this.samples.length - 1);
      const s0 = this.samples[idx];
      const s1 = this.samples[Math.min(idx + 1, this.samples.length - 1)];
      const f = (t - s0.time) / Math.max(1e-9, s1.time - s0.time);
      return {
        pos: vAdd(s0.pos, vScale(vSub(s1.pos, s0.pos), clamp01(f))),
        vel: vAdd(s0.vel, vScale(vSub(s1.vel, s0.vel), clamp01(f))),
      };
    }
    const s = this.samples[1299] || this.samples[this.samples.length - 1];
    const i = t - 13;
    return {
      pos: vAdd(vAdd(s.pos, vScale(s.vel, i)), vScale(GRAV, 0.5 * i * i)),
      vel: vAdd(s.vel, vScale(GRAV, i)),
    };
  }
}

// ---- AVOID test (kn) ----
export function isAvoid(bullet, hit) {
  let cur = bullet.parent;
  while (cur) {
    const h = cur.hit;
    if (h && h.isForward) {
      const bothPlate = hit.plateName && h.plateName;
      const neitherPlate = !hit.plateName && !h.plateName;
      if (bothPlate && h.collider.bodyPart === hit.collider.bodyPart
        && h.collider.armorPlateType === hit.collider.armorPlateType) return true;
      if (neitherPlate && h.collider.bodyPart === hit.collider.bodyPart) return true;
    }
    cur = cur.parent;
  }
  return false;
}

// ---- jn: first matching layer's CF onto a child bullet ----
export function applyFirstLayerCF(bal, child, layers, hit) {
  for (const layer of layers) {
    const matches = hit.plateName
      ? layer.plateColliders.includes(hit.plateName)
      : layer.zones.includes(hit.collider.colliderType);
    if (matches) {
      const { CF } = hn(bal, layer.durability, layer.maxDurability, layer.armorClass, child.pen);
      child.damage *= CF;
      child.pen *= CF;
      return CF;
    }
  }
  return null;
}

// ---- body-damage walk (c) ----
export function bodyDamageWalk(bal, bullet, layers, hit, result) {
  bal = balOrDefault(bal);
  let r = bullet.damage;
  let i = bullet.armorDamage;
  let a = bullet.pen;
  // Bundle c(): the forward/AVOID check comes FIRST — exit and AVOID hits deal
  // 0 even when there are no layers (R-07). The no-layers case is second.
  if (!hit.isForward || result.avoid) {
    result.bodyDamage = 0;
    return;
  }
  if (layers.length === 0) {
    result.bodyDamage = bullet.damage;
    return;
  }
  let blocked = false, deflected = false;
  const findEntry = (layer) => {
    let e = result.layerEntries.find((x) => x.layer === layer);
    if (!e) { e = { layer, outcome: null, chance: null, RR: null, wear: 0, durAfter: null, note: null }; result.layerEntries.push(e); }
    return e;
  };
  for (const u of layers) {
    const e = findEntry(u);
    if (blocked || deflected) {
      r *= u.bluntThroughput ?? 0;
      e.outcome = 'behind';
      continue;
    }
    if (u.durability <= 0) {
      e.outcome = 'penetrated';
      e.note = 'broken';
      continue;
    }
    if (bullet.deflectedBy) { r *= 0.5; i *= 0.5; a *= 0.5; }
    const o = (u.bluntThroughput ?? 0) * (u.bluntSoft ? bal.bluntSoftMod : 1);
    const c = a;
    const { RR, CF } = hn(bal, u.durability, u.maxDurability, u.armorClass, a);
    const d = bal.materials[u.armorMaterial] ?? 1;
    e.RR = RR; e.CF = CF;
    let wear;
    if (u !== bullet.blockedBy && u !== bullet.deflectedBy) {
      // penetrated layer
      if (hit.plateName) r = 0;
      r *= CF; a *= CF;
      wear = a * i * clamp(c / (bal.classRes[u.armorClass] ?? 1), 0.5, 0.9) * d;
      e.outcome = 'penetrated';
    } else {
      wear = a * i * clamp(c / (bal.classRes[u.armorClass] ?? 1), 0.6, 1.1) * d;
      r *= o * clamp(1 - 0.03 * (RR - c), 0.2, 1);
      e.outcome = u === bullet.deflectedBy ? 'deflected' : 'blocked';
    }
    wear = Math.max(1, wear);
    u.durability = Math.max(0, u.durability - wear);
    e.wear = wear;
    e.durAfter = u.durability;
    blocked = (u === bullet.blockedBy);
    deflected = (u === bullet.deflectedBy);
  }
  result.bodyDamage = r;
}

// ---- hit resolution (Mn) ----
export function resolveHit(bal, bullet, hit, layers, rand) {
  const result = {
    state: null, bodyPart: hit.collider.bodyPart, bodyDamage: 0,
    layerEntries: [], children: [], notes: [], avoid: false,
    angleDeg: hit.angleDeg, point: hit.point, time: hit.time ?? 0,
    speedAtHit: hit.speedAtHit ?? bullet.speed,
    colliderName: hit.collider.name, plateName: hit.plateName,
    isForward: hit.isForward,
  };
  const collider = hit.collider;

  // Step 1 — speed degradation (forward hits only)
  if (hit.isForward) {
    const k = clamp(bullet.speed / (bullet.initialSpeed || 1), 0, 1);
    const r = k + (1 - k) * bal.degradation;
    bullet.damage *= r;
    bullet.pen *= r;
    if (r < 1) {
      result.notes.push({ kind: 'degradation', k, dmg: bullet.damage, pen: bullet.pen });
    }
  }

  // Step 2 — AVOID
  if (isAvoid(bullet, hit)) {
    result.avoid = true;
    result.notes.push({ kind: 'avoid' });
  }

  // Step 3 — exit hit
  if (!hit.isForward) {
    result.state = 'Exit';
    if (bullet.deviationChance > 0) {
      const child = childBullet(bullet, {
        deviationChance: bullet.deviationChance - 0.08,
      });
      result.children.push({ bullet: child, kind: 'deviation', origin: hit.point, dir: hit.dir });
      result.notes.push({ kind: 'exit-through' });
    } else {
      result.notes.push({ kind: 'exit-stop' });
    }
    bodyDamageWalk(bal, bullet, layers, hit, result);
    return result;
  }

  // Step 4 — per-layer loop
  for (const layer of layers) {
    const chance = ricochetChance(layer.ricochet, hit.angleDeg);
    if (layer.ricochet && layer.ricochet.x > 0 && hit.angleDeg > layer.ricochet.z && rand() < chance) {
      bullet.deflectedBy = layer;
      if (bullet.ricoCount < 2) result.state = 'Ricochet';
      break;
    }
    if (bullet.blockedBy == null && layer.durability > 0) {
      const { RR } = hn(bal, layer.durability, layer.maxDurability, layer.armorClass, bullet.pen);
      const ch = gn(RR, bullet.pen);
      let e = result.layerEntries.find((x) => x.layer === layer);
      if (!e) { e = { layer, outcome: 'roll', chance: ch, RR, wear: 0, durAfter: null, note: null }; result.layerEntries.push(e); }
      else { e.outcome = 'roll'; e.chance = ch; e.RR = RR; }
      if (ch - rand() * 100 < 0) bullet.blockedBy = layer;
    }
  }

  // Step 5 — ricochet child
  if (result.state === 'Ricochet') {
    const f = Math.min(1, bullet.ricochetChance + (collider.ricochetChance ?? 0));
    const child = childBullet(bullet, {
      damage: bullet.damage * f * 0.5,
      pen: bullet.pen * f * 0.5,
      speed: bullet.speed * 0.7,
      penChance: bullet.penChance * 0.2,
      ricochetChance: bullet.ricochetChance * 0.2,
      fragChance: bullet.fragChance * 0.2,
      deviationChance: 1,
      ricoCount: bullet.ricoCount + 1,
    });
    const n = hit.normal;
    const cos = vDot(hit.dir, n);
    let dir = vSub(hit.dir, vScale(n, 2 * cos));
    dir = vAdd(dir, vScale(randomUnit(rand), collider.deviation ?? 0));
    dir = vNorm(dir);
    result.children.push({ bullet: child, kind: 'ricochet', origin: hit.point, dir });
    result.notes.push({ kind: 'ricochet', f, name: layerName(bullet.deflectedBy) });
    bodyDamageWalk(bal, bullet, layers, hit, result);
    return result;
  }

  // Step 6 — penetration test
  let l = bullet.pen;
  let firstCF = 1;
  if (layers.length > 0) {
    const first = layers[0];
    firstCF = hn(bal, first.durability, first.maxDurability, first.armorClass, bullet.pen).CF;
    l *= firstCF;
  }
  const PL = collider.penetrationLevel ?? 0;
  const penetrated = bullet.blockedBy == null && l > PL;
  const pf = clamp((bullet.pen - PL) / 100 + (collider.penetrationDamageMod ?? 0) + bullet.pdm, 0, 1);

  if (penetrated && (collider.fragmentationChance ?? 0) > 0 && bullet.fragChance > 0
    && bullet.fragChance + (collider.fragmentationChance ?? 0) > rand()) {
    result.state = 'Fragment';
    const count = bullet.minFrag + Math.floor(rand() * Math.max(0, bullet.maxFrag - bullet.minFrag));
    for (let k = 0; k < count; k++) {
      const child = childBullet(bullet, {
        damage: bullet.damage * pf * 0.5 / Math.max(1, bullet.maxFrag),
        pen: bullet.pen * pf * 0.5 / Math.max(1, bullet.maxFrag),
        speed: bullet.speed * Math.min(1, 0.7 / Math.max(1, bullet.maxFrag)),
        penChance: bullet.penChance * 0.2,
        ricochetChance: bullet.ricochetChance * 0.2,
        fragChance: 0,
        deviationChance: 1,
      });
      applyFirstLayerCF(bal, child, layers, hit);
      const dir = vNorm(vAdd(hit.dir, vScale(randomUnit(rand), collider.deviation ?? 0)));
      result.children.push({ bullet: child, kind: 'fragment', origin: vAdd(hit.point, vScale(dir, 0.002)), dir });
    }
    result.notes.push({ kind: 'fragment', count, pf });
  } else if (penetrated && bullet.deviationChance > 0) {
    result.state = 'Deviation';
    const sf = lerp(0.8, 1, collider.penetrationChance ?? 0);
    const cf = lerp(0.2, 1, collider.penetrationChance ?? 0);
    const child = childBullet(bullet, {
      damage: bullet.damage * pf,
      pen: bullet.pen * pf,
      speed: bullet.speed * sf,
      penChance: bullet.penChance * cf,
      ricochetChance: bullet.ricochetChance * cf,
      fragChance: bullet.fragChance * cf,
      deviationChance: bullet.deviationChance - 0.08,
    });
    applyFirstLayerCF(bal, child, layers, hit);
    let dir = hit.dir;
    if (rand() < (collider.deviationChance ?? 0)) {
      dir = vNorm(vAdd(dir, vScale(randomUnit(rand), collider.deviation ?? 0)));
    }
    result.children.push({ bullet: child, kind: 'deviation', origin: vAdd(hit.point, vScale(dir, 0.002)), dir });
    result.notes.push({ kind: 'penetrated', pf, sf, cf, dmg: child.damage, pen: child.pen });
  } else {
    result.state = 'StopHit';
    if (penetrated) result.notes.push({ kind: 'pen-deviation-exhausted' });
    else if (bullet.blockedBy) result.notes.push({ kind: 'blocked', name: layerName(bullet.blockedBy) });
    else result.notes.push({ kind: 'stopped' });
  }
  result.notes.push({ kind: 'pen-test', l, PL, blocked: bullet.blockedBy != null });

  // Step 7 — body-damage walk
  bodyDamageWalk(bal, bullet, layers, hit, result);
  return result;
}

function layerName(layer) {
  return layer ? (layer.shortName || layer.name) : '';
}

// ---- HP application (Fn) ----
export function applyDamage(bal, health, part, damage) {
  bal = balOrDefault(bal);
  const out = { part, dealt: 0, over: 0, spread: [], destroyed: [], dead: false };
  const cur = health[part] ? health[part].cur : 0;
  if (!health[part] || damage <= 0) {
    out.dead = isDead(health);
    return out;
  }
  health[part].cur = Math.max(0, cur - damage);
  out.dealt = Math.min(cur, damage);
  out.over = Math.max(0, damage - cur);
  if (health[part].cur === 0) out.destroyed.push(part);
  if (out.over > 0) {
    const live = Object.keys(health).filter((p) => p !== part && health[p].cur > 0);
    const totalMax = live.reduce((s, p) => s + health[p].max, 0);
    for (const t of live) {
      const amount = out.over * (bal.overdamage[part] ?? 1) * (health[t].max / totalMax) * (bal.health[t]?.overRecv ?? 0.7);
      health[t].cur = Math.max(0, health[t].cur - amount);
      out.spread.push({ part: t, amount });
      if (health[t].cur === 0) out.destroyed.push(t);
    }
  }
  out.dead = isDead(health);
  return out;
}

export function isDead(health) {
  if ((health.Head?.cur ?? 1) === 0) return true;
  if ((health.Chest?.cur ?? 1) === 0) return true;
  return Object.values(health).every((h) => h.cur === 0);
}

export function freshHealth(bal, overrides = {}) {
  bal = balOrDefault(bal);
  const h = {};
  for (const [part, v] of Object.entries(bal.health)) {
    const max = overrides[part] ?? v.max;
    h[part] = { cur: max, max };
  }
  return h;
}

// ---- shot orchestration ----
// raycastSegment(start, dir, far) -> [{distance, point, normal, mesh}] sorted by distance.
// mesh.userData: {collider, key, uid, isPlate}
export function segmentHit(start, end, dir, segLen, raycastSegment, bullet) {
  const blockedByAncestor = (hit) => {
    let cur = bullet.parent;
    while (cur) {
      // Bundle Nr(): block when an ancestor hit the same collider group (key)
      // but a DIFFERENT sub-mesh (uid) — re-hitting the exact mesh is allowed
      // (R-06). Ours had === on uid, which inverted the rule.
      if (cur.hitKey && cur.hitKey === hit.key && hit.uid !== cur.hitUid) return true;
      cur = cur.parent;
    }
    return false;
  };
  const fwdHits = raycastSegment(start, dir, segLen)
    .filter((h) => h.distance > 1e-7 && !blockedByAncestor(h));
  const fwd = fwdHits[0] || null;
  const backDir = vScale(dir, -1);
  const bwdHits = raycastSegment(end, backDir, segLen)
    .filter((h) => !blockedByAncestor(h));
  const bwd = bwdHits.length ? bwdHits[bwdHits.length - 1] : null;
  if (fwd && bwd) {
    // tie goes to forward (same wall hit from both sides)
    if (vDist(bwd.point, start) < vDist(fwd.point, start) - 1e-6) {
      return { hit: bwd, isForward: false };
    }
    return { hit: fwd, isForward: true };
  }
  if (fwd) return { hit: fwd, isForward: true };
  if (bwd) return { hit: bwd, isForward: false };
  return null;
}

// Simulate one shot (all pellets). Returns {pellets: [{pen, lines, miss}], ...}
// Each line: {bullet, result, hit, history (positions), isRoot}
export function simulateShot(opts) {
  const { bal, ammoProps, origin, aimDir, pelletCount, dispersion, randomPen, frameDt,
    raycastSegment, layersForHit, rand } = opts;
  const pellets = [];
  for (let p = 0; p < pelletCount; p++) {
    let dir = [...aimDir];
    if (pelletCount > 1) {
      dir = vNorm(vAdd(vScale(aimDir, 100), vScale(randomUnit(rand), dispersion)));
    }
    const pen = rollPen(ammoProps, randomPen, rand);
    const bullet = makeBullet(ammoProps, pen);
    const traj = new Trajectory(origin, vScale(dir, bullet.speed), ammoProps);
    const lines = [];
    const worklist = [{
      bullet, traj, time: 0, stepBudget: frameDt, history: [[...origin]], root: true,
    }];
    let frames = 0;
    let missed = false;
    let missHistory = null;
    while (worklist.length && frames < 20000) {
      frames++;
      const next = [];
      for (const wb of worklist) {
        if (wb.done) continue;
        const dt = wb.stepBudget;
        const t0 = wb.time;
        const s0 = wb.traj.sample(t0);
        const t1 = t0 + dt;
        const s1 = wb.traj.sample(t1);
        const segStart = s0.pos, segEnd = s1.pos;
        const segLen = vDist(segStart, segEnd);
        const segDir = segLen > 0 ? vScale(vSub(segEnd, segStart), 1 / segLen) : [...dir];
        const seg = segLen > 0 ? segmentHit(segStart, segEnd, segDir, segLen, raycastSegment, wb.bullet) : null;
        if (seg) {
          const h = vDist(segEnd, seg.hit.point) / segLen;
          const timeLeft = dt * h;
          const hitTime = t1 - timeLeft;
          if (hitTime > wb.traj.lifetime) {
            missed = true; wb.done = true;
            wb.history.push(segEnd);
            if (wb.root) missHistory = [...wb.history];
            continue;
          }
          const oldSpeed = vLen(s0.vel), newSpeed = vLen(s1.vel);
          const g = newSpeed - (newSpeed - oldSpeed) * h;
          wb.bullet.speed = g;
          const n = seg.hit.normal;
          const cos = vDot(segDir, n);
          const angleDeg = angleBetweenDeg(vScale(segDir, -1), n);
          const layers = layersForHit(seg.hit);
          const hitRec = {
            collider: seg.hit.collider,
            plateName: seg.hit.plateName,
            isForward: seg.isForward,
            angleDeg, cos, dir: segDir, normal: n,
            point: seg.hit.point, time: hitTime, speedAtHit: g,
          };
          wb.bullet.hit = hitRec;
          wb.bullet.hitKey = seg.hit.key;
          wb.bullet.hitUid = seg.hit.uid;
          const result = resolveHit(bal, wb.bullet, hitRec, layers, rand);
          wb.history.push(seg.hit.point);
          lines.push({ bullet: wb.bullet, result, hit: hitRec, history: [...wb.history], isRoot: wb.root, mesh: seg.hit.mesh });
          wb.done = true;
          for (const ch of result.children) {
            const cTraj = new Trajectory(ch.origin, vScale(ch.dir, ch.bullet.speed), ammoProps);
            next.push({
              bullet: ch.bullet, traj: cTraj, time: 0,
              stepBudget: Math.max(timeLeft, 1e-6),
              history: [[...ch.origin]], root: false,
            });
          }
        } else {
          wb.history.push(segEnd);
          wb.time = t1;
          wb.stepBudget = frameDt;
          if (t1 > wb.traj.lifetime) { wb.done = true; if (wb.root) { missed = true; missHistory = [...wb.history]; } }
          else next.push(wb);
        }
      }
      worklist.length = 0;
      worklist.push(...next);
      if (worklist.length === 0) break;
    }
    pellets.push({ pen, lines, miss: lines.length === 0, missHistory });
  }
  return { pellets };
}
