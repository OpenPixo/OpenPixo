import type { GamePictureBox } from '@openpixo/contracts';
import { any, blur, boxOf, clamp, components, count, crop, density, fade, grayOf, maskOf, pick, pixels, quantile, type Gray, type Ids, type Mask, type Rgb, type Size, type Sprite } from './raster.js';
import { sprite } from './images.js';
import { filled, hull } from './outline.js';

/** A thing that throws light: which layer it stands in, and where. */
export interface Lamp { id: string; layer: number; box: GamePictureBox; /** The game moves or breaks it, and its light goes with it. */ carried: boolean }
/** The light alone, so that it can flicker and move with its lamp. */
export interface ThrownLight {
  id: string;
  box: GamePictureBox;
  /** It also falls on what stands behind the lamp's layer. */
  behind: boolean;
  /** Thin colour over the surface, as a drawn beam is, or added brightness, as a glow is. */
  blend: 'normal' | 'add';
  colour: Rgb;
  strength: Gray;
}
/** The surface's own pattern keeps less than this under a beam that covers it. */
const CONTRAST = 0.8;

const minus = (a: Rgb, b: Rgb): Rgb => ({ ...a, data: a.data.map((v, i) => v - b.data[i]!) });
const plus = (a: Rgb, b: Rgb): Rgb => ({ ...a, data: a.data.map((v, i) => v + b.data[i]!) });
const mean = (a: Rgb) => grayOf(a, i => (a.data[i * 3]! + a.data[i * 3 + 1]! + a.data[i * 3 + 2]!) / 3);
const top = (a: Gray) => { let most = 0; for (const v of a.data) if (v > most) most = v; return most; };
const bright = (a: Gray) => grayOf(a, i => Math.max(0, a.data[i]!));

/** `plates[i]` is the picture without the first i layers, `unlit` the last of them without thrown light. */
export function thrownLights(lamps: Lamp[], ids: Ids[], plates: Rgb[], unlit: Rgb, u: number): ThrownLight[] {
  const last = plates[plates.length - 1]!, spill = minus(last, unlit), spilled = bright(mean(spill)), spillPeak = top(blur(spilled, 20 * u));
  const sources = lamps.map(lamp => {
    const start = plates[lamp.layer]!, own = ids[lamp.layer]!, after = plates[lamp.layer + 1]!;
    const fall: Rgb = { ...start, data: start.data.map((v, i) => own.data[Math.floor(i / 3)] ? 0 : v - after.data[i]!) };
    // Some edits leave the light in until the last plate. Then it also lies beneath its lamp.
    const behind = spillPeak > Math.max(18, top(mean(fall)) * 0.2);
    return { lamp, behind, whole: behind ? spill : fall, under: behind ? unlit : minus(start, fall) };
  });
  return sources.flatMap(({ lamp, behind, whole, under }) => {
    const others = sources.filter(one => one.lamp !== lamp && one.behind === behind && (behind || one.lamp.layer === lamp.layer)).map(one => one.lamp);
    const part = others.length ? shareOf(lamp, others, whole) : null, light = part ? { ...whole, data: whole.data.map((v, i) => v * part.data[Math.floor(i / 3)]!) } : whole, value = bright(mean(light)), pool = poolOf(lamp, value, u);
    if (!pool) return [];
    const found = covers(pool, value, under, plus(under, light), u) ? beam(pool, value, under, light, u) : glow(pool, value, under, light, u);
    const box = boxOf(maskOf(pool, i => found.strength.data[i]! >= 1 / 255));
    return box.w ? [pastEdge({ id: lamp.id, box, behind, blend: found.blend, colour: crop(found.colour, box), strength: crop(found.strength, box) }, value, u)] : [];
  });
}

const farFrom = ({ box }: Lamp, i: number, w: number) => Math.hypot(i % w - box.x - box.w / 2, Math.floor(i / w) - box.y - box.h / 2);
/**
 * Several lamps in one light: how much of it is this lamp's, more the nearer, without a line between them. One
 * that hangs still keeps most of what both could have lit. Left in its place that light looks right, but carried
 * off by the other lamp it does not.
 */
