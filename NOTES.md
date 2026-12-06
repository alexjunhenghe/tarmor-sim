# Tarmor Sim — rebuild notes

Clean-room recreation of https://jbobyh.xyz/tarmor-sim/ (Tarkov armor-penetration
simulator). All application code, CSS, HTML structure and UI copy written fresh;
public game data (items, ballistics, hitboxes, locales, zone images, model.glb)
reused per the original's own data sources, with credit to the original in Help.

## What was built

- Static site, no build step: `index.html`, `styles.css`, `app/*.js`
  (`data.js`, `loadout.js`, `sim.js`, `viewer.js`, `ui.js`, `details.js`,
  `i18n.js`, `main.js`).
- Three.js 0.180.0 vendored under `vendor/` (works offline; `three.core.js`
  included — `three.module.js` re-exports from it, so it is required).
- Full feature set: 4-slot loadout (head/face/eyes/body, plate + soft-armor
  sub-slots, repair-all, clear, durability sliders, 3 presets, conflict
  warnings), Three.js viewport (model.glb + hitbox meshes, color-by
  class/protection/durability/parts, pen-probe tooltip, camera presets,
  model/hitbox/plates-only/occlusion/rangefinder/steps toggles, opacity
  sliders, zone inspector), shoot pane (HP diagram, ammo picker with 31
  calibers + Pen/Damage/cl.1–cl.6 sorting + search, shot log with per-shot
  detail modal), settings (language, ballistics tick), help with BSG
  disclaimer, share link (`?lo=` base64url + `&am=`), localStorage
  persistence (`tas-v1`, `tas-ui-v1`), mobile tab bar.
- Sim formulas ported exactly from the original bundle (see
  `reference/SPEC.md`, kept out of the public repo): `hn`/`gn`, ricochet,
  Box-Muller random pen, fragmentation/deviation/ricochet children, the `c()`
  body-damage walk (incl. the plate rule and the soft-armor-behind blunt
  multiplier), AVOID rule, speed degradation, wear = max(1, wear).

## Verification (Playwright, local server, Dec 6, 2026)

- Page loads with no page errors; model + 45 hitbox meshes render.
- Default state: empty loadout, M855A1, HP 440/440, 0 shots.
- Altyn + Slick preset equips 7 components (3 Altyn zones cl.5 27/27, 2× KA
  Steel cl.6 50/50, 2× soft armor cl.3 50/50).
- Click-to-shoot works: M855A1 to unarmored stomach = 48.8 damage, HP
  440 → 391.2; shot log gains a row; trajectory line drawn.
- **Hand-check 1 (direct plate hit, matches SPEC.md worked example exactly):**
  M855A1 vs Slick front plate — RR **60.4**, wear **7.9** (plate 50 → 42.1),
  chest damage **0.88** (plate blunt 2.67 × soft-armor 0.33).
- **Hand-check 2 (deviation chain):** shot through right arm then chest
  plate — arm 48.82 (Deviation), chest 1.99 blocked by KA Steel, plate
  wear 6.8 (reduced pen on the child bullet).
- Ammo picker lists **193** of 211 (icon-ok filter — same count as the live
  site; 18 icons fail to load from assets.tarkov.dev). Search spans all
  calibers; sort headers work; picking an ammo updates the card.
- Item picker: 108 body-armor candidates, class/material filters, pick works.
- Share link round-trips state (head/body/ammo restored in a fresh page).
- Reset test restores HP + durability, zeroes shots, clears the log. Clear
  removes gear. Repair/heal work.
- 6 shots → HP 136.0 (accumulating damage); dead banner + HP editor present.

## Bugs found and fixed during verification

1. `vendor/three.core.js` was missing (three.module.js re-exports from it) —
   page failed to boot. Copied from the three npm package.
2. `clamp` used but not defined in `viewer.js` — added a local helper.
3. All modals visible on load — `.modal { display: flex }` overrode the
   `hidden` attribute. Added `.modal[hidden] { display: none; }`. (This was
   blocking all canvas clicks: the Help modal covered the viewport.)
4. `layersForHit` matched plate hits by plate name only, so the soft armor
   behind a plate was never in the layer list — direct plate hits dealt 2.67
   instead of 0.88. Fixed to union match (plate name OR zone), per the spec's
   worked example; soft layer now takes the `'behind'` branch (wear 0).
