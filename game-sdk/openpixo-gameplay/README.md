# OpenPixo gameplay modules

Each TypeScript file can be copied independently. Keep the state in your project and pass it to these functions. The modules have no runtime dependencies, engine hooks or background timers.

| File | Using it |
| --- | --- |
| `combat.ts` | `applyDamage(hp, amount)` and `heal(hp, amount, maxHp)` return bounded health. Pass the same simulation clock unit to `tryAction(now, readyAt, cooldown)` for every action. Start with `readyAt = 0`, store the returned deadline, and apply the action only when `used` is true. Pause by stopping your simulation clock. |
| `equipment.ts` | Start with an empty array. `equip(items, { id, slot, bonuses })` and `unequip(items, slot)` return replacement arrays. Each item instance has a unique ID. Only one item can occupy each slot. Call `statValue(base, stat, items)` with the original base each time. Bonuses are additive. |
| `progression.ts` | Pass a strictly increasing array of cumulative XP thresholds for level two onward. `progressAt(xp, thresholds)` also restores saved XP. Use zero XP for a fresh run. `gainXp(xp, award, thresholds)` reports all levels gained and the next total XP threshold, or `null` at the cap. |
| `map.ts` | A grid has integer `width`, `height` and an optional `isBlocked(cell)` predicate. Use zero-based world cells. `inBounds` checks coordinates. `neighbors` and `reachable` use cardinal steps. `findPath(grid, start, end)` includes both endpoints or returns `null` if no route exists. Convert pointer positions to cells before calling these functions. |

Run `node game-sdk/openpixo-gameplay/checks/modules.ts` with Node 24 from the repository root. The checks cover each module and a sequence that combines traversal, an action, equipment modifiers and XP. Check types with `pnpm exec tsc -p game-sdk/openpixo-gameplay/checks/tsconfig.json`.
