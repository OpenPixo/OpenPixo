import type { GamePictureBox } from '@openpixo/contracts';
import { any, blur, boxOf, clamp, components, count, crop, density, fade, grayOf, maskOf, pick, quantile, type Gray, type Ids, type Mask, type Rgb } from './raster.js';
import { filled, hull } from './outline.js';

/** A thing that throws light: which layer it stands in, and where. */
export interface Lamp { id: string; layer: number; box: GamePictureBox }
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
  return lamps.flatMap(lamp => {
    const start = plates[lamp.layer]!, own = ids[lamp.layer]!, after = plates[lamp.layer + 1]!;
    const fall: Rgb = { ...start, data: start.data.map((v, i) => own.data[Math.floor(i / 3)] ? 0 : v - after.data[i]!) };
    // Some edits leave the light in until the last plate. Then it also lies beneath its lamp.
    const behind = spillPeak > Math.max(18, top(mean(fall)) * 0.2), light = behind ? spill : fall, value = behind ? spilled : bright(mean(fall));
    const pool = poolOf(lamp, lamps, value, u);
    if (!pool) return [];
    const under = behind ? unlit : minus(start, light), lit = plus(under, light), found = covers(pool, value, under, lit, u)
      ? beam(pool, value, under, light, u) : glow(pool, value, under, light, u);
    const box = boxOf(maskOf(pool, i => found.strength.data[i]! >= 1 / 255));
    return box.w ? [{ id: lamp.id, box, behind, blend: found.blend, colour: crop(found.colour, box), strength: crop(found.strength, box) }] : [];
  });
}

/** Where this lamp's light falls, and not another's. */
function poolOf(lamp: Lamp, lamps: Lamp[], value: Gray, u: number): Mask | null {
  const { w } = value, far = (box: GamePictureBox, i: number) => Math.hypot(i % w - box.x - box.w / 2, Math.floor(i / w) - box.y - box.h / 2);
  const broad = blur(value, 10 * u), least = Math.max(15, top(broad) * 0.12), areas = components(maskOf(value, i => broad.data[i]! > least));
  const reach = Math.max(lamp.box.w, lamp.box.h) * 0.95 + 25 * u, near = new Set<number>();
  for (let i = 0; i < areas.data.length; i++) if (areas.data[i] && far(lamp.box, i) < reach) near.add(areas.data[i]!);
  const largest = Math.max(0, ...[...near].map(id => areas.sizes[id]!)), others = lamps.filter(one => one.id !== lamp.id && one.layer === lamp.layer);
  const pool = maskOf(value, i => near.has(areas.data[i]!) && areas.sizes[areas.data[i]!]! >= 0.12 * largest && others.every(one => far(lamp.box, i) < far(one.box, i)));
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
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const from = y * box.w + x, to = ((box.y + y) * stage.w + box.x + x) * 3, a = strength.data[from]!;
    for (let c = 0; c < 3; c++) stage.data[to + c] = clamp(blend === 'add' ? stage.data[to + c]! + colour.data[from * 3 + c]! : stage.data[to + c]! + (colour.data[from * 3 + c]! - stage.data[to + c]!) * a, 0, 255);
  }
}
