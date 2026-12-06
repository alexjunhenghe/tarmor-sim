// Shot-detail HTML + item-details floating windows.
import { t } from './i18n.js';
import { state, itemName, itemShortName, caliberDisplay, iconUrl, zoneImgForItem } from './data.js';
import { armorClassOf } from './data.js';

const fmt1 = (n) => (Math.round(n * 10) / 10).toString();
const fmt2 = (n) => (Math.round(n * 100) / 100).toString();

export function stateLabel(stateName) {
  return { Penetrated: t('res.pen'), Blocked: t('res.block'), Ricochet: t('res.rico'),
    Fragment: t('res.frag'), Deviation: t('res.pen'), StopHit: t('res.stop'),
    Exit: t('res.exit'), Skip: 'skip', Miss: t('res.miss') }[stateName] || stateName;
}

function noteText(note) {
  switch (note.kind) {
    case 'degradation': {
      const pct = Math.round((1 - note.k) * 100);
      return `bullet lost ${pct}% speed → damage ${fmt1(note.dmg)}, penetration ${fmt1(note.pen)}`;
    }
    case 'avoid': return 'no damage (same body part)';
    case 'exit-through': return 'exit hit, passes through';
    case 'exit-stop': return 'exited, deviation chance exhausted → stays inside';
    case 'ricochet': return `ricocheted off ${note.name}`;
    case 'fragment': return `fragmented into ${note.count} pieces`;
    case 'penetrated': return `bullet penetrated (dmg ${fmt1(note.dmg)}, pen ${fmt1(note.pen)})`;
    case 'pen-deviation-exhausted': return 'penetrated, deviationChance exhausted → stopped';
    case 'blocked': return `blocked by ${note.name}`;
    case 'stopped': return 'stopped by collider';
    case 'pen-test': {
      const s = `penetration ${fmt1(note.l)} vs zone threshold ${note.PL}`;
      return note.blocked ? s + ' (already stopped by armor)' : s;
    }
    default: return '';
  }
}

function layerRowText(e) {
  const name = e.layer.shortName || e.layer.name;
  if (e.outcome === 'roll') {
    return `${name} — pen. chance ${fmt1(e.chance ?? 0)}% · protection ${fmt1(e.RR ?? 0)}`;
  }
  const parts = [name, e.outcome];
  const meta = [];
  if (e.chance != null) meta.push(`pen. chance ${fmt1(e.chance)}%`);
  if (e.RR != null) meta.push(`protection ${fmt1(e.RR)}`);
  if (e.wear) meta.push(`wear −${fmt1(e.wear)}`);
  if (e.note === 'broken') meta.push('broken');
  return parts.join(' — ') + (meta.length ? ' · ' + meta.join(' · ') : '');
}

export function shotDetailsHtml(shot) {
  const out = ['<div class="shot-detail">'];
  for (const pellet of shot.pellets) {
    if (pellet.miss) {
      out.push(`<div class="sd-pellet"><b>Pen ${fmt1(pellet.pen)}</b> — miss</div>`);
      continue;
    }
    out.push(`<div class="sd-pellet"><b>Pen ${fmt1(pellet.pen)}</b></div>`);
    pellet.lines.forEach((line, idx) => {
      const r = line.result;
      const hit = line.hit;
      const zone = hit.plateName
        ? `plate ${r.layerEntries[0]?.layer?.shortName || hit.collider.bodyPart || ''}`
        : (t(`part.${hit.collider.bodyPart}`) || hit.collider.bodyPart || '');
      out.push(`<div class="sd-line"><div class="sd-head"><b>#${idx + 1} ${zone}</b><span>${fmt1(hit.angleDeg)}°</span></div>`);
      out.push(`<div class="note">hitbox ${hit.collider.bodyPart}/${hit.collider.colliderType}${hit.plateName ? ' ' + hit.plateName : ''}</div>`);
      out.push(`<div class="note">${r.avoid ? 'not registered (AVOID)' : 'damage registered'}${line.lethal ? ' · <b class="outcome pen">LETHAL</b>' : ''}</div>`);
      if (hit.isForward) {
        out.push(`<div class="note">range ${fmt1(hit.range ?? 0)} m · speed ${Math.round(hit.speedAtHit ?? 0)} m/s · ${fmt2(hit.time ?? 0)} s</div>`);
      }
      out.push(`<div class="note">state: ${stateLabel(r.state)}</div>`);
      if (r.layerEntries.length) {
        out.push('<table class="layer-table"><tbody>');
        for (const e of r.layerEntries) {
          out.push(`<tr><td>${layerRowText(e)}</td></tr>`);
        }
        out.push('</tbody></table>');
      }
      for (const n of r.notes) {
        if (n.kind === 'pen-test' && hit.plateName) continue; // hidden for plate hits
        const txt = noteText(n);
        if (txt) out.push(`<div class="note">${txt}</div>`);
      }
      if (r.bodyDamage > 0 || line.spread) {
        let dmgLine = `dmg → ${t(`part.${r.bodyPart}`) || r.bodyPart} ${fmt1(r.bodyDamage)}`;
        if (line.spread && line.spread.length) {
          dmgLine += ' (+' + line.spread.map((s) => `${t(`part.${s.part}`) || s.part} ${fmt1(s.amount)}`).join(', ') + ')';
        }
        out.push(`<div class="note"><b>${dmgLine}</b></div>`);
      }
      out.push('</div>');
    });
  }
  if (shot.killedBy) {
    out.push(`<div class="note">${t('sd.killedIn')}: ${shot.killedBy}</div>`);
  }
  out.push('</div>');
  return out.join('');
}

