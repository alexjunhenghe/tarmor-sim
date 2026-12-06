# Tarmor Sim — rebuild notes

Tarkov armor-penetration simulator. All application code, CSS, HTML structure
and UI copy written fresh; public game data (items, ballistics, hitboxes,
locales, zone images, model.glb) from public sources (see README, Data
sources).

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
- Sim formulas implemented per the internal verification reference (see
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
- Ammo picker lists **193** of 211 (icon-ok filter; 18 icons fail to load
  from assets.tarkov.dev). Search spans all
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

## Adversarial review fixes (Dec 6, 2026)

`docs/adversarial-review-2026-12-06.md` (8 P0s). R-02–R-08 fixed; P1s/P2s
not in scope. The known-good hand-check still reproduces after the fixes
(M855A1 vs Slick front plate: RR 60.4, wear 7.9, plate 50 → 42.1,
chest 0.88).

- **R-02 — `ballistics.json` failure bricked the app.** `freshHealth(null)`
  crashed on `bal.health`. Now `DEFAULT_BALLISTICS` (SPEC App. A, verbatim)
  is the fallback in `sim.js` (`balOrDefault`) and in `main.js` boot, with a
  console warning + toast instead of a white screen.
- **R-03 — Drag omitted the `bulletBC` factor.** `Trajectory.step()` used
  raw Cd, so drag was 1/bulletBC too strong (M855A1 bulletBC 0.7515 → 33%
  too strong): speed at hit 937.8 m/s, pen 43.83. Now Cd × bulletBC per the
  bundle `yr()`: speed 940 m/s, pen 43.9. (The bundle's 942 needs R-17's
  velocity-interpolation fix in `Trajectory.sample`, a P1 not fixed here.)
- **R-04 — `dragCoefficient` interpolated on the table index, not the Mach
  axis.** Wrong Cd across most of the Mach range (Mach 1.17: 0.3847 vs bundle
  0.7111). The table is now [Mach, Cd] pairs and interpolation replicates
  the bundle `gr()` exactly (incl. the 0.65 gap and 0.10 steps above 2.50).
- **R-05 — Ricochet chance ramp was inverted.** Ours lerped on
  `(angle − z)/(90 − z)`; the bundle lerps on `(90 − angle)/(90 − z)`, so
  grazing is the *highest* chance: steel plate at 90° was 0.30, now 0.80
  (6B47 at 90°: 0.40 → 0.90). Fixed in `sim.js` `ricochetChance` and the
  `ui.js` `probeHtml` copy. (SPEC §1.4 states the inverted formula; the
  bundle wins.)
- **R-06 — Ancestor rule (`Nr`) in `segmentHit` was inverted.** Ours blocked
  a child hit when key matched AND uid matched; the bundle blocks when the
  key matches but the uid *differs* (same collider group, different
  sub-mesh). Flipped `===` to `!==` on uid.
- **R-07 — `bodyDamageWalk` checked "no layers" before forward/AVOID.**
  Exit and AVOID hits with no armor reported full damage (49 instead of 0).
  The `!isForward || avoid → 0` check now comes first, per the bundle `c()`.
- **R-08 — Ammo picker showed raw internal `_props.Name` on all 193 rows.**
  `buildAmmoList()` ran inside `loadCoreData()` before `loadLocale()` filled
  `state.locale`, and was never rebuilt. The list is now built at the end of
  `loadLocale()` (so it rebuilds on every language change); rows show
  localized names (the six .300 BLK rounds are now distinct: `.300 Whisper`,
  `Blackout AP`, `M62 Tracer`, `CBJ`, `BCP FMJ`, `V-Max`) and search
  "5.56x45mm M855A1" finds the row.

## R-01 — vendored Three.js overwritten mid-review (Dec 6, 2026, unresolved writer)

Between ~09:47–09:53 UTC Dec 6, `vendor/three.module.js` was replaced on disk
by an unknown concurrent writer with a minified bundle (no `BufferAttribute`
export); the page died with `The requested module 'three' does not provide an
export named 'BufferAttribute'`. Restored with `git checkout --
vendor/three.module.js`; verified byte-identical to git HEAD
(SHA-256 `c8211c69…cb8a`, 18 `BufferAttribute` occurrences).
Writer hunt found nothing: no script in the repo writes `vendor/`, no
`three` npm install anywhere on the box, the five review sub-agents' scratch
scripts in `/tmp` were already gone, `git reflog`/`fsck` show nothing
(the overwrite was never committed), and no other copy of the file exists on
disk. Guard (least invasive option that actually fires): an inline script in
`index.html` fetches `vendor/three.module.js` on every page load and checks
its SHA-256 against the known-good hash — on a mismatch it writes a plain
error into the loading overlay (and `console.error`) instead of hanging on
"Loading model…". Best-effort only (skipped when fetch/`crypto.subtle` is
unavailable, e.g. `file://`) and never blocks boot. **If three.js is ever
re-vendored, update the hash in `index.html` with
`sha256sum vendor/three.module.js`.**
## Hitbox fixes R-10/R-11 (Dec 6, 2026)

`docs/adversarial-review-2026-12-06.md` P1s R-10/R-11; evidence in
`docs/hitbox-fix-2026-12-06/` (before/after canvas screenshots + R-11 JSON).
Sim math untouched.

- **R-11 — Collider `center` was not passed through the coordinate
  convention.** `buildHitboxes` set the mesh position to the raw `center`;
  the original bundle's `Qn` applies the convention transform
  (`o.position.set(...t.pos(...i.center))`). Under convention B the error
  was 2|cz|: `Left/RightSideChestDown` off by 0.161 m (protruding ~33 px
  past the torso silhouette in the front view), thighs by 0.020 m. Now
  `mesh.position.set(...this.conv.pos(col.center))`; re-measured live on
  all 45 meshes: max error 0.000 m. The grey box jutting out of the torso's
  right side in the front view is gone.
- **R-10 — No depth peeling: the back plate painted over the front stack.**
  Hitboxes were one transparent pass (`opacity 0.42, depthWrite: false,
  depthTest: false` when occlusion was off), drawing in file order, so
  overlapping plates stacked to near-opaque and hid the arms. Implemented
  the original's pipeline per SPEC §7.5 (ported from the bundle): a
  separate hitbox scene with its own lights; hitbox materials now
  non-transparent, `opacity 0.42, depthWrite: true, NoBlending`, patched
  with the peel discard (`onBeforeCompile`: in passes after the first,
  discard fragments at/behind the previous pass's depth); 3 peel render
  targets with depth textures, composited back-to-front by a full-screen
  quad; model-depth pre-pass (camera layer 1 + depth-only override) when
  "Model occludes hitboxes" is on, with the composite discarding hitbox
  pixels at/behind model depth. Trajectories moved into the hitbox scene
  (as in the original) so they render into the peel passes. The occlusion
  toggle no longer flips `depthTest`; `updateVisibility` only tracks
  visibility/opacity. Measured on the default view (Altyn+Slick,
  canvas-local rects): back-plate rect mean red 156.4 → 115.1, strongly-red
  pixels 37.7% → 20.0%; arms now composite over the plates (front view
  shows the forearm "red gap" over the chest plate). Occlusion-on still
  correct (model crisp, plate only where it protrudes). Regression:
  boot with zero page errors, preset equips, click-to-shoot HP 440 →
  391.1 with a trajectory line, ammo modal opens/closes, mobile 390×844
  same checks pass.

## Known caveats / deliberate differences

- ~~Caveat (closed Dec 5, 23:27 PST):~~ a re-check of the verification
  reference found only a re-minified rebuild (bundle `index-DE4OwA2V.js` →
  `index-BzW7A-fG.js`, +502 bytes): same `hn`/`gn` formulas, same `bo`
  per-class function, same data (manifest byte-identical), same i18n keys,
  no feature changes. The ammo-picker percentages in this build match the
  reference implementation exactly
  (verified by evaluating `classPenChance`: M855A1 → 100/100/97/94/30/0,
  M855 → 100/98/92/13/0/0 — pen 31 in current data, not 36). The 90.4/64.6/30.7/10.2 figures from the
  earlier exploration do not match the reference implementation
  and were a misread of small screenshot text.
- Item-details windows are implemented; custom tooltips use native `title`
  attributes; modal focus trap is basic (Escape + backdrop close).
- Headless-Chromium quirk (verification environment only): the egress proxy
  rejects Chromium's CONNECT tunnels, so `assets.tarkov.dev` icons fail in
  that browser; curl through the same proxy returns 200, and the picker was
  verified with the icons served from a local route. In a real browser the
  icons load normally.
- `reference/` (internal verification reference + SPEC.md) is excluded from the
  repo via `.gitignore` — it must never be published.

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

## Ammo vs Armor Matrix (Dec 6, 2026)

- New page `matrix.html` + `app/matrix.js`: one row per ammo (193 icon-ok
  rounds), columns for name + caliber, Pen, Damage, and pen-chance % vs armor
  class 1–6 at full durability, color-coded. Percentages come from the sim's
  own `classPenChance()` in `app/sim.js` — the formula is never reimplemented.
- Controls: caliber chips (31 calibers), search by name, sort by Pen / Damage
  / name / best vs class 6 / best vs class 4. Row click (or Enter) opens the
  simulator with that ammo via `index.html?am=<tpl>`; the sim now honors a
  standalone `?am=` (validated as an ammo template, applied after saved state,
  persisted and stripped from the URL — `app/main.js` `restoreState()`).
- Mobile: table scrolls horizontally with a sticky ammo column; controls fit
  390px. If the icon CDN is unreachable, the table falls back to all 211 rows
  with a note instead of going empty.
- Verified (Playwright, desktop + 390×844 touch, 24/24):
  193 rows; M855A1 = 100/100/97/94/30/0, M855 = 100/98/92/13/0/0; caliber
  filter, search, all five sorts; row click/tap opens the sim with M855A1
  preselected; hand-check still exact (RR 60.4, wear 7.9, plate 50→42.1,
  chest 0.88). The only console noise is the 18 genuine icon 404s on the
  CDN (same as the sim's boot preload); zero page errors. Evidence in
  `docs/matrix-2026-12-06/`.

## Live URL

https://alexjunhenghe.github.io/tarmor-sim/ (GitHub Pages, repo
`alexjunhenghe/tarmor-sim`)
