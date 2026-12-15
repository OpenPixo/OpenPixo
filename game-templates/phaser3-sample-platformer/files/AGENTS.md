# Project notes

Sample 2D pixel platformer built with Phaser 3, TypeScript and Vite.

## Where things are

- Entry and scene: `src/main.ts` (`1280x720` `Scale.FIT` canvas; `800x450` world zoomed `1.6x` with `FilterMode.NEAREST` per sprite texture, plus a zoom-1 UI camera for crisp text). Never set `pixelArt: true` on `Phaser.Game`.
- Strings (English & Simplified Chinese): `src/text.ts`.
- Tunables (OpenPixo Tune tab): `src/tuning.json` + `src/tuning.ts` (`src/TUNING.md` has rules).
- Assets: `public/assets/` (`player.png`, `ground.png`, `coin.png`, `background.png`, `jump.wav`, `coin.wav`), loaded as `assets/...`.

## Check, run, playtest

- Use Node 24. After `pnpm install`, `pnpm run check` checks types, `pnpm run build` bundles with a relative base, and `pnpm dev` starts the game.
- Move with Left/Right or A/D. Jump with Up, W or Space. Collect coins and reach the flag to win.
- R restarts immediately. After winning, wait over 250 ms before a fresh jump press, Enter or a click. Reset round state in `create()` because restarts reuse the scene.
