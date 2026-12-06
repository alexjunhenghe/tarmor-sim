// Data loading, item filtering, locale names, icons, calibers.
// All game data comes from data/*.json (tarkov.dev shape) — public facts.

export const AMMO_PARENT = '5485a8684bdc2da71d8b4567';
export const SLOT_PARENTS = {
  head: '5a341c4086f77401f2541505',
  face: '5a341c4686f77469e155819e',
  eyes: '5448e5724bdc2ddf718b4568',
  body: ['5448e54d4bdc2dcc718b4568', '5448e5284bdc2dcb718b4567'],
};
export const EXCLUDED_ANCESTORS = new Set([
  '557596e64bdc2dc2118b4571', '566965d44bdc2d814c8b4571',
  '62f109593b54472778797866', '63da6da4784a55176c018dba',
]);
export const DO_NOT_USE = /do[\s_]*not[\s_]*use/i;
export const BAD_NAME = /(^|_)(test|development|dev|debug)(_|$)/i;

export const CALIBER_DISPLAY = {
  '46x30': '4.6×30', '9x21': '9×21', '556x45NATO': '5.56×45', '762x51': '7.62×51',
  '9x18PM': '9×18 PM', '12g': '12/70', '762x25TT': '7.62×25 TT', '9x33R': '.357 Magnum',
  '545x39': '5.45×39', '57x28': '5.7×28', '26x75': '26×75', '9x19PARA': '9×19',
  '23x75': '23×75', '86x70': '.338 LM', '20g': '20/70', '127x108': '12.7×108',
  '762x54R': '7.62×54R', '762x39': '7.62×39', '127x55': '12.7×55', '9x39': '9×39',
  '1143x23ACP': '.45 ACP', '366TKM': '.366 TKM', '30x29': '30×29', '762x35': '.300 BLK',
  '40mmRU': '40mm', '68x51': '6.8×51', '127x33': '.50 AE', '127x99': '.50 BMG',
  '20x1mm': '20×1mm', '93x64': '9.3×64', '784x49': '7.84×49', '58x42': '5.8×42',
  '725': '725', '40x46': '40×46', '9x19RIP': '9×19',
};

export const ZONE_IMG = {
  ParietalHead: 'zone-crown.png', HeadCommon: 'zone-crown.png',
  BackHead: 'zone-occiput.png', Eyes: 'zone-eyes.png', Ears: 'zone-ears.png',
  Jaw: 'zone-jaw.png', NeckFront: 'zone-neck.png', NeckBack: 'zone-neck.png',
  RibcageUp: 'zone-chest.png', SpineTop: 'zone-back.png', Pelvis: 'zone-groin.png',
  PelvisBack: 'zone-groin.png', RibcageLow: 'zone-chest.png',
  SpineDown: 'zone-back.png', LeftSideChestUp: 'zone-side-left.png',
  RightSideChestUp: 'zone-side-right.png', LeftSideChestDown: 'zone-side-left.png',
  RightSideChestDown: 'zone-side-right.png',
};

export function zoneImgForColliderName(name) {
  if (/side_left/i.test(name)) return 'zone-side-left.png';
  if (/side_right/i.test(name)) return 'zone-side-right.png';
  if (/back/i.test(name)) return 'zone-back.png';
  if (/groin|pelvis/i.test(name)) return 'zone-groin.png';
  return 'zone-chest.png';
}

export const state = {
  items: {},            // id -> item
  ballistics: null,
  hitboxes: [],         // collider records
  locale: {},           // merged locale (en fallback + current lang)
  localeLang: 'en',
  propDocs: {}, propDocsEn: {},
  zoneMap: {},          // russian zone name -> zone-*.png
  visible: new Set(),   // visible item ids (§6.2)
  ammoList: [],         // 211 entries
  iconOk: new Map(),    // id -> true/false (loaded ok)
  iconCache: new Map(), // id -> Promise<boolean>
};

