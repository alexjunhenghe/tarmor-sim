// Loadout model: nodes, equip-time auto-fill, flattening to armor components,
// plate-collider remapping, conflicts. (Behavior per the implementation spec §1.9.)
import { state, itemName, itemShortName, armorClassOf, isVisible, SLOT_PARENTS } from './data.js';

export const SLOT_IDS = ['head', 'face', 'eyes', 'body'];
export const SLOT_LABEL = { head: 'slot.head', face: 'slot.face', eyes: 'slot.eyes', body: 'slot.body' };

export const PRESETS = [
  { label: '6B47 + Korund-VM', head: '5a7c4850e899ef00150be885', body: '5f5f41476bdad616ad46d631' },
  { label: 'Maska-1SCh + Redut-M', head: '5c091a4e0db834001d5addc8', body: '5ca2151486f774244a3b8d30' },
  { label: 'Altyn + Slick', head: '5aa7e276e5b5b000171d0647', body: '5e4abb5086f77406975c9342' },
];

const PLATE_SLOT_RE = /_plate$/i;
const SOFT_SLOT_RE = /^Soft_armor/i;

export function slotNameKey(name) {
  return 'slotname.' + String(name || '').toLowerCase();
}

// ---- nodes ----
export function makeNode(tpl, slotMeta = null) {
  const item = state.items[tpl];
  const maxDur = item && item._props ? Number(item._props.MaxDurability) || 0 : 0;
  const node = { tpl, dur: maxDur, slotMeta, children: {} };
  buildChildren(node);
  return node;
}

function slotDescriptor(item, slot) {
  const f = (slot._props && slot._props.filters && slot._props.filters[0]) || {};
  const filterIds = (f.Filter || []).filter((id) => {
    const it = state.items[id];
    return it && armorClassOf(it) > 0;
  });
  return {
    name: slot._name,
    required: !!slot._required,
    locked: !!f.locked,
    filter: filterIds,
    defaultTpl: f.Plate || null,
    zones: f.armorColliders || [],
    plateColliders: f.armorPlateColliders || [],
    bluntSoft: !!f.bluntDamageReduceFromSoftArmor,
  };
}

function buildChildren(node) {
  const item = state.items[node.tpl];
  const slots = (item && item._props && item._props.Slots) || [];
  for (const slot of slots) {
    const desc = slotDescriptor(item, slot);
    let child = null;
    if ((desc.locked || desc.required) && desc.filter.length === 1) {
      child = makeNode(desc.filter[0], desc);
    } else if (PLATE_SLOT_RE.test(desc.name) && desc.defaultTpl && desc.filter.includes(desc.defaultTpl)) {
      child = makeNode(desc.defaultTpl, desc);
    }
    node.children[desc.name] = child;
  }
}

// Serialize / restore (same shape as storage + share links)
export function serializeNode(node) {
  if (!node) return null;
  const children = {};
  for (const [k, v] of Object.entries(node.children)) children[k] = serializeNode(v);
  return { tpl: node.tpl, dur: node.dur, children };
}

export function restoreNode(data) {
  if (!data || !state.items[data.tpl]) return null;
  const node = makeNode(data.tpl, null);
  node.dur = Math.max(0, Math.min(node.dur, Number(data.dur) || 0));
  // children: restore only when the slot still exists and the template is in its filter
  const item = state.items[data.tpl];
  const slots = (item && item._props && item._props.Slots) || [];
  for (const slot of slots) {
    const desc = slotDescriptor(item, slot);
    const saved = (data.children || {})[desc.name];
    if (saved && state.items[saved.tpl]) {
      const inFilter = desc.filter.includes(saved.tpl);
      const isDefault = saved.tpl === desc.defaultTpl;
      if (inFilter || isDefault) {
        const child = restoreNode(saved);
        if (child) { child.slotMeta = desc; node.children[desc.name] = child; }
      }
    }
  }
  return node;
}

// ---- flatten to armor components ----
function isPlateComponent(comp) {
  return comp.plateColliders.length > 0 && comp.zones.length === 0;
}

