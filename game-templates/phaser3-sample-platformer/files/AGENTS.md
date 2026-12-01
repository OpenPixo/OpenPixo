# Project notes

Sample 2D pixel platformer built with Phaser 3, TypeScript and Vite.

## Where things are

- Entry and scene: `src/main.ts` (`1280x720` `Scale.FIT` canvas; `800x450` world zoomed `1.6x` with `FilterMode.NEAREST` per sprite texture, plus a zoom-1 UI camera for crisp text). Never set `pixelArt: true` on `Phaser.Game`.
- Strings (English & Simplified Chinese): `src/text.ts`.
- Tunables (OpenPixo Tune tab): `src/tuning.json` + `src/tuning.ts` (`src/TUNING.md` has rules).
- Assets: `public/assets/` (`player.png`, `ground.png`, `coin.png`, `background.png`, `jump.wav`, `coin.wav`), loaded as `assets/...`.

## Check, run, playtest

- `pnpm run check` (`tsc --noEmit`), `pnpm run build` (`tsc --noEmit && vite build --configLoader native`), `pnpm dev`.
- Controls: Arrow keys or `A`/`D` move, `Up`/`W`/`Space` jump, `R` restarts, `Space`/`Enter`/click restarts after winning.
