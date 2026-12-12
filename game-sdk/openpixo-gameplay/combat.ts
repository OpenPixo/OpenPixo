/** Caller-owned health and simulation time. No engine timers or implicit clocks. */
function nonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected a finite non-negative value');
  return value;
}

export function applyDamage(hp: number, amount: number): number {
  return Math.max(0, nonNegative(hp) - nonNegative(amount));
}

export function heal(hp: number, amount: number, maxHp: number): number {
  return Math.min(nonNegative(maxHp), nonNegative(hp) + nonNegative(amount));
}

/** Store readyAt per action. Failed attempts leave the original deadline intact. */
export function tryAction(now: number, readyAt: number, cooldown: number) {
  nonNegative(now);
  nonNegative(readyAt);
  nonNegative(cooldown);
  if (now < readyAt) return { used: false, readyAt };
  return { used: true, readyAt: nonNegative(now + cooldown) };
}