export function flattenComponents(loadout) {
  const comps = [];
  const walk = (node) => {
    if (!node) return;
    const item = state.items[node.tpl];
    if (item) {
      const p = item._props || {};
      const cls = armorClassOf(item);
      const zones = new Set([...(p.armorColliders || [])]);
      const slotZones = node.slotMeta ? node.slotMeta.zones : [];
      for (const z of slotZones) zones.add(z);
      const itemPlates = p.armorPlateColliders || [];
      const slotPlates = node.slotMeta ? node.slotMeta.plateColliders : [];
      let plates;
      if (itemPlates.length && slotPlates.length) {
        plates = itemPlates.filter((x) => slotPlates.includes(x));
      } else {
        plates = itemPlates.length ? itemPlates : slotPlates;
      }
      if (cls > 0 && (zones.size > 0 || plates.length > 0)) {
        comps.push({
          tpl: node.tpl,
          node,
          name: itemName(item),
          shortName: itemShortName(item),
          armorClass: cls,
          durability: node.dur,
          maxDurability: Number(p.MaxDurability) || 0,
          armorMaterial: p.ArmorMaterial || null,
          armorType: p.ArmorType || null,
          bluntThroughput: Number(p.BluntThroughput) || 0,
          ricochet: p.RicochetParams || { x: 0, y: 0, z: 0 },
          weight: Number(p.Weight) || 0,
          locked: !node.slotMeta || !!node.slotMeta.locked,
          bluntSoft: !!(node.slotMeta && node.slotMeta.bluntSoft),
          zones: [...zones],
          plateColliders: [...plates],
          slotName: node.slotMeta ? node.slotMeta.name : null,
        });
      }
    }
    for (const child of Object.values(node.children)) walk(child);
  };
  for (const slotId of SLOT_IDS) walk(loadout[slotId]);
  // plate-collider remapping onto real hitbox plate names
  const plateNames = state.hitboxes.filter((c) => c.armorPlateType).map((c) => c.name);
  for (const comp of comps) {
    comp.plateColliders = comp.plateColliders.map((pc) => remapPlate(pc, plateNames).to);
    comp.plateColliders = [...new Set(comp.plateColliders)];
  }
  return comps;
}

function plateSideLevel(name) {
  const lower = name.toLowerCase();
  const side = /side_left/.test(lower) ? 'side_left'
    : /side_right/.test(lower) ? 'side_right'
    : /_back/.test(lower) ? 'back' : 'chest';
  const level = /_low/.test(lower) ? 'low' : /_high/.test(lower) ? 'high' : null;
  return { side, level };
}

export function remapPlate(name, plateNames) {
  if (plateNames.includes(name)) return { to: name, approx: false };
  const { side, level } = plateSideLevel(name);
  const sameSide = plateNames.filter((n) => plateSideLevel(n).side === side);
  const pool = sameSide.length ? sameSide : plateNames;
  const sameLevel = level ? pool.filter((n) => plateSideLevel(n).level === level) : [];
  const to = (sameLevel[0] || pool[0] || name);
  return { to, approx: true };
}

// Layers covering a hit, sorted unlocked-first
export function layersForHit(comps, hit) {
  // A component covers a hit when its plate colliders contain the hit's plate
  // name OR its zones contain the hit collider's colliderType. For a plate hit
  // both match: the plate (by plate name) and the parent soft armor behind it
  // (by zone — e.g. front plate colliderType RibcageUp matches the Slick's
  // soft-armor front). The soft layer then eats blunt damage multiplicatively
  // in the walk's 'behind' branch (SPEC.md worked example: 2.67 × 0.33 ≈ 0.88).
  const matched = comps.filter((c) => {
    if (hit.plateName && c.plateColliders.includes(hit.plateName)) return true;
    return c.zones.includes(hit.collider.colliderType);
  });
  matched.sort((a, b) => (a.locked ? 1 : 0) - (b.locked ? 1 : 0));
  return matched;
}

// ---- candidates for a picker ----
export function slotCandidates(slotId) {
  const parents = SLOT_PARENTS[slotId];
  const parentSet = new Set(Array.isArray(parents) ? parents : [parents]);
  const out = [];
  for (const item of Object.values(state.items)) {
    if (!isVisible(item._id)) continue;
    if (!parentSet.has(item._parent)) continue;
    if (!candidateEligible(item, slotId)) continue;
    out.push(item);
  }
  out.sort((a, b) => maxClassOf(a) - maxClassOf(b) || itemName(a).localeCompare(itemName(b)));
  out.reverse(); // max class desc, then name asc — sort stable enough; fix below
  out.sort((a, b) => (maxClassOf(b) - maxClassOf(a)) || itemName(a).localeCompare(itemName(b)));
  return out;
}

export function maxClassOf(item) {
  let m = armorClassOf(item);
  const slots = (item._props && item._props.Slots) || [];
  for (const slot of slots) {
    const f = (slot._props && slot._props.filters && slot._props.filters[0]) || {};
    for (const id of (f.Filter || [])) {
      const it = state.items[id];
      if (it) m = Math.max(m, armorClassOf(it));
    }
  }
  return m;
}

function candidateEligible(item, slotId) {
  if (armorClassOf(item) > 0) return true;
  const slots = (item._props && item._props.Slots) || [];
  const hasArmorChild = slots.some((slot) => {
    const f = (slot._props && slot._props.filters && slot._props.filters[0]) || {};
    return (f.Filter || []).some((id) => {
      const it = state.items[id];
      return it && armorClassOf(it) > 0;
    });
  });
  if (!hasArmorChild) return false;
  if (slotId === 'body') {
    return slots.some((slot) => PLATE_SLOT_RE.test(slot._name) || SOFT_SLOT_RE.test(slot._name));
  }
  return true;
}

