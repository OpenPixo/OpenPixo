import { blur, boxOf, brightest, clamp, components, count, delta, density, enclosed, expand, grayOf, maskOf, pixels, quantile, retained, shrink, any, add, pick, type Gray, type Ids, type Mask, type Rgb } from './raster.js';
import { bridge, matte } from './matte.js';
import { filled, hull } from './outline.js';
import type { PictureReport } from './report.js';
import type { Thing } from './segment.js';

/** One thing with a window of the pictures around it. */
export interface CutJob {
  thing: Thing;
  /** Its number in `ids`. */
  id: number;
  art: Rgb;
  behind: Rgb;
  ids: Ids;
  /** The things of the next layer, and how large each of them is in the whole picture. */
  deeper: Ids;
  deeperSizes: Map<number, number>;
  u: number;
  report: PictureReport;
}
export interface Cutout { colour: Rgb; alpha: Gray; shadow: Gray; /** Part of its surface was hidden and is a guess. */ guessed: boolean }

const open = (mask: Mask, reach: number) => expand(shrink(mask, reach), reach);

/** Which pixels are the thing: the map, corrected by what really vanished with it. */
function claim({ thing, id, art, behind, ids, deeper, deeperSizes, u, report }: CutJob, change: Gray) {
  const { does, solid } = thing, own = maskOf(ids, i => ids.data[i] === id), peer = maskOf(ids, i => ids.data[i] && ids.data[i] !== id), r = pixels(4 * u), unit = pixels(u);
  // Interiors the map left out, also behind something that hangs in front.
  const holes = enclosed(own), changed = new Array<number>(holes.sizes.length).fill(0);
  for (let i = 0; i < holes.data.length; i++) if (holes.data[i] && change.data[i]! > 24 && !peer.data[i]) changed[holes.data[i]!]!++;
  const patch = maskOf(own, i => { const hole = holes.data[i]!; return hole && (solid || changed[hole]! > 0.27 * holes.sizes[hole]!); });
  // One that is open at a crack, as a nose between a cheek and a paw or a hut at its foot. All of it went away with the thing. Through an
  // opening some of the place behind shows, and the edit left that alike.
  const reach = pixels(8 * u), nearly = enclosed(expand(own, reach)), inner = expand(maskOf(own, i => nearly.data[i]), reach), pockets = components(maskOf(own, i => inner.data[i] && !own.data[i] && !holes.data[i] && !ids.data[i])), lost = new Array<number>(pockets.sizes.length).fill(0);
  for (let i = 0; i < own.data.length; i++) if (pockets.data[i] && change.data[i]! > 24) lost[pockets.data[i]!]!++;
  add(patch, maskOf(own, i => { const pocket = pockets.data[i]!; return pocket && lost[pocket]! > 0.95 * pockets.sizes[pocket]!; }));
  // A hole through to something known is an opening.
  const opening = maskOf(own, i => (holes.data[i] || patch.data[i]) && deeper.data[i] && !solid);
  add(own, maskOf(own, i => patch.data[i] && !opening.data[i]));
  const size = count(own), hidden = maskOf(own, i => patch.data[i] && peer.data[i] && holes.sizes[holes.data[i]!]! > (12 * u) ** 2), near = expand(own, r);
  let keep = maskOf(own, i => own.data[i] || (near.data[i] && !peer.data[i] && !opening.data[i] && change.data[i]! > 26));
  if (!solid && does !== 'scenery') {
    const same = maskOf(own, i => change.data[i]! < 22 && own.data[i] && brightest(behind, i) > 70), wide = open(same, r);
    keep = maskOf(own, i => keep.data[i] && !(wide.data[i] && same.data[i]));
  }
  let double = maskOf(own, () => false);
  const seen = new Map<number, { all: number; same: number }>();
  for (let i = 0; i < own.data.length; i++) if (own.data[i] && deeper.data[i]) {
    const entry = seen.get(deeper.data[i]!) ?? { all: 0, same: 0 };
    entry.all++; if (change.data[i]! < 25) entry.same++;
    seen.set(deeper.data[i]!, entry);
  }
  for (const [other, { all, same }] of seen) {
    if (!same) continue;
    // It stands in front of something bigger, or is as plain as what lies behind it.
    if (all > 0.9 * size && (deeperSizes.get(other) ?? 0) > 1.4 * size) continue;
    if ((solid || does === 'button' || does === 'panel') && all > 0.5 * size) continue;
    const both = maskOf(own, i => own.data[i] && deeper.data[i] === other);
    if (same > 0.65 * all && all > 0.015 * size) add(double, expand(both, unit));
    else if (same > 0.04 * size) {
      const around = expand(maskOf(own, i => both.data[i] && change.data[i]! < 25), r);
      add(double, maskOf(own, i => around.data[i] && deeper.data[i] === other && change.data[i]! < 65));
    }
  }
  const doubled = any(double);
  if (doubled) {
    const wide = expand(double, pixels(2 * u));
    keep = maskOf(own, i => keep.data[i] && !wide.data[i]);
    const lost = enclosed(keep);
    keep = maskOf(own, i => keep.data[i] || (lost.data[i] && own.data[i] && lost.sizes[lost.data[i]!]! < 0.05 * size && change.data[i]! > 45));
    double = maskOf(own, i => wide.data[i] && !keep.data[i]);
  }
  if (does === 'effect' || does === 'glitter') keep = pureHue(keep, own, art, change, unit);
  else {
    const rim = expand(keep, unit);
    keep = maskOf(own, i => keep.data[i] || (rim.data[i] && !peer.data[i] && !double.data[i] && !deeper.data[i] && change.data[i]! > 5 && change.data[i]! <= 26));
  }
  const areas = retained(keep, maskOf(own, i => keep.data[i] && own.data[i]), Math.max(1, Math.min(6 * u * u, size * 0.001)), doubled ? 0.012 : 0);
  keep = areas.n ? maskOf(own, i => areas.data[i]) : maskOf(own, i => own.data[i]);

  let still = 0, void_ = 0;
  for (let i = 0; i < own.data.length; i++) {
    if (own.data[i] && change.data[i]! < 18) still++;
    if (holes.data[i] && !opening.data[i] && !keep.data[i] && !peer.data[i] && change.data[i]! > 60) void_++;
  }
  if (still > 0.85 * size) report.warn(85, thing.id, 'second outline. Include its entire rim in "what"');
  if (doubled && retained(keep, keep, 0.15 * count(keep)).n > 1) report.warn(78, thing.id, `${thing.name} spans a neighbour. Give separate sections their own names`);
  if (void_ > 0.03 * size) report.warn(65, thing.id, 'possible hole. Set "solid" to true if the centre is filled');
  return { own, peer, keep, hidden };
}
/** An effect of one hue leaves the scene's colours behind. */
function pureHue(keep: Mask, own: Mask, art: Rgb, change: Gray, unit: number): Mask {
  const hue = new Float32Array(art.data.length), strength = grayOf(own, i => {
    const mean = (art.data[i * 3]! + art.data[i * 3 + 1]! + art.data[i * 3 + 2]!) / 3, c = [0, 1, 2].map(n => art.data[i * 3 + n]! - mean), length = Math.hypot(...c);
    c.forEach((v, n) => { hue[i * 3 + n] = v / Math.max(1, length); });
    return length;
  });
  const vivid = maskOf(own, i => own.data[i] && strength.data[i]! > 45 && change.data[i]! > 25), n = count(vivid);
  if (n <= 0.25 * count(own)) return keep;
  const main = [0, 0, 0];
  for (let i = 0; i < own.data.length; i++) if (vivid.data[i]) for (let c = 0; c < 3; c++) main[c]! += hue[i * 3 + c]! / n;
  if (Math.hypot(...main) <= 0.76) return keep;
  const pure = maskOf(own, i => hue[i * 3]! * main[0]! + hue[i * 3 + 1]! * main[1]! + hue[i * 3 + 2]! * main[2]! > 0.48
    || (strength.data[i]! < 43 && Math.min(art.data[i * 3]!, art.data[i * 3 + 1]!, art.data[i * 3 + 2]!) > 100));
  const whole = open(maskOf(own, i => pure.data[i] && keep.data[i]), unit), beside = expand(maskOf(own, i => keep.data[i] && !pure.data[i]), 3 * unit);
  return maskOf(own, i => keep.data[i] && pure.data[i] && (whole.data[i] || !beside.data[i]));
}

