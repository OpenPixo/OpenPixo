import { generateDungeon } from '../dungeon.ts';
import { reachable, type Cell } from '../map.ts';
import { advanceRun, canInvest, createRun, isRunState, runEvent } from '../runs.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}

function rejects(call: () => unknown) {
  try { call(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid input to be rejected');
}

function verify(seed: number, width: number, height: number, count: number) {
  const level = generateDungeon(seed, width, height, count);
  const { rows, entrance, exit, spawns } = level;
  const label = [seed, width, height, count].join('/');
  check(JSON.stringify(level) === JSON.stringify(generateDungeon(seed, width, height, count)), 'replay ' + label);
  check(rows.length === height && rows.every(row => row.length === width && /^#[.#]+#$/.test(row))
    && rows[0] === '#'.repeat(width) && rows[height - 1] === rows[0], 'closed border ' + label);
  const isBlocked = ({ x, y }: Cell) => rows[y]![x] === '#';
  const index = ({ x, y }: Cell) => x + y * width;
  const open = new Set(reachable({ width, height, isBlocked }, entrance).map(index));
  const points = [entrance, exit, ...spawns];
  check(open.size === rows.join('').split('.').length - 1, 'all rooms connected ' + label);
  check(spawns.length === count && new Set(points.map(index)).size === count + 2, 'distinct spawns ' + label);
  check(points.every(point => open.has(index(point))), 'entrance reaches all targets ' + label);
}

for (let i = 0; i < 1024; i++) {
  const width = 5 + i % 20, height = 5 + Math.floor(i / 20) % 12;
  const capacity = (width - 2) * (height - 2) - 2;
  verify(Math.imul(i, 0x9e3779b9) >>> 0, width, height, i % 7 === 0 ? capacity : i % 5);
}
verify(0xffffffff, 15, 9, 3);
check(new Set(Array.from({ length: 32 }, (_, i) => generateDungeon(i).rows.join(''))).size > 16, 'layout variety');
rejects(() => generateDungeon(-1));
rejects(() => generateDungeon(0x100000000));
rejects(() => generateDungeon(0, 5, 4));
rejects(() => generateDungeon(0, 257));
rejects(() => generateDungeon(0, 5, 5, 8));
rejects(() => generateDungeon(0, 5, 5, -1));
rejects(() => generateDungeon(0, 5.5));

const fresh = Object.freeze(createRun(77));
const cleared = advanceRun(fresh, 'clear');
check(fresh.meta === 0 && cleared.meta === 1 && cleared.phase === 'upgrade', 'earn one reward');
rejects(() => advanceRun(cleared, 'clear'));
rejects(() => advanceRun(fresh, 'vitality'));
rejects(() => advanceRun(fresh, 'restart'));
const restored: unknown = JSON.parse(JSON.stringify(cleared));
if (!isRunState(restored)) throw new Error('resume upgrade choice');
const second = advanceRun(restored, 'vitality');
check(second.seed !== fresh.seed && second.vitality === 1 && second.floor === 2, 'advance with selected bonus');
const defeat = advanceRun(second, 'defeat');
rejects(() => advanceRun(defeat, 'power'));
rejects(() => advanceRun(defeat, 'clear'));
const retry = advanceRun(defeat, 'restart');
check(retry.phase === 'playing' && retry.seed !== second.seed && retry.attempts === 2
  && retry.floor === 1 && retry.meta === 1 && retry.vitality === 0, 'retry retains only permanent gains');

const third = advanceRun(advanceRun(second, 'clear'), 'power');
check(third.floor === 3 && third.vitality === 1 && third.power === 1, 'mix upgrade choices');
const won = advanceRun(third, 'clear');
check(won.phase === 'won' && won.meta === 3 && advanceRun(won, 'restart').meta === 3, 'complete and restart');
rejects(() => advanceRun(won, 'clear'));
const picked = new Set<string>();
for (let seed = 0; seed < 50; seed++) {
  const between = advanceRun(createRun(seed), 'clear');
  const offer = runEvent(between)!;
  picked.add(offer);
  check(offer === runEvent(JSON.parse(JSON.stringify(between))), 'reload cannot reroll an event');
  const taken = advanceRun(between, 'event');
  check(taken[offer] === 1 && isRunState(taken) && taken.meta === (offer === 'treasury' ? 3 : 1), 'event reward');
  rejects(() => advanceRun(taken, 'event'));
}
check(picked.size === 3, 'varied event pool');
rejects(() => advanceRun(cleared, 'invest'));
rejects(() => advanceRun(defeat, 'invest'));
const invested = advanceRun(won, 'invest');
check(!canInvest(invested) && invested.meta === 1 && invested.legacyPower === 1 && isRunState(invested), 'spend after victory');
const more = advanceRun(invested, 'restart');
check(more.legacyPower === 1 && more.meta === 1 && more.power === 0, 'keep investment only');
check(!isRunState({ ...more, forge: 1 }) && !isRunState({ ...more, legacyPower: 6 }), 'reject forged event or investment');
rejects(() => createRun(1, 0));
rejects(() => createRun(1, 1, -1));
rejects(() => advanceRun(createRun(1, 1, Number.MAX_SAFE_INTEGER), 'clear'));
check(!isRunState({ ...fresh, power: 1 }) && !isRunState({ ...fresh, phase: 'won' })
  && !isRunState({ ...cleared, meta: 0 }) && !isRunState({ ...second, seed: NaN }), 'reject inconsistent saves');
console.log('1,025 seeded dungeons and run lifecycle checks passed');
