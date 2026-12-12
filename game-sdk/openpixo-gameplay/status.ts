/** One active entry per effect id on each actor. All times use the same simulation clock. */
export interface StatusSpec {
  id: string;
  duration: number;
  maxStacks?: number;
  /** Damage per stack at each interval. The default interval is the full duration. */
  damage?: number;
  interval?: number;
  /** Additive stat changes per stack, including negative values for debuffs. */
  bonuses?: Readonly<Record<string, number>>;
}

export interface Status extends Required<StatusSpec> {
  stacks: number;
  remaining: number;
  /** Time accrued toward the next damage tick. Persist it when saving mid-effect. */
  elapsed: number;
}

function validate(s: Status) {
  if (!s || typeof s.id !== 'string' || !s.id.trim() || !Number.isFinite(s.duration) || s.duration <= 0
    || !Number.isFinite(s.interval) || s.interval <= 0 || s.duration / s.interval > Number.MAX_SAFE_INTEGER
    || !Number.isFinite(s.damage) || s.damage < 0
    || !s.bonuses || typeof s.bonuses !== 'object' || Array.isArray(s.bonuses) || !Object.values(s.bonuses).every(Number.isFinite)
    || !Number.isSafeInteger(s.maxStacks) || s.maxStacks < 1
    || !Number.isSafeInteger(s.stacks) || s.stacks < 1 || s.stacks > s.maxStacks
    || !Number.isFinite(s.remaining) || s.remaining <= 0 || s.remaining > s.duration
    || !Number.isFinite(s.elapsed) || s.elapsed < 0 || s.elapsed >= s.interval) {
    throw new RangeError('Invalid status parameters or saved timers');
  }
}

/** Reapplying refreshes the duration and keeps the tick cadence unless the interval changes. */
export function applyStatus(statuses: readonly Status[], spec: StatusSpec): Status[] {
  const previous = statuses.find(s => s.id === spec.id);
  const interval = spec.interval ?? spec.duration, maxStacks = spec.maxStacks ?? 1;
  const next: Status = {
    id: spec.id, duration: spec.duration, remaining: spec.duration, damage: spec.damage ?? 0,
    interval, elapsed: previous?.interval === interval ? previous.elapsed : 0,
    maxStacks, stacks: Math.min(maxStacks, (previous?.stacks ?? 0) + 1), bonuses: { ...spec.bonuses },
  };
  validate(next);
  return previous ? statuses.map(s => s === previous ? next : s) : [...statuses, next];
}

/** Read from the current list each time so expiring effects leave no permanent stat change. */
export function statusBonus(statuses: readonly Status[], stat: string): number {
  let total = 0;
  for (const s of statuses) {
    if (Object.hasOwn(s.bonuses, stat)) total += s.bonuses[stat]! * s.stacks;
  }
  if (!Number.isFinite(total)) throw new RangeError('Invalid status bonus');
  return total;
}

/** Advance by dt in constant time per effect. A tick at the expiry boundary still counts. */
export function tickStatuses(current: readonly Status[], dt: number) {
  if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Expected a non-negative time step');
  const statuses: Status[] = [];
  let damage = 0;
  for (const s of current) {
    validate(s);
    if (dt === 0) { statuses.push(s); continue; }
    // Allow tiny rounding errors from many fractional frame deltas at a boundary.
    const expired = s.remaining - dt <= 1e-10 * Math.min(s.duration, s.interval);
    const time = s.elapsed + (expired ? s.remaining : dt);
    const ticks = Math.floor(time / s.interval + 1e-10);
    damage += ticks * s.damage * s.stacks;
    if (!expired) statuses.push({
      ...s, remaining: s.remaining - dt, elapsed: Math.max(0, time - ticks * s.interval),
    });
  }
  if (!Number.isFinite(damage)) throw new RangeError('Invalid status damage');
  return { statuses, damage };
}
