// Boot, state, persistence, shot flow, pointer handling.
import { t } from './i18n.js';
import { state as data, loadCoreData, loadLocale, itemName, itemShortName,
  preloadIcons, armorClassOf, AMMO_PARENT } from './data.js';
import { SLOT_IDS, PRESETS, makeNode, serializeNode, restoreNode,
  flattenComponents, layersForHit as layersForHitFn, repairAll } from './loadout.js';
import { simulateShot, applyDamage, freshHealth, isDead, gn, hn, DEFAULT_BALLISTICS } from './sim.js';
import { Viewer } from './viewer.js';
import * as ui from './ui.js';
import { shotDetailsHtml } from './details.js';

const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

const LS_MAIN = 'tas-v1';
const LS_UI = 'tas-ui-v1';
const DEFAULT_AMMO = '54527ac44bdc2d36668b4567';
export const LANGS = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'id', 'it', 'ja', 'ko', 'pl', 'pt', 'ro', 'ru', 'sk', 'th', 'tr', 'vn', 'zh'];

const ctx = {
  state: {
    lang: 'en', randPen: false, dispersion: 5, frameDt: 1 / 60,
    showRange: false, showSteps: false, colorMode: 'class',
    showModel: true, showHit: true, platesOnly: false, modelOcclusion: false,
    opModel: 1, opHit: 0.42, hints: true, penProbe: false,
    ammoTpl: null, healthMax: {}, bal: null,
  },
  loadout: { head: null, face: null, eyes: null, body: null },
  comps: [],
  health: null,
  dead: false,
  shots: [],
  uiPrefs: {},
  viewer: null,
  ammoItem: null,
  ammoCal: '',
};

// ---------- persistence ----------
function save() {
  try {
    const loadout = {};
    for (const id of SLOT_IDS) loadout[id] = serializeNode(ctx.loadout[id]);
    localStorage.setItem(LS_MAIN, JSON.stringify({
      loadout, ammoTpl: ctx.state.ammoTpl, lang: ctx.state.lang,
      randPen: ctx.state.randPen, frameDt: ctx.state.frameDt,
      showRange: ctx.state.showRange, showSteps: ctx.state.showSteps,
      colorMode: ctx.state.colorMode, showModel: ctx.state.showModel,
      showHit: ctx.state.showHit, platesOnly: ctx.state.platesOnly,
      modelOcclusion: ctx.state.modelOcclusion, opModel: ctx.state.opModel,
      opHit: ctx.state.opHit, hints: ctx.state.hints, healthMax: ctx.state.healthMax,
    }));
    localStorage.setItem(LS_UI, JSON.stringify(ctx.uiPrefs));
  } catch (e) { /* storage unavailable */ }
}
function saveUiPrefs() {
  try { localStorage.setItem(LS_UI, JSON.stringify(ctx.uiPrefs)); } catch (e) { /* ignore */ }
}
function loadUiPrefs() {
  try { ctx.uiPrefs = JSON.parse(localStorage.getItem(LS_UI) || '{}') || {}; } catch (e) { ctx.uiPrefs = {}; }
}
ctx.save = save;

function b64urlEncode(obj) {
  const s = btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(decodeURIComponent(escape(atob(s))));
}

