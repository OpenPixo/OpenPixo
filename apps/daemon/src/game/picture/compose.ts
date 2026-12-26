import type { GamePictureScenePart } from '@openpixo/contracts';
import { clamp, expand, maskOf, type Ids, type Mask, type Rgb, type Sprite } from './raster.js';
import { paint, sprite } from './images.js';
import { shine, type ThrownLight } from './light.js';

/** Everything put back in place. It should look like the picture it came from. */
export interface Pieces { stage: Rgb; parts: GamePictureScenePart[]; sprites: ReadonlyMap<string, Sprite>; lights: ThrownLight[]; rest?: Sprite | undefined }

const IN_FRONT = new Set(['actor', 'player', 'panel', 'button', 'pickup', 'glitter', 'effect', 'light']);
export const inFront = (part: GamePictureScenePart): boolean => IN_FRONT.has(part.does ?? '');

export function compose({ stage, parts, sprites, lights, rest }: Pieces): Rgb {
  const out: Rgb = { ...stage, data: stage.data.slice() }, ordered = [...parts].sort((a, b) => a.z - b.z);
  for (const behind of [true, false]) {
    for (const light of lights) if (light.behind === behind) shine(out, light);
    if (!behind && rest) paint(out, rest, 0, 0);
    for (const part of ordered) if (inFront(part) !== behind) paint(out, sprites.get(part.id)!, part.x, part.y);
  }
  return out;
}

/**
 * What the separate lights do not explain: a surface can lose blue while gaining red. Written as the
 * thinnest normal layer that puts it back, and never over a figure standing in its own light.
 */
export function restLight(pieces: Pieces, picture: Rgb, cutouts: Ids[], u: number): Sprite {
  const now = compose(pieces), { w, h } = now, out = sprite(w, h), covered = new Uint8Array(w * h), lit = new Uint8Array(w * h);
  for (const part of pieces.parts) if (inFront(part)) {
    const image = pieces.sprites.get(part.id)!;
    for (let y = Math.max(0, -part.y); y < Math.min(image.h, h - part.y); y++) for (let x = Math.max(0, -part.x); x < Math.min(image.w, w - part.x); x++) {
      if (image.data[(y * image.w + x) * 4 + 3]! > 24) covered[(part.y + y) * w + part.x + x] = 1;
    }
  }
  for (const { box, strength } of pieces.lights) strength.data.forEach((v, i) => { if (v >= 1 / 255) lit[(box.y + Math.floor(i / box.w)) * w + box.x + i % box.w] = 1; });
  const things: Mask = expand(maskOf(now, i => cutouts.some(ids => ids.data[i])), Math.round(6 * u)), near = expand({ w, h, data: lit }, Math.round(15 * u));
  for (let i = 0; i < w * h; i++) {
    if (covered[i] || (things.data[i] && !near.data[i])) continue;
    let most = 0, a = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) {
      const off = picture.data[c]! - now.data[c]!;
      most = Math.max(most, Math.abs(off));
      a = Math.max(a, off / Math.max(255 - now.data[c]!, 1), -off / Math.max(now.data[c]!, 1));
    }
    if (most < 5) continue;
    a = clamp(Math.ceil(a * 255) / 255, 1 / 255, 1);
    for (let c = 0; c < 3; c++) out.data[i * 4 + c] = Math.round(clamp(now.data[i * 3 + c]! + (picture.data[i * 3 + c]! - now.data[i * 3 + c]!) / a, 0, 255));
    out.data[i * 4 + 3] = Math.round(a * 255);
  }
  return out;
}
