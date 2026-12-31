# Project notes

Phaser 3 + TypeScript + Vite 2D browser game starter.

## First screen

Build a screen that has a picture from the picture itself: list what is in it in `art/picture/<screen>.json`, run `pixo game picture <screen>` and read `src/openpixo/picture/README.md`, which it installs. `VISUALS.md` has the steps, and the way for a screen without a picture. First the screen opens as its picture, then one interaction is playable, then the rest. Show this comparison for review before adding another screen. A starter rules check cannot verify your rendered game.

## Where things are

- Entry: `src/main.ts` (`1280x720`, `Phaser.Scale.FIT`, Arcade Physics enabled, `roundPixels: true`). Give every page a scene of its own in `src/scenes/` (`Boot`, `Title`, `Game`, zoom-1 `Hud`, `Pause`, each file under ~300 lines), and `src/pages.ts` keeps one that comes up on its own from taking a press the player made before seeing it, in its first half second (`pageOpens(this)` for a page inside a running scene).
- Tunables (OpenPixo Tune tab): `src/tuning.json` + `src/tuning.ts` (`src/TUNING.md`). Add every key gameplay constant to both files.
- `src/painted-plate.ts` is the plate under words, icons and keys: `plate(this, x, y, picture, text or things, { width, height })` with the size in the design. The plate keeps that size and its painted shape, and what lies on it gets smaller until it is clear of the frame. Never make a plate larger because a text is too long. Words that stand on something painted without a plate go through `onLetters(text)` of `src/letters.ts`: the middle of a line is not the middle of its letters.
- Static assets: put images, atlases, `.pxmo` characters and audio under `public/assets/` and load them as `'assets/...'`.
- Screen and text: never set `pixelArt: true` on `Phaser.Game`; zoom the world camera and set `FilterMode.NEAREST` per pixel texture while keeping HUD/menus on a zoom-1 scene or camera (`>= 18px` CJK, `>= 20px` body text, `24px` outer margin).

## Check, run, playtest

- Use Node 24. After `pnpm install`, `pnpm run check` checks types and runs `checks/view.ts`, `pnpm run build` also bundles, and `pnpm dev` starts Vite. Keep `--configLoader native` on Vite scripts.
- Check `modules` and `perspective` in `src/openpixo-view.json` before changing a scene. `src/main.ts` selects `platform-scene.ts`, `action-scene.ts`, a board kit (`kit-scene.ts`) or the plain scene.
- Follow the controls in `README.md`. Enter performs a suggested board or RPG action. For the platformer, use J twice, then Space and D. Inspect `window.openpixoState()` after each step. Rules live under `src/openpixo/`.
- In the plain scene, WASD, arrows or clicks move or select a UI cell. In side view, W, Up or Space jumps. Keep simulation in world units and use `src/view.ts` for projection and picking.
- Keep the playtest inputs current when adding menus or changing controls.
- To look at a late moment again and again, open the game right before it. Where the game starts, read `const at = import.meta.env.DEV ? new URLSearchParams(location.search).get('at') : null` and bring the game to that point with its own functions, for `at=finale` the moment before the finale. `pixo game playtest --query at=finale --script checks/finale.json` then presses the moment's real keys. A built game has no `DEV`, so players never find this door. Play there once from the start of the game too.