function restoreState() {
  const params = new URLSearchParams(location.search);
  const amParam = params.get('am');
  // Standalone ?am=<tpl> (e.g. from the matrix): open the sim with that ammo
  // selected. Validated as an ammo template; applied after the saved state so
  // it wins over localStorage, then persisted and stripped from the URL so a
  // later reload doesn't resurrect a stale choice. (The ?lo= share branch
  // above already handles am itself and is left untouched.)
  const applyAmParam = () => {
    if (amParam && data.items[amParam]?._parent === AMMO_PARENT) {
      ctx.state.ammoTpl = amParam;
      history.replaceState(null, '', location.pathname);
      save();
      return true;
    }
    return false;
  };
  const lo = params.get('lo');
  if (lo) {
    try {
      const loadoutData = b64urlDecode(lo);
      for (const id of SLOT_IDS) ctx.loadout[id] = restoreNode(loadoutData[id]);
      const am = params.get('am');
      if (am && data.items[am]) ctx.state.ammoTpl = am;
      history.replaceState(null, '', location.pathname);
      return;
    } catch (e) { console.warn('bad share link', e); }
  }
  const hash = location.hash;
  if (hash.startsWith('#equip=')) {
    const parts = hash.slice(7).split('.');
    if (parts[0] && data.items[parts[0]]) {
      const node = makeNode(parts[0]);
      ctx.loadout.body = node;
      if (parts[1]) {
        for (const [name, child] of Object.entries(node.children)) {
          const desc = child?.slotMeta;
          void desc;
        }
        // find a sub-slot whose filter contains parts[1]
        const item = data.items[parts[0]];
        for (const slot of (item._props.Slots || [])) {
          const f = (slot._props.filters || [])[0] || {};
          if ((f.Filter || []).includes(parts[1])) {
            node.children[slot._name] = makeNode(parts[1]);
            break;
          }
        }
      }
    }
    history.replaceState(null, '', location.pathname);
    applyAmParam();
    return;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(LS_MAIN) || 'null');
    if (saved) {
      Object.assign(ctx.state, {
        lang: saved.lang, randPen: !!saved.randPen,
        frameDt: clamp(saved.frameDt || 1 / 60, 1 / 240, 0.05),
        showRange: !!saved.showRange, showSteps: !!saved.showSteps,
        colorMode: ['class', 'durability', 'parts', 'rr'].includes(saved.colorMode) ? saved.colorMode : 'class',
        showModel: saved.showModel !== false, showHit: saved.showHit !== false,
        platesOnly: !!saved.platesOnly, modelOcclusion: !!saved.modelOcclusion,
        opModel: clamp(saved.opModel ?? 1, 0, 1), opHit: clamp(saved.opHit ?? 0.42, 0, 1),
        hints: saved.hints !== false, healthMax: saved.healthMax || {},
      });
      if (saved.colorMode === 'protection') ctx.state.colorMode = 'class';
      for (const id of SLOT_IDS) ctx.loadout[id] = restoreNode(saved.loadout?.[id]);
      if (saved.ammoTpl && data.items[saved.ammoTpl]) ctx.state.ammoTpl = saved.ammoTpl;
      applyAmParam();
      return;
    }
  } catch (e) { /* ignore */ }
  // defaults: language from browser
  const nav = navigator.languages || [navigator.language];
  for (const l of nav) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (LANGS.includes(code)) { ctx.state.lang = code; break; }
  }
  applyAmParam();
}

// ---------- armor derivation ----------
function deriveArmor() {
  ctx.comps = flattenComponents(ctx.loadout);
  if (ctx.viewer) {
    ctx.viewer.updateArmor(ctx.comps, ctx.state.bal, ctx.ammoItem ? (ctx.ammoItem._props.PenetrationPower ?? 1) : 1);
  }
  ui.renderLegend(ctx);
}
ctx.deriveArmor = deriveArmor;

ctx.layersForHit = (hit) => layersForHitFn(ctx.comps, hit);

// ---------- loadout actions ----------
ctx.equip = (slotId, tpl) => {
  ctx.loadout[slotId] = makeNode(tpl);
  afterLoadoutChange();
};
ctx.unequip = (slotId) => {
  ctx.loadout[slotId] = null;
  afterLoadoutChange();
};
ctx.equipSub = (node, slotName, tpl) => {
  node.children[slotName] = makeNode(tpl, node.children[slotName]?.slotMeta || null);
  // restore slot meta from the parent item's slot descriptor
  const parent = data.items[node.tpl];
  const slot = (parent._props.Slots || []).find((s) => s._name === slotName);
  if (slot) {
    const f = (slot._props.filters || [])[0] || {};
    node.children[slotName].slotMeta = {
      name: slotName, required: !!slot._required, locked: !!f.locked,
      filter: f.Filter || [], defaultTpl: f.Plate || null,
      zones: f.armorColliders || [], plateColliders: f.armorPlateColliders || [],
      bluntSoft: !!f.bluntDamageReduceFromSoftArmor,
    };
  }
  afterLoadoutChange();
};
ctx.unequipSub = (node, slotName) => {
  node.children[slotName] = null;
  afterLoadoutChange();
};
ctx.applyPreset = (preset) => {
  for (const id of SLOT_IDS) ctx.loadout[id] = null;
  if (data.items[preset.head]) ctx.loadout.head = makeNode(preset.head);
  if (data.items[preset.body]) ctx.loadout.body = makeNode(preset.body);
  afterLoadoutChange();
};
function afterLoadoutChange() {
  deriveArmor();
  ui.renderLoadout(ctx);
  ui.renderLegend(ctx);
  updateResetHot();
  save();
}

