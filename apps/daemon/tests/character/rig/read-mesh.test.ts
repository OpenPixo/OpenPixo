import { describe, expect, it } from 'vitest';
import { dilate, type Mask, type Picture } from '../../../src/character/rig/image.js';
import { meshPart } from '../../../src/character/rig/mesh.js';
import { readJoints } from '../../../src/character/rig/read.js';
import { rasterizeMesh } from './mesh-raster.js';

type Rect = [x0: number, y0: number, x1: number, y1: number, hex: string];

/** A tiny mannequin map: one flat palette colour per segment on green, rectangles only. */
function mannequin(): Picture {
  const w = 400;
  const h = 600;
  const rects: Rect[] = [
    [150, 20, 250, 120, 'FFFFFF'], // head
    [160, 120, 240, 300, '808080'], // body
    [120, 130, 150, 200, 'FF0000'], // near upper arm
    [120, 200, 150, 260, 'FF8000'], // near forearm
    [120, 260, 150, 290, 'FFFF00'], // near hand
    [250, 130, 280, 200, 'FF00FF'],
    [250, 200, 280, 260, '8000FF'],
    [250, 260, 280, 290, 'FF9FCF'],
    [165, 300, 195, 400, '0000FF'], // near thigh
    [165, 400, 195, 500, '00FFFF'], // near shin
    [150, 500, 195, 530, '008080'], // near foot, toe to the left
    [205, 300, 235, 400, '804000'],
    [205, 400, 235, 500, 'D2A060'],
    [205, 500, 250, 530, '606000'],
  ];
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) data[i * 3 + 1] = 255;
  for (const [x0, y0, x1, y1, hex] of rects) {
    const c = [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set(c, (y * w + x) * 3);
  }
  return { width: w, height: h, data };
}

describe('readJoints', () => {
  it('reads every joint of a painted mannequin where its colours meet', () => {
    const { joints: J, missing } = readJoints(mannequin());
    expect(missing).toEqual([]);
    const near = (k: string, x: number, y: number, tol = 1.5): void => {
      expect(Math.abs(J[k]![0] - x), `${k}.x`).toBeLessThanOrEqual(tol);
      expect(Math.abs(J[k]![1] - y), `${k}.y`).toBeLessThanOrEqual(tol);
    };
    near('neck', 200, 119.5);
    expect(J.headTop![1]).toBe(20);
    near('elN', 135, 200);
    near('wrN', 135, 260);
    near('haN', 134.5, 274.5);
    near('elF', 265, 200);
    near('knN', 180, 400);
    near('knF', 220, 400);
    near('anF', 220, 500);
    // shoulder and hip: far end of the upper segment moved in by its half width (15 px)
    expect(J.shN![1]).toBe(145);
    expect(J.hpN![1]).toBe(315);
    expect(J.hpF![1]).toBe(315);
    // the toe is the tip of the foot away from the ankle
    expect(J.toN).toEqual([150, 529]);
    near('hip', (J.hpN![0] + J.hpF![0]) / 2, 315, 0.5);
  });

  it('reports joints whose colours are missing', () => {
    const map = mannequin();
    // paint the far hand green
    for (let y = 260; y < 290; y++) for (let x = 250; x < 280; x++) map.data.set([0, 255, 0], (y * 400 + x) * 3);
    const { joints, missing } = readJoints(map);
    expect(missing).toEqual(['wrF', 'haF']);
    expect(joints.elF).toBeDefined();
  });
});

describe('meshPart', () => {
  it('covers the whole piece and stays close to it', () => {
    const W = 200;
    const H = 160;
    const data = new Uint8Array(W * H);
    // an L-shaped part with a round end
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const bar = x >= 40 && x < 150 && y >= 30 && y < 60;
        const leg = x >= 40 && x < 70 && y >= 30 && y < 130;
        const ball = (x - 150) ** 2 + (y - 45) ** 2 < 30 ** 2;
        data[y * W + x] = bar || leg || ball ? 1 : 0;
      }
    }
    const part: Mask = { width: W, height: H, data };
    // the builder meshes the piece grown by 3 px (its soft edge), as here
    const sel = dilate(part, 7);
    const box: [number, number, number, number] = [10, 5, 185, 150];
    const { verts, tris } = meshPart(sel, box, 22);
    expect(tris.length % 3).toBe(0);
    expect(tris.length).toBeGreaterThan(30);
    const cover = rasterizeMesh(verts, tris, box);
    const [bx, by, bw, bh] = box;
    const near = dilate(part, 2 * 10 + 1);
    let uncovered = 0;
    let stray = 0;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const i = (y + by) * W + x + bx;
        if (data[i] && !cover[y * bw + x]) uncovered++;
        if (cover[y * bw + x] && !near.data[i]) stray++;
      }
    }
    expect(uncovered).toBe(0);
    expect(stray).toBe(0);
  });
});
