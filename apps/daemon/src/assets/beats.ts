/**
 * Where the beats of a track are, for games that are played to its music. The beats are followed through the whole track instead of
 * counted from its tempo: a hundredth of a beat per minute too much is a tenth of a second at the end of a song, and made music drifts.
 */
export const BEAT_SAMPLE_RATE = 22_050;
const HOP = 220, SIZE = 1024, FPS = BEAT_SAMPLE_RATE / HOP;

export interface TrackBeats {
  bpm: number;
  /** Seconds from the start of the file, one for each beat that has music. */
  beats: number[];
  /** For each beat from 0 to 1: how strongly sound begins on it, against the beats around it. */
  accents: number[];
  /** For each beat from 0 to 1: how loud the music is until the next one, against its loudest part. */
  loudness: number[];
  /** How far beats lie from an even count of the tempo, in milliseconds. Steady music stays under 30, noise is far above 100. */
  driftMs: number;
}

/** How much new sound begins in each hundredth of a second. */
function onsets(samples: Float32Array): Float32Array {
  const frames = Math.max(0, Math.floor((samples.length - SIZE) / HOP) + 1), flux = new Float32Array(frames), half = SIZE / 2;
  const cos = Float32Array.from({ length: half }, (_, i) => Math.cos(2 * Math.PI * i / SIZE)), sin = Float32Array.from({ length: half }, (_, i) => Math.sin(2 * Math.PI * i / SIZE));
  const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SIZE)), order = Uint16Array.from({ length: SIZE }, (_, i) => { let r = 0; for (let b = 1, n = i; b < SIZE; b <<= 1, n >>= 1) r = (r << 1) | (n & 1); return r; });
  // Forty bands that get wider with the pitch, so that a bass drum counts as much as a cymbal.
  const edges = Array.from({ length: 41 }, (_, i) => Math.round(2 * (half * 0.8 / 2) ** (i / 40) + i * 0.6)), re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  let before = new Float32Array(40), now = new Float32Array(40);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < SIZE; i++) { const j = order[i]!; re[i] = samples[f * HOP + j]! * window[j]!; im[i] = 0; }
    for (let step = 1; step < SIZE; step <<= 1) for (let k = 0; k < step; k++) {
      const c = cos[k * (half / step)]!, s = -sin[k * (half / step)]!;
      for (let a = k; a < SIZE; a += step << 1) { const b = a + step, x = re[b]! * c - im[b]! * s, y = re[b]! * s + im[b]! * c; re[b] = re[a]! - x; im[b] = im[a]! - y; re[a] = re[a]! + x; im[a] = im[a]! + y; }
    }
    let sum = 0;
    for (let band = 0; band < 40; band++) {
      let power = 0;
      for (let i = edges[band]!; i < Math.max(edges[band]! + 1, edges[band + 1]!) && i < half; i++) power += re[i]! * re[i]! + im[i]! * im[i]!;
      now[band] = Math.log1p(power * 100);
      if (f) sum += Math.max(0, now[band]! - before[band]!);
    }
    flux[f] = sum; [before, now] = [now, before];
  }
  // Against what is usual around it, so that a quiet verse counts as much as the loud end.
  const out = new Float32Array(frames), reach = Math.round(FPS); let total = 0, squares = 0;
  for (let i = -reach; i < frames; i++) {
    const add = i + reach, drop = i - reach - 1;
    if (add < frames) { total += flux[add]!; squares += flux[add]! ** 2; }
    if (drop >= 0) { total -= flux[drop]!; squares -= flux[drop]! ** 2; }
    if (i >= 0) { const n = Math.min(frames - 1, add) - Math.max(0, drop + 1) + 1, mean = total / n; out[i] = Math.max(0, flux[i]! - mean) / Math.sqrt(Math.max(0, squares / n - mean * mean) + 0.5); }
  }
  return out;
}

const at = (values: Float32Array, i: number): number => { const a = Math.floor(i); return a < 0 || a + 1 >= values.length ? 0 : values[a]! + (values[a + 1]! - values[a]!) * (i - a); };