ctx.setAmmo = (tpl) => {
  ctx.state.ammoTpl = tpl;
  ctx.ammoItem = data.items[tpl] || null;
  ctx.ammoCal = ctx.ammoItem ? (ctx.ammoItem._props.Caliber || '').replace(/^Caliber/, '') : '';
  ui.renderAmmoCard(ctx);
  if (ctx.viewer) ctx.viewer.updateArmor(ctx.comps, ctx.state.bal, ctx.ammoItem ? (ctx.ammoItem._props.PenetrationPower ?? 1) : 1);
  save();
};

ctx.openPicker = (slotId) => ui.openPicker(ctx, slotId);
ctx.openSubPicker = (node, slotName) => ui.openPicker(ctx, null, node, slotName);
ctx.openShotModal = (shot) => {
  $('lastShotDetails').innerHTML = shotDetailsHtml(shot);
  ui.openModal('modal-shot');
};

// ---------- health / reset ----------
function initHealth() {
  ctx.health = freshHealth(ctx.state.bal, ctx.state.healthMax);
  ctx.dead = false;
  ui.renderHealth(ctx);
  updateResetHot();
}
ctx.heal = () => {
  initHealth();
  save();
};
ctx.resetTest = () => {
  initHealth();
  repairAll(ctx.loadout);
  ctx.shots = [];
  ctx.viewer.clearTrajectories();
  ui.clearHitLabels(ctx);
  ui.renderLog(ctx);
  ui.renderLoadout(ctx);
  deriveArmor();
  $('lastShot').disabled = true;
  $('lastShotText').textContent = t('shot.ready');
  updateResetHot();
  save();
};
ctx.clearTraj = () => {
  ctx.shots = [];
  ctx.viewer.clearTrajectories();
  ui.clearHitLabels(ctx);
  ui.renderLog(ctx);
  $('lastShot').disabled = true;
  $('lastShotText').textContent = t('shot.ready');
};
function updateResetHot() {
  const hpBelow = Object.values(ctx.health || {}).some((h) => h.cur < h.max);
  const worn = ctx.comps.some((c) => c.durability < c.maxDurability);
  $('btnResetAll').classList.toggle('hot', hpBelow || worn);
}

