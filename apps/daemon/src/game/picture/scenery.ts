import { blur, boxOf, clamp, count, delta, density, edges, expand, maskOf, mix, pixels, shrink, spread, type Box, type Gray, type Mask, type Rgb } from './raster.js';

/**
 * Whether an edit painted another place. Ten figures stood on one wide road, the edit without them had two narrow ones with grass between, and
 * it was taken over whole (tower-path, 2026-12-30). What lay behind a thing nobody knows, but between the things the picture shows it.
 */
export interface Strayed { /** Visible scenery that became other scenery, and the new outlines on it, both for a short side of 1000. */ area: number; lines: number; /** The answer with that place as the picture shows it, smeared where the things stood, and where that is. */ filled: () => { image: Rgb; box: Box } }
/** Shadow, dust and glow go with their thing and change a lot, but they leave no new outline. Measured on 213 real edits. */
export const anotherPlace = ({ area, lines }: Strayed): boolean => area > 2000 && lines > 200;

/** The largest value within this reach, both ways. */
function most({ w, h, data }: Gray, reach: number): Gray {
  const pass = (from: Float32Array, length: number, step: number, lines: number, stride: number) => {
    const out = new Float32Array(from.length);
    for (let line = 0; line < lines; line++) for (let i = 0; i < length; i++) {
      let top = 0;
      for (let k = Math.max(0, i - reach); k <= Math.min(length - 1, i + reach); k++) top = Math.max(top, from[line * stride + k * step]!);
      out[line * stride + i * step] = top;
    }
    return out;
  };
  return { w, h, data: pass(pass(data, w, 1, h, w), h, w, w, 1) };
}
const bin = (r: number, g: number, b: number) => (r >> 4) << 8 | (g >> 4) << 4 | b >> 4;

/** `mark` is what the edit was to take away. */
export function strayed(before: Rgb, after: Rgb, mark: Mask, u: number): Strayed {
  const a = blur(before, 1.2 * u), b = blur(after, 1.2 * u), change = delta(a, b), own = expand(mark, pixels(4 * u)), seen = new Float64Array(4096);
  let all = 0;
  for (let i = 0; i < change.data.length; i++) if (!own.data[i] && change.data[i]! < 16) { seen[bin(a.data[i * 3]!, a.data[i * 3 + 1]!, a.data[i * 3 + 2]!)]!++; all++; }
  /** A colour of the scenery that stayed. */
  const known = (from: Rgb, i: number) => {
    const near = (c: number, off: number) => clamp(from.data[i * 3 + c]! + off, 0, 255);
    for (const r of [-6, 6]) for (const g of [-6, 6]) for (const l of [-6, 6]) if (seen[bin(near(0, r), near(1, g), near(2, l))]! > 0.01 * all) return true;
    return false;
  };
  /** Another hue, not the same one in more or less light. */
  const other = (i: number) => {
    let ab = 0, aa = 0, bb = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) { ab += a.data[c]! * b.data[c]!; aa += a.data[c]! ** 2; bb += b.data[c]! ** 2; }
    return ab < 0.9888 * Math.sqrt(aa * bb);
  };
  const raw = maskOf(mark, i => !own.data[i] && change.data[i]! > 40 && other(i) && known(a, i) && known(b, i)), r = pixels(3 * u), broad = expand(shrink(raw, r), r), patch = maskOf(mark, i => raw.data[i] && broad.data[i]), area = count(patch) / (u * u);
  const beside = expand(patch, pixels(6 * u)), rim = expand(mark, pixels(6 * u)), old = most(edges(a), pixels(5 * u)), fresh = edges(b);
  const lines = count(maskOf(mark, i => beside.data[i] && !rim.data[i] && change.data[i]! > 25 && fresh.data[i]! > 10 && old.data[i]! < 0.4 * fresh.data[i]!)) / (u * u);
  /** Everything the edit changed around there shows the picture again. Over the holes goes the scenery seen nearest to them. */
  const filled = () => {
    const place = spread({ ...patch, data: Int32Array.from(patch.data) }, maskOf(mark, i => own.data[i] || change.data[i]! > 13), Math.round(150 * u)), wide = expand(maskOf(mark, i => place.data[i]), pixels(2 * u));
    const sure = shrink(maskOf(mark, i => !own.data[i] && known(a, i)), pixels(u)), hole = maskOf(mark, i => wide.data[i] && !sure.data[i]);
    const from = spread({ ...mark, data: Int32Array.from(sure.data, (v, i) => v && i + 1) }, expand(hole, 1), mark.w + mark.h), data = after.data.slice();
    for (let i = 0; i < hole.data.length; i++) if (wide.data[i]) { const at = hole.data[i] && from.data[i] ? from.data[i]! - 1 : i; for (let c = 0; c < 3; c++) data[i * 3 + c] = before.data[at * 3 + c]!; }
    const rough: Rgb = { ...before, data }, soft = blur(rough, 3 * u), part = density(hole, 2 * u);
    return { image: mix(rough, soft, i => part.data[i]!), box: boxOf(wide) };
  };
  return { area, lines, filled };
}
