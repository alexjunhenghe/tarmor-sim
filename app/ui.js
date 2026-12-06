// UI rendering: loadout pane, pickers, ammo modal, health, shot log,
// inspector, probe/rangefinder tooltips, hit labels, toolbar, tabs.
import { t } from './i18n.js';
import * as THREE from 'three';
import { state, itemName, itemShortName, iconUrl, isVisible, loadLocale, locName,
  preloadIcon, preloadIcons, zoneImgForItem, armorClassOf, SLOT_PARENTS } from './data.js';
import { SLOT_IDS, SLOT_LABEL, PRESETS, slotNameKey, slotCandidates, subSlotCandidates,
  loadoutWarnings, itemConflictsWithLoadout, slotClasses, totalDurability, maxClassOf } from './loadout.js';
import { classPenChance, clamp, lerp, hn, gn } from './sim.js';
import { shotDetailsHtml, openItemDetails, closeAllItemDetails } from './details.js';
import { CLASS_COLORS, UNPROTECTED_COLOR } from './viewer.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt1 = (n) => (Math.round(n * 10) / 10).toString();

export function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

// ---------- modals ----------
let openModals = [];
export function openModal(id) {
  const m = $(id);
  if (!m || !m.hidden) return;
  m.hidden = false;
  openModals.push(m);
  const focusable = m.querySelector('input, select, button:not([data-close])');
  if (focusable) focusable.focus();
}
export function closeModal(id) {
  const m = $(id);
  if (!m) return;
  m.hidden = true;
  openModals = openModals.filter((x) => x !== m);
}
export function closeTopModal() {
  const m = openModals[openModals.length - 1];
  if (m) m.hidden = true, openModals = openModals.filter((x) => x !== m);
}
export function wireModals() {
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) { const m = closer.closest('.modal'); if (m) { m.hidden = true; openModals = openModals.filter((x) => x !== m); } return; }
    if (e.target.classList && e.target.classList.contains('modal')) {
      e.target.hidden = true;
      openModals = openModals.filter((x) => x !== e.target);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (openModals.length) { closeTopModal(); return; }
      closeAllItemDetails();
      const insp = $('inspector');
      if (insp && !insp.classList.contains('is-hidden')) insp.classList.add('is-hidden');
      const pop = $('vpViewPop');
      if (pop && !pop.hidden) {
        pop.hidden = true;
        $('btnViewPop')?.setAttribute('aria-expanded', 'false');
      }
    }
  });
}

// ---------- toast ----------
let toastTimer = null;
export function toast(msg) {
  let to = document.querySelector('.toast');
  if (!to) { to = el('div', 'toast'); document.body.appendChild(to); }
  to.textContent = msg;
  to.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => to.classList.remove('show'), 1800);
}

// ---------- loadout ----------
function slotTypeLabel(slotId, item) {
  if (slotId === 'head') return t('type.head');
  if (slotId === 'face') return t('type.face');
  if (slotId === 'eyes') return t('type.eyes');
  return item._parent === '5448e5284bdc2dcb718b4567' ? t('type.rig') : t('type.vest');
}

function blockedBy(loadout, slotId) {
  const props = { head: 'BlocksHeadwear', face: 'BlocksFaceCover', eyes: 'BlocksEyewear' };
  const prop = props[slotId];
  if (!prop) return null;
  for (const id of SLOT_IDS) {
    const node = loadout[id];
    if (!node || id === slotId) continue;
    const item = state.items[node.tpl];
    if (item && item._props && item._props[prop]) return item;
  }
  return null;
}