// ---------- shot flow ----------
function fireShot(nx, ny) {
  const viewer = ctx.viewer;
  if (!viewer || !ctx.ammoItem) return;
  const aimPoint = viewer.cameraRayAim(nx, ny);
  const origin = viewer.shooterOrigin();
  const dir = [aimPoint[0] - origin[0], aimPoint[1] - origin[1], aimPoint[2] - origin[2]];
  const len = Math.hypot(...dir) || 1;
  const aimDir = dir.map((v) => v / len);
  const ammoProps = ctx.ammoItem._props;
  const pelletCount = Math.max(1, ammoProps.ProjectileCount ?? 1);
  const { pellets } = simulateShot({
    bal: ctx.state.bal, ammoProps, origin, aimDir, pelletCount,
    dispersion: ctx.state.dispersion, randomPen: ctx.state.randPen,
    frameDt: ctx.state.frameDt,
    raycastSegment: (s, d, f) => viewer.raycastSegment(s, d, f),
    layersForHit: (hit) => layersForHitFn(ctx.comps, hit),
    rand: Math.random,
  });
  const wasDead = ctx.dead;
  const shot = {
    id: Date.now(), time: new Date(), ammoName: itemShortName(ctx.ammoItem),
    ammoTpl: ctx.state.ammoTpl, pelletCount, pellets,
    dmgTotal: 0, dmgByPart: {}, mainPart: '—', dead: false, killedBy: null, wear: [],
  };
  const wearByNode = new Map();
  let range = 0;
  for (const pellet of pellets) {
    for (const line of pellet.lines) {
      const r = line.result;
      const hit = line.hit;
      range = Math.max(range, Math.hypot(hit.point[0] - origin[0], hit.point[1] - origin[1], hit.point[2] - origin[2]));
      hit.range = Math.hypot(hit.point[0] - origin[0], hit.point[1] - origin[1], hit.point[2] - origin[2]);
      // trajectory
      const color = line.isRoot ? '#7FE3FF' : viewer.stateColorForLine(line);
      viewer.addTrajectory(line.history, color, ctx.state.showSteps);
      if (hit.mesh) viewer.flash(hit.mesh);
      // wear collection
      for (const e of r.layerEntries) {
        if (e.wear > 0) {
          const node = e.layer.node;
          const cur = wearByNode.get(node) || { name: e.layer.shortName || e.layer.name, wear: 0, before: 0, after: 0 };
          cur.wear += e.wear;
          cur.before += (e.durAfter ?? 0) + e.wear;
          cur.after += e.durAfter ?? 0;
          wearByNode.set(node, cur);
        }
      }
      // HP
      if (hit.isForward && !r.avoid && r.bodyDamage > 0 && r.bodyPart) {
        const res = applyDamage(ctx.state.bal, ctx.health, r.bodyPart, r.bodyDamage);
        line.spread = res.spread;
        shot.dmgTotal += r.bodyDamage;
        shot.dmgByPart[r.bodyPart] = (shot.dmgByPart[r.bodyPart] || 0) + res.dealt;
        for (const s of res.spread) shot.dmgByPart[s.part] = (shot.dmgByPart[s.part] || 0) + s.amount;
        if (res.dead && !wasDead && !shot.killedBy) {
          line.lethal = true;
          shot.killedBy = `${r.bodyPart}, ${hit.collider.colliderType}${hit.plateName ? ' [' + hit.plateName + ']' : ''} (${hit.collider.name})`;
        }
        if (res.dead) shot.dead = true;
      }
    }
    if (pellet.miss && pellet.missHistory) {
      viewer.addTrajectory(pellet.missHistory, '#5A6068', ctx.state.showSteps);
    }
  }
  ctx.dead = isDead(ctx.health);
  if (ctx.dead) shot.dead = true;
  // main part
  let bestPart = null, bestDmg = 0;
  for (const [part, dmg] of Object.entries(shot.dmgByPart)) {
    if (dmg > bestDmg) { bestDmg = dmg; bestPart = part; }
  }
  shot.mainPart = bestPart ? (t('part.' + bestPart) || bestPart)
    : (pellets[0]?.lines[0] ? (t('part.' + pellets[0].lines[0].result.bodyPart) || pellets[0].lines[0].result.bodyPart) : '—');
  shot.wear = [...wearByNode.values()].sort((a, b) => b.wear - a.wear).slice(0, 2);
  // sync durability back to nodes
  for (const comp of ctx.comps) comp.node.dur = comp.durability;
  ctx.shots.unshift(shot);
  if (ctx.shots.length > 50) ctx.shots.length = 50;
  // last-shot button
  const lastBtn = $('lastShot');
  lastBtn.disabled = false;
  const verdict = shot.dead ? 'DEAD' : (bestPart ? `${fmt1(shot.dmgTotal)} damage` : 'Miss');
  $('lastShotText').textContent = `${shot.ammoName} → ${shot.mainPart} · ${verdict}`;
  lastBtn.onclick = () => ctx.openShotModal(shot);
  // refresh
  deriveArmor();
  ui.renderLoadout(ctx);
  ui.renderHealth(ctx);
  ui.renderLog(ctx);
  ui.addHitLabels(ctx, shot);
  ui.renderLegend(ctx);
  updateResetHot();
  save();
}
const fmt1 = (n) => (Math.round(n * 10) / 10).toString();

