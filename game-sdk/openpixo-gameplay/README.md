# OpenPixo gameplay modules

These TypeScript modules run without a game engine or background timers. Your game owns the clock, controls, rendering and storage. At project creation the [web starter](../../game-templates/README.md#web-starter-setup) copies selected modules and their dependencies into `src/openpixo/`. When copying files manually, include each module's dependencies from the [registry](../../packages/contracts/src/api/game-module-registry.ts).

## Shared helpers

| File | Using it |
| --- | --- |
| `combat.ts` | `applyDamage(hp, amount)` and `heal(hp, amount, maxHp)` return bounded health. Pass the same simulation clock unit to `tryAction(now, readyAt, cooldown)` for every action. Start with `readyAt = 0`, store the returned deadline, and apply the action only when `used` is true. Pause by stopping your simulation clock. |
| `equipment.ts` | Start with an empty array. `equip(items, { id, slot, bonuses })` and `unequip(items, slot)` return replacement arrays. Each item instance has a unique ID. Only one item can occupy each slot. Call `statValue(base, stat, items)` with the original base each time. Bonuses are additive. |
| `progression.ts` | Pass a strictly increasing array of cumulative XP thresholds for level two onward. `progressAt(xp, thresholds)` also restores saved XP. Use zero XP for a fresh run. `gainXp(xp, award, thresholds)` reports all levels gained and the next total XP threshold, or `null` at the cap. |
| `map.ts` | A grid has integer `width`, `height` and an optional `isBlocked(cell)` predicate. Use zero-based world cells. `inBounds` checks coordinates. `neighbors` and `reachable` use cardinal steps. `findPath(grid, start, end)` includes both endpoints or returns `null` if no route exists. Convert pointer positions to cells before calling these functions. |

### Movement and encounters

| Helper | Using it |
| --- | --- |
| `controller` | Pass a position, input vector, speed, elapsed seconds and blockage test to `moveActor`. Use `dodgeActor` for a burst of movement and `stepJump` for a flat floor. Choose a collision step smaller than thin obstacles. |
| `enemy-ai` | Call `decideEnemy` with distance, time in the current phase and phase name. Reset the timer on each phase change. Apply damage only when `hit` is true. |
| `abilities` | Use `unlockSkill` for prerequisites and skill points. Check `castAbility` before applying an effect and keep the returned resource and cooldown deadline. |
| `status` | Apply or refresh an effect with `applyStatus`, use `statusBonus` for modifiers, and keep the effects and damage from `tickStatuses` each step. |
| `dungeon` | `generateDungeon(seed)` returns a grid, entrance, exit and spawns. A `#` blocks movement. Use the same unsigned 32-bit seed and dimensions to replay a layout. |
| `runs` | `createRun` starts a sequence of floors. `advanceRun` handles clearing, upgrade choices, defeat and restart. Keep the returned state so the next attempt retains earned progress. |

### Inventory, quests and simulation

| Helper | Using it |
| --- | --- |
| `inventory` | Set slot capacity and stack limit with `createInventory`. Use `exchangeItems` to consume materials and grant rewards in one operation. A failed exchange returns `null` and leaves the bag intact. |
| `loot` | `rollLoot` accepts item IDs, chances and quantities. `rollEquipment` adds rarity and an affix. Use the returned seed for the next roll. |
| `crafting` | Give `craft` a bag, recipe, `exchangeItems` and optional batch count. Replace the bag only on success. |
| `building` | Preview the rotated footprint with `placementCells`. Use `placeBuilding` to check occupancy and pay for construction. |
| `quests` | `startQuest` creates progress. Advance objectives with `advanceQuest` or `chooseReply`. Store the new state and inventory from a successful `claimQuest` to prevent duplicate rewards. Phaser boards use `createBoardQuest` to connect actions, events and an inventory reward when selected. |
| `economy` | Use `quoteTrade` for the current price. Pass `exchangeItems` into `trade` and keep the returned inventory, coin balance and offer together. |
| `world` | `worldAt` maps game minutes and a seed to calendar, daylight and weather. `offlineProduction` takes milliseconds and caps elapsed time. Save its new clock alongside the rewards. |
| `events` | Subscribe with `createEventBus().on`. Call the returned unsubscribe function when the scene closes. |
| `persistence` | Encode state keyed by module ID with `saveModules`. Pass the corresponding validators and version to `loadModules`. Replace live state only after all checks succeed. |

### Extending a kit

- `abilityTargets(origin, actors, range, { limit, chainRange, visible })` returns actors in nearest-first hit order. Omit `chainRange` for a single circular area. Each actor needs a unique ID and world coordinates. The optional visibility callback checks each hop. `resetSkills(nodes, learned, points, id)` refunds the chosen skill and its dependents. Omit the ID for a full refund.
- `patrolAxis` reflects movement at both ends of a line. `bossStage` accepts descending fractions of maximum health. Use the returned stage to select attack timing.
- `rollEquipment` accepts `affixCount` and returns distinct weighted `affixes`. The original `affix` field is the first roll. Give items a `setId` and pass a fourth argument to `statValue` with the bonuses and piece thresholds for each set.
- `moveStack(bag, from, to, quantity?)` splits, merges or swaps stacks. Target the first free index to split into a new slot. `useItem(bag, id, state, effect)` returns both updated values or `null`. Make the effect pure and return `null` if the item would be wasted.
- `queueCraft` reserves materials at enqueue time. Save the returned bag and queue together. Call `advanceCrafts` with elapsed milliseconds. A blocked job stays at zero until the output fits. `upgradeBuilding` checks the old blueprint, tests the rotated replacement at the same location and only then charges its cost.

## Turn and board games

Each file below exports `createKit(config?)`, `defaultConfig` and `demoSteps`. Create one instance per run. Render `state()`, offer the current `actions()` as controls and call `act(id)` for the chosen action. Read the actions again after each turn. An unavailable action throws. The project decides where to store the JSON string from `save()`. Call `load(json)` on a kit with the same settings to restore it.

| File | Editable rules and data |
| --- | --- |
| `deckbuilder.ts` | Cards, initial deck, hand size, encounter goals and rewards |
| `tower-defense.ts` | Waves, enemy movement, targeting, tower upgrades and spending |
| `farming.ts` | Plots, seasons, crops, harvests, sales and crafting. Pass a zero-based slot to `act('plant', slot)` to target a plot. `state(true)` gives a compact board snapshot for large catalogues. |
| `rpg.ts` | HP, mana, ability damage, burn duration, encounters and XP rewards |
| `tactics.ts` | Terrain rows, unit stats, cover and enemy movement around blocked cells |
| `management.ts` | Supplies, production cost, prices, demand, capacity, rent and season goals |
| `survival-craft.ts` | Camp seed and target nights. Pass the installed modules as the second argument to `createKit`. Optional `act('build', slot)` starts a two-cell shelter at a highlighted tile. |

For example, in a Phaser tactics project this records the default sequence from a fresh run.

```ts
import { createKit, demoSteps } from './openpixo/tactics';

const game = createKit();
const snapshots = demoSteps.map(step => {
  game.act(step);
  return { step, state: game.state() };
});
```

Each tactics tile occupies one character of `state().board`, indexed by `y * width + x`. In the `terrain` configuration, `P` and `E` mark the initial unit positions, `#` blocks movement, `+` provides cover and `.` is open ground. For other renderers, map the same world cells through the active camera. After changing rules or data, check whether the default sequence is still legal and update the playtest accordingly.

## Real-time action and seeded runs

Use `createPlatformer(modules, config?)` for the side-view starter. Pass elapsed seconds and a horizontal axis from −1 to 1 to `tick`. Send `jump`, `strike`, `roll` and `restart` on the input edge with `act`. The rules handle buffered jumps, grace after leaving a ledge, combos, timed evasion, patrols, falls and a final boss. The game can resume mid-jump with `save` and `load`.

The [Phaser action scene](../../game-templates/phaser3-vite/files/src/action-scene.ts) supplies the installed module exports to `createActionKit` in `action-rpg.ts`. It converts screen input to world coordinates and renders the resulting state. With `runs` installed, the same scene uses a seeded dungeon and offers an upgrade between floors. Check the [Phaser controls](../../game-templates/phaser3-vite/files/README.md#action-rpg-and-roguelike) when adding new actions or changing the default encounter.

To use seeded runs in your own game, select the `runs` helper. This example starts in a generated room, saves progress after clearing it, then resumes at the upgrade choice. Call `advanceRun` with `clear` only after the game's win condition succeeds.

```ts
import { generateDungeon } from './openpixo/dungeon';
import { advanceRun, createRun, isRunState } from './openpixo/runs';
import { loadModules, saveModules } from './openpixo/persistence';

const run = createRun(42);
const firstFloor = generateDungeon(run.seed);
const saved = saveModules({ runs: advanceRun(run, 'clear') });
const restored = loadModules(saved, { runs: isRunState });
const next = advanceRun(restored.runs, 'power');
const secondFloor = generateDungeon(next.seed);
console.log(firstFloor.exit, secondFloor.entrance, next.floor, next.meta);
```

Store the save string in the game's own storage. A game that allows mid-room saves also needs to keep actor positions, changed tiles, collected items and other live state. A seed reproduces the original layout.

At an upgrade, `runEvent(run)` previews the seeded alternative to power or vitality. Choose `event` to take that reward. At victory or defeat, check `canInvest(run)` before calling `advanceRun(run, 'invest')`. Each purchase costs two currency and grants one permanent power up to five. A restart keeps unspent currency and permanent power, and clears floor bonuses.

## Real-time 3D

Use `createExploration(map)` from `exploration.ts` with `defaultMap` as a starting point. The player can collect a key, open a locked passage and reach the exit. Use `createRace(options)` from `racing.ts` to configure a circuit based on `defaultTrack`. The race uses assisted steering, ordered checkpoints and a best-lap ghost. The [Three.js project](../../game-templates/threejs-vite/files/README.md) supplies the camera, input and rendering.

## Checks

Use Node 24 from the repository root. The checks exercise the rules without launching a game engine.

```sh
node game-sdk/openpixo-gameplay/checks/modules.ts
node game-sdk/openpixo-gameplay/checks/actors.ts
node game-sdk/openpixo-gameplay/checks/abilities.ts
node game-sdk/openpixo-gameplay/checks/loot.ts
node game-sdk/openpixo-gameplay/checks/runs.ts
node game-sdk/openpixo-gameplay/checks/runtime.ts
node game-sdk/openpixo-gameplay/checks/crafting.ts
node game-sdk/openpixo-gameplay/checks/world.ts
node game-sdk/openpixo-gameplay/checks/action-rpg.ts
node game-sdk/openpixo-gameplay/checks/starter-loops.ts
node game-sdk/openpixo-gameplay/checks/deckbuilder.ts
node game-sdk/openpixo-gameplay/checks/tower-defense.ts
node game-sdk/openpixo-gameplay/checks/farming.ts
node game-sdk/openpixo-gameplay/checks/strategy.ts
node game-sdk/openpixo-gameplay/checks/exploration.ts
node game-sdk/openpixo-gameplay/checks/racing.ts
pnpm exec tsc -p game-sdk/openpixo-gameplay/checks/tsconfig.json
```

`modules.ts` combines traversal, combat, equipment and XP. `strategy.ts` covers RPG, tactics and management, including save and restore. Check the installed game's controls and presentation separately.
