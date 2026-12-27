import type { GamePictureBox } from '@openpixo/contracts';
import { carry, clamp, density, expand, fade, grayOf, maskOf, mix, pixels, type Gray, type Ids, type Mask, type Rgb, type Size, type Sprite } from './raster.js';
import { compose, inFront, type Pieces } from './compose.js';
import { carriedShare, type Lamp } from './light.js';
import { sprite } from './images.js';

/**
 * The light that belongs to no lamp. The edit without thrown light often comes back darker and colder all
 * over, not only round the lamps. That difference is the scenery's own: it stays when a lamp is carried away,
 * it goes on behind every thing, and it reaches past the edge of the picture. So it is laid into the stage.
 * What a carried lamp shines on stays without its light, all but the part that other lamps throw there.
 */
export function ambient(pieces: Pieces, picture: Rgb, removed: Mask, lamps: Lamp[], u: number): Rgb {
  const now = compose(pieces), { w, h } = now, near = expand(removed, pixels(26 * u)), shone = new Uint8Array(w * h);
  for (const { id, box, strength } of pieces.lights) if (lamps.some(lamp => lamp.id === id && lamp.carried)) {
    lay(box, strength, now, (at, v) => { if (v > 4 / 255) shone[at] = 1; });
  }
  const leaving = carriedShare(lamps, now), reached = density(expand({ w, h, data: shone }, pixels(12 * u)), 12 * u);
  const stays = grayOf(now, i => 1 - leaving.data[i]! * reached.data[i]!), known = maskOf(now, i => !near.data[i] && stays.data[i]! > 0.15);
  const off: Rgb = { w, h, data: picture.data.map((v, i) => (v - now.data[i]!) * stays.data[Math.floor(i / 3)]!) };
  const sure = density(known, 14 * u), all = mix(carry(off, known, u), off, i => known.data[i] ? fade((sure.data[i]! - 0.5) / 0.45) : 0);
  return { w, h, data: pieces.stage.data.map((v, i) => clamp(v + all.data[i]!, 0, 255)) };
}

/**
 * What the separate lights and the stage do not explain, true for the painted moment only: a surface can lose
 * blue while gaining red. Written as the thinnest normal layer that puts it back, under the figures.
 */
export function restLight(pieces: Pieces, picture: Rgb, cutouts: Ids[], u: number): Sprite {
  const now = compose(pieces), behind = pieces.parts.filter(part => !inFront(part)), under = compose({ ...pieces, parts: behind }), { w, h } = now, out = sprite(w, h);
  const figures = cover(pieces, pieces.parts.filter(inFront), now), solids = cover(pieces, behind, now), lit = new Uint8Array(w * h);
  for (const { box, strength } of pieces.lights) lay(box, strength, now, (at, v) => { if (v >= 1 / 255) lit[at] = 1; });
  // Panels and buttons stand elsewhere in another window, so the shadow painted right beside them must not stay behind either.
  const controls = cover(pieces, pieces.parts.filter(part => part.does === 'panel' || part.does === 'button'), now), shaded = density(expand(maskOf(now, i => controls.data[i]! > 0.1), pixels(10 * u)), 4 * u);
  const things = expand(maskOf(now, i => cutouts.some(ids => ids.data[i])), Math.round(6 * u)), near = expand({ w, h, data: lit }, Math.round(15 * u));
  // The outline of a thing would stay behind when it moves. Beside it and beneath it the light goes on from around.
  const known = maskOf(now, i => !things.data[i] && figures.data[i]! < 0.1), around = carry({ w, h, data: picture.data.map((v, i) => v - under.data[i]!) }, known, u);
  for (let i = 0; i < w * h; i++) {
    const over = figures.data[i]!, exact = known.data[i] || (near.data[i] && over < 0.6);
    if (!exact && solids.data[i]! > 0.1) continue;
    const own = exact ? [0, 1, 2].map(c => (picture.data[i * 3 + c]! - now.data[i * 3 + c]!) / (1 - over)) : [0, 0, 0], expected = [0, 1, 2].map(c => around.data[i * 3 + c]!);
    // A shadow is darker than what lies around it. Anything else beside a panel is the scenery's.
    const darker = (expected[0]! + expected[1]! + expected[2]! - own[0]! - own[1]! - own[2]!) / 3, soft = exact ? shaded.data[i]! * fade((darker + 2) / 8) : 1;
    let most = 0, a = 0;
    const want = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const from = under.data[i * 3 + c]!, to = clamp(from + own[c]! + (expected[c]! - own[c]!) * soft, 0, 255);
      want[c] = to;
      most = Math.max(most, Math.abs(to - from));
      a = Math.max(a, (to - from) / Math.max(255 - from, 1), (from - to) / Math.max(from, 1));
    }
    if (most < 5) continue;
    a = clamp(Math.ceil(a * 255) / 255, 1 / 255, 1);
    for (let c = 0; c < 3; c++) { const from = under.data[i * 3 + c]!; out.data[i * 4 + c] = Math.round(clamp(from + (want[c]! - from) / a, 0, 255)); }
    out.data[i * 4 + 3] = Math.round(a * 255);
  }
  return out;
}
/** Every pixel of a light that lies on the picture. */
function lay(box: GamePictureBox, { data }: Gray, { w, h }: Size, each: (at: number, value: number) => void): void {
  for (let y = Math.max(0, -box.y); y < Math.min(box.h, h - box.y); y++) for (let x = Math.max(0, -box.x); x < Math.min(box.w, w - box.x); x++) each((box.y + y) * w + box.x + x, data[y * box.w + x]!);
}
/** How much of each pixel these parts hide, 0 to 1. */
function cover({ sprites }: Pieces, parts: Pieces['parts'], { w, h }: Size): Gray {
  const open = new Float32Array(w * h).fill(1);
  for (const part of parts) {
    const image = sprites.get(part.id)!;
    for (let y = Math.max(0, -part.y); y < Math.min(image.h, h - part.y); y++) for (let x = Math.max(0, -part.x); x < Math.min(image.w, w - part.x); x++) {
      open[(part.y + y) * w + part.x + x]! *= 1 - image.data[(y * image.w + x) * 4 + 3]! / 255;
    }
  }
  return { w, h, data: open.map(v => 1 - v) };
}
