/** The first threshold is the cumulative XP for level two. Empty tables cap at level one. */
export function progressAt(xp: number, thresholds: readonly number[]) {
  if (!Number.isFinite(xp) || xp < 0) throw new RangeError('Expected finite non-negative XP');
  let level = 1;
  let previous = 0;
  for (const threshold of thresholds) {
    if (!Number.isFinite(threshold) || threshold <= previous) {
      throw new RangeError('Expected positive, strictly increasing XP thresholds');
    }
    if (xp >= threshold) level++;
    previous = threshold;
  }
  return { xp, level, nextLevelXp: thresholds[level - 1] ?? null };
}

/** Return the total change even if a single award crosses several thresholds. */
export function gainXp(xp: number, award: number, thresholds: readonly number[]) {
  if (!Number.isFinite(award) || award < 0) throw new RangeError('Expected a finite non-negative XP award');
  const before = progressAt(xp, thresholds);
  const after = progressAt(xp + award, thresholds);
  return { ...after, levelsGained: after.level - before.level };
}