/** The shine around a lit button or panel belongs to it. */
function addGlow(colour: Rgb, alpha: Gray, art: Rgb, behind: Rgb, keep: Mask, peer: Mask, r: number): void {
  const lift = (i: number) => (art.data[i * 3]! - behind.data[i * 3]! + art.data[i * 3 + 1]! - behind.data[i * 3 + 1]! + art.data[i * 3 + 2]! - behind.data[i * 3 + 2]!) / 3;
  const inner = expand(keep, r), outer = expand(keep, 2 * r), wide = expand(keep, 4 * r);
  let ring = 0, bright = 0;
  for (let i = 0; i < keep.data.length; i++) if (outer.data[i] && !inner.data[i] && !peer.data[i]) { ring++; if (lift(i) > 35) bright++; }
  if (!ring || bright <= 0.2 * ring) return;
  for (let i = 0; i < keep.data.length; i++) {
    if (!wide.data[i] || keep.data[i] || peer.data[i] || lift(i) <= 12) continue;
    let a = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) a = Math.max(a, (art.data[c]! - behind.data[c]!) / Math.max(255 - behind.data[c]!, 1));
    alpha.data[i] = clamp(a, 0, 1);
    for (let c = i * 3; c < i * 3 + 3; c++) colour.data[c] = behind.data[c]! + (art.data[c]! - behind.data[c]!) / alpha.data[i]!;
  }
}