// ---- item details window ----
const PROP_GROUPS = {
  Protection: ['armorClass', 'MaxDurability', 'ArmorMaterial', 'ArmorType', 'BluntThroughput',
    'RicochetParams', 'armorColliders', 'armorPlateColliders', 'DeafStrength', 'FaceShieldComponent'],
  'Damage and penetration': ['Damage', 'PenetrationPower', 'PenetrationPowerDiviation', 'InitialSpeed',
    'PenetrationChanceObstacle', 'RicochetChance', 'FragmentationChance', 'MinFragmentsCount',
    'MaxFragmentsCount', 'ArmorDamage', 'PenetrationDamageMod', 'ProjectileCount', 'Caliber',
    'ammoType', 'BallisticCoeficient', 'BulletMassGram', 'BulletDiameterMilimeters', 'AmmoLifeTimeSec',
    'buckshotBullets', 'ammoAccr', 'ammoRec', 'LightBleedingDelta', 'HeavyBleedingDelta'],
  'Additional effects': ['MalfFeedChance', 'MalfMisfireChance', 'Tracer', 'TracerColor',
    'DurabilityBurnModificator', 'BlindnessProtection', 'BlocksHeadwear', 'BlocksFaceCover',
    'BlocksEyewear', 'ConflictingItems'],
  'Handling and penalties': ['Weight', 'mousePenalty', 'weaponErgonomicPenalty', 'speedPenaltyPercent',
    'Ergonomics', 'Recoil', 'Velocity', 'Loudness'],
};
const ALWAYS_HIDDEN = new Set(['Durability', 'Indestructibility', 'MaterialType', 'RepairCost',
  'RepairSpeed', 'FaceShieldComponent', 'FaceShieldMask', 'HasHinge', 'armorPlateColliders', 'armorZone']);
const PCT_PROPS = new Set(['FragmentationChance', 'RicochetChance', 'PenetrationChanceObstacle',
  'MalfFeedChance', 'MalfMisfireChance', 'DurabilityBurnModificator', 'BluntThroughput',
  'PenetrationPowerDiviation', 'PenetrationDamageMod', 'BlindnessProtection']);
const RAW_PCT_PROPS = new Set(['ArmorDamage', 'mousePenalty', 'speedPenaltyPercent', 'weaponErgonomicPenalty',
  'ammoAccr', 'ammoRec']);
const UNIT_PROPS = { InitialSpeed: 'm/s', BulletDiameterMilimeters: 'mm', BulletMassGram: 'g',
  AmmoLifeTimeSec: 's', Weight: 'kg' };

export function splitCamel(s) {
  return String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
}

export function formatPropValue(key, val) {
  if (val === true) return t('itemDetails.yes');
  if (val === false) return t('itemDetails.no');
  if (val == null) return t('itemDetails.none');
  if (typeof val === 'number') {
    let v = val;
    if (PCT_PROPS.has(key)) v = val * 100;
    const num = Math.round(v * 100) / 100;
    return num.toLocaleString('en-US') + (PCT_PROPS.has(key) || RAW_PCT_PROPS.has(key) ? '%' : '') + (UNIT_PROPS[key] ? ' ' + UNIT_PROPS[key] : '');
  }
  if (Array.isArray(val)) {
    if (!val.length) return t('itemDetails.none');
    return val.map((x) => {
      const it = state.items[x];
      return it ? itemShortName(it) : x;
    }).join(', ');
  }
  if (typeof val === 'object') {
    if (val.x != null) return `x ${val.x} · y ${val.y} · z ${val.z}`;
    return JSON.stringify(val);
  }
  return String(val);
}

