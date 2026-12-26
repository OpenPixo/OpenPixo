import { clamp, expand, maskOf, pixels, type Gray, type Mask, type Rgb } from './raster.js';

/**
 * Soft edges. A rim pixel is part thing, part what lies behind, and both are known: the plate shows
 * what is behind, and a neighbour further in shows the thing. So the cut has no halo of the old scene.
 */
export function matte(art: Rgb, behind: Rgb, support: Mask, u: number, mapped: Mask): { colour: Rgb; alpha: Gray } {
  const { w, h } = art, alpha = Float32Array.from(support.data), colour = art.data.slice();
  const band = expand(maskOf(support, i => !support.data[i]), pixels(2.5 * u)), rim = expand(maskOf(support, i => !support.data[i]), pixels(1.6 * u));
  const steps = [...new Set([1, 2, 3].map(t => pixels(u * t)))].flatMap(r => [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [r, -r], [-r, r], [-r, -r]] as const);
  const v = [0, 0, 0], b = [0, 0, 0], match = [0, 0, 0];
  for (let i = 0; i < w * h; i++) {
    if (!support.data[i] || !band.data[i]) continue;
    const x = i % w, y = (i - x) / w;
    let vv = 0, most = 0;
    for (let c = 0; c < 3; c++) {
      b[c] = behind.data[i * 3 + c]!; match[c] = art.data[i * 3 + c]!; v[c] = match[c]! - b[c]!;
      vv += v[c]! ** 2; most = Math.max(most, Math.abs(v[c]!));
    }
    let best = 1, merit = 1;
    for (const [dy, dx] of steps) {
      const at = clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1);
      if (!support.data[at]) continue;
      let vf = 0, ff = 0, residual = 0;
      for (let c = 0; c < 3; c++) { const f = art.data[at * 3 + c]! - b[c]!; vf += v[c]! * f; ff += f * f; }
      const scale = Math.max(0, vf / Math.max(1, ff));
      for (let c = 0; c < 3; c++) residual += (v[c]! - (art.data[at * 3 + c]! - b[c]!) * scale) ** 2;
      const score = scale + 0.17 * residual / (600 + 0.023 * vv);
      if (score < merit && residual < 1300 + 0.03 * vv) { best = scale; merit = score; for (let c = 0; c < 3; c++) match[c] = art.data[at * 3 + c]!; }
    }
    if (rim.data[i]) best = Math.min(best, Math.sqrt(vv) / 90);
    if (!mapped.data[i] && most < 75) best = Math.min(best, Math.sqrt(vv) / 210);
    const slack = Math.min(8, 45 * (1 - best));
    let bound = -Infinity;
    for (let c = 0; c < 3; c++) bound = Math.max(bound, (v[c]! - slack) / Math.max(255 - b[c]!, 1), (-v[c]! - slack) / Math.max(b[c]!, 1));
    const a = clamp(Math.max(best, bound), 1 / 255, 1);
    alpha[i] = a;
    for (let c = 0; c < 3; c++) {
      const raw = b[c]! + v[c]! / a;
      colour[i * 3 + c] = clamp(raw + clamp((match[c]! - raw) * Math.min(1, 3 * (1 - a)), -slack / a, slack / a), 0, 255);
    }
  }
  return { colour: { w, h, data: colour }, alpha: { w, h, data: alpha } };
}

/** A likely surface where something in front hid it: straight across the shorter way. */
export function bridge(art: Rgb, hole: Mask): Rgb {
  const { w, h } = art, data = art.data.slice(), best = new Float32Array(w * h).fill(Infinity);
  const line = (length: number, start: number, step: number) => {
    for (let i = 0; i < length; i++) {
      if (!hole.data[start + i * step]) continue;
      const from = i - 1;
      while (i < length && hole.data[start + i * step]) i++;
      if (from < 0 || i >= length) continue;
      const span = i - from, a = (start + from * step) * 3, z = (start + i * step) * 3;
      for (let n = from + 1; n < i; n++) {
        const at = start + n * step;
        if (span >= best[at]!) continue;
        best[at] = span;
        for (let c = 0; c < 3; c++) data[at * 3 + c] = art.data[a + c]! + (art.data[z + c]! - art.data[a + c]!) * (n - from) / span;
      }
    }
  };
  for (let x = 0; x < w; x++) line(h, x, w);
  for (let y = 0; y < h; y++) line(w, y * w, 1);
  return { w, h, data };
}
