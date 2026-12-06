// Ammo vs Armor Matrix: one row per round, pen-chance % vs armor class 1–6
// at full durability. Percentages come from the simulator's own
// classPenChance() — never reimplemented here, so the numbers can't drift.
import { t } from './i18n.js';
import { state as data, loadCoreData, loadLocale, preloadIcons } from './data.js';
import { classPenChance, balOrDefault } from './sim.js';

const $ = (id) => document.getElementById(id);
const LANGS = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'id', 'it', 'ja', 'ko', 'pl', 'pt', 'ro', 'ru', 'sk', 'th', 'tr', 'vn', 'zh'];
const LS_MATRIX_LANG = 'tas-matrix-lang';
const LS_MAIN = 'tas-v1';

const state = {
  lang: 'en',
  rows: [],        // icon-ok rows with precomputed chances
  allCalibers: [],
  filter: { q: '', cal: 'All', sort: 'pen' },
  iconsDown: false,
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function pcClass(v) {
  if (v >= 75) return 'pc-high';
  if (v >= 25) return 'pc-mid';
  return 'pc-low';
}

function initialLang() {
  try {
    const m = localStorage.getItem(LS_MATRIX_LANG);
    if (m && LANGS.includes(m)) return m;
    const saved = JSON.parse(localStorage.getItem(LS_MAIN) || 'null');
    if (saved?.lang && LANGS.includes(saved.lang)) return saved.lang;
  } catch (e) { /* ignore */ }
  const nav = navigator.languages || [navigator.language];
  for (const l of nav) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}

function buildRows() {
  const bal = balOrDefault(data.ballistics);
  let rows = data.ammoList.filter((a) => data.iconOk.get(a.tpl) === true);
  state.iconsDown = false;
  if (!rows.length) {
    // Icon CDN unreachable (or every check failed): show the full list rather
    // than an empty table, and say so. Normal case is the icon-ok 193.
    rows = [...data.ammoList];
    state.iconsDown = true;
  }
  state.rows = rows.map((a) => ({
    ...a,
    chances: [1, 2, 3, 4, 5, 6].map((cls) => classPenChance(bal, cls, a.pen)),
  }));
  state.allCalibers = [...new Set(state.rows.map((r) => r.cal))];
}

function sortedRows() {
  const { q, cal, sort } = state.filter;
  let rows = state.rows;
  if (cal !== 'All') rows = rows.filter((r) => r.cal === cal);
  if (q) rows = rows.filter((r) => r.q.includes(q));
  const by = {
    pen: (a, b) => b.pen - a.pen || b.dmg - a.dmg,
    dmg: (a, b) => b.dmg - a.dmg || b.pen - a.pen,
    name: (a, b) => a.name.localeCompare(b.name, 'en'),
    best6: (a, b) => b.chances[5] - a.chances[5] || b.pen - a.pen,
    best4: (a, b) => b.chances[3] - a.chances[3] || b.pen - a.pen,
  }[sort] || by.pen;
  return [...rows].sort(by);
}

function renderChips() {
  const box = $('mxCalChips');
  const cals = ['All', ...state.allCalibers];
  box.innerHTML = cals.map((c) => (
    `<button class="chip-btn${state.filter.cal === c ? ' is-on' : ''}" data-cal="${escapeHtml(c)}">${escapeHtml(c === 'All' ? t('matrix.all') : c)}</button>`
  )).join('');
  box.querySelectorAll('.chip-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.filter.cal = b.dataset.cal;
      renderChips();
      renderTable();
    });
  });
}

function renderTable() {
  const rows = sortedRows();
  const body = $('mxBody');
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="9" class="dim">${escapeHtml(t('ammo.empty'))}</td></tr>`;
  } else {
    body.innerHTML = rows.map((r) => (
      `<tr data-tpl="${escapeHtml(r.tpl)}" tabindex="0" title="${escapeHtml(t('matrix.openSim'))}">`
      + `<td><div class="ammo-name">${escapeHtml(r.name)}</div><div class="ammo-cal">${escapeHtml(r.cal)}</div></td>`
      + `<td>${r.pen}</td><td>${r.dmg}</td>`
      + r.chances.map((v) => `<td class="${pcClass(v)}">${v}</td>`).join('')
      + `</tr>`
    )).join('');
    body.querySelectorAll('tr[data-tpl]').forEach((tr) => {
      const go = () => { location.href = `index.html?am=${encodeURIComponent(tr.dataset.tpl)}`; };
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }
  $('mxCount').textContent = rows.length === state.rows.length
    ? `${state.rows.length} ${t('matrix.rounds')}`
    : `${rows.length} / ${state.rows.length} ${t('matrix.rounds')}`;
  $('mxNote').classList.toggle('is-hidden', !state.iconsDown);
  if (state.iconsDown) $('mxNote').textContent = t('matrix.iconsDown');
}

function applyStrings() {
  document.title = `${t('matrix.title')} — Tarmor Sim`;
  $('matrixSub').textContent = t('matrix.title');
  $('mxSearch').placeholder = t('matrix.search');
  $('mxFoot').textContent = t('matrix.foot');
  $('btnSim').textContent = t('matrix.simulator');
  const sort = $('mxSort');
  sort.options[0].textContent = t('matrix.sortPen');
  sort.options[1].textContent = t('matrix.sortDmg');
  sort.options[2].textContent = t('matrix.sortName');
  sort.options[3].textContent = t('matrix.sortBest6');
  sort.options[4].textContent = t('matrix.sortBest4');
  document.querySelectorAll('#mxTable thead th')[0].textContent = t('matrix.ammo');
  document.querySelectorAll('#mxTable thead th')[1].textContent = t('matrix.pen');
  document.querySelectorAll('#mxTable thead th')[2].textContent = t('matrix.dmg');
}

async function boot() {
  state.lang = initialLang();
  $('langSel').value = state.lang;
  await loadCoreData();
  await loadLocale(state.lang);
  applyStrings();
  // Icon checks decide the 193-row set (same filter as the sim's picker).
  await preloadIcons(data.ammoList.map((a) => a.tpl));
  buildRows();
  renderChips();
  renderTable();

  $('mxSearch').addEventListener('input', (e) => {
    state.filter.q = e.target.value.trim().toLowerCase();
    renderTable();
  });
  $('mxSort').addEventListener('change', (e) => {
    state.filter.sort = e.target.value;
    renderTable();
  });
  $('langSel').addEventListener('change', async (e) => {
    state.lang = e.target.value;
    try { localStorage.setItem(LS_MATRIX_LANG, state.lang); } catch (err) { /* ignore */ }
    await loadLocale(state.lang);
    buildRows();
    renderChips();
    renderTable();
  });
}

boot().catch((e) => {
  console.error(e);
  $('mxLoading').textContent = String(e?.message || e);
});
