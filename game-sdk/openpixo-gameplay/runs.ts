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
}

export type RunAction = 'clear' | 'power' | 'vitality' | 'defeat' | 'restart';

function whole(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

/** Validate a parsed save before resuming a floor or offering an upgrade. */
export function isRunState(value: unknown): value is RunState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const run = value as Partial<RunState>;
  if (!whole(run.seed) || run.seed > 0xffffffff || !whole(run.attempts, 1) || !whole(run.meta)
    || !whole(run.floor, 1) || !whole(run.floors, 1) || run.floor > run.floors
    || !whole(run.power) || !whole(run.vitality) || run.power + run.vitality !== run.floor - 1) return false;
  if (run.phase === 'upgrade') return run.floor < run.floors && run.meta >= run.floor;
  if (run.phase === 'won') return run.floor === run.floors && run.meta >= run.floor;
  return (run.phase === 'playing' || run.phase === 'defeated') && run.meta >= run.floor - 1;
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
    if (action === 'power' || action === 'vitality') {
      return { ...run, seed, phase: 'playing', floor: run.floor + 1, [action]: run[action] + 1 };
    }
  } else if (action === 'restart') {
    if (run.attempts === Number.MAX_SAFE_INTEGER) throw new RangeError('Run count overflow');
    return { ...createRun(seed, run.floors, run.meta), attempts: run.attempts + 1 };
  }
  throw new RangeError('Unavailable run action ' + action);
}