// ---------- pointer handling ----------
function wirePointer() {
  const host = $('canvasHost');
  const viewer = ctx.viewer;
  let downInfo = null;
  let holdTimer = null;
  let holdFired = false;
  const clearHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
  host.tabIndex = 0;

  host.addEventListener('pointerdown', (e) => {
    downInfo = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, moved: false };
    holdFired = false;
    const delay = e.pointerType === 'touch' ? 500 : 300;
    holdTimer = setTimeout(() => {
      if (downInfo && !downInfo.moved) {
        holdFired = true;
        inspectAt(e);
      }
    }, delay);
  });
  host.addEventListener('pointermove', (e) => {
    if (downInfo && Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) > 6) {
      downInfo.moved = true;
      clearHold();
    }
    if (e.pointerType !== 'touch' && !downInfo) hoverAt(e);
  });
  const up = (e) => {
    clearHold();
    if (!downInfo) return;
    const dt = performance.now() - downInfo.t;
    const moved = Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) > 6;
    if (!moved && !holdFired) {
      if (e.button === 2 || e.shiftKey) inspectAt(e);
      else if (e.button === 0 && dt < 300) {
        const ndc = viewer.ndcFromEvent(e);
        fireShot(ndc.x, ndc.y);
      }
    }
    downInfo = null;
  };
  host.addEventListener('pointerup', up);
  host.addEventListener('pointercancel', () => { clearHold(); downInfo = null; });
  host.addEventListener('contextmenu', (e) => e.preventDefault());
  host.addEventListener('pointerleave', () => {
    $('penTip').hidden = true;
    $('rangeTip').hidden = true;
  });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fireShot(0, 0);
    }
  });

  function inspectAt(e) {
    const ndc = viewer.ndcFromEvent(e);
    const hits = viewer.raycastVisible(ndc.x, ndc.y);
    if (hits.length) ui.renderInspector(ctx, hits[0].mesh);
    else ui.renderInspector(ctx, null);
  }

  function hoverAt(e) {
    const ndc = viewer.ndcFromEvent(e);
    const penTip = $('penTip'), rangeTip = $('rangeTip');
    if (ctx.state.penProbe) {
      const hits = viewer.raycastVisible(ndc.x, ndc.y);
      if (hits.length) {
        const h = hits[0];
        const origin = viewer.shooterOrigin();
        const dir = [h.point[0] - origin[0], h.point[1] - origin[1], h.point[2] - origin[2]];
        const angle = Math.acos(Math.max(-1, Math.min(1,
          -(dir[0] * h.normal[0] + dir[1] * h.normal[1] + dir[2] * h.normal[2]) / (Math.hypot(...dir) || 1)))) * 180 / Math.PI;
        let rangeText = null;
        if (ctx.state.showRange) {
          const d = Math.hypot(...dir);
          rangeText = d < 10 ? d.toFixed(2) + ' m' : d.toFixed(1) + ' m';
        }
        penTip.innerHTML = ui.probeHtml(ctx, h, angle, rangeText);
        positionTip(penTip, e);
        penTip.hidden = false;
        rangeTip.hidden = true;
        return;
      }
      penTip.hidden = true;
    }
    if (ctx.state.showRange) {
      const hits = viewer.raycastVisible(ndc.x, ndc.y);
      let text;
      if (hits.length) {
        const h = hits[0];
        const d = Math.hypot(h.point[0] - viewer.camera.position.x, h.point[1] - viewer.camera.position.y, h.point[2] - viewer.camera.position.z);
        text = d < 10 ? d.toFixed(2) + ' m' : d.toFixed(1) + ' m';
      } else {
        // distance to ground plane y=0
        const ndc2 = viewer.ndcFromEvent(e);
        viewer.raycaster.setFromCamera(ndc2, viewer.camera);
        const o = viewer.raycaster.ray.origin, d = viewer.raycaster.ray.direction;
        const t = d.y !== 0 ? -o.y / d.y : Infinity;
        const dist = t > 0 ? t : Infinity;
        text = dist === Infinity ? '—' : (dist < 10 ? dist.toFixed(2) + ' m' : dist.toFixed(1) + ' m');
      }
      rangeTip.textContent = text;
      positionTip(rangeTip, e);
      rangeTip.hidden = false;
    } else {
      rangeTip.hidden = true;
    }
  }
  function positionTip(tipEl, e) {
    const vp = $('viewport').getBoundingClientRect();
    let x = e.clientX - vp.left + 14, y = e.clientY - vp.top + 14;
    x = Math.min(x, vp.width - 270);
    y = Math.min(y, vp.height - 90);
    tipEl.style.left = `${Math.max(8, x)}px`;
    tipEl.style.top = `${Math.max(8, y)}px`;
  }
}