export function renderLoadout(ctx) {
  const { loadout } = ctx;
  const slotsEl = $('slots');
  slotsEl.innerHTML = '';
  const allEmpty = SLOT_IDS.every((id) => !loadout[id]);
  for (const slotId of SLOT_IDS) {
    const node = loadout[slotId];
    const blocker = !node ? blockedBy(loadout, slotId) : null;
    const btn = el('button', 'slot');
    const item = node ? state.items[node.tpl] : null;
    let iconHtml = '<svg class="ic"><use href="#i-gear"/></svg>';
    if (item) {
      const z = zoneImgForItem(item);
      iconHtml = `<img src="${iconUrl(item._id)}" alt="" onerror="this.onerror=null;this.src='${z || ''}';this.onerror=function(){this.style.display='none'}">`;
    }
    let sub = '';
    if (node) {
      const cls = slotClasses(loadout, slotId);
      const dur = totalDurability(node);
      const badges = [];
      if (cls.soft > 0) badges.push(`<span class="class-badge" style="background:${CLASS_COLORS[clamp(cls.soft, 0, 6)]}">${cls.soft}</span>`);
      if (cls.plate > 0) badges.push(`<span class="class-badge" style="background:${CLASS_COLORS[clamp(cls.plate, 0, 6)]}">${cls.plate}</span>`);
      sub = `<div class="slot-sub">${badges.join(' ')} ${Math.round(dur.cur * 10) / 10}/${dur.max}</div>`;
    } else if (blocker) {
      sub = `<div class="slot-sub">🔒 ${t('slot.blockedBy')} ${esc(itemShortName(blocker))}</div>`;
    }
    btn.innerHTML = `<span class="slot-ic">${iconHtml}</span>
      <span class="slot-meta"><span class="slot-label">${t(SLOT_LABEL[slotId])}</span>
      <span class="slot-name ${node ? '' : 'empty'}">${node ? esc(itemShortName(item)) : (blocker ? '' : '+ ' + t('slot.empty'))}</span>${sub}</span>
      ${node ? '<span class="slot-x" title="' + t('slot.remove') + '">✕</span>' : ''}`;
    if (node) {
      btn.querySelector('.slot-x').addEventListener('click', (e) => { e.stopPropagation(); ctx.unequip(slotId); });
      btn.addEventListener('click', () => ctx.openPicker(slotId));
      btn.addEventListener('contextmenu', (e) => { e.preventDefault(); openItemDetails(ctx, node.tpl); });
    } else if (!blocker) {
      btn.addEventListener('click', () => ctx.openPicker(slotId));
    }
    slotsEl.appendChild(btn);
  }

  // warnings
  const warnEl = $('loadoutWarn');
  const warns = loadoutWarnings(loadout);
  warnEl.innerHTML = warns.map((w) => `<div class="warn">${esc(w)}</div>`).join('');

  // equip cards
  const cardsEl = $('equipCards');
  cardsEl.innerHTML = '';
  for (const slotId of SLOT_IDS) {
    const node = loadout[slotId];
    if (!node) continue;
    cardsEl.appendChild(equipCard(ctx, node, slotId));
  }

  // empty state + presets
  const startEl = $('loadoutStart');
  if (allEmpty) {
    startEl.innerHTML = `<div class="card start-card"><h3>${t('start.title')}</h3>
      <ol><li>${t('start.1')}</li><li>${t('start.2')}</li><li>${t('start.3')}</li></ol>
      <div class="preset-row" id="presetRowStart"></div></div>`;
    renderPresets(ctx, $('presetRowStart'));
    $('presetRow').innerHTML = '';
  } else {
    startEl.innerHTML = '';
    renderPresets(ctx, $('presetRow'));
  }
}

function renderPresets(ctx, container) {
  if (!container) return;
  container.innerHTML = '';
  for (const p of PRESETS) {
    const head = state.items[p.head], body = state.items[p.body];
    if (!head || !body || !isVisible(p.head) || !isVisible(p.body)) continue;
    const b = el('button', 'btn');
    b.textContent = `${itemShortName(head)} + ${itemShortName(body)}`;
    b.title = `${itemName(head)} + ${itemName(body)}`;
    b.addEventListener('click', () => ctx.applyPreset(p));
    container.appendChild(b);
  }
}

function durabilityEditor(ctx, node) {
  const item = state.items[node.tpl];
  const max = Number(item._props.MaxDurability) || 0;
  const wrap = el('div', 'dur-row');
  wrap.innerHTML = `<span>${t('equip.durability')}</span>
    <input type="range" min="0" max="${max}" step="0.1" value="${node.dur}">
    <span class="v"><b>${fmt1(node.dur)}</b>/${max}</span>`;
  const range = wrap.querySelector('input[type=range]');
  range.addEventListener('input', () => {
    node.dur = Number(range.value);
    wrap.querySelector('.v b').textContent = fmt1(node.dur);
    ctx.deriveArmor();
    ctx.save();
  });
  return wrap;
}

function subSlotChips(ctx, node) {
  const wrap = el('div', 'sub-slots');
  const item = state.items[node.tpl];
  const slots = (item._props.Slots) || [];
  for (const slot of slots) {
    const child = node.children[slot._name];
    const chip = el('button', 'sub-slot' + (child ? ' filled' : ''));
    const label = t(slotNameKey(slot._name)) || slot._name;
    const f = (slot._props.filters || [])[0] || {};
    const locked = !!f.locked;
    if (locked) chip.classList.add('locked');
    if (child) {
      const cItem = state.items[child.tpl];
      const cls = armorClassOf(cItem);
      chip.innerHTML = `${locked ? '🔒 ' : ''}<span style="color:${CLASS_COLORS[clamp(cls, 0, 6)]}">●</span> ${esc(label)} · ${esc(itemShortName(cItem))}`;
      chip.addEventListener('contextmenu', (e) => { e.preventDefault(); openItemDetails(ctx, child.tpl); });
      if (!locked) {
        const x = el('span', '', ' ✕');
        x.addEventListener('click', (e) => { e.stopPropagation(); ctx.unequipSub(node, slot._name); });
        chip.appendChild(x);
      }
    } else {
      chip.innerHTML = `${locked ? '🔒 ' : '+ '}${esc(label)}`;
    }
    if (!locked) chip.addEventListener('click', () => ctx.openSubPicker(node, slot._name));
    wrap.appendChild(chip);
  }
  return wrap;
}