const GROUNDED = new Set(['player', 'actor', 'solid', 'button', 'panel', 'pickup', 'cloth']);
/** A contact shadow is a darkening of the surface, not a patch of floor. */
function contactShadow({ thing, art, behind, u }: CutJob, own: Mask, peer: Mask, keep: Mask): Gray {
  const none = grayOf(own, () => 0);
  if (!GROUNDED.has(thing.does ?? '')) return none;
  const { w } = own, r = pixels(4 * u), box = boxOf(own), base = box.y + box.h, loss = grayOf(own, i => {
    let both = 0, power = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) { both += behind.data[c]! * art.data[c]!; power += behind.data[c]! ** 2; }
    return 1 - both / Math.max(1, power);
  });
  const zone = expand(own, Math.max(r, Math.round(0.27 * Math.min(box.w, box.h)))), close = expand(own, r);
  const dark = maskOf(own, i => {
    const dim = loss.data[i]!;
    if (dim <= 0.14 || keep.data[i] || peer.data[i] || !(close.data[i] || (zone.data[i] && Math.abs(Math.floor(i / w) - base) < 0.15 * box.h))) return false;
    const before = brightest(behind, i);
    if (before <= 30 || before - brightest(art, i) <= 20) return false;
    for (let c = i * 3; c < i * 3 + 3; c++) if (Math.abs(art.data[c]! - behind.data[c]! * (1 - dim)) >= 33) return false;
    return true;
  });
  // Only broad connected darkening qualifies, never a line on the floor.
  const reach = pixels(3 * u), core = shrink(maskOf(own, i => dark.data[i] && loss.data[i]! > 0.37), reach);
  add(core, shrink(maskOf(own, i => dark.data[i] && loss.data[i]! > 0.16), 2 * reach));
  const around = expand(core, 2 * reach), areas = components(maskOf(own, i => dark.data[i] && around.data[i])), touch = expand(keep, 2 * r), held = new Set<number>();
  for (let i = 0; i < touch.data.length; i++) if (touch.data[i] && areas.data[i]) held.add(areas.data[i]!);
  if (!held.size) return none;
  const alpha = density(maskOf(own, i => held.has(areas.data[i]!) && areas.data[i]), u), depth = blur(grayOf(own, i => clamp(loss.data[i]!, 0, 1)), u);
  const sure = maskOf(own, i => alpha.data[i]! > 0.6);
  if ((thing.does === 'player' || thing.does === 'actor') && any(sure)) {
    // A raised boot or a leap shows the middle of the shadow.
    const stamp = density(filled(own, hull(sure)), 1.6 * u), dim = quantile(pick(loss, sure), 0.5);
    return grayOf(own, i => stamp.data[i]! * dim);
  }
  return grayOf(own, i => keep.data[i] ? 0 : alpha.data[i]! * depth.data[i]!);
}

export function cutOut(job: CutJob): Cutout {
  const { thing, behind, ids, u, report } = job, change = delta(job.art, behind), { own, peer, keep, hidden } = claim(job, change);
  let { art } = job;
  const guessed = any(hidden);
  if (guessed) {
    const over = new Set<number>();
    for (let i = 0; i < hidden.data.length; i++) if (hidden.data[i]) over.add(ids.data[i]!);
    const gap = expand(maskOf(ids, i => over.has(ids.data[i]!)), pixels(4 * u));
    art = bridge(art, gap); add(keep, gap);
    report.warn(60, thing.id, 'hidden surface estimated. Put what covers it in a nearer layer');
  }
  const { colour, alpha } = matte(art, behind, keep, u, own);
  if (thing.does === 'button' || thing.does === 'panel') addGlow(colour, alpha, art, behind, keep, peer, pixels(4 * u));
  if (thing.solid || thing.does === 'scenery' || guessed) {
    const rim = expand(maskOf(own, i => !own.data[i]), pixels(u));
    for (let i = 0; i < own.data.length; i++) if (own.data[i] && keep.data[i] && !rim.data[i]) { alpha.data[i] = 1; for (let c = i * 3; c < i * 3 + 3; c++) colour.data[c] = art.data[c]!; }
  }
  return { colour, alpha, shadow: contactShadow({ ...job, art }, own, peer, keep), guessed };
}
