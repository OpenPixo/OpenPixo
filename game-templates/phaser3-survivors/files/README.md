# Starfall Orchard

Keep a lantern glowing until dawn. Moths weave, thorns charge, and beetles push through the crowd. Your sparks fire at nearby enemies automatically. Collect green gems, choose blessings and survive six waves. The default night lasts two minutes.

## Play

Use Node 24 and pnpm 10.33.2. Run `pnpm install` once, then `pnpm dev`. In OpenPixo you can use **Run**. The game draws its own sprites and synthesizes sound effects locally.

| Action | Keyboard | Pointer or touch |
| --- | --- | --- |
| Start and move | WASD or arrow keys | Hold a destination or drag |
| Choose an upgrade | 1, 2 or 3, or left/right then Enter | Select a card |
| Pause or resume | P or Escape | Pause icon or Resume |
| Toggle sound | M | Sound label |
| Retry after a run | R or Enter | Try again |

The game fits a 1280 × 720 canvas to the window. Landscape works best. The browser language selects English or Simplified Chinese. Best kills are saved in local storage under `starfall-orchard.best` when available.

## Make it yours

1. In **Tune**, change the night length, spawn rate, movement speed, starting health, spark interval, pickup range or pulse radius. Restart the game to load the new values. These settings live in `src/tuning.json`.
2. Try a 30-second night and a lower spawn rate while working on a new enemy. In `src/model.ts`, edit `FOES`, the six entries of `WAVES` or the upgrade rules. The simulation runs at 60 ticks per second. Every run starts with a new shuffle. Open the game with `?seed=7` to repeat one while testing.
3. Change the pixel patterns, palette or arena in `src/art.ts`. Keep the same texture names to reuse all existing movement and effects. Enemy collision sizes are defined separately in the model.
4. Update names and descriptions in both languages in `src/interface.ts`. For a different game name, change `index.html`, the title drawing, the localized title and the best-score key in `src/main.ts`.

## Test a change

Run `node src/rules-check.ts` without dependencies to check the simulation. It uses stable test settings independent of the tuning file. `pnpm run check` also typechecks the game. `pnpm build` runs both checks and creates a web build in `dist/`.

Play a real round after changing the rules. Move right to the first gem, then back past the starting point to the left gem. Pick an upgrade, check that its effect appears, pause and resume. Start a new run and stand still to check defeat. Retry and confirm that the level and health reset. To check victory quickly, lower night length in Tune, keep moving around the arena and survive until dawn. Restore your settings when finished.

For a browser test, `window.openpixoState()` and `window.orchard.state()` return a snapshot of the current phase, time, position, health, wave, kills, enemies, level, XP, upgrades and offers. Reading it does not advance the game. For the `survivors` playtest checks, label the captures `start`, `kill`, `upgrade` and `next-wave` in that order. Set a short night in Tune to reach a later wave within the capture duration.
