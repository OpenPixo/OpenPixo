# Project notes

This is a playable Phaser 3 and TypeScript horde survival game. Start by reading README.md and extend the existing loop.

- `src/model.ts` owns gameplay. Run.step takes seconds and a movement vector. Keep randomness seeded and timers on the fixed clock. Every run a player starts takes a new seed from `runSeed`. Only `?seed=7` in the address repeats one, for checks. Upgrade and pause screens freeze the simulation.
- `src/tuning.json` is editable in OpenPixo. Keep adjustable values here and their numeric validation in `src/tuning.ts`.
- `src/art.ts` draws the arena and sprites. Preserve texture names and collision sizes when changing art.
- `src/interface.ts` owns HUD and menu layout, card hit areas and English and Simplified Chinese text.
- `src/main.ts` connects Phaser input, sprites, audio and browser storage. `pageOpens(this)` keeps a page from taking a press the player made before seeing it. Both `window.openpixoState()` and `window.orchard.state()` return a snapshot without advancing play.

## Check and play

- Add deterministic rules cases in `src/rules-check.ts`. Node 24 runs `node src/rules-check.ts` without dependencies. After `pnpm install`, use `pnpm run check`, `pnpm build` and `pnpm dev`.
- Move right then left with WASD or arrows to collect the first gems. Choose an upgrade with 1–3. P or Esc pauses and resumes. Check victory, defeat and retry (R or Enter) as described in `README.md`.
- For the `survivors` gameplay check, label captures `start`, `kill`, `upgrade`, `next-wave` in order.