export function propDoc(key, lang) {
  const docs = lang === 'ru' ? state.propDocs : state.propDocsEn;
  const d = docs && docs[key];
  if (!d) return null;
  if (d.startsWith('?')) return t('itemDetails.unverified') + d.slice(1);
  return d;
}

let detailWinCount = 0;
export function openItemDetails(ctx, tpl) {
  const item = state.items[tpl];
  if (!item) return;
  const p = item._props || {};
  const isAmmo = (p.Damage ?? 0) > 0 && p.ammoType;
  const win = document.createElement('div');
  win.className = 'item-details';
  const n = detailWinCount++;
  win.style.left = `${40 + (n % 7) * 28}px`;
  win.style.top = `${40 + (n % 7) * 28}px`;
  win.style.zIndex = 500 + n;
  const img = iconUrl(tpl, true);
  const zoneImg = zoneImgForItem(item);
  const stats = isAmmo
    ? [['Damage', p.Damage], ['Penetration', p.PenetrationPower],
       ['Caliber', caliberDisplay(p.Caliber)], ['Bullet speed', (p.InitialSpeed ?? 0) + ' m/s']]
    : [['Armor class', armorClassOf(item)], ['Durability', p.MaxDurability ?? 0],
       ['Material', p.ArmorMaterial || '—'], ['Weight', (p.Weight ?? 0) + ' kg']];
  if (isAmmo && (p.ProjectileCount ?? 1) > 1) stats.push(['Projectiles per shot', p.ProjectileCount]);
  const groups = {};
  for (const [k, v] of Object.entries(p)) {
    if (ALWAYS_HIDDEN.has(k)) continue;
    if (k === 'DeafStrength' && item._parent !== '5a341c4086f77401f2541505') continue;
    if (k === 'BluntThroughput' && !(p.armorColliders || []).length && !(p.armorPlateColliders || []).length) continue;
    if (v === '' || v == null) continue;
    if (Array.isArray(v) && !v.length) continue;
    let g = 'Other parameters';
    for (const [gn, keys] of Object.entries(PROP_GROUPS)) if (keys.includes(k)) { g = gn; break; }
    (groups[g] = groups[g] || []).push([k, v]);
  }
  const groupOrder = ['Protection', 'Damage and penetration', 'Additional effects', 'Handling and penalties', 'Other parameters'];
  let html = `<div class="id-head"><span class="id-kind">${isAmmo ? t('itemDetails.kind.ammo') : t('itemDetails.kind.armor')}</span>
    <button class="x-btn id-close" aria-label="Close">✕</button></div>
    <div class="id-body">
    <div class="id-top"><img src="${img}" alt="" onerror="this.onerror=null;this.src='${iconUrl(tpl)}';this.onerror=function(){this.style.display='none'}">
    <div class="id-name">${itemName(item)}</div></div>
    <div class="id-stats">${stats.map(([k, v]) => `<div class="id-stat"><span class="k">${k}</span><b>${v}</b></div>`).join('')}</div>`;
  for (const g of groupOrder) {
    const rows = groups[g];
    if (!rows || !rows.length) continue;
    html += `<details open><summary>${g}</summary><table class="id-table"><tbody>`;
    for (const [k, v] of rows) {
      const doc = propDoc(k, ctx.state.lang);
      html += `<tr><td title="${doc ? doc.replace(/"/g, '&quot;') : ''}">${splitCamel(k)}</td><td>${formatPropValue(k, v)}</td></tr>`;
    }
    html += '</tbody></table></details>';
  }
  html += '</div>';
  win.innerHTML = html;
  document.body.appendChild(win);
  win.querySelector('.id-close').addEventListener('click', () => win.remove());
  // drag by header
  const head = win.querySelector('.id-head');
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.id-close')) return;
    const sx = e.clientX - win.offsetLeft, sy = e.clientY - win.offsetTop;
    const move = (ev) => {
      win.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - sx))}px`;
      win.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, ev.clientY - sy))}px`;
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  win.addEventListener('pointerdown', () => { win.style.zIndex = 500 + (++detailWinCount); });
}

export function closeAllItemDetails() {
  document.querySelectorAll('.item-details').forEach((el) => el.remove());
}