function equipCard(ctx, node, slotId, depth = 0) {
  const item = state.items[node.tpl];
  const card = el('div', 'equip-card');
  const z = zoneImgForItem(item);
  card.innerHTML = `<div class="equip-head">
    <img src="${iconUrl(node.tpl)}" alt="" onerror="this.onerror=null;this.src='${z || ''}';this.onerror=function(){this.style.display='none'}">
    <div style="flex:1;min-width:0"><div class="nm">${esc(itemName(item))}</div>
    <div class="meta">${slotTypeLabel(slotId, item)} · ${esc(item._props.ArmorMaterial || '')} · ${(Number(item._props.Weight) || 0)} kg</div></div>
    <button class="x-btn info-btn" title="${t('picker.details')}"><svg class="ic"><use href="#i-info"/></svg></button>
  </div>`;
  card.querySelector('.info-btn').addEventListener('click', () => openItemDetails(ctx, node.tpl));
  card.appendChild(durabilityEditor(ctx, node));
  const slots = (item._props.Slots) || [];
  if (slots.length) card.appendChild(subSlotChips(ctx, node));
  // nested armor elements
  const elements = [];
  const walk = (n) => {
    for (const [name, child] of Object.entries(n.children)) {
      if (!child) continue;
      elements.push({ name, node: child });
      walk(child);
    }
  };
  walk(node);
  if (elements.length) {
    const det = el('details');
    det.open = true;
    det.innerHTML = `<summary>${t('equip.elements')}</summary>`;
    for (const { name, node: en } of elements) {
      const eItem = state.items[en.tpl];
      const locked = !!(en.slotMeta && en.slotMeta.locked);
      const label = t(slotNameKey(name)) || name;
      const sub = el('div', 'equip-card nested');
      sub.innerHTML = `<div class="equip-head"><div style="flex:1;min-width:0"><div class="nm">${locked ? esc(label) : esc(label) + ': ' + esc(itemShortName(eItem))}</div>
        <div class="meta">cl. ${armorClassOf(eItem)} · ${esc(eItem._props.ArmorMaterial || '')} · ${(Number(eItem._props.Weight) || 0)} kg</div></div></div>`;
      sub.appendChild(durabilityEditor(ctx, en));
      const eslots = (eItem._props.Slots) || [];
      if (eslots.length) sub.appendChild(subSlotChips(ctx, en));
      det.appendChild(sub);
    }
    card.appendChild(det);
  }
  return card;
}

// ---------- item picker ----------
function pickerPrefsKey(ctx, key) {
  return ctx.uiPrefs[key] || (ctx.uiPrefs[key] = {});
}

