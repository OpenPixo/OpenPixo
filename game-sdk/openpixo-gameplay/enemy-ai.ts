export type EnemyPhase = 'idle' | 'chase' | 'windup' | 'recover';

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