function shareOf(lamp: Lamp, others: Lamp[], size: Size): Gray {
  const pull = (one: Lamp, i: number) => (one.carried ? 1 : 16) / Math.max(1, farFrom(one, i, size.w)) ** 4;
  return grayOf(size, i => { const own = pull(lamp, i); return own / others.reduce((sum, one) => sum + pull(one, i), own); });
}
/** How much of the light at each place leaves with the lamps that do. */
export function carriedShare(lamps: Lamp[], size: Size): Gray {
  const each = lamps.filter(lamp => lamp.carried).map(lamp => shareOf(lamp, lamps.filter(one => one !== lamp), size));
  return grayOf(size, i => each.reduce((sum, share) => sum + share.data[i]!, 0));
}
/** How far light goes on outside the picture. */
const PAST = 150;
/** The place that a pixel past the edge mirrors, and how much of it is left there. */
const past = (at: number, length: number, reach: number): [from: number, left: number] => {
  const over = at < 0 ? -at : at >= length ? at - length + 1 : 0;
  return [over ? at < 0 ? over - 1 : length - over : at, 1 - fade(over / reach)];
};
/** Light that the picture's edge cuts off falls on the surroundings too. A wider window would show that cut as a line. */
function pastEdge(light: ThrownLight, { w, h }: Size, u: number): ThrownLight {
  const { box, strength, colour } = light, reach = pixels(PAST * u), side = (cut: boolean, length: number) => cut ? Math.min(reach, length) : 0;
  const left = side(box.x <= 0, box.w), right = side(box.x + box.w >= w, box.w), top = side(box.y <= 0, box.h), bottom = side(box.y + box.h >= h, box.h);
  if (!left && !right && !top && !bottom) return light;
  const size = { w: box.w + left + right, h: box.h + top + bottom }, tint = new Float32Array(size.w * size.h * 3);
  const field = grayOf(size, i => {
    const [x, across] = past(i % size.w - left, box.w, reach), [y, down] = past(Math.floor(i / size.w) - top, box.h, reach), from = y * box.w + x, part = across * down;
    for (let c = 0; c < 3; c++) tint[i * 3 + c] = colour.data[from * 3 + c]! * (light.blend === 'add' ? part : 1);
    return strength.data[from]! * part;
  });
  return { ...light, box: { x: box.x - left, y: box.y - top, ...size }, strength: field, colour: { ...size, data: tint } };
}
/**
 * The layer of what no lamp explains, larger than the picture by the same on every side. Outside it goes on
 * softer and softer, so that it carries the light of the edge and not the shapes that stood in it.
 */
export function restPastEdge(rest: Sprite, u: number): Sprite {
  const { w, h } = rest, reach = Math.min(pixels(PAST * u), w, h), out = sprite(w + 2 * reach, h + 2 * reach), alpha = grayOf(rest, i => rest.data[i * 4 + 3]!);
  const laid: Rgb = { w, h, data: Float32Array.from({ length: w * h * 3 }, (_, i) => rest.data[Math.floor(i / 3) * 4 + i % 3]! * alpha.data[Math.floor(i / 3)]!) };
  const [near, far] = [4, 45].map(radius => ({ alpha: blur(alpha, radius * u).data, laid: blur(laid, radius * u).data })) as [{ alpha: Float32Array; laid: Float32Array }, { alpha: Float32Array; laid: Float32Array }];
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const [fx, across] = past(x - reach, w, reach), [fy, down] = past(y - reach, h, reach), from = fy * w + fx, to = (y * out.w + x) * 4;
    if (across === 1 && down === 1) { out.data.set(rest.data.subarray(from * 4, from * 4 + 4), to); continue; }
    const away = fade(Math.max(reach - x, x - reach - w + 1, reach - y, y - reach - h + 1) / (70 * u)), at = (a: number, b: number) => a + (b - a) * away, whole = at(near.alpha[from]!, far.alpha[from]!);
    for (let c = 0; c < 3; c++) out.data[to + c] = Math.round(clamp(at(near.laid[from * 3 + c]!, far.laid[from * 3 + c]!) / Math.max(whole, 1e-3), 0, 255));
    out.data[to + 3] = Math.round(whole * across * down);
  }
  return out;
}
/** Where this lamp's light falls. */
function poolOf(lamp: Lamp, value: Gray, u: number): Mask | null {
  const broad = blur(value, 10 * u), least = Math.max(15, top(broad) * 0.12), areas = components(maskOf(value, i => broad.data[i]! > least));
  const reach = Math.max(lamp.box.w, lamp.box.h) * 0.95 + 25 * u, near = new Set<number>();
  for (let i = 0; i < areas.data.length; i++) if (areas.data[i] && farFrom(lamp, i, value.w) < reach) near.add(areas.data[i]!);
  const largest = Math.max(0, ...[...near].map(id => areas.sizes[id]!));
  const pool = maskOf(value, i => near.has(areas.data[i]!) && areas.sizes[areas.data[i]!]! >= 0.12 * largest);
  return any(pool) ? pool : null;
}
/** Does the surface's own pattern get weaker in the light? Then the light covers it like thin colour. */
function covers(pool: Mask, value: Gray, under: Rgb, lit: Rgb, u: number): boolean {
  const fine = (a: Rgb) => { const light = mean(a), soft = blur(light, 4 * u); return grayOf(light, i => light.data[i]! - soft.data[i]!); };
  const middle = quantile(pick(value, pool), 0.5), before = fine(under), after = fine(lit);
  let both = 0, power = 0;
  for (let i = 0; i < pool.data.length; i++) if (pool.data[i] && value.data[i]! > middle) { both += before.data[i]! * after.data[i]!; power += before.data[i]! ** 2; }
  return both / Math.max(power, 1) < CONTRAST;
}

