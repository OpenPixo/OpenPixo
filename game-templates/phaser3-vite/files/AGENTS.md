# Project notes

Phaser 3 + TypeScript + Vite 2D browser game starter.

## Where things are

- Entry: `src/main.ts` (`1280x720`, `Phaser.Scale.FIT`, Arcade Physics enabled, `roundPixels: true`). Split multi-screen games into `src/scenes/` (`Boot`, `Title`, `Game`, zoom-1 `Hud`, `Pause`) keeping each file under ~300 lines.
- Tunables (OpenPixo Tune tab): `src/tuning.json` + `src/tuning.ts` (`src/TUNING.md`). Add every key gameplay constant to both files.
- Static assets: put images, atlases, `.pxmo` characters and audio under `public/assets/` and load them as `'assets/...'`.
- Screen and text: never set `pixelArt: true` on `Phaser.Game`; zoom the world camera and set `FilterMode.NEAREST` per pixel texture while keeping HUD/menus on a zoom-1 scene or camera (`>= 18px` CJK, `>= 20px` body text, `24px` outer margin).

## Check, run, playtest

- `pnpm run check` (`tsc --noEmit && node checks/view.ts`), `pnpm run build` (`tsc --noEmit && node checks/view.ts && vite build --configLoader native`), `pnpm dev`. Keep `--configLoader native` on every Vite script.
- Read `src/openpixo-view.json` and the controls table in `README.md`. Keep the simulation in world units. Use `src/view.ts` to map clicks and render positions. The UI board selects cells, side view supports jumps, and the other views allow free movement. Update this section when menus or new controls are added so playtest scripts reach active gameplay.
