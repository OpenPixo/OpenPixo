# Phaser views

Use Node 24 and pnpm 10.33.2. Run `pnpm install` in the copied project, then `pnpm dev` to start Vite on loopback. `pnpm run check` checks types and view math. `pnpm run build` also bundles into `dist/`.

OpenPixo writes the chosen perspective and installed module IDs to `src/openpixo-view.json` when starting a project. Reload after changing the perspective. Keep the module list intact. Each ID corresponds to a file in `src/openpixo/`. Import additional helpers in your own code to use them in play.

## Action platformer

The `platformer` module starts **Ember Ridge** in side view. Use A/D or Left/Right to move and Space, W or Up to jump. Tap J twice near the first guardian. Hits within 0.75 seconds build a three-hit combo. Roll with Shift when the warning appears. Defeat the guardian on each pass and cross the gaps to the flag. The last guardian attacks faster at half health. The on-screen buttons also support touch.

Press P to pause, K to save, L to load or R to restart. Change `speed`, `gravity`, `jumpSpeed` and `maxHp` in `src/kit-data.json`. Retest every gap after physics changes. The three ledge layouts are in `src/openpixo/platformer.ts`. The scene accepts `hero.png`, `enemy.png`, `boss.png` and `background.png` in `src/kit-art/`. The starter inputs test two strikes, a jump and horizontal movement.

## Action RPG and roguelike

If the list contains `action-rpg`, play in top-down or isometric 2D. With `runs` installed too, play through seeded dungeon floors, choose an upgrade between floors and keep earned currency across attempts.

| Action | Controls |
| --- | --- |
| Move | Hold WASD or arrows, or click or tap a destination |
| Cast or dodge | Space to cast, Shift to dodge |
| Collect a drop and equip it | E, then Q |
| Exit the room | F |
| Choose a roguelike upgrade | 1 for power, 2 for vitality or 3 for the seeded event |
| Invest after victory or defeat | I spends two Legacy for one permanent power, up to five times |
| Save or restore in this browser | K to save, L to load |
| Restart | R after a win or defeat |

For a quick check with default rules, press **Enter** once per suggested action. Wait for the character to move, then cast, collect, equip and exit. With `runs`, press Enter again to choose power. Check `window.openpixoState()` to see the effect of each input. In OpenPixo, select the **Action RPG** or **Roguelike** gameplay check and use the starter inputs to replay this sequence.

Edit `src/kit-data.json` to change `seed`, `cooldown`, `enemyHp`, `enemyAttack` or `startingPower`. The optional `src/openpixo-content.json` supplies enemy HP and attack from the selected enemy and starting power from a positive item power. By default, the first row of each table supplies these values. To pin specific rows, use IDs from your data editor. For example, if both rows exist, use

```json
{ "seed": 42, "contentRows": { "enemies": "slime", "items": "ring" } }
```

Reload after editing. Stronger enemies may require additional casts. Recheck the input sequence and try a fresh run if an older save is incompatible.

Replace the fallback art with transparent PNGs in `src/kit-art/`. Use `hero.png`, `enemy.png`, `loot.png` and `portal.png`. See `src/action-scene.ts` for controls and `src/openpixo/action-rpg.ts` for the game rules.

Dodging prevents hits for 0.24 seconds. Later relics roll two distinct affixes. Equipping a second Dawn relic adds two power. The last enemy enters a faster attack stage at half HP. A forge grants three power, a spring grants nine maximum HP and a treasury grants two Legacy. Only unspent Legacy and permanent power carry over on restart. Use K after investing to keep the change across browser reloads.

## Turn and board kits

When `modules` contains one of the kits below, the game starts on its board. Select any available action by clicking, tapping or pressing **1–9**. Use the arrow buttons or Left and Right to change pages. **Enter** plays the first suggested action. **S** saves in browser storage, **L** restores and **R** starts over. Restarting leaves the save intact.