export function openPicker(ctx, slotId, subNode = null, subSlotName = null) {
  const isSub = !!subNode;
  const title = isSub
    ? `${itemShortName(state.items[subNode.tpl])} — ${t(slotNameKey(subSlotName)) || subSlotName}`
    : t('picker.title.' + slotId);
  $('pickTitle').textContent = title;
  const prefsKey = isSub ? `mod:${subNode.tpl}:${subSlotName}` : `slot:${slotId}`;
  const prefs = pickerPrefsKey(ctx, prefsKey);
  const searchInput = $('pickSearch');
  searchInput.value = prefs.q || '';
  const filtersEl = $('pickFilters');
  const bodyEl = $('pickBody');
  let candidates = isSub ? subSlotCandidates(subNode, subSlotName) : slotCandidates(slotId);
  // group body slot candidates
  const render = () => {
    const q = (searchInput.value || '').toLowerCase();
    const clsF = prefs.clsFilter ?? null;
    const matF = prefs.matFilter ?? null;
    let list = candidates.filter((it) => {
      if (q) {
        const hay = `${itemName(it)} ${itemShortName(it)} ${it._name} ${it._id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (clsF != null && maxClassOf(it) !== clsF) return false;
      if (matF != null && (it._props.ArmorMaterial || '') !== matF) return false;
      return true;
    });
    // filter chips
    const classes = [...new Set(candidates.map((it) => maxClassOf(it)))].sort((a, b) => a - b);
    const mats = [...new Set(candidates.map((it) => it._props.ArmorMaterial).filter(Boolean))].sort();
    filtersEl.innerHTML = '';
    const mkGroup = (label, values, cur, set) => {
      const g = el('div', 'chips');
      g.innerHTML = `<span class="chip-label">${label}</span>`;
      const all = el('button', 'chip-btn' + (cur == null ? ' is-on' : ''));
      all.textContent = t('picker.all');
      all.addEventListener('click', () => { set(null); render(); });
      g.appendChild(all);
      for (const v of values) {
        const b = el('button', 'chip-btn' + (cur === v ? ' is-on' : ''));
        b.textContent = String(v);
        b.addEventListener('click', () => { set(v); render(); });
        g.appendChild(b);
      }
      filtersEl.appendChild(g);
    };
    mkGroup(t('picker.classes'), classes, clsF, (v) => { prefs.clsFilter = v; });
    mkGroup(t('picker.materials'), mats, matF, (v) => { prefs.matFilter = v; });
    // cards
    bodyEl.innerHTML = '';
    if (!list.length) { bodyEl.innerHTML = `<div class="pick-empty">${t('ammo.empty')}</div>`; return; }
    const mkCard = (it) => {
      const row = el('button', 'pick-row');
      const z = zoneImgForItem(it);
      const cls = maxClassOf(it);
      const equipped = isSub ? (subNode.children[subSlotName]?.tpl === it._id) : (ctx.loadout[slotId]?.tpl === it._id);
      if (equipped) row.classList.add('is-on');
      const reasons = itemConflictsWithLoadout(it, ctx.loadout, isSub ? subNode.tpl : ctx.loadout[slotId]?.tpl);
      if (reasons.length) {
        row.disabled = true;
        row.title = reasons.join('; ');
        row.style.opacity = '0.55';
      }
      row.innerHTML = `<img src="${iconUrl(it._id)}" alt="" onerror="this.onerror=null;this.src='${z || ''}';this.onerror=function(){this.style.display='none'}">
        <span style="flex:1;min-width:0"><span class="nm">${esc(itemName(it))}</span>
        <span class="mt">cl. ${cls} · ${esc(it._props.ArmorMaterial || '')} · ${(Number(it._props.Weight) || 0)} kg</span></span>
        ${reasons.length ? '<span>✕</span>' : ''}`;
      row.addEventListener('click', () => {
        if (isSub) ctx.equipSub(subNode, subSlotName, it._id);
        else ctx.equip(slotId, it._id);
        closeModal('modal-picker');
      });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); openItemDetails(ctx, it._id); });
      return row;
    };
    if (slotId === 'body' && !isSub) {
      const vests = list.filter((it) => it._parent === '5448e54d4bdc2dcc718b4568');
      const rigs = list.filter((it) => it._parent === '5448e5284bdc2dcb718b4567');
      const listEl = el('div', 'pick-list');
      if (vests.length) {
        listEl.appendChild(el('div', 'pick-group', `<b>${t('picker.vests')}</b>`));
        vests.forEach((it) => listEl.appendChild(mkCard(it)));
      }
      if (rigs.length) {
        listEl.appendChild(el('div', 'pick-group', `<b>${t('picker.rigs')}</b>`));
        rigs.forEach((it) => listEl.appendChild(mkCard(it)));
      }
      bodyEl.appendChild(listEl);
    } else {
      const listEl = el('div', 'pick-list');
      list.forEach((it) => listEl.appendChild(mkCard(it)));
      bodyEl.appendChild(listEl);
    }
  };
  searchInput.oninput = () => { prefs.q = searchInput.value; render(); };
  render();
  openModal('modal-picker');
}

// ---------- ammo modal ----------
export function openAmmoModal(ctx) {
  const searchInput = $('ammoSearch');
  const prefs = ctx.uiPrefs.ammo || (ctx.uiPrefs.ammo = {});
  searchInput.value = prefs.q || '';
  const calSelect = $('ammoCalSelect');
  const calList = $('ammoCalList');
  const rowsEl = $('ammoRows');
  const bal = ctx.state.bal;
  let sortKey = prefs.sort || 'pen';
  let sortDir = prefs.sortDir || -1; // -1 desc
  const iconOkCount = () => state.ammoList.filter((a) => state.iconOk.get(a.tpl) === true).length;

  const render = () => {
    const q = (searchInput.value || '').toLowerCase();
    // only ammo whose icon loaded ok (once checks complete; pending icons are excluded)
    let list = state.ammoList.filter((a) => state.iconOk.get(a.tpl) === true);
    const cals = [...new Set(list.map((a) => a.cal))].sort((a, b) => a.localeCompare(b, 'en'));
    const curCal = prefs.cal || (ctx.ammoItem ? ctx.ammoItem.cal : null) || cals[0];
    // caliber list
    calList.innerHTML = '';
    const allBtn = el('button', (prefs.cal == null || prefs.cal === 'all') ? 'is-on' : '');
    allBtn.textContent = `All (${list.length})`;
    allBtn.addEventListener('click', () => { prefs.cal = 'all'; render(); });
    calList.appendChild(allBtn);
    for (const c of cals) {
      const n = list.filter((a) => a.cal === c).length;
      const b = el('button', curCal === c ? 'is-on' : '');
      b.textContent = `${c} (${n})`;
      b.addEventListener('click', () => { prefs.cal = c; render(); });
      calList.appendChild(b);
    }
    calSelect.innerHTML = '';
    for (const c of ['all', ...cals]) {
      const o = document.createElement('option');
      o.value = c; o.textContent = c === 'all' ? `All (${list.length})` : `${c} (${list.filter((a) => a.cal === c).length})`;
      calSelect.appendChild(o);
    }
    calSelect.value = prefs.cal || curCal;
    calSelect.onchange = () => { prefs.cal = calSelect.value; render(); };
    // filter + sort (a non-empty search spans all calibers — it matches
    // caliber + display caliber + name, so scoping it to one caliber would
    // make most queries return nothing)
    let rows = list;
    const activeCal = prefs.cal && prefs.cal !== 'all' ? prefs.cal : curCal;
    if (!q) {
      if (prefs.cal && prefs.cal !== 'all') rows = rows.filter((a) => a.cal === prefs.cal);
      else if (activeCal && prefs.cal == null) rows = rows.filter((a) => a.cal === activeCal);
    }
    if (q) rows = rows.filter((a) => a.q.includes(q));
    const maxPen = Math.max(1, ...rows.map((a) => a.pen));
    const maxDmg = Math.max(1, ...rows.map((a) => a.dmg));
    const keyFn = {
      pen: (a) => a.pen, dmg: (a) => a.dmg,
      ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((c) => [`cl${c}`, (a) => classPenChance(bal, c, a.pen)])),
    }[sortKey] || ((a) => a.pen);
    rows = [...rows].sort((a, b) => (keyFn(b) - keyFn(a)) * -sortDir || a.name.localeCompare(b.name));
    // sort headers
    document.querySelectorAll('.ammo-cols .k-sort').forEach((h) => {
      h.classList.toggle('is-on', h.dataset.sort === sortKey);
      h.onclick = () => {
        if (sortKey === h.dataset.sort) sortDir = -sortDir;
        else { sortKey = h.dataset.sort; sortDir = -1; }
        prefs.sort = sortKey; prefs.sortDir = sortDir;
        render();
      };
    });
    rowsEl.innerHTML = '';
    if (!rows.length) { rowsEl.innerHTML = `<div class="pick-empty">${t('ammo.empty')}</div>`; return; }
    for (const a of rows) {
      const item = state.items[a.tpl];
      const pc = item._props.ProjectileCount ?? 1;
      const row = el('button', 'ammo-row' + (ctx.state.ammoTpl === a.tpl ? ' is-on' : ''));
      const cells = [1, 2, 3, 4, 5, 6].map((c) => {
        const v = classPenChance(bal, c, a.pen);
        const cls = v <= 0 ? 'none' : v >= 95 ? 'sure' : v >= 50 ? 'likely' : 'unlikely';
        return `<span class="cls-cell ${cls}" title="${t('ammo.clsTip')}">${v}%</span>`;
      }).join('');
      row.innerHTML = `<img src="${iconUrl(a.tpl)}" alt="" loading="lazy">
        <span><span class="nm">${esc(a.name)}${pc > 1 ? ' ×' + pc : ''}</span><span class="cl">${esc(a.cal)}</span></span>
        <span class="num">${a.pen}</span><span class="num">${a.dmg}</span>
        <span class="cls-cells">${cells}</span>`;
      row.addEventListener('click', () => { ctx.setAmmo(a.tpl); closeModal('modal-ammo'); });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); openItemDetails(ctx, a.tpl); });
      rowsEl.appendChild(row);
    }
  };
  searchInput.oninput = () => { prefs.q = searchInput.value; render(); };
  // re-render when pending icon checks resolve
  const pending = state.ammoList.filter((a) => !state.iconOk.has(a.tpl));
  if (pending.length) {
    preloadIcons(pending.map((a) => a.tpl)).then(() => {
      if (!$('modal-ammo').hidden) render();
    });
  }
  render();
  openModal('modal-ammo');
}

// ---------- ammo card ----------
export function renderAmmoCard(ctx) {
  const item = ctx.ammoItem;
  const p = item ? item._props : {};
  $('ammoName').textContent = item ? itemName(item) : '—';
  $('ammoCal').textContent = item ? ctx.ammoCal : '';
  const pen = p.PenetrationPower ?? 0, dmg = p.Damage ?? 0;
  $('ammoPenV').textContent = pen;
  $('ammoDmgV').textContent = dmg;
  $('ammoPenBar').firstElementChild.style.width = `${Math.min(100, Math.round(pen / 70 * 100))}%`;
  $('ammoDmgBar').firstElementChild.style.width = `${Math.min(100, Math.round(dmg / 100 * 100))}%`;
  const icon = $('ammoIcon');
  icon.innerHTML = item ? `<img src="${iconUrl(item._id)}" alt="">` : '';
  const pc = p.ProjectileCount ?? 1;
  $('targetAmmo').textContent = item ? `${itemShortName(item)}${pc > 1 ? ' ×' + pc : ''}` : '—';
  $('targetAmmoStats').textContent = item ? `Pen ${pen} / Dmg ${dmg}` : '';
  $('randPenChk').checked = ctx.state.randPen;
  const dispField = $('dispField');
  if (pc > 1) dispField.classList.remove('is-hidden');
  else dispField.classList.add('is-hidden');
  $('dispRange').value = ctx.state.dispersion;
  $('rollHelp').textContent = ctx.state.randPen ? t('ammo.randomHelp') : t('ammo.fixedHelp');
}

// ---------- health ----------
const HP_POS = {
  Head: ['50%', '2%'], Chest: ['50%', '27%'], RightArm: ['22%', '47%'],
  Stomach: ['50%', '64%'], LeftArm: ['78%', '47%'], RightLeg: ['22%', '86%'], LeftLeg: ['78%', '86%'],
};
export function renderHealth(ctx) {
  const h = ctx.health;
  const labels = $('hpLabels');
  labels.innerHTML = '';
  const HP_KEY = { Head: 'head', Chest: 'chest', RightArm: 'rarm', Stomach: 'stomach', LeftArm: 'larm', RightLeg: 'rleg', LeftLeg: 'lleg' };
  for (const part of ['Head', 'Chest', 'RightArm', 'Stomach', 'LeftArm', 'RightLeg', 'LeftLeg']) {
    const cur = h[part].cur, max = h[part].max;
    const frac = max > 0 ? cur / max : 0;
    const row = el('div', 'hp-row');
    row.dataset.part = part;
    row.style.left = HP_POS[part][0];
    row.style.top = HP_POS[part][1];
    const v = frac < 0.5 ? Math.ceil(cur) : Math.floor(cur);
    const barCls = frac <= 0 ? 'bar-low' : frac < 0.5 ? 'bar-mid' : '';
    row.innerHTML = `<span class="cap">${t('hp.' + HP_KEY[part])}</span>
      <span class="row"><span class="bar"><i class="${barCls}" style="width:${Math.round(frac * 100)}%"></i></span><span class="v">${v}/${max}</span></span>`;
    labels.appendChild(row);
  }
  // figure tint
  document.querySelectorAll('.hp-fig [data-part]').forEach((el2) => {
    const part = el2.dataset.part;
    const frac = h[part].max > 0 ? h[part].cur / h[part].max : 0;
    el2.setAttribute('class', frac <= 0 ? 'hp-dead' : frac < 0.33 ? 'hp-low' : frac < 0.66 ? 'hp-mid' : 'hp-good');
  });
  const totalCur = Object.values(h).reduce((s, x) => s + x.cur, 0);
  const totalMax = Object.values(h).reduce((s, x) => s + x.max, 0);
  $('hpTotal').innerHTML = `<b class="mono">${Math.floor(totalCur)}</b><span class="dim mono">/${totalMax}</span>`;
  $('deadBanner').classList.toggle('is-hidden', !ctx.dead);
  // editor fields
  const fields = $('hpFields');
  if (!fields.children.length) {
    for (const part of ['Head', 'Chest', 'RightArm', 'Stomach', 'LeftArm', 'RightLeg', 'LeftLeg']) {
      const lab = el('label');
      lab.innerHTML = `${t('hp.' + HP_KEY[part])} <input type="number" min="1" max="9999" step="1" data-part="${part}" value="${h[part].max}">`;
      fields.appendChild(lab);
    }
  }
}

export function readHpEditor() {
  const out = {};
  document.querySelectorAll('#hpFields input').forEach((inp) => {
    const v = parseInt(inp.value, 10);
    if (Number.isInteger(v) && v >= 1 && v <= 9999) out[inp.dataset.part] = v;
  });
  return out;
}

// ---------- shot log ----------
function verdictOf(shot) {
  let pierced = 0, held = 0, deflected = 0, flesh = 0, hits = 0;
  for (const pellet of shot.pellets) {
    for (const line of pellet.lines) {
      const r = line.result;
      if (!r || r.state === 'Exit') continue;
      hits++;
      let hasOutcome = false;
      for (const e of r.layerEntries) {
        if (e.outcome === 'penetrated') { pierced++; hasOutcome = true; }
        else if (e.outcome === 'blocked') { held++; hasOutcome = true; }
        else if (e.outcome === 'deflected') { deflected++; hasOutcome = true; }
      }
      if (!hasOutcome && r.bodyDamage > 0) flesh++;
    }
  }
  if (hits === 0) return 'miss';
  if (pierced > 0) return 'pen';
  if (held > 0) return 'block';
  if (deflected > 0) return 'rico';
  if (flesh > 0) return 'flesh';
  return 'stop';
}

const VERDICT_TEXT = { pen: 'verdict.pen', block: 'verdict.block', rico: 'verdict.rico', flesh: 'verdict.flesh', miss: 'verdict.miss', stop: 'verdict.stop' };

function hopsLine(shot) {
  const pellets = shot.pellets;
  if (pellets.length > 1) {
    const hits = pellets.filter((p) => p.lines.length > 0).length;
    const misses = pellets.length - hits;
    let s = `${hits} ${t('log.hits')} · ${misses} ${t('log.misses')}`;
    let pierced = 0, held = 0;
    for (const p of pellets) for (const l of p.lines) {
      for (const e of l.result.layerEntries) {
        if (e.outcome === 'penetrated') pierced++;
        else if (e.outcome === 'blocked') held++;
      }
    }
    if (pierced + held > 0) s += ` · ${t('log.armorPen')} ${pierced}/${pierced + held}`;
    return s;
  }
  const lines = pellets[0]?.lines || [];
  const zones = [];
  for (const line of lines) {
    const r = line.result;
    const hit = line.hit;
    let z;
    if (hit.plateName) {
      const prot = r.layerEntries[0]?.layer;
      z = `plate ${prot ? prot.shortName : (t(`part.${hit.collider.bodyPart}`) || hit.collider.bodyPart)}`;
    } else {
      z = t(`part.${hit.collider.bodyPart}`) || hit.collider.bodyPart;
    }
    if (zones.length && zones[zones.length - 1].z === z) continue;
    zones.push({ z, line });
  }
  return zones.map(({ z, line }) => {
    const r = line.result;
    let suffix = '';
    if (r.state === 'StopHit' && line.bullet.blockedBy) suffix = ` <b>${t('hop.stop')}</b>`;
    else if (r.state === 'Ricochet') suffix = ` <b>${t('hop.rico')}</b>`;
    return z + suffix;
  }).join(' → ');
}

export function renderLog(ctx) {
  const list = $('shotList');
  $('shotCount').textContent = String(ctx.shots.length);
  list.innerHTML = '';
  if (!ctx.shots.length) {
    list.innerHTML = `<div class="shot-empty">No shots yet — click the model to fire.</div>`;
    return;
  }
  ctx.shots.slice(0, 50).forEach((shot, i) => {
    const verdict = verdictOf(shot);
    const row = el('button', 'shot-row');
    const pc = shot.pelletCount > 1 ? ` ×${shot.pelletCount}` : '';
    const total = shot.dmgTotal;
    row.innerHTML = `<span class="n">${ctx.shots.length - i}</span>
      <span class="info"><span class="t">${esc(shot.ammoName)}${pc} → ${esc(shot.mainPart)}${shot.dead ? ' · DEAD' : ''}</span>
      <span class="s">${esc(hopsLine(shot))}</span></span>
      <span class="dmg ${verdict === 'block' ? 'blocked' : ''}">${total > 0 ? fmt1(total) : '0'}</span>`;
    row.addEventListener('click', () => ctx.openShotModal(shot));
    list.appendChild(row);
  });
}

// ---------- inspector ----------
export function renderInspector(ctx, mesh) {
  const insp = $('inspector');
  if (!mesh) { insp.classList.add('is-hidden'); ctx.viewer.select(null); return; }
  const col = mesh.userData.collider;
  const rawCol = mesh.userData.rawCollider || col;
  const part = col.bodyPart || mesh.userData.parentPlate?.bodyPart || '';
  $('inspZone').textContent = `${t('part.' + part) || part} · ${rawCol.name}`;
  const prot = mesh.userData.protect;
  const comps = ctx.comps;
  const covering = comps.filter((c) => {
    if (mesh.userData.isPlate || mesh.userData.isChild) return c.plateColliders.includes(mesh.userData.plateName);
    return c.zones.includes(col.colliderType);
  });
  if (prot) {
    let txt = `${prot.name} · cl. ${prot.cls} · ${fmt1(prot.dur)}/${prot.max} ${t('dur.short')}`;
    const others = covering.filter((c) => (c.shortName || c.name) !== prot.name);
    if (others.length) txt += ` — ${t('insp.also')}: ` + others.map((c) => `${c.shortName || c.name} cl. ${c.armorClass}`).join(', ');
    $('inspProt').textContent = txt;
  } else {
    $('inspProt').textContent = t('insp.none');
  }
  $('inspType').textContent = (mesh.userData.isPlate || mesh.userData.isChild) ? t('insp.plate') : t('insp.body');
  const order = ['name', 'bodyPart', 'colliderType', 'shape', 'material', 'hitType', 'armorPlateType',
    'penetrationLevel', 'penetrationChance', 'penetrationDamageMod', 'ricochetChance',
    'fragmentationChance', 'deviationChance', 'deviation'];
  const table = $('inspTable');
  table.innerHTML = order.map((k) => {
    const v = col[k];
    if (v == null || v === '') return '';
    return `<tr><td>${k}</td><td>${esc(String(v))}</td></tr>`;
  }).join('');
  insp.classList.remove('is-hidden');
  ctx.viewer.select(mesh);
}

// ---------- probe / rangefinder ----------
export function probeHtml(ctx, hit, angleDeg, rangeText) {
  const bal = ctx.state.bal;
  const ammo = ctx.ammoItem;
  const pen = ammo ? (ammo._props.PenetrationPower ?? 0) : 0;
  const hitLayers = ctx.layersForHit ? ctx.layersForHit(hit) : [];
  const part = hit.collider.bodyPart || '';
  let html = `<b>${t('part.' + part) || part}</b> · ${t('sd.angle')} ${Math.round(angleDeg)}°`;
  let rico = 1;
  let anyRico = false;
  for (const l of hitLayers) {
    const p = l.ricochet || { x: 0, y: 0, z: 0 };
    if (p.x > 0 && angleDeg > p.z) {
      anyRico = true;
      rico *= (1 - lerp(p.x, p.y, (angleDeg - p.z) / (90 - p.z)));
    }
  }
  if (anyRico) html += ` · ${t('pt.rico')} ${Math.round((1 - rico) * 100)}%`;
  html += `<br>${t('pt.bullet')} ${pen}`;
  if (!hitLayers.length) {
    html += `<br>${t('insp.none')}`;
  } else {
    let total = 1;
    for (const l of hitLayers) {
      const { RR } = hn(bal, l.durability, l.maxDurability, l.armorClass, pen);
      const ch = gn(RR, pen);
      html += `<br>${esc(l.shortName || l.name)} cl.${l.armorClass} ${fmt1(RR)} ${fmt1(ch)}%`;
      total *= ch / 100;
    }
    if (hitLayers.length > 1) html += `<br>${t('pen.total')}: ${fmt1(total * 100)}%`;
  }
  if (rangeText) html += `<br>${t('pt.range')}: ${rangeText}`;
  return html;
}

// ---------- legend ----------
export function renderLegend(ctx) {
  const legend = $('vpLegend');
  const viewer = ctx.viewer;
  const vis = viewer.meshes.filter((m) => m.visible);
  const mode = viewer.colorMode;
  let html = '';
  if (mode === 'class') {
    const classes = [...new Set(vis.filter((m) => m.userData.protect).map((m) => m.userData.protect.cls))].sort((a, b) => a - b);
    if (!viewer.opts.platesOnly) html += `<span class="lg"><span class="sw" style="background:${UNPROTECTED_COLOR}"></span>${t('legend.none')}</span>`;
    for (const c of classes) html += `<span class="lg"><span class="sw" style="background:${CLASS_COLORS[clamp(c, 0, 6)]}"></span>cl. ${c}</span>`;
  } else if (mode === 'durability') {
    for (const [pct, hue] of [[0, 0], [25, 0.083], [50, 0.167], [75, 0.25], [100, 0.33]]) {
      const col = '#' + new THREE.Color().setHSL(hue, 0.65, 0.5).getHexString();
      html += `<span class="lg"><span class="sw" style="background:${col}"></span>${pct}%</span>`;
    }
  } else if (mode === 'rr') {
    const ranges = [['RR < 10', '#9E9E9E'], ['RR 10–19', '#9E9E9E'], ['RR 20–29', '#9E9E9E'],
      ['RR 30–39', '#58D658'], ['RR 40–49', '#FFD24A'], ['RR 50–59', '#FF9D3C'], ['RR 60+', '#FF5C5C']];
    html += ranges.map(([label, c]) => `<span class="lg"><span class="sw" style="background:${c}"></span>${label}</span>`).join('');
  } else if (mode === 'parts') {
    const parts = [...new Set(vis.filter((m) => !m.userData.isPlate && !m.userData.isChild).map((m) => m.userData.collider.bodyPart))];
    const PC = { Head: '#E06C75', Chest: '#C7A94E', Stomach: '#61AFEF', LeftArm: '#6FBF73', RightArm: '#98C379', LeftLeg: '#B16286', RightLeg: '#D19A66' };
    for (const p of parts) {
      html += `<span class="lg"><span class="sw" style="background:${PC[p] || '#888'}"></span>${t('part.' + p) || p}</span>`;
    }
    html += `<span class="lg"><span class="sw" style="background:#FF7A00"></span>${t('legend.plate')}</span>`;
  }
  legend.innerHTML = html;
}

// ---------- hit labels ----------
export function addHitLabels(ctx, shot) {
  const host = $('viewport');
  const byPart = new Map();
  for (const pellet of shot.pellets) {
    for (const line of pellet.lines) {
      const r = line.result;
      if (!r || r.bodyDamage <= 0) continue;
      const part = r.bodyPart;
      if (!byPart.has(part)) byPart.set(part, { point: line.hit.point, dmg: 0, count: 0, lethal: false, verdict: '' });
      const e = byPart.get(part);
      e.dmg += r.bodyDamage;
      e.count++;
      if (line.lethal) e.lethal = true;
    }
  }
  for (const [part, e] of byPart) {
    const label = el('div', 'hit-label');
    label.innerHTML = `<span>${t('part.' + part) || part} ×${e.count} · ${e.lethal ? 'DEAD · ' : ''}${fmt1(e.dmg)} ${t('log.dmg')}</span><button class="x-btn">✕</button>`;
    label.querySelector('button').addEventListener('click', () => { label.remove(); ctx.viewer.labels = ctx.viewer.labels.filter((l) => l.el !== label); });
    host.appendChild(label);
    const rec = { el: label, point: e.point };
    ctx.viewer.labels.push(rec);
  }
  // de-overlap: push overlapping labels down
  const labels = ctx.viewer.labels;
  for (let i = 0; i < labels.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = labels[j].el.getBoundingClientRect(), b = labels[i].el.getBoundingClientRect();
      if (a.left < b.right && b.left < a.right && Math.abs(a.top - b.top) < a.height + 4) {
        labels[i].offsetY = (labels[i].offsetY || 0) + (a.height + 4);
      }
    }
  }
}

export function reprojectLabels(ctx) {
  const viewer = ctx.viewer;
  for (const l of viewer.labels) {
    const p = viewer.project(l.point);
    if (p.behind) { l.el.style.display = 'none'; continue; }
    l.el.style.display = 'flex';
    l.el.style.left = `${p.x}px`;
    l.el.style.top = `${p.y + (l.offsetY || 0)}px`;
  }
}

export function clearHitLabels(ctx) {
  for (const l of ctx.viewer.labels) l.el.remove();
  ctx.viewer.labels = [];
}