function beam(pool: Mask, value: Gray, under: Rgb, light: Rgb, u: number): Pick<ThrownLight, 'colour' | 'strength' | 'blend'> {
  const radius = Math.max(11 * u, Math.sqrt(count(pool)) * 0.06), level = quantile(pick(value, pool), 0.6), strong: number[] = [];
  pool.data.forEach((v, i) => { if (v && value.data[i]! > level) strong.push(i); });
  let tint = [0, 1, 2].map(c => quantile(strong.map(i => under.data[i * 3 + c]! + light.data[i * 3 + c]!), 0.9));
  // lit = surface + strength * (colour - surface)
  const strengthAt = (i: number) => {
    let gain = 0, room = 0;
    for (let c = 0; c < 3; c++) { const t = tint[c]! - under.data[i * 3 + c]!; gain += light.data[i * 3 + c]! * t; room += t * t; }
    return clamp(gain / Math.max(room, 400), 0, 1);
  };
  for (let round = 0; round < 12; round++) {
    const sum = [0, 0, 0];
    let weight = 0;
    for (const i of strong) {
      const k = strengthAt(i);
      weight += k * k;
      for (let c = 0; c < 3; c++) sum[c]! += k * light.data[i * 3 + c]! + k * k * under.data[i * 3 + c]!;
    }
    tint = sum.map(v => clamp(v / Math.max(weight, 1e-6), 0, 255));
  }
  let field = grayOf(pool, i => pool.data[i] ? 255 * strengthAt(i) : 0), whole = pool;
  // What stood in a beam's way must not leave a bite in it: complete the shape.
  const full = filled(pool, hull(pool));
  if (count(full) < 1.8 * count(pool)) {
    const soft = blur(field, 4 * radius), held = density(pool, 4 * radius), known = field;
    field = grayOf(pool, i => pool.data[i] ? known.data[i]! : full.data[i] ? soft.data[i]! / Math.max(held.data[i]!, 4 / 255) : 0);
    whole = maskOf(pool, i => pool.data[i] || full.data[i]);
  }
  const shape = density(whole, 6 * u), soft = blur(field, radius), held = density(whole, radius);
  const even = grayOf(pool, i => soft.data[i]! / Math.max(held.data[i]!, 12 / 255) * fade((shape.data[i]! * 255 - 100) / 120)), most = Math.max(top(even), 0.01);
  return { blend: 'normal', colour: { ...under, data: under.data.map((_, i) => tint[i % 3]!) }, strength: grayOf(pool, i => clamp(even.data[i]! * fade(even.data[i]! / most / 0.25 - 0.4), 0, 255) / 255) };
}

function glow(pool: Mask, value: Gray, under: Rgb, light: Rgb, u: number): Pick<ThrownLight, 'colour' | 'strength' | 'blend'> {
  const radius = Math.max(11 * u, Math.sqrt(count(pool)) * 0.105), level = quantile(pick(value, pool), 0.7);
  let from = maskOf(pool, i => pool.data[i] && value.data[i]! > level);
  if (!any(from)) from = pool;
  const n = count(from), tint = [0, 0, 0];
  for (let i = 0; i < from.data.length; i++) if (from.data[i]) for (let c = 0; c < 3; c++) tint[c]! += light.data[i * 3 + c]! / Math.max(32, 255 - under.data[i * 3 + c]!) / n;
  const colour = tint.map(v => Math.max(0.015, v)), average = (colour[0]! + colour[1]! + colour[2]!) / 3;
  const shape = density(pool, 6 * u), soft = blur(grayOf(pool, i => pool.data[i] ? value.data[i]! : 0), radius);
  const strength = grayOf(pool, i => soft.data[i]! * fade((shape.data[i]! * 255 - 140) / 102) * 0.82 / 255);
  return { blend: 'add', strength, colour: { ...under, data: under.data.map((_, i) => clamp(strength.data[Math.floor(i / 3)]! * 255 * colour[i % 3]! / average, 0, 255)) } };
}

/** The light laid on a picture in place. */
export function shine(stage: Rgb, { box, blend, colour, strength }: ThrownLight): void {
  for (let y = Math.max(0, -box.y); y < Math.min(box.h, stage.h - box.y); y++) for (let x = Math.max(0, -box.x); x < Math.min(box.w, stage.w - box.x); x++) {
    const from = y * box.w + x, to = ((box.y + y) * stage.w + box.x + x) * 3, a = strength.data[from]!;
    for (let c = 0; c < 3; c++) stage.data[to + c] = clamp(blend === 'add' ? stage.data[to + c]! + colour.data[from * 3 + c]! : stage.data[to + c]! + (colour.data[from * 3 + c]! - stage.data[to + c]!) * a, 0, 255);
  }
}