| Rules in `src/openpixo/` | First loop | Replaceable images |
| --- | --- | --- |
| `deckbuilder.ts` | Draw, play, discard, buy and start the next round | `card`, or a card ID |
| `tower-defense.ts` | Build, choose a target and resolve a wave | `tower`, `enemy` |
| `farming.ts` | Plant, sleep, harvest, sell and restore the last sale | `crop`, or a crop ID |
| `survival-craft.ts` | Gather, craft, pitch a shelter, forage, eat and sleep | `tent`, `cabin`, `berries` |
| `rpg.ts` | Enter a battle, ignite and finish the encounter | `player`, `enemy`, `tower` |
| `tactics.ts` | Start, move into cover, take an enemy turn and counterattack | `player`, `enemy` |
| `management.ts` | Produce goods, sell and reinvest | `supplies`, `stock`, `sold` |

Each module exports its default rules, the ordered `demoSteps` for a reference playthrough and a `createKit` function. Edit `src/kit-data.json` to override any defaults for this project. For example, a farming project can set `{"plots":5,"daysPerSeason":9}`. Reload after editing. Changes to the rules may invalidate older saves.

If the project has `src/openpixo-content.json`, its matching tables take priority. Deckbuilding uses all cards and encounters. Farming uses all crops. The other kits use one row per supported table, defaulting to the first row. To keep the same starting values when rows move, set `contentRows` in `src/kit-data.json` to the exact IDs from the game data editor. For example, an RPG with an enemy called `slime` and a skill called `spark` can use

```json
{ "contentRows": { "enemies": "slime", "skills": "spark" } }
```

RPG supports `enemies`, `skills` and `items`. Tactics supports `enemies` and `items`. Tower defense supports `waves` and `towers`. Management supports `production`. Omit a table to keep its default. Run `node checks/view.ts` after renaming or deleting rows to catch missing IDs. See `src/kit-data.ts` to extend these mappings.

Add a transparent square PNG to `src/kit-art/` with a name from the table, for instance `src/kit-art/player.png`. To replace the board backdrop, add `background.png` at 790 × 535 px. The fallback illustrations and board are in `src/kit-board.ts`. All controls live in `src/kit-scene.ts`.

Use `window.openpixoState()` for an independent snapshot of the running board. With default data, press Enter once per listed action. For farming, use four Enter presses followed by **S**, **R**, **L** to test browser storage. A fifth Enter restores the last sale in memory. Click an empty plot to choose where to plant. On large farms the snapshot omits empty inventory rows after the first, while the save retains all stock.

Selecting `quests` adds a guided objective to the board. Its steps come from the kit's `demoSteps`, excluding the sale undo. Completing them earns a single guild seal. Check `window.openpixoState().quest` for progress and the reward. Selecting `persistence` stores the game, next action and optional quest together in a versioned save. Older board saves start with an empty quest. Run `node checks/view.ts` to test restoring a fresh session with your project's installed helpers and data.

### Survival camp

Survive three nights with a shelter in **Pinewatch**. One work action takes two hours. Gathering yields three wood. Craft a kit for two, then spend the last wood to pitch it. Rotate for free and choose a highlighted starting tile, or use the suggested placement. Forage and eat before sleeping. A fire costs two wood and protects you for one night. Insulate the shelter for three wood to reduce cold damage on all later nights. Hunger and sleeping outside cost health.

Set `seed` and `nights` (1–30) in `src/kit-data.json`. Press Enter six times from a fresh camp to play the first day. The survival starter inputs check materials, construction, eating and surviving the night. Use S, R and L to check progress and placement after a restart.

## Plain starter

| Perspective | World coordinates | Controls |
| --- | --- | --- |
| `top-down-2d` or unset | x right, y down | WASD, arrows or click to move |
| `side-2d` | x right, y above the floor | A/D, arrows or click to move. W, Up or Space jumps |
| `isometric-2d` | 12 × 12 tiles, each 64 units along a ground axis | WASD and arrows follow screen directions. Click a ground position to move there |
| `ui-2d` | 8 columns × 5 rows | WASD, arrows or click to select a cell |
| `hd-2d` | Same controls and projection as the top-down base | Add depth and art layers separately |

Store positions and distances in world units. The projection in `src/view.ts` maps world points into the 1280 × 720 logical canvas. Phaser applies display scaling. Convert the pointer through the camera, then use `unproject` once. Keyboard directions use `worldVector`. Sort upright sprites by projected foot position. Use `node checks/view.ts` to check these mappings without Phaser.

`src/tuning.json` controls movement speed in world units per second. Place art, audio, Workshop packs and Pixo Motion characters under `public/assets/` and load them from `assets/...`.
