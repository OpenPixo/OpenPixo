export type EnemyPhase = 'idle' | 'chase' | 'windup' | 'recover';

/** Bounce on a patrol segment. Preserve overshoot even when a tick crosses several endpoints. */
export function patrolAxis(position: number, direction: -1 | 1, distance: number, left: number, right: number) {
  const width = right - left;
  const offset = direction === 1 ? position - left : 2 * width - (position - left);
  if (![position, left, right, distance, width * 2, offset + distance].every(Number.isFinite)
    || width <= 0 || position < left || position > right || distance < 0 || Math.abs(direction) !== 1) {
    throw new RangeError('Invalid patrol segment');
  }
  const t = (offset + distance) % (2 * width);
  return { position: left + (t < width ? t : 2 * width - t), direction: t < width ? 1 as const : -1 as const };
}

/** Descending health fractions trigger successive boss stages, including the exact boundary. */
export function bossStage(hp: number, maximum: number, thresholds: readonly number[] = [0.5]) {
  if (!Number.isFinite(hp) || !Number.isFinite(maximum) || maximum <= 0 || hp < 0 || hp > maximum
    || thresholds.some((n, i) => !(n > 0 && n < (thresholds[i - 1] ?? 1)))) throw new RangeError('Invalid boss health or stages');
  return 1 + thresholds.filter(n => hp <= n * maximum).length;
}

export interface EnemyOptions {
  sense?: number;
  reach?: number;
  windup?: number;
  recovery?: number;
}

/**
 * Distance is in world units. Reset elapsed seconds to zero when the phase changes.
 * Show a warning during windup. Resolve a hit only at its end so the player can dodge.
 * Pass different thresholds per enemy or per boss stage.
 */
export function decideEnemy(distance: number, elapsed: number, phase: EnemyPhase,
  { sense = 8, reach = 1.25, windup = 0.45, recovery = 0.75 }: EnemyOptions = {}): { phase: EnemyPhase; hit: boolean } {
  if (![distance, elapsed, sense, reach, windup, recovery].every(Number.isFinite)
    || distance < 0 || elapsed < 0 || reach < 0 || sense < reach || windup <= 0 || recovery <= 0) {
    throw new RangeError('Invalid enemy distance, timer or thresholds');
  }
  if (phase === 'windup') {
    if (elapsed < windup) return { phase, hit: false };
    return { phase: 'recover', hit: distance <= reach };
  }
  if (phase === 'recover' && elapsed < recovery) return { phase, hit: false };
  if (phase !== 'idle' && phase !== 'chase' && phase !== 'recover') throw new RangeError('Unknown enemy phase');
  if (distance <= reach) return { phase: 'windup', hit: false };
  return { phase: distance <= sense ? 'chase' : 'idle', hit: false };
}