/** How well a tempo fits: beats an even step apart begin together, at one, two, three and four steps. */
function tempoOf(on: Float32Array, known?: number): number {
  const from = known ? known * 0.96 : 55, to = known ? known * 1.04 : 210, same = new Float32Array(Math.ceil(FPS * 60 / from * 4) + 2);
  for (let lag = 1; lag < same.length; lag++) { let sum = 0; for (let i = lag; i < on.length; i++) sum += on[i]! * on[i - lag]!; same[lag] = sum / Math.max(1, on.length - lag); }
  let best = 0, bpm = known ?? 120;
  for (let one = from; one <= to; one += 0.1) {
    const step = FPS * 60 / one, fit = (at(same, step) + at(same, 2 * step) + 0.5 * at(same, 3 * step) + at(same, 4 * step)) * (known ? 1 : Math.exp(-0.5 * (Math.log2(one / 118) / 0.7) ** 2));
    if (fit > best) { best = fit; bpm = one; }
  }
  return bpm;
}

/** `samples` is one channel at `BEAT_SAMPLE_RATE`. `bpm` is what is known about the tempo, such as the library's. Null: no beat to follow. */
export function findBeats(samples: Float32Array, bpm?: number): TrackBeats | null {
  const on = onsets(samples);
  if (on.length < FPS * 4) return null;
  const tempo = tempoOf(on, bpm), step = FPS * 60 / tempo, score = new Float32Array(on.length), back = new Int32Array(on.length).fill(-1);
  // The best chain of beats that ends at each moment. A step away from the tempo costs, a strong start of sound pays.
  for (let i = 0; i < on.length; i++) {
    let best = 0, from = -1;
    for (let j = Math.max(0, Math.round(i - step * 1.3)); j <= i - step * 0.75; j++) { const worth = score[j]! - 300 * Math.log((i - j) / step) ** 2; if (worth > best) { best = worth; from = j; } }
    score[i] = on[i]! + best; back[i] = from;
  }
  let last = on.length - 1;
  for (let i = Math.max(0, on.length - Math.round(step * 1.5)); i < on.length; i++) if (score[i]! > score[last]!) last = i;
  const chain: number[] = [];
  for (let i = last; i >= 0; i = back[i]!) chain.push(i);
  chain.reverse();
  // Before the first and after the last note there is nothing to press to.
  const strong = chain.map(i => Math.max(at(on, i - 1), at(on, i), at(on, i + 1))), some = 0.35;
  let a = 0, b = chain.length - 1;
  while (a < b && strong[a]! < some) a++;
  while (b > a && strong[b]! < some) b--;
  const beats = chain.slice(a, b + 1);
  if (beats.length < 8) return null;
  // Exactly between two hundredths, and where the sound begins rather than where it is loudest.
  const times = beats.map(i => { const l = at(on, i - 1), m = at(on, i), r = at(on, i + 1), bend = l - 2 * m + r; return ((i + (bend < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / bend)) : 0)) * HOP + SIZE * 0.72) / BEAT_SAMPLE_RATE; });
  const n = times.length, meanI = (n - 1) / 2, meanT = times.reduce((x, y) => x + y, 0) / n;
  let up = 0, down = 0;
  times.forEach((t, i) => { up += (i - meanI) * (t - meanT); down += (i - meanI) ** 2; });
  const most = (values: number[]): number => [...values].sort((x, y) => x - y)[Math.floor(values.length * 0.95)]! || 1, part = (values: number[]): number[] => { const top = most(values); return values.map(value => Math.round(Math.min(1, value / top) * 100) / 100); };
  const loud = times.map((t, i) => { let sum = 0, count = 0; for (let k = Math.floor(t * BEAT_SAMPLE_RATE); k < (times[i + 1] ?? t + step / FPS) * BEAT_SAMPLE_RATE && k < samples.length; k++) { sum += samples[k]! ** 2; count++; } return Math.sqrt(sum / Math.max(1, count)); });
  const period = up / down, off = times.map((t, i) => Math.abs(t - meanT - (i - meanI) * period)).sort((x, y) => x - y);
  return { bpm: Math.round(6000 / period) / 100, beats: times.map(t => Math.round(t * 1000) / 1000), accents: part(strong.slice(a, b + 1)), loudness: part(loud), driftMs: Math.round(off[Math.floor(n * 0.8)]! * 1000) };
}
