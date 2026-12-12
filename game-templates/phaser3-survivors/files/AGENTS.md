# Project notes

This is a playable Phaser 3 and TypeScript horde survival game. Start by reading README.md and extend the existing loop.

- `src/model.ts` owns gameplay. Run.step takes seconds and a movement vector. Keep randomness seeded and timers on the fixed clock. Upgrade and pause screens freeze the simulation.
- `src/tuning.json` is editable in OpenPixo. Keep adjustable values here and their numeric validation in `src/tuning.ts`.
- `src/art.ts` draws the arena and sprites. Preserve texture names and collision sizes when changing art.
- `src/interface.ts` owns HUD and menu layout, card hit areas and English and Simplified Chinese text.
- `src/main.ts` connects Phaser input, sprites, audio and browser storage. It exposes a read-only snapshot through `window.orchard.state()`.
- Add deterministic rules cases in `src/rules-check.ts`. Run `node src/rules-check.ts` even if no packages are installed. After installation use `pnpm run check` and `pnpm build`.
- Check movement, gem pickups, upgrade selection, pause, victory, defeat and retry with actual input. Open the game with `pnpm dev`. The controls and a short playtest are in README.md.
