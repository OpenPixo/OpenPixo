import { clamp } from '../../game/picture/raster.js';

/** Steps of each colour channel. */
const N = 24;
/** Four numbers a colour is weighed with: its channels and a constant. */
const terms = (colour: ArrayLike<number>) => [colour[0]! / 255, colour[1]! / 255, colour[2]! / 255, 1] as const;

function smooth(from: Float32Array, per: number, sigma: number): Float32Array {
  const reach = Math.ceil(3 * sigma), kernel = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  let data = from;
  for (const step of [1, N, N * N]) {
    const out = new Float32Array(data.length);
    for (let i = 0; i < N ** 3; i++) {
      const at = Math.floor(i / step) % N;
      for (let d = Math.max(-reach, -at); d <= reach && at + d < N; d++) for (let c = 0; c < per; c++) out[i * per + c]! += kernel[d + reach]! * data[(i + d * step) * per + c]!;
    }
    data = out;
  }
  return data;
}

/**
 * What the edit made of every colour of the part, learnt from all pictures at once. The part then keeps its own
 * drawing and only changes its colours, by one rule, so nothing flickers from frame to frame. Taken over as
 * it was painted, the part had a bright rim where the outline had moved by half a pixel (cape, 2026-12-30).
 */
export class Dye {
  /** Old colour, new colour and weight, seven numbers each. */
  readonly #seen: number[] = [];
  readonly #fit = new Float64Array(12);
  #rest = new Float32Array(N ** 3 * 3);
  #known = new Float32Array(N ** 3);

  add(before: ArrayLike<number>, i: number, after: ArrayLike<number>, j: number, weight: number): void {
    this.#seen.push(before[i]!, before[i + 1]!, before[i + 2]!, after[j]!, after[j + 1]!, after[j + 2]!, weight);
  }
  get empty(): boolean { return !this.#seen.length; }

  /** A straight rule for all colours first, then what single colours do differently, as far as they were seen. */
  learn(): this {
    const seen = this.#seen, table = Array.from({ length: 4 }, () => new Float64Array(7));
    let total = 0;
    for (let n = 0; n < seen.length; n += 7) {
      const x = terms([seen[n]!, seen[n + 1]!, seen[n + 2]!]), weight = seen[n + 6]!;
      total += weight;
      for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) table[i]![j]! += weight * x[i]! * x[j]!; for (let c = 0; c < 3; c++) table[i]![4 + c]! += weight * x[i]! * seen[n + 3 + c]!; }
    }
    for (let i = 0; i < 4; i++) table[i]![i]! += 0.002 * total + 1e-9;
    for (let i = 0; i < 4; i++) {
      const row = table[i]!, by = row[i]!;
      for (let k = i; k < 7; k++) row[k]! /= by;
      for (const other of table) if (other !== row) { const times = other[i]!; for (let k = i; k < 7; k++) other[k]! -= times * row[k]!; }
    }
    for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) this.#fit[i * 3 + c] = table[i]![4 + c]!;
    const weights = new Float32Array(N ** 3), rests = new Float32Array(N ** 3 * 3);
    for (let n = 0; n < seen.length; n += 7) {
      const colour = [seen[n]!, seen[n + 1]!, seen[n + 2]!], at = colour.reduce((sum, v) => sum * N + Math.min(N - 1, Math.floor(v / 256 * N)), 0), weight = seen[n + 6]!;
      weights[at]! += weight;
      for (let c = 0; c < 3; c++) rests[at * 3 + c]! += weight * (seen[n + 3 + c]! - this.#straight(colour, c));
    }
    const near = smooth(weights, 1, 0.9), nearRest = smooth(rests, 3, 0.9), wide = smooth(weights, 1, 2.5), wideRest = smooth(rests, 3, 2.5), few = total * 0.0004 + 1e-6;
    this.#rest = nearRest.map((rest, i) => (rest + few * wideRest[i]! / (wide[Math.floor(i / 3)]! + 4 * few)) / (near[Math.floor(i / 3)]! + few));
    this.#known = wide.map(weight => weight / (weight + few));
    return this;
  }
  #straight(colour: ArrayLike<number>, c: number): number { const x = terms(colour); return x.reduce((sum, v, i) => sum + v * this.#fit[i * 3 + c]!, 0); }

  /** The new colour. One the part never had stays as it is. */
  of(colour: ArrayLike<number>): [number, number, number] {
    const at = [0, 1, 2].map(c => clamp(colour[c]! / 256 * N - 0.5, 0, N - 1.001)), low = at.map(Math.floor), out: [number, number, number] = [0, 0, 0];
    let known = 0;
    for (let n = 0; n < 8; n++) {
      const step = [n & 1, n >> 1 & 1, n >> 2], weight = step.reduce((product, one, c) => product * (one ? at[c]! - low[c]! : 1 - at[c]! + low[c]!), 1);
      const cell = step.reduce((sum, one, c) => sum * N + low[c]! + one, 0);
      for (let c = 0; c < 3; c++) out[c]! += weight * this.#rest[cell * 3 + c]!;
      known += weight * this.#known[cell]!;
    }
    for (let c = 0; c < 3; c++) out[c] = colour[c]! + (clamp(out[c]! + this.#straight(colour, c), 0, 255) - colour[c]!) * known;
    return out;
  }
}
