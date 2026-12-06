# Tarmor Sim

Escape from Tarkov armor-penetration simulator. Click a 3D body model to shoot
it; equip helmets, face covers, eyewear and body armor (with plates and soft
inserts); pick ammo; watch per-layer penetration resolution, HP and durability.

Tarkov armor penetration simulator built on public game data and ballistics
math, with all application code, CSS, HTML structure and UI copy written
fresh here. Includes an Ammo vs Armor Matrix (`matrix.html`): every round's
penetration chance vs armor classes 1–6 at full durability, using the
simulator's own formula — click a row to open that round in the simulator.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

No build step. Three.js is vendored under `vendor/`; game data under `data/`.

## Data sources

- Item / ballistics / hitbox data: [tarkov.dev](https://tarkov.dev)
  (`data/items.json`, `data/ballistics.json`, `data/hitboxes.json`)
- Item icons: `https://assets.tarkov.dev/<id>-icon.webp`
- 3D model (`data/model.glb`) is a Battlestate Games asset — see the disclaimer
  in the Help modal.

## License / disclaimer

Game content and materials are trademarks and copyrights of Battlestate Games
and its licensors. All rights reserved. This is a fan-made tool, not affiliated
with Battlestate Games.
