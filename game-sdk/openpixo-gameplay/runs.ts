/** A serializable roguelike run. The caller owns the game clock and storage. */
export interface RunState {
  /** Current floor seed, suitable for generateDungeon. */
  seed: number;
  phase: 'playing' | 'upgrade' | 'defeated' | 'won';
  floor: number;
  floors: number;
  power: number;
  vitality: number;
  /** Persistent currency, earned once per cleared floor. */
  meta: number;
  attempts: number;
  /** Optional fields allow pre-event saves. Only legacy power carries over. */
  legacyPower?: number;
  forge?: number;
  spring?: number;
  treasury?: number;
}

export type RunAction = 'clear' | 'power' | 'vitality' | 'event' | 'defeat' | 'invest' | 'restart';

/** Stable across reloads. Taking the event replaces the normal floor upgrade. */
export function runEvent(run: RunState) {
  if (run.phase !== 'upgrade') return null;
  let key = Math.imul(run.seed ^ (run.seed >>> 16), 0x45d9f3b);
  key = Math.imul(key ^ (key >>> 16), 0x45d9f3b);
  return (['forge', 'spring', 'treasury'] as const)[(key >>> 0) % 3]!;
}

export function canInvest(run: RunState) {
  return (run.phase === 'defeated' || run.phase === 'won') && run.meta >= 2 && (run.legacyPower ?? 0) < 5;
}

function whole(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

/** Validate a parsed save before resuming a floor or offering an upgrade. */
export function isRunState(value: unknown): value is RunState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const run = value as Partial<RunState>;
  if (!whole(run.seed) || run.seed > 0xffffffff || !whole(run.attempts, 1) || !whole(run.meta)
    || !whole(run.floor, 1) || !whole(run.floors, 1) || run.floor > run.floors
    || !whole(run.power) || !whole(run.vitality)) return false;
  const { legacyPower = 0, forge = 0, spring = 0, treasury = 0 } = run;
  if (![legacyPower, forge, spring, treasury].every(n => whole(n)) || legacyPower > 5
    || run.power + run.vitality + forge + spring + treasury !== run.floor - 1) return false;
  const earned = run.floor - 1 + treasury * 2;
  // During play, no currency from this attempt can have been spent yet.
  if (run.phase === 'upgrade') return run.floor < run.floors && run.meta >= earned + 1;
  if (run.phase === 'playing') return run.meta >= earned;
  const balance = run.meta + 2 * legacyPower;
  if (run.phase === 'won') return run.floor === run.floors && balance >= earned + 1;
  return run.phase === 'defeated' && balance >= earned;
}

export function createRun(seed: number, floors = 3, meta = 0): RunState {
  const run: RunState = { seed, phase: 'playing', floor: 1, floors, power: 0, vitality: 0, meta, attempts: 1 };
  if (!isRunState(run)) throw new RangeError('Invalid run settings');
  return run;
}

/**
 * Clear a floor once, choose a bonus, then generate the next layout from
 * the returned seed. Restart resets floor bonuses and keeps earned currency.
 */
export function advanceRun(run: RunState, action: RunAction): RunState {
  if (!isRunState(run)) throw new RangeError('Invalid run state');
  const seed = (run.seed + 0x9e3779b9) >>> 0;
  if (run.phase === 'playing') {
    if (action === 'defeat') return { ...run, phase: 'defeated' };
    if (action === 'clear') {
      if (run.meta === Number.MAX_SAFE_INTEGER) throw new RangeError('Run currency overflow');
      return { ...run, phase: run.floor === run.floors ? 'won' : 'upgrade', meta: run.meta + 1 };
    }
  } else if (run.phase === 'upgrade') {
    const choice = action === 'event' ? runEvent(run) : action;
    if (choice === 'power' || choice === 'vitality' || choice === 'forge' || choice === 'spring' || choice === 'treasury') {
      const meta = run.meta + (choice === 'treasury' ? 2 : 0);
      if (!whole(meta)) throw new RangeError('Run currency overflow');
      return { ...run, seed, meta, phase: 'playing', floor: run.floor + 1, [choice]: (run[choice] ?? 0) + 1 };
    }
  } else if (action === 'invest' && canInvest(run)) {
    return { ...run, meta: run.meta - 2, legacyPower: (run.legacyPower ?? 0) + 1 };
  } else if (action === 'restart') {
    if (run.attempts === Number.MAX_SAFE_INTEGER) throw new RangeError('Run count overflow');
    return { ...createRun(seed, run.floors, run.meta), attempts: run.attempts + 1, legacyPower: run.legacyPower ?? 0 };
  }
  throw new RangeError('Unavailable run action ' + action);
}