// ---------- toolbar / view controls ----------
function wireToolbar() {
  const probeBtn = $('btnPenProbe');
  probeBtn.addEventListener('click', () => {
    ctx.state.penProbe = !ctx.state.penProbe;
    probeBtn.setAttribute('aria-pressed', String(ctx.state.penProbe));
    probeBtn.classList.toggle('is-on', ctx.state.penProbe);
    if (!ctx.state.penProbe) $('penTip').hidden = true;
  });
  $('btnResetAll').addEventListener('click', () => ctx.resetTest());
  const pop = $('vpViewPop');
  const closeViewPop = () => {
    pop.hidden = true;
    $('btnViewPop').setAttribute('aria-expanded', 'false');
  };
  $('btnViewPop').addEventListener('click', (e) => {
    e.stopPropagation();
    pop.hidden = !pop.hidden;
    $('btnViewPop').setAttribute('aria-expanded', String(!pop.hidden));
  });
  $('btnCloseViewPop').addEventListener('click', (e) => {
    e.stopPropagation();
    closeViewPop();
  });
  document.addEventListener('click', (e) => {
    if (!pop.hidden && !e.target.closest('#vpViewPop') && !e.target.closest('#btnViewPop')) closeViewPop();
  });
  const bindToggle = (id, key, apply) => {
    const el2 = $(id);
    el2.checked = ctx.state[key];
    el2.addEventListener('change', () => {
      ctx.state[key] = el2.checked;
      apply();
      save();
    });
  };
  bindToggle('tglModel', 'showModel', () => ctx.viewer.setOpts({ showModel: ctx.state.showModel }));
  bindToggle('tglHit', 'showHit', () => { ctx.viewer.setOpts({ showHit: ctx.state.showHit }); ui.renderLegend(ctx); });
  bindToggle('tglPlatesOnly', 'platesOnly', () => { ctx.viewer.setOpts({ platesOnly: ctx.state.platesOnly }); ui.renderLegend(ctx); });
  bindToggle('tglModelOcclusion', 'modelOcclusion', () => ctx.viewer.setOpts({ modelOcclusion: ctx.state.modelOcclusion }));
  bindToggle('tglRange', 'showRange', () => {});
  bindToggle('tglSteps', 'showSteps', () => {});
  const opM = $('opModelRange'), opH = $('opHitRange');
  opM.value = Math.round(ctx.state.opModel * 100);
  opH.value = Math.round(ctx.state.opHit * 100);
  opM.addEventListener('input', () => { ctx.state.opModel = opM.value / 100; ctx.viewer.setOpts({ opModel: ctx.state.opModel }); save(); });
  opH.addEventListener('input', () => { ctx.state.opHit = opH.value / 100; ctx.viewer.setOpts({ opHit: ctx.state.opHit }); save(); });
  document.querySelectorAll('[data-camera]').forEach((b) => {
    b.addEventListener('click', () => ctx.viewer.cameraPreset(b.dataset.camera));
  });
  $('btnResetCam').addEventListener('click', () => ctx.viewer.resetCamera());
  // color-by
  document.querySelectorAll('.seg [data-mode]').forEach((b) => {
    b.classList.toggle('is-on', b.dataset.mode === ctx.state.colorMode);
    b.addEventListener('click', () => {
      ctx.state.colorMode = b.dataset.mode;
      ctx.viewer.setColorMode(b.dataset.mode);
      document.querySelectorAll('.seg [data-mode]').forEach((x) => x.classList.toggle('is-on', x === b));
      ui.renderLegend(ctx);
      save();
    });
  });
  $('btnAmmoOpen').addEventListener('click', () => ui.openAmmoModal(ctx));
  $('btnAmmoCurrent').addEventListener('click', () => ui.openAmmoModal(ctx));
  $('lastShot').addEventListener('click', () => {
    if (ctx.shots[0]) ctx.openShotModal(ctx.shots[0]);
  });
  $('btnHideHint').addEventListener('click', () => {
    ctx.state.hints = false;
    $('vpHint').style.display = 'none';
    save();
  });
  if (!ctx.state.hints) $('vpHint').style.display = 'none';
  $('btnCloseInsp').addEventListener('click', () => ui.renderInspector(ctx, null));
  $('randPenChk').addEventListener('change', (e) => { ctx.state.randPen = e.target.checked; ui.renderAmmoCard(ctx); save(); });
  $('dispRange').addEventListener('input', (e) => { ctx.state.dispersion = Number(e.target.value); });
}