export function subSlotCandidates(node, slotName) {
  const desc = node.slotMeta ? null : null;
  const item = state.items[node.tpl];
  const slots = (item && item._props && item._props.Slots) || [];
  const slot = slots.find((s) => s._name === slotName);
  if (!slot) return [];
  const f = (slot._props && slot._props.filters && slot._props.filters[0]) || {};
  const ids = (f.Filter || []).filter((id) => {
    const it = state.items[id];
    return it && isVisible(id) && armorClassOf(it) > 0;
  });
  return ids.map((id) => state.items[id]).filter(Boolean)
    .sort((a, b) => (armorClassOf(b) - armorClassOf(a)) || itemName(a).localeCompare(itemName(b)));
}

// ---- conflicts ----
export function loadoutWarnings(loadout) {
  const warnings = [];
  const equipped = [];
  const walk = (node, slotId) => {
    if (!node) return;
    equipped.push({ node, slotId, item: state.items[node.tpl] });
    for (const child of Object.values(node.children)) walk(child, slotId);
  };
  for (const slotId of SLOT_IDS) walk(loadout[slotId], slotId);
  const byTpl = new Map(equipped.map((e) => [e.node.tpl, e]));
  for (let i = 0; i < equipped.length; i++) {
    for (let j = i + 1; j < equipped.length; j++) {
      const a = equipped[i], b = equipped[j];
      const ca = (a.item._props.ConflictingItems || []);
      const cb = (b.item._props.ConflictingItems || []);
      if (ca.includes(b.node.tpl) || cb.includes(a.node.tpl)) {
        warnings.push(`${itemShortName(a.item)} conflicts with ${itemShortName(b.item)}`);
      }
    }
  }
  const blockProps = { head: 'BlocksHeadwear', face: 'BlocksFaceCover', eyes: 'BlocksEyewear' };
  for (const e of equipped) {
    for (const [slotId, prop] of Object.entries(blockProps)) {
      if (e.item._props[prop] && loadout[slotId] && loadout[slotId] !== e.node) {
        warnings.push(`${itemShortName(e.item)} blocks ${SLOT_LABEL[slotId].replace('slot.', '')}`);
      }
    }
  }
  return warnings;
}

export function itemConflictsWithLoadout(item, loadout, ignoreTpl = null) {
  const reasons = [];
  const walk = (node) => {
    if (!node) return;
    const other = state.items[node.tpl];
    if (other && node.tpl !== ignoreTpl) {
      const c1 = (item._props.ConflictingItems || []).includes(node.tpl);
      const c2 = (other._props.ConflictingItems || []).includes(item._id);
      if (c1 || c2) reasons.push(`conflicts with ${itemShortName(other)}`);
      if (item._props.BlocksHeadwear && loadout.head && node === loadout.head) reasons.push('blocks Helmet');
      if (item._props.BlocksFaceCover && loadout.face && node === loadout.face) reasons.push('blocks Face cover');
      if (item._props.BlocksEyewear && loadout.eyes && node === loadout.eyes) reasons.push('blocks Eyewear');
      if (other._props.BlocksHeadwear && item._parent === SLOT_PARENTS.head) reasons.push(`blocked by ${itemShortName(other)}`);
      if (other._props.BlocksFaceCover && item._parent === SLOT_PARENTS.face) reasons.push(`blocked by ${itemShortName(other)}`);
      if (other._props.BlocksEyewear && item._parent === SLOT_PARENTS.eyes) reasons.push(`blocked by ${itemShortName(other)}`);
    }
    for (const child of Object.values(node.children)) walk(child);
  };
  for (const slotId of SLOT_IDS) walk(loadout[slotId]);
  return reasons;
}

// ---- class badges ----
export function slotClasses(loadout, slotId) {
  const node = loadout[slotId];
  if (!node) return { soft: 0, plate: 0 };
  let soft = 0, plate = 0;
  const walk = (n) => {
    if (!n) return;
    const item = state.items[n.tpl];
    if (item) {
      const p = item._props || {};
      const cls = armorClassOf(item);
      const isPlate = (n.slotMeta && /plate/i.test(n.slotMeta.name))
        || ((p.armorPlateColliders || []).length > 0 && (p.armorColliders || []).length === 0);
      if (isPlate) plate = Math.max(plate, cls); else soft = Math.max(soft, cls);
    }
    for (const child of Object.values(n.children)) walk(child);
  };
  walk(node);
  return { soft, plate };
}

export function totalDurability(node) {
  if (!node) return { cur: 0, max: 0 };
  let cur = node.dur, max = Number(state.items[node.tpl]?._props?.MaxDurability) || 0;
  for (const child of Object.values(node.children)) {
    const c = totalDurability(child);
    cur += c.cur; max += c.max;
  }
  return { cur, max };
}

export function repairAll(loadout) {
  const walk = (node) => {
    if (!node) return;
    const max = Number(state.items[node.tpl]?._props?.MaxDurability) || 0;
    node.dur = max;
    for (const child of Object.values(node.children)) walk(child);
  };
  for (const slotId of SLOT_IDS) walk(loadout[slotId]);
}
