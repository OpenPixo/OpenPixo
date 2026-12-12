const seasons = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
const weather = ['clear', 'cloudy', 'rain', 'storm'] as const;

function whole(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Read the calendar directly from elapsed game minutes. Every day has one weather roll. */
export function worldAt(minutes: number, seed = 0, daysPerSeason = 7) {
  if (!whole(minutes) || !whole(seed) || seed > 0xffff_ffff || !whole(daysPerSeason) || !daysPerSeason) {
    throw new RangeError('Invalid game clock');
  }
  const day = Math.floor(minutes / 1440);
  const hour = Math.floor(minutes / 60) % 24;
  const season = Math.floor(day / daysPerSeason);
  // Hash the day independently to keep a calendar jump identical to stepping through every day.
  let roll = Math.imul(day ^ seed, 0x9e3779b1);
  roll = Math.imul(roll ^ (roll >>> 16), 0x85ebca6b);
  return {
    day: day + 1, hour, minute: minutes % 60, daylight: hour >= 6 && hour < 18,
    year: Math.floor(season / seasons.length) + 1,
    season: seasons[season % seasons.length]!, seasonDay: day % daysPerSeason + 1,
    weather: weather[(roll >>> 0) % weather.length]!,
  };
}

export interface ProductionClock {
  lastMs: number;
  progressMs: number;
}

/**
 * Give each producer its own clock. Persist the returned clock with its rewards.
 * Time beyond the cap expires. Moving a clock backwards cannot credit the same interval twice.
 */
export function offlineProduction(clock: ProductionClock, nowMs: number, cycleMs: number, capMs: number) {
  if (!whole(clock.lastMs) || !whole(clock.progressMs) || !whole(nowMs) || !whole(cycleMs)
    || clock.progressMs >= cycleMs || !whole(capMs)) throw new RangeError('Invalid production clock');
  const lastMs = Math.max(clock.lastMs, nowMs);
  const elapsed = Math.min(lastMs - clock.lastMs, capMs);
  const remaining = cycleMs - clock.progressMs;
  if (elapsed < remaining) return { cycles: 0, clock: { lastMs, progressMs: clock.progressMs + elapsed } };
  const extra = elapsed - remaining;
  return { cycles: 1 + Math.floor(extra / cycleMs), clock: { lastMs, progressMs: extra % cycleMs } };
}
