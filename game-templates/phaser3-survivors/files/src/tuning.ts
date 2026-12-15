import raw from './tuning.json?raw';
import { DEFAULT_TUNING, type Tuning } from './model.ts';

// Keep OpenPixo's Tune tab and the running game's settings in sync.
const entries = JSON.parse(raw.replace(/^\uFEFF/u, ''));
export const tuning: Tuning = { ...DEFAULT_TUNING };
for (const key of Object.keys(tuning) as (keyof Tuning)[]) {
  const entry = entries[key];
  if (!Number.isFinite(entry?.value) || entry.value < entry.min || entry.value > entry.max ||
      (key === 'maxHp' && !Number.isInteger(entry.value))) {
    throw new Error('Invalid tuning.json entry for ' + key);
  }
  tuning[key] = entry.value;
}
