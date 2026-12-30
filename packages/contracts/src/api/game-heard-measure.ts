import { GAME_HEARD_STEP_MS } from './game-heard-page.js';

/**
 * How loud an audio file is, for a game that does not run in a browser. The same measure as `files()` and `mix()` in
 * `game-heard-page.ts`, which leaves the filters to the browser: change both together.
 */

/** A file as a decoder gives it, one list of samples for each speaker. */
export interface GameSoundSamples { rate: number; channels: Float32Array[] }

interface Filter { b0: number; b1: number; b2: number; a1: number; a2: number }
const filter = (a0: number, b0: number, b1: number, b2: number, a1: number, a2: number): Filter => ({ b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 });
/** What an ear makes of a sound (ITU-R BS.1770): more of the high tones, less of the rumble. The two filters of the page. */
function ear(rate: number): [Filter, Filter] {
  const high = 2 * Math.PI * 1682 / rate, a = 10 ** (4 / 40), c = Math.cos(high), slope = Math.sin(high) * Math.SQRT2 * Math.sqrt(a);
  const low = 2 * Math.PI * 38 / rate, d = Math.cos(low), soft = Math.sin(low) / (2 * 10 ** (-6 / 20));
  return [filter(a + 1 - (a - 1) * c + slope, a * (a + 1 + (a - 1) * c + slope), -2 * a * (a - 1 + (a + 1) * c), a * (a + 1 + (a - 1) * c - slope), 2 * (a - 1 - (a + 1) * c), a + 1 - (a - 1) * c - slope),
    filter(1 + soft, (1 + d) / 2, -(1 + d), (1 + d) / 2, -2 * d, 1 - soft)];
}

/**
 * The highest sample and the energy of each step, as `GameListener.files` reads them. Several sounds are takes of one: nobody knows
 * which was played, so their energy is the average of all, and the peak the highest.
 */
export function measureGameSound(takes: readonly GameSoundSamples[]): { tops: string; levels: string } {
  const tops: number[] = [], energy: number[] = [];
  for (const { rate, channels } of takes) {
    const step = Math.round(rate * GAME_HEARD_STEP_MS / 1000), [high, low] = ear(rate);
    // A sound with one channel goes to both speakers.
    for (const data of channels.length > 1 ? channels.slice(0, 2) : [...channels, ...channels]) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
      for (let from = 0, at = 0; from < data.length; from += step, at++) {
        const until = Math.min(data.length, from + step); let sum = 0, top = 0;
        for (let i = from; i < until; i++) {
          const x = data[i]!, y = high.b0 * x + high.b1 * x1 + high.b2 * x2 - high.a1 * y1 - high.a2 * y2, z = low.b0 * y + low.b1 * y1 + low.b2 * y2 - low.a1 * z1 - low.a2 * z2;
          x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z; sum += z * z; if (x > top) top = x; else if (-x > top) top = -x;
        }
        tops[at] = Math.max(tops[at] ?? 0, top); energy[at] = (energy[at] ?? 0) + sum / step / takes.length;
      }
    }
  }
  return { tops: tops.map(top => String.fromCharCode(35 + Math.min(90, Math.ceil(top * 64)))).join(''),
    levels: energy.map(power => String.fromCharCode(126 - Math.min(90, Math.max(0, Math.round(-10 * Math.log10(power + 1e-12) + 0.7) + 3)))).join('') };
}

/** Puts together what played at the moments `GameListener.crowded` asks about: the highest sample of the sum, and how many lie over what a speaker can play. */
export function mixGameSounds(moments: readonly [number, readonly [number, number, number, number, boolean][]][], files: ReadonlyMap<number, GameSoundSamples>): [number, number, number][] {
  const rate = 44_100, length = rate * GAME_HEARD_STEP_MS / 1000;
  return moments.map(([ms, voices]) => {
    let peak = 0, over = 0;
    for (const channel of [0, 1]) {
      const sum = new Float32Array(length);
      for (const [id, gain, at, speed, loop] of voices) {
        const file = files.get(id), data = file?.channels[Math.min(channel, file.channels.length - 1)]; if (!file || !data?.length) continue;
        const step = file.rate / rate * speed; let place = at * file.rate;
        for (let i = 0; i < length; i++, place += step) { const near = Math.floor(loop ? place % data.length : place); if (near >= 0 && near < data.length) sum[i]! += gain * data[near]!; }
      }
      for (const value of sum) { const high = Math.abs(value); if (high > peak) peak = high; if (high > 1) over++; }
    }
    return [ms, Math.round(peak * 1000) / 1000, over];
  });
}