// ---------- topbar / settings / tabs ----------
function wireTopbar() {
  const langSel = $('langSel');
  langSel.value = ctx.state.lang;
  langSel.addEventListener('change', async () => {
    ctx.state.lang = langSel.value;
    $('settingsLangSel').value = ctx.state.lang;
    await loadLocale(ctx.state.lang);
    rerenderAll();
    save();
  });
  $('btnShare').addEventListener('click', async () => {
    const loadout = {};
    for (const id of SLOT_IDS) loadout[id] = serializeNode(ctx.loadout[id]);
    const url = `${location.origin}${location.pathname}?lo=${b64urlEncode(loadout)}${ctx.state.ammoTpl ? '&am=' + ctx.state.ammoTpl : ''}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    ui.toast(t('toast.linkCopied'));
  });
  $('btnSettings').addEventListener('click', () => ui.openModal('modal-settings'));
  $('btnHelp').addEventListener('click', () => ui.openModal('modal-help'));
  // settings modal
  const settingsLang = $('settingsLangSel');
  settingsLang.innerHTML = langSel.innerHTML;
  settingsLang.value = ctx.state.lang;
  settingsLang.addEventListener('change', async () => {
    ctx.state.lang = settingsLang.value;
    langSel.value = ctx.state.lang;
    await loadLocale(ctx.state.lang);
    rerenderAll();
    save();
  });
  const tickSel = $('settingsTickSel');
  tickSel.value = String(ctx.state.frameDt);
  tickSel.addEventListener('change', () => { ctx.state.frameDt = Number(tickSel.value); save(); });
  $('btnResetData').addEventListener('click', () => {
    localStorage.removeItem(LS_MAIN);
    localStorage.removeItem(LS_UI);
    location.reload();
  });
  // loadout pane buttons
  $('btnRepair').addEventListener('click', () => {
    repairAll(ctx.loadout);
    deriveArmor();
    ui.renderLoadout(ctx);
    updateResetHot();
    save();
  });
  $('btnClear').addEventListener('click', () => {
    for (const id of SLOT_IDS) ctx.loadout[id] = null;
    afterLoadoutChange();
  });
  $('btnHeal').addEventListener('click', () => ctx.heal());
  $('btnClearTraj').addEventListener('click', () => ctx.clearTraj());
  // hp editor
  $('hpDefaults').addEventListener('click', () => {
    const bal = ctx.state.bal;
    document.querySelectorAll('#hpFields input').forEach((inp) => {
      inp.value = bal.health[inp.dataset.part].max;
    });
  });
  $('hpMaxForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const vals = ui.readHpEditor();
    const bal = ctx.state.bal;
    const old = ctx.health;
    for (const [part, v] of Object.entries(vals)) {
      if (v !== bal.health[part].max) ctx.state.healthMax[part] = v;
      else delete ctx.state.healthMax[part];
    }
    const nh = freshHealth(bal, ctx.state.healthMax);
    for (const part of Object.keys(nh)) {
      nh[part].cur = old[part].max === nh[part].max ? old[part].cur
        : nh[part].max * (old[part].cur / Math.max(1, old[part].max));
    }
    ctx.health = nh;
    ctx.dead = isDead(nh);
    ui.renderHealth(ctx);
    updateResetHot();
    save();
  });
  // tabs
  const activateTab = (tab) => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('is-on', b.dataset.tab === tab));
    $('pane-loadout').classList.toggle('active', tab === 'loadout');
    $('viewport').classList.toggle('active', tab === 'model');
    $('pane-shoot').classList.toggle('active', tab === 'shoot');
    if (tab === 'model') ctx.viewer.resize();
  };
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.addEventListener('click', () => activateTab(b.dataset.tab));
  });
  activateTab('model');
}

function rerenderAll() {
  ui.renderLoadout(ctx);
  ui.renderAmmoCard(ctx);
  ui.renderHealth(ctx);
  ui.renderLog(ctx);
  ui.renderLegend(ctx);
}

// ---------- boot ----------
async function boot() {
  ui.wireModals();
  $('vpLoading').classList.remove('is-hidden');
  await loadCoreData();
  // R-02: a ballistics.json failure must not brick the app — fall back to the
  // built-in defaults (SPEC App. A) and warn non-fatally instead of crashing
  // in freshHealth on a null ballistics object.
  if (!data.ballistics) {
    console.warn('ballistics.json failed to load — using built-in defaults');
    ui.toast('Ballistics data failed to load — using built-in defaults');
  }
  ctx.state.bal = data.ballistics || DEFAULT_BALLISTICS;
  loadUiPrefs();
  restoreState();
  await loadLocale(ctx.state.lang);
  // default ammo
  if (!ctx.state.ammoTpl || !data.items[ctx.state.ammoTpl]) {
    ctx.state.ammoTpl = data.items[DEFAULT_AMMO] ? DEFAULT_AMMO : (data.ammoList[0]?.tpl || null);
  }
  ctx.ammoItem = data.items[ctx.state.ammoTpl] || null;
  ctx.ammoCal = ctx.ammoItem ? (ctx.ammoItem._props.Caliber || '').replace(/^Caliber/, '') : '';
  initHealth();
  // viewer
  ctx.viewer = new Viewer($('canvasHost'));
  ctx.viewer.onLabelReproject = () => ui.reprojectLabels(ctx);
  ctx.viewer.setColorMode(ctx.state.colorMode);
  ctx.viewer.setOpts({
    showModel: ctx.state.showModel, showHit: ctx.state.showHit,
    platesOnly: ctx.state.platesOnly, modelOcclusion: ctx.state.modelOcclusion,
    opModel: ctx.state.opModel, opHit: ctx.state.opHit,
  });
  wireTopbar();
  wireToolbar();
  wirePointer();
  ui.renderLoadout(ctx);
  ui.renderAmmoCard(ctx);
  ui.renderHealth(ctx);
  ui.renderLog(ctx);
  // background ammo icon preload (drives the picker's icon-ok filter)
  preloadIcons(data.ammoList.map((a) => a.tpl));
  try {
    await ctx.viewer.loadModel(data.hitboxes);
  } catch (e) {
    $('vpLoading').innerHTML = `<span>error: ${e.message}</span>`;
    console.error(e);
    return;
  }
  deriveArmor();
  ui.renderLegend(ctx);
  $('vpLoading').classList.add('is-hidden');
  // debug API
  window.__APP = {
    state: ctx.state, data, ctx,
    armor: { applyArmor: deriveArmor, updatePhysMeshes: () => {}, get physMeshes() { return ctx.viewer.physMeshes; } },
    sim: { fireShot: (nx, ny) => fireShot(nx ?? 0, ny ?? 0), newHealth: initHealth },
    scene: { get renderer() { return ctx.viewer.renderer; }, get scene() { return ctx.viewer.scene; },
      get camera() { return ctx.viewer.camera; }, get controls() { return ctx.viewer.controls; } },
    equip: (slotId, tpl) => ctx.equip(slotId, tpl),
    debugFire: () => fireShot(0, 0),
    ui: { openModal: ui.openModal, activateTab: (tab) => document.querySelector(`[data-tab="${tab}"]`)?.click(),
      selectMesh: (mesh) => ui.renderInspector(ctx, mesh), openPicker: (slotId) => ctx.openPicker(slotId),
      renderLoadout: () => ui.renderLoadout(ctx), updateAmmoCard: () => ui.renderAmmoCard(ctx),
      renderAmmoModal: () => ui.openAmmoModal(ctx), clearTraj: () => ctx.clearTraj() },
  };
}

document.addEventListener('DOMContentLoaded', boot);
