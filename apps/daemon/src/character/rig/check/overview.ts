/**
 * The overview picture of a character's motion checks: a contact sheet with one row per motion (frames spread over a
 * cycle, plus every frame a finding names), all at the same scale, each finding's frame framed in red with its point
 * (or box) marked and its code written under the frame's label.
 */
import sharp from 'sharp';

import { MOTION_NAMES, sampleMotionFrames, type CharacterData, type PoseFrame } from '../pose/index.js';
import { fitView, frameBounds, renderContactSheet, type Raster } from '../render.js';
import { CHECK_FPS, type Finding } from './report.js';

export interface OverviewOptions {
  /** Rows, in this order (default: the standard motions the character has, and any other a finding names). */
  motions?: string[];
  /** Frames spread over each motion's cycle, before the findings' own frames are added (default 6). */
  spread?: number;
  /** Most frames in a row (default 10): spread frames give way to findings' frames. */
  columns?: number;
  cellWidth?: number;
  cellHeight?: number;
}

/** The label band `renderContactSheet` keeps over each cell when it writes labels. */
const LABEL_BAND = 18;
const RED = '#e0182d';

const loops = (m: string): boolean => m === 'standby' || m === 'move';
const esc = (s: string): string => s.replace(/[<>&"']/gu, (c) => `&#${c.charCodeAt(0)};`);

/** The frame indices (at `CHECK_FPS`) of one row: spread over a cycle, findings' frames kept first. */
function rowFrames(data: CharacterData, motion: string, marked: number[], spread: number, columns: number): number[] {
  const an = data.animations[motion]!;
  const n = Math.round((an.duration / (an.timeScale || 1)) * CHECK_FPS);
  const even = Array.from({ length: spread }, (_, k) => Math.round((k * n) / Math.max(1, spread - (loops(motion) ? 0 : 1))));
  const keep = [...new Set(marked)].slice(0, columns);
  for (const i of even) {
    if (keep.length >= columns) break;
    if (!keep.some((j) => Math.abs(j - i) < 2)) keep.push(i);
  }
  return keep.sort((a, b) => a - b);
}

/** Draw the overview: a PNG. `atlas` is the character's decoded atlas. */
export async function renderMotionOverview(data: CharacterData, atlas: Raster, findings: readonly Finding[], o: OverviewOptions = {}): Promise<Buffer> {
  const cw = o.cellWidth ?? 150;
  const ch = o.cellHeight ?? 190;
  const columns = Math.max(1, o.columns ?? 10);
  const spread = o.spread ?? 6;
  const named = findings.map((f) => f.motion).filter((m): m is string => !!m && !!data.animations[m]);
  const motions = (o.motions ?? [...MOTION_NAMES.filter((m) => data.animations[m]), ...named]).filter((m, i, a) => a.indexOf(m) === i && data.animations[m]);
  const rows = motions.map((m) => {
    const mine = findings.filter((f) => f.motion === m && f.frame !== undefined);
    const idx = rowFrames(data, m, mine.map((f) => f.frame!), spread, columns);
    const frames = sampleMotionFrames(data, m, idx.map((i) => i / CHECK_FPS), { loop: loops(m) });
    return { motion: m, idx, frames, findings: mine };
  });
  const width = Math.max(1, ...rows.map((r) => r.idx.length));
  const all = rows.flatMap((r) => r.frames);
  const bounds = frameBounds(all);
  const blank = (f: PoseFrame): PoseFrame => ({ ...f, meshes: [] });
  const cells: PoseFrame[] = [];
  const labels: string[] = [];
  const marks: { cell: number; findings: Finding[] }[] = [];
  for (const r of rows) {
    for (let c = 0; c < width; c++) {
      const f = r.frames[c];
      const i = r.idx[c];
      if (!f || i === undefined) {
        cells.push(blank(all[0]!));
        labels.push('');
        continue;
      }
      const here = r.findings.filter((x) => x.frame === i);
      if (here.length) marks.push({ cell: cells.length, findings: here });
      cells.push(f);
      labels.push(`${r.motion} ${f.time.toFixed(2)}s`);
    }
  }
  const sheet = await renderContactSheet(atlas, cells, { columns: width, cellWidth: cw, cellHeight: ch, labels, bounds });
  // the view renderContactSheet used for every cell
  const view = fitView(bounds, cw, ch - LABEL_BAND, 6);
  const shapes: string[] = [];
  for (const { cell, findings: here } of marks) {
    const ox = (cell % width) * cw;
    const oy = Math.floor(cell / width) * ch;
    const sx = (x: number): number => ox + view.originX + x * view.scale;
    const sy = (y: number): number => oy + LABEL_BAND + view.originY - y * view.scale;
    shapes.push(`<rect x="${ox + 1.5}" y="${oy + 1.5}" width="${cw - 3}" height="${ch - 3}" fill="none" stroke="${RED}" stroke-width="3"/>`);
    here.forEach((f, k) => {
      shapes.push(`<text x="${ox + 5}" y="${oy + 30 + 12 * k}" class="c">${esc(f.code)}${f.part ? ` ${esc(f.part)}` : ''}</text>`);
      if (f.box) {
        const [x0, y0] = data.toCharacter([f.box[0], f.box[1] + f.box[3]]);
        const [x1, y1] = data.toCharacter([f.box[0] + f.box[2], f.box[1]]);
        shapes.push(`<rect x="${sx(x0)}" y="${sy(y1)}" width="${(x1 - x0) * view.scale}" height="${(y1 - y0) * view.scale}" fill="none" stroke="${RED}" stroke-width="2"/>`);
      }
      if (f.point) {
        const [x, y] = data.toCharacter(f.point);
        shapes.push(`<circle cx="${sx(x)}" cy="${sy(y)}" r="9" fill="none" stroke="${RED}" stroke-width="2.5"/>`);
        shapes.push(`<circle cx="${sx(x)}" cy="${sy(y)}" r="1.5" fill="${RED}"/>`);
      }
    });
  }
  if (!shapes.length) return sheet;
  const meta = await sharp(sheet).metadata();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}"><style>.c{font:bold 10px sans-serif;fill:${RED}}</style>${shapes.join('')}</svg>`;
  return sharp(sheet).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png().toBuffer();
}
