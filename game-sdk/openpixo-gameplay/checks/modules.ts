// Run with Node 24. Test data lives here so every project can supply its own rules.
import { applyDamage, heal, tryAction } from '../combat.ts';
import { equip, unequip, statValue } from '../equipment.ts';
import { gainXp, progressAt } from '../progression.ts';
import { inBounds, neighbors, reachable, findPath, type Cell } from '../map.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}

function rejects(run: () => unknown, label: string) {
  try {
    run();
  } catch (error) {
    if (error instanceof RangeError) return;
    throw error;
  }
  throw new Error(label);
}

const start = { x: 0, y: 0 }, end = { x: 2, y: 0 };
const grid = { width: 3, height: 2, isBlocked: (cell: Cell) => cell.x === 1 && cell.y === 0 };
check(!inBounds(grid, { x: 0.2, y: 0 }) && !inBounds(grid, { x: 3, y: 0 }), 'integral coordinates inside grid');
check(neighbors(grid, start).length === 1, 'walls block movement');
check(reachable(grid, start, 0).length === 1 && reachable(grid, start, 2).length === 3, 'movement budget');
check(reachable(grid, start).length === 5, 'component contains each accessible tile once');
check(findPath(grid, end, end)?.length === 1, 'already at target');
check(findPath(grid, { x: 1, y: 0 }, end) === null, 'blocked start');
check(findPath({ ...grid, height: 1 }, start, end) === null, 'unreachable target');

check(applyDamage(1, 5) === 0 && heal(8, 7, 10) === 10, 'health bounds');
rejects(() => applyDamage(1, -1), 'negative damage');
rejects(() => tryAction(0, 0, Infinity), 'invalid cooldown');
check(tryAction(3, 3, 0).readyAt === 3, 'zero cooldown');

const equipped = equip([], { id: 'a', slot: 'first', bonuses: { power: 2 } });
const swapped = equip(equipped, { id: 'b', slot: 'first', bonuses: { power: 5 } });
const pair = equip(swapped, { id: 'c', slot: 'second', bonuses: { power: -1 } });
check(statValue(1, 'power', equipped) === 3 && statValue(1, 'power', pair) === 5, 'immutable slot replacement');
check(statValue(1, 'power', unequip(pair, 'first')) === 0, 'remove only one slot');
check(statValue(1, 'toString', pair) === 1, 'ignore inherited properties');
check(equip(pair, { id: 'c', slot: 'first', bonuses: {} }).length === 1, 'one slot per instance');
rejects(() => equip([], { id: 'x', slot: 'a', bonuses: { cost: NaN } }), 'invalid bonus');

const thresholds = [4, 10, 20] as const;
check(progressAt(4, thresholds).level === 2, 'inclusive threshold');
check(gainXp(10, 0, thresholds).levelsGained === 0, 'no duplicate level award');
check(progressAt(28, thresholds).nextLevelXp === null, 'level cap');
check(progressAt(0, []).level === 1, 'empty level table');
rejects(() => progressAt(2, [1, 1]), 'ambiguous thresholds');
rejects(() => gainXp(4, -1, thresholds), 'negative award');

// Compose a path, simulation clock, equipment modifier and XP transition.
const route = findPath(grid, start, end);
if (!route || route.length !== 5) throw new Error('shortest route around obstacle');
const now = route.length - 1;
const action = tryAction(now, 0, 2);
const blocked = tryAction(now + 1, action.readyAt, 2);
check(action.used && !blocked.used && blocked.readyAt === now + 2, 'cooldown holds');
check(tryAction(now + 2, blocked.readyAt, 2).used, 'cooldown expires');
const hp = action.used ? applyDamage(5, statValue(3, 'power', equipped)) : 5;
const result = gainXp(0, hp === 0 ? 12 : 0, thresholds);
check(result.levelsGained === 2 && result.level === 3 && result.nextLevelXp === 20, 'multi-level reward');
check(progressAt(0, thresholds).level === 1, 'fresh run');

console.log('OpenPixo gameplay modules passed');
