import type { GameOverPoint } from '@openpixo/contracts';
import { median, sample, type Painting } from './painting.js';
import { lookOf, middleLab, unlike, type Lab } from './tiles.js';

/** A way as it runs over the painting, in its pixels. */
export interface PaintedWay { id: string; points: GameOverPoint[]; width: number }
/** A part of a way under which something else is painted than under most of it. */
export interface Stretch { from: GameOverPoint; to: GameOverPoint; /** Its share of the whole way, 0 to 1 each. */ span: [number, number]; /** Colours that follow each other in it. */ looks: string[] }
/** A place where the way does not lie in the middle of its painted road. */
export interface Aside { at: GameOverPoint; middle: GameOverPoint; off: number; near: number }
export interface WayLook {
  way: PaintedWay;
  /** How wide the road is painted, or null where nothing on both sides differs from it. */
  painted: number | null;
  stretches: Stretch[];
  asides: Aside[];
  /** The part of it that lies outside of the picture. */
  outside: number;
}

interface Stop { at: GameOverPoint; across: GameOverPoint; far: number; near: number }
/** Even steps along the points, each with the direction across the way. */
function stops({ points, width }: PaintedWay): { all: Stop[]; step: number } {
  const lengths = points.slice(1).map((to, i) => Math.hypot(to[0] - points[i]![0], to[1] - points[i]![1])), whole = lengths.reduce((sum, one) => sum + one, 0), step = Math.max(2, width / 12, whole / 3000), all: Stop[] = [];
  for (let far = 0, i = 0, before = 0; far <= whole; far += step) {
    while (i < lengths.length - 1 && far > before + lengths[i]!) before += lengths[i++]!;
    const part = lengths[i] ? (far - before) / lengths[i]! : 0, [a, b] = [points[i]!, points[i + 1]!];
    all.push({ at: [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part], across: [0, 0], far, near: part < 0.5 ? i : i + 1 });
  }
  // The direction over a stretch as long as the way is wide, so that a corner turns and does not jump.
  const reach = Math.max(1, Math.round(width / 2 / step));
  all.forEach((stop, i) => { const a = all[Math.max(0, i - reach)]!.at, b = all[Math.min(all.length - 1, i + reach)]!.at, long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; stop.across = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long]; });
  return { all, step };
}

const LANES = 16;
/**
 * What is painted under a way. Most of a road looks alike, so what looks different is worth a look: a bridge that
 * has to be crossed from end to end, or water, a wall and a hill nobody can walk on.
 */
