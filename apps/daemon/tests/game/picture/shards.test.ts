import type { GamePictureCut, GamePicturePoint } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';
import type { Sprite } from '../../../src/game/picture/raster.js';
import { shards } from '../../../src/game/picture/shards.js';

type Colour = readonly [number, number, number];
type Bit = { sprite: Sprite; cut: GamePictureCut };
const U = 1, INK: Colour = [40, 30, 60];
function draw(w: number, h: number, colour: (x: number, y: number) => Colour | null): Sprite {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = colour(x, y); if (c) data.set([...c, 255], (y * w + x) * 4); }
  return { w, h, data };
}
/** Bricks of 40 by 24 in rows that are set off by half a brick, with dark joints 3 wide. */
const onJoint = (x: number, y: number) => y % 24 < 3 || (x + (Math.floor(y / 24) % 2) * 20) % 40 < 3;
const wall = draw(200, 170, (x, y) => onJoint(x, y) ? INK : [170 + x / 20, 160, 200]), slab = draw(200, 170, (x, y) => [150 + x / 10, 150 + y / 10, 150]);
/** A beam that lies flat: a dark rim and fine lines along the grain. */
const beam = draw(260, 30, (x, y) => x < 3 || y < 3 || x > 256 || y > 26 ? INK : [210 - (y % 5) * 8, 140 - (y % 5) * 6, 60]);

/** The piece of every pixel, from 1. Fails when two pieces hold the same one. */
function owners(whole: Sprite, bits: Bit[]): Int32Array {
  const owner = new Int32Array(whole.w * whole.h);
  bits.forEach(({ sprite, cut }, k) => {
    for (let i = 0; i < sprite.w * sprite.h; i++) if (sprite.data[i * 4 + 3]) {
      const at = (cut.y + Math.floor(i / sprite.w)) * whole.w + cut.x + i % sprite.w;
      expect(owner[at]).toBe(0);
      expect(sprite.data[i * 4 + 3]).toBe(whole.data[at * 4 + 3]);
      owner[at] = k + 1;
    }
  });
  return owner;
}
/** Where a pixel and the one at its right or below it part. */
function cracks({ w, h }: Sprite, owner: Int32Array): GamePicturePoint[] {
  const out: GamePicturePoint[] = [];
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) if (owner[y * w + x] !== owner[y * w + x + 1] || owner[y * w + x] !== owner[(y + 1) * w + x]) out.push([x, y]);
  return out;
}
const within = (outline: GamePicturePoint[], x: number, y: number) => [1, -1].some(way => outline.every(([x0, y0], i) => { const [x1, y1] = outline[(i + 1) % outline.length]!; return way * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) >= -1e-6; }));

