import path from 'node:path';
import type { GamePictureList } from '@openpixo/contracts';
import { writeRgb } from '../../../src/game/picture/images.js';
import type { PaintOrder, Painter } from '../../../src/game/picture/painter.js';
import type { PictureSource } from '../../../src/game/picture/peel.js';
import type { Rgb } from '../../../src/game/picture/raster.js';

/** A small painted scene whose edits are known exactly: a textured stage, a hero, two coins and a button with a number. */
export const W = 480, H = 320;
export type Shape = (x: number, y: number) => readonly [number, number, number] | null;
export const disc = (cx: number, cy: number, r: number, colour: readonly [number, number, number]): Shape => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 < r * r ? [colour[0] + (x - cx) / 3, colour[1] + (y - cy) / 3, colour[2]] : null;
export const block = (x0: number, y0: number, w: number, h: number, colour: readonly [number, number, number]): Shape => (x, y) => x >= x0 && y >= y0 && x < x0 + w && y < y0 + h ? colour : null;
const stage: Shape = (x, y) => {
  const cell = Math.sin(Math.floor(x / 9) * 12.9 + Math.floor(y / 9) * 78.2) * 43758.5, grain = (cell - Math.floor(cell)) * 60;
  return [40 + grain, 70 + grain + y / 8, 120 + grain / 2];
};
export const HERO = disc(150, 190, 44, [225, 190, 150]), COINS = [disc(380, 90, 14, [250, 200, 40]), disc(300, 90, 14, [250, 200, 40])], BUTTON = block(360, 250, 90, 40, [190, 50, 60]);
const NUMBER = block(395, 262, 8, 16, [255, 255, 255]);

export function draw(shapes: Shape[], { x: left, y: top, w, h } = { x: 0, y: 0, w: W, h: H }): Rgb {
  const data = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let colour = stage(x + left, y + top)!;
    for (const shape of shapes) colour = shape(x + left, y + top) ?? colour;
    data.set(colour.map(v => Math.round(Math.min(255, Math.max(0, v)))), (y * w + x) * 3);
  }
  return { w, h, data };
}
/** Flat colours on black, as the outline map comes back. */
export const map = (...groups: Array<{ shapes: Shape[]; colour: readonly [number, number, number] }>): Rgb => {
  const data = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (const { shapes, colour } of groups) if (shapes.some(shape => shape(x, y))) data.set(colour, (y * W + x) * 3);
  return { w: W, h: H, data };
};
const RED = [255, 0, 0] as const, GREEN = [0, 255, 0] as const;
export const list: GamePictureList = { picture: 'art/target/level.png', layers: [
  { name: 'numbers', remove: 'the number on the button' },
  { name: 'controls', parts: [{ id: 'fire', what: 'the red button at the lower right', does: 'button', solid: true }] },
  { name: 'things', parts: [{ id: 'hero', what: 'the round hero at the left', does: 'player' }, { id: 'coin', what: 'the gold coins at the upper right', does: 'pickup', count: 2 }] },
] };
export const saved: Record<string, Rgb> = {
  plate0: draw([HERO, ...COINS, BUTTON, NUMBER]), writing: draw([HERO, ...COINS, BUTTON]), 'writing-map': map({ shapes: [NUMBER], colour: RED }),
  beyond: draw([], { x: -112, y: -20, w: 704, h: 360 }),
  map1: map({ shapes: [BUTTON], colour: RED }), plate1: draw([HERO, ...COINS]), map2: map({ shapes: [HERO], colour: RED }, { shapes: COINS, colour: GREEN }), plate2: draw([]),
};
export const source: PictureSource = { name: 'level', read: async key => { const got = saved[key]; if (!got) throw new Error(`no ${key}`); return got; }, late: async () => null };

/** The same picture moved and stretched, as an image model sometimes returns it. */
export function moved(from: Rgb, scale: number, dx: number, dy: number): Rgb {
  const data = new Float32Array(from.data.length);
  for (let y = 0; y < from.h; y++) for (let x = 0; x < from.w; x++) {
    const i = Math.min(from.w - 1, Math.max(0, Math.round((x - dx) / scale))), j = Math.min(from.h - 1, Math.max(0, Math.round((y - dy) / scale)));
    data.set(from.data.subarray((j * from.w + i) * 3, (j * from.w + i) * 3 + 3), (y * from.w + x) * 3);
  }
  return { ...from, data };
}

/** Paints from the known scene, and remembers what it was asked. */
export function painterIn(root: string, answer: (key: string, order: PaintOrder) => Rgb | Error | null = key => saved[key]!) {
  const orders: PaintOrder[] = [], keyOf = (order: PaintOrder) => /tries\/(.+?)-[0-9a-f]{12}/u.exec(order.output)![1]!;
  const painter: Painter = {
    async order(edit) { orders.push(edit); return String(orders.length - 1); },
    async finished(task) {
      const order = orders[Number(task)]!, got = answer(keyOf(order), order);
      if (got instanceof Error) throw got;
      if (got) await writeRgb(path.join(root, order.output), got);
      return got !== null;
    },
  };
  return { painter, orders, keys: () => orders.map(keyOf) };
}
