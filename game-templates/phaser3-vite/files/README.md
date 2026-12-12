# Phaser views

Use Node 24 and pnpm 10.33.2. Run `pnpm install` in the copied project, then `pnpm dev` to start Vite on loopback. `pnpm run check` checks types and view math. `pnpm run build` also bundles into `dist/`.

OpenPixo writes the chosen perspective to `src/openpixo-view.json` when starting a project. Reload after changing it. Keep other fields intact.

| Perspective | World coordinates | Controls |
| --- | --- | --- |
| `top-down-2d` or unset | x right, y down | WASD, arrows or click to move |
| `side-2d` | x right, y above the floor | A/D, arrows or click to move. W, Up or Space jumps |
| `isometric-2d` | 12 × 12 tiles, each 64 units along a ground axis | WASD and arrows follow screen directions. Click a ground position to move there |
| `ui-2d` | 8 columns × 5 rows | WASD, arrows or click to select a cell |
| `hd-2d` | Same controls and projection as the top-down base | Add depth and art layers separately |

Store positions and distances in world units. The projection in `src/view.ts` maps world points into the 1280 × 720 logical canvas. Phaser applies display scaling. Convert the pointer through the camera, then use `unproject` once. Keyboard directions use `worldVector`. Sort upright sprites by projected foot position. Use `node checks/view.ts` to check these mappings without Phaser.

`src/tuning.json` controls movement speed in world units per second. Place art, audio, Workshop packs and Pixo Motion characters under `public/assets/` and load them from `assets/...`.