export async function fetchJson(path, fallback = null) {
  try {
    const r = await fetch(path);
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch (e) {
    console.warn('fetch failed', path, e);
    return fallback;
  }
}

export async function loadCoreData() {
  const [manifest, items, ballistics, hitboxes, zoneMap, propDocs, propDocsEn] = await Promise.all([
    fetchJson('data/manifest.json', {}),
    fetchJson('data/items.json', {}),
    fetchJson('data/ballistics.json', null),
    fetchJson('data/hitboxes.json', { colliders: [] }),
    fetchJson('data/img-map.json', {}),
    fetchJson('data/item-prop-docs.json', {}),
    fetchJson('data/item-prop-docs-en.json', {}),
  ]);
  state.manifest = manifest;
  state.items = items;
  state.ballistics = ballistics;
  state.hitboxes = hitboxes.colliders || [];
  state.zoneMap = zoneMap;
  state.propDocs = propDocs;
  state.propDocsEn = propDocsEn;
  // NOTE (R-08): do NOT buildAmmoList() here — itemName() needs state.locale,
  // which loadLocale() fills afterwards. buildAmmoList() runs at the end of
  // loadLocale() instead, so names are localized and rebuild on language change.
}

export async function loadLocale(lang) {
  const en = lang === 'en' ? {} : await fetchJson('data/locale/en.json', {});
  const cur = lang === 'en'
    ? await fetchJson('data/locale/en.json', {})
    : await fetchJson(`data/locale/${lang}.json`, {});
  state.locale = { ...en, ...cur };
  state.localeLang = lang;
  applyDoNotUseFilter();
  // R-08: build (or rebuild) the ammo list now that locale names are loaded,
  // so rows show localized display names instead of raw _props.Name. Runs on
  // every language change; guarded because loadLocale() is also the first
  // thing that needs items, and items arrive via loadCoreData().
  if (Object.keys(state.items).length) buildAmmoList();
}

export function locName(id, field = 'Name') {
  const v = state.locale[`${id} ${field}`];
  return v ?? null;
}

export function itemName(item) {
  if (!item) return '';
  const ln = locName(item._id, 'Name');
  if (ln) return ln;
  const p = item._props || {};
  if (p.Name && p.Name !== 'Item' && p.Name !== 'ItemName') return p.Name;
  if (p.ShortName && p.ShortName !== 'Item' && p.ShortName !== 'ItemName') return p.ShortName;
  return item._name || item._id;
}

export function itemShortName(item) {
  if (!item) return '';
  const ln = locName(item._id, 'ShortName');
  if (ln) return ln;
  const p = item._props || {};
  if (p.ShortName && p.ShortName !== 'Item' && p.ShortName !== 'ItemName') return p.ShortName;
  return itemName(item);
}

// ---- visible-item filter (§6.2) ----
const ancestorCache = new Map();
export function hasExcludedAncestor(item) {
  if (ancestorCache.has(item._id)) return ancestorCache.get(item._id);
  let cur = item, bad = false;
  for (let i = 0; i < 20 && cur; i++) {
    const par = cur._parent;
    if (!par) break;
    if (EXCLUDED_ANCESTORS.has(par)) { bad = true; break; }
    cur = state.items[par];
  }
  ancestorCache.set(item._id, bad);
  return bad;
}

function baseVisible(item) {
  if (item._type === 'Node') return false;
  if (BAD_NAME.test(item._name || '')) return false;
  const p = item._props || {};
  if (p.RarityPvE === 'Not_exist' && p.QuestItem) return false;
  if (hasExcludedAncestor(item)) return false;
  return true;
}

export function applyDoNotUseFilter() {
  state.visible.clear();
  for (const item of Object.values(state.items)) {
    if (!baseVisible(item)) continue;
    const p = item._props || {};
    const names = [item._name, p.Name, p.ShortName,
      locName(item._id, 'Name'), locName(item._id, 'ShortName')];
    if (names.some((n) => n && DO_NOT_USE.test(n))) continue;
    state.visible.add(item._id);
  }
}

export function isVisible(id) { return state.visible.has(id); }

// ---- ammo list (§6.4) ----
export function caliberDisplay(rawCal) {
  const suffix = (rawCal || '').replace(/^Caliber/, '');
  if (CALIBER_DISPLAY[suffix]) return CALIBER_DISPLAY[suffix];
  return locName(rawCal, 'Name') || suffix;
}

export function buildAmmoList() {
  const list = [];
  for (const item of Object.values(state.items)) {
    const p = item._props || {};
    if (item._parent !== AMMO_PARENT) continue;
    if (p.ammoType !== 'bullet' && p.ammoType !== 'buckshot') continue;
    if (!(p.Damage > 0)) continue;
    const cal = caliberDisplay(p.Caliber);
    list.push({
      tpl: item._id,
      pen: p.PenetrationPower ?? 0,
      dmg: p.Damage ?? 0,
      cal,
      rawCal: p.Caliber || '',
      name: itemName(item),
      q: `${p.Caliber || ''} ${cal} ${itemName(item)} ${item._name || ''}`.toLowerCase(),
    });
  }
  list.sort((a, b) => a.cal.localeCompare(b.cal, 'en') || b.pen - a.pen);
  state.ammoList = list;
  return list;
}

// ---- icons ----
export function iconUrl(id, big = false) {
  return `https://assets.tarkov.dev/${id}-${big ? '512' : 'icon'}.webp`;
}

export function preloadIcon(id) {
  if (state.iconCache.has(id)) return state.iconCache.get(id);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { state.iconOk.set(id, true); resolve(true); };
    img.onerror = () => { state.iconOk.set(id, false); resolve(false); };
    img.src = iconUrl(id);
  });
  state.iconCache.set(id, p);
  return p;
}

export async function preloadIcons(ids, concurrency = 8) {
  const queue = [...ids];
  const workers = Array.from({ length: concurrency }, async () => {
    while (queue.length) {
      const id = queue.shift();
      await preloadIcon(id);
    }
  });
  await Promise.all(workers);
}

export function zoneImgForItem(item) {
  if (!item) return null;
  const p = item._props || {};
  const cols = [...(p.armorColliders || []), ...(p.armorPlateColliders || [])];
  for (const c of cols) if (ZONE_IMG[c]) return `data/img/${ZONE_IMG[c]}`;
  // plate names
  for (const c of cols) if (/^Plate_/.test(c)) return `data/img/${zoneImgForColliderName(c)}`;
  return null;
}

export function armorClassOf(item) {
  const v = (item && item._props && item._props.armorClass);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
