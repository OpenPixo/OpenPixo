import { createEventBus } from '../events.ts';
import { loadModules, saveModules } from '../persistence.ts';

function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}
function rejects(run: () => unknown, message: string) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error(message);
}

const bus = createEventBus<{ loot: number; level: string }>();
const order: string[] = [];
let stopSecond: () => void;
bus.on('loot', count => {
  order.push('first' + count);
  stopSecond();
  if (count === 1) {
    bus.on('loot', n => order.push('extra' + n));
    bus.emit('level', 'up');
  }
});
stopSecond = bus.on('loot', () => order.push('removed'));
bus.on('level', name => order.push(name));
bus.emit('loot', 1);
bus.emit('loot', 2);
check(order.join(',') === 'first1,up,first2,extra2', 'ordered events, unsubscribe and additions during dispatch');
const listener = (n: number) => order.push('shared' + n);
const stop = bus.on('loot', listener);
bus.on('loot', listener);
stop();
stop();
bus.emit('loot', 3);
check(order.filter(s => s === 'shared3').length === 1, 'each subscription owns its cleanup');

const state = { hero: { hp: 4 }, inventory: ['gem'] };
const guards = {
  hero: (v: unknown): v is { hp: number } => !!v && typeof v === 'object' && 'hp' in v && Number.isInteger(v.hp),
  inventory: (v: unknown): v is string[] => Array.isArray(v) && v.every(item => typeof item === 'string'),
};
const saved = saveModules(state);
const restored = loadModules(saved, guards);
restored.hero.hp++;
restored.inventory.push('leaf');
check(state.hero.hp === 4 && state.inventory.length === 1, 'independent, typed save contents');
const old = saveModules({ hp: 4, bag: ['gem'] });
const migrated = loadModules(old, guards, 2, (data, from) => {
  check(from === 1, 'migration source version');
  return { hero: { hp: data.hp }, inventory: data.bag };
});
check(migrated.hero.hp === 4 && migrated.inventory[0] === 'gem', 'migration to current schema');
rejects(() => loadModules(old, guards, 2), 'missing migration');
rejects(() => loadModules(old, guards, 2, () => ({ ...state, inventory: 5 })), 'invalid migration');
rejects(() => loadModules(saveModules(state, 2), guards, 1, () => state), 'future save');
rejects(() => loadModules('{', guards), 'invalid JSON');
rejects(() => loadModules(saveModules({ hero: state.hero }), guards), 'missing module');
rejects(() => loadModules(saveModules({ ...state, extra: true }), guards), 'unknown module');
let live = state;
rejects(() => { live = loadModules(saveModules({ hero: { hp: 1 }, inventory: [42] }), guards); }, 'invalid inventory');
check(live === state && live.hero.hp === 4, 'failed restore leaves all live modules untouched');
rejects(() => saveModules(state, 0), 'invalid version');
rejects(() => saveModules(JSON.parse('{"__proto__":{}}')), 'unsafe module ID');
rejects(() => loadModules('{"version":1,"modules":{"hero":{"hp":1e999},"inventory":[]}}', guards), 'overflow');
const cyclic: unknown[] = [];
cyclic.push(cyclic);
const sparse = Object.assign(new Array(1), { 4294967295: 'lost data' });
for (const data of [NaN, Infinity, undefined, BigInt(1), () => 1, new Date(), new Array(1), sparse, cyclic]) {
  rejects(() => saveModules({ data }), 'lossy or cyclic JSON');
}
console.log('Runtime checks passed');