export function lookAtWay({ lab, width: wide, height: high }: Painting, way: PaintedWay): WayLook {
  const { all, step } = stops(way), w = way.width;
  const color = (stop: Stop, side: number): Lab | null => {
    const [x, y] = [stop.at[0] + stop.across[0] * side, stop.at[1] + stop.across[1] * side], light = sample(lab, wide, high, x, y, 3, 0);
    return light === light ? [light, sample(lab, wide, high, x, y, 3, 1), sample(lab, wide, high, x, y, 3, 2)] : null;
  };
  const under = all.map(stop => { const seen = Array.from({ length: 11 }, (_, i) => color(stop, (i - 5) / 5 * w * 0.35)).filter(one => one !== null); return seen.length > 5 ? middleLab(seen) : null; });
  const known = under.filter(one => one !== null), outside = 1 - known.length / all.length;
  if (known.length < 4) return { way, painted: null, stretches: [], asides: [], outside };
  const some = known.filter((_, i) => i % Math.ceil(known.length / 400) === 0), best = some.map(one => some.filter(other => unlike(one, other) < 14)).reduce((most, group) => group.length > most.length ? group : most), road = lookOf(best);
  const same = (one: Lab | null) => one !== null && unlike(one, road.lab) <= road.far * 1.4;

  // A single stone or a shadow is no change of ground.
  const few = Math.max(1, Math.round(w * 0.2 / step)), other = under.map((_, i) => { const beside = under.slice(Math.max(0, i - few), i + few + 1); return beside.filter(one => one !== null && !same(one)).length > beside.length / 2; });
  const stretches: Stretch[] = [];
  for (let i = 0; i < all.length; i++) {
    if (!other[i]) continue;
    let end = i;
    while (end + 1 < all.length && (other[end + 1] || other.slice(end + 1, end + 1 + few * 2).some(Boolean))) end++;
    if ((end - i) * step >= w * 0.35) stretches.push({ from: all[i]!.at, to: all[end]!.at, span: [i / (all.length - 1), end / (all.length - 1)], looks: changes(under.slice(i, end + 1), few * 2) });
    i = end;
  }

  // How far the road goes to both sides, where the way lies on it.
  const widths: number[] = [], places: Array<Aside | null> = all.map((stop, i) => {
    if (other[i] || !same(under[i]!)) return null;
    const edge = (side: 1 | -1) => { let miss = 0, last = 0; for (let n = 0; n <= LANES * 1.5; n++) { const lane = color(stop, side * n / LANES * w); if (lane && same(lane)) { last = n; miss = 0; } else if (++miss > 2) return { far: last / LANES * w, found: lane !== null }; } return { far: last / LANES * w, found: false }; };
    const left = edge(-1), right = edge(1);
    if (left.found && right.found) widths.push(left.far + right.far);
    const middle = (right.far - left.far) / 2, short = Math.min(left.far, right.far);
    // Where the road is wide enough on both sides, it does not matter whether the way lies in its middle.
    if (!left.found && !right.found || short >= w * 0.4) return null;
    const off = left.found && right.found ? middle : right.found ? right.far - w / 2 : w / 2 - left.far;
    return Math.abs(off) < w * 0.2 ? null : { at: stop.at, middle: [stop.at[0] + stop.across[0] * off, stop.at[1] + stop.across[1] * off], off: Math.abs(off), near: stop.near };
  });
  const asides: Aside[] = [];
  for (let i = 0; i < places.length; i++) {
    if (!places[i]) continue;
    let end = i;
    while (end + 1 < places.length && places.slice(end + 1, end + 1 + few * 4).some(Boolean)) end++;
    const group = places.slice(i, end + 1).filter(one => one !== null);
    if ((end - i) * step >= w * 0.25) asides.push(group.reduce((most, one) => one.off > most.off ? one : most));
    i = end;
  }
  return { way, painted: widths.length > all.length / 5 ? median(widths) : null, stretches, asides, outside };
}

/** The colours that follow each other along a stretch, as names. */
function changes(under: readonly (Lab | null)[], least: number): string[] {
  const parts: Lab[][] = [];
  for (const one of under) {
    if (!one) continue;
    const last = parts.at(-1);
    if (last && unlike(middleLab(last.slice(-12)), one) < 13) last.push(one); else parts.push([one]);
  }
  const names: string[] = [];
  for (const part of parts) if (part.length >= least) { const name = nameOf(middleLab(part)); if (names.at(-1) !== name) names.push(name); }
  return names.length ? names : [nameOf(middleLab(under.filter(one => one !== null)))];
}

/** A colour in a word, so that somebody finds it in the picture. */
export function nameOf([light, a, b]: Lab): string {
  const strong = Math.hypot(a, b), shade = light < 25 ? 'dark ' : light > 78 ? 'light ' : '';
  if (strong < 11) return light < 14 ? 'black' : light > 90 ? 'white' : `${shade}grey`;
  const turn = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  const hue = turn < 20 || turn >= 345 ? 'red' : turn < 78 ? strong < 45 || light < 45 ? 'brown' : 'orange' : turn < 108 ? 'yellow' : turn < 170 ? 'green' : turn < 225 ? 'blue-green' : turn < 300 ? 'blue' : 'purple';
  return shade + hue;
}