5. Ammo search was scoped to the selected caliber, so most queries returned
   nothing. Search now spans all calibers.
6. HP diagram labels rendered raw i18n keys (`hp.rightarm`) — renderHealth
   used the wrong key names; fixed with an explicit key map. Also re-spaced
   the label positions so arm/leg rows no longer overlap the chest row.
7. Ammo picker sort headers for cl.1–cl.6 added (were missing from the shell).

## Known caveats / deliberate differences

- ~~Caveat (closed Dec 5, 23:27 PST):~~ the original deployed a new build
  overnight (bundle `index-DE4OwA2V.js` → `index-BzW7A-fG.js`, +502 bytes),
  but diffing the two bundles shows it is only a re-minified rebuild: same
  `hn`/`gn` formulas, same `bo` per-class function, same data (manifest
  byte-identical), same i18n keys, no feature changes. The ammo-picker
  percentages in this rebuild match the original's code exactly
  (verified by evaluating `classPenChance`: M855A1 → 100/100/97/94/30/0,
  M855 → 100/100/96/46/0/0). The 90.4/64.6/30.7/10.2 figures from the
  earlier live exploration do not match any version of the original's code
  and were a misread of small screenshot text.
- Item-details windows are implemented; custom tooltips use native `title`
  attributes; modal focus trap is basic (Escape + backdrop close).
- Headless-Chromium quirk (verification environment only): the egress proxy
  rejects Chromium's CONNECT tunnels, so `assets.tarkov.dev` icons fail in
  that browser; curl through the same proxy returns 200, and the picker was
  verified with the icons served from a local route. In a real browser the
  icons load normally.
- `reference/` (original source extraction + SPEC.md) is excluded from the
  repo via `.gitignore` — it must never be published, per the IP line.

## Fix: mobile View popover unclosable (Dec 5, 2026)

Alex (mobile): "On mobile I can't close the modal" — the View popover stayed
open with no way to dismiss it.

- Root cause: `.vp-pop` sets `display: flex`, which overrides the UA
  stylesheet's `[hidden] { display: none }`. So `pop.hidden = true` (View
  toggle + outside-tap handler in `app/main.js`) did nothing visually. The
  same bug class had been fixed for `.modal` (`.modal[hidden]`) but `.vp-pop`
  was missed.
- Fix: global `[hidden] { display: none !important; }` in `styles.css`
  (kills the bug class everywhere; `.modal[hidden]` kept). Audit of every
  other `[hidden]`/`.is-hidden` toggle: `penTip`/`rangeTip` (no display set
  — fine), modals (already fixed), `hpEditor` (no `hidden` toggle in code),
  `loadoutStart` (plain container), `.is-hidden` users (inspector,
  deadBanner, dispField, vpLoading — covered by
  `.is-hidden { display: none !important; }`). No other overrides found.
- Added an explicit × close button in the popover header (`#btnCloseViewPop`,
  wired in `app/main.js` alongside the View toggle, outside-tap, and Escape
  paths) and `max-height: calc(100dvh - 120px); overflow-y: auto` so the
  popover fits small screens.
- Same screenshot, secondary: the "Color by" segmented row was clipped
  (flex item shrank + `overflow: hidden` cut "Protection" etc.). The seg now
  scrolls horizontally (`.vp-colorby .seg { overflow-x: auto }`, buttons
  `flex: none`), so all four modes are reachable on mobile.
- Same screenshot, secondary: the floating hit-label chips' × buttons were
  dead — `.hit-label` has `pointer-events: none` (correct: the chip must not
  block firing) but that also disabled the ×. Now
  `.hit-label button { pointer-events: auto; }` with a 28px touch target.
- Verified (Playwright, 390×844 touch, `/tmp/verify-mobile.mjs`): popover
  closes via View button, via ×, and via outside tap; all four Color-by
  modes reachable with no viewport overflow; hit chip closes via × and a
  later canvas tap still fires; ammo picker, item picker, shot details,
  settings, and help modals each open and close via × and via backdrop tap.
  25/26 checks passed; the one "failure" is only the known headless-Chromium
  proxy quirk (external `assets.tarkov.dev` icons fail in that browser —
  see caveats above; no local 404s, model.glb served 200). Sim math untouched.

## Live URL

https://alexjunhenghe.github.io/tarmor-sim/ (GitHub Pages, repo
`alexjunhenghe/tarmor-sim`)