describe('a thing broken into pieces', () => {
  it('gives every pixel to one piece, inside its outline, and the same way every time', () => {
    for (const [whole, material] of [[wall, 'stone'], [slab, 'stone'], [beam, 'wood']] as const) {
      const area = whole.w * whole.h, bits = shards(whole, material, area, U), owner = owners(whole, bits);
      expect(bits.length).toBeGreaterThan(2);
      expect(owner.includes(0)).toBe(false);
      expect(shards(whole, material, area, U)).toEqual(bits);
      for (const { sprite, cut } of bits) {
        let out = 0, held = 0;
        for (let i = 0; i < sprite.w * sprite.h; i++) if (sprite.data[i * 4 + 3]) { held++; if (!within(cut.outline!, i % sprite.w + 0.5, Math.floor(i / sprite.w) + 0.5)) out++; }
        // The outline has at most twelve corners, so it may shave a few pixels off.
        expect(out / held).toBeLessThan(0.02);
      }
    }
  });

  it('leaves no empty piece and loses nothing when crumbs lie beside the thing', () => {
    const crumbs = (wide: number, r: number) => draw(160, 120, (x, y) => x < wide || Math.hypot((x - wide) % 14 - 7, y % 14 - 7) < r ? [150, 150, 140] : null);
    for (const [whole, material] of [[crumbs(60, 4), 'stone'], [crumbs(60, 4), 'wood'], [crumbs(0, 4), 'stone']] as const) {
      const bits = shards(whole, material, whole.w * whole.h / 4, U), owner = owners(whole, bits);
      expect(Math.min(...bits.map(({ cut }) => cut.w * cut.h))).toBeGreaterThan(0);
      expect(owner.filter(Boolean).length).toBe(whole.data.filter((v, i) => i % 4 === 3 && v).length);
    }
  });

  it('breaks a wall along its painted joints', () => {
    // Joints cover two fifths of it, so a crack that ignores them stays near 0.45.
    const found = cracks(wall, owners(wall, shards(wall, 'stone', wall.w * wall.h, U))), near = (x: number, y: number) => [-2, 0, 2].some(d => onJoint(Math.max(0, x + d), y) || onJoint(x, Math.max(0, y + d)));
    expect(found.filter(([x, y]) => near(x, y)).length / found.length).toBeGreaterThan(0.6);
  });

  it('breaks plain stone unevenly, never with a straight cut', () => {
    const owner = owners(slab, shards(slab, 'stone', slab.w * slab.h, U)), pairs = new Map<string, GamePicturePoint[]>();
    for (const [x, y] of cracks(slab, owner)) {
      const a = owner[y * slab.w + x]!, others = [owner[y * slab.w + x + 1]!, owner[(y + 1) * slab.w + x]!].filter(id => id !== a), key = [a, others[0]].sort().join();
      pairs.set(key, [...pairs.get(key) ?? [], [x, y]]);
    }
    const long = [...pairs.values()].filter(points => points.length > 30);
    expect(long.length).toBeGreaterThan(4);
    const bent = long.map(points => {
      // How far the crack strays from the line that fits it best.
      const n = points.length, mx = points.reduce((s, p) => s + p[0], 0) / n, my = points.reduce((s, p) => s + p[1], 0) / n;
      let a = 0, b = 0, c = 0;
      for (const [x, y] of points) { a += (x - mx) ** 2; b += (x - mx) * (y - my); c += (y - my) ** 2; }
      const turn = Math.atan2(2 * b, a - c) / 2;
      return Math.max(...points.map(([x, y]) => Math.abs((y - my) * Math.cos(turn) - (x - mx) * Math.sin(turn))));
    });
    expect(Math.min(...bent)).toBeGreaterThan(0.7);
    expect(bent.reduce((s, v) => s + v, 0) / bent.length).toBeGreaterThan(1.8);
  });

  it('snaps a beam across, with splinters along its grain', () => {
    const bits = shards(beam, 'wood', beam.w * beam.h, U), owner = owners(beam, bits);
    // Pieces of a beam, not strips of it: nearly all of them hold its whole thickness.
    expect(bits.filter(({ cut }) => cut.h > 24).length).toBeGreaterThanOrEqual(bits.length - 1);
    const ends = Array.from({ length: 18 }, (_, k) => { const y = k + 6; let x = 0; while (x < beam.w - 1 && owner[y * beam.w + x] === owner[y * beam.w + x + 1]) x++; return x; });
    expect(Math.max(...ends) - Math.min(...ends)).toBeGreaterThan(12);
  });

  it('draws a dark line along a break only when the thing itself has a dark outline', () => {
    const rimmed = draw(200, 170, (x, y) => x < 3 || y < 3 || x > 196 || y > 166 ? INK : [150 + x / 10, 150 + y / 10, 150]);
    // The darkest pixel of every piece, away from the rim of the thing.
    const darkest = (whole: Sprite) => shards(whole, 'stone', whole.w * whole.h, U).map(({ sprite, cut }) => {
      let least = 255;
      for (let i = 0; i < sprite.w * sprite.h; i++) { const x = cut.x + i % sprite.w, y = cut.y + Math.floor(i / sprite.w); if (sprite.data[i * 4 + 3] && x > 8 && y > 8 && x < 190 && y < 160) least = Math.min(least, sprite.data[i * 4]!); }
      return least;
    });
    expect(Math.max(...darkest(rimmed))).toBeLessThan(75);
    expect(Math.min(...darkest(slab))).toBeGreaterThan(130);
  });

  it('draws the broken edge in the colours of the thing', () => {
    const pale = draw(160, 140, () => [240, 215, 225]);
    for (const { sprite } of shards(pale, 'stone', 160 * 140, U)) for (let i = 0; i < sprite.w * sprite.h; i++) if (sprite.data[i * 4 + 3]) expect(sprite.data[i * 4]).toBeGreaterThan(225);
  });
});
