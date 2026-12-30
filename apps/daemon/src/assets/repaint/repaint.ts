import path from 'node:path';
import { components, count, crop, edges, expand, grayOf, maskOf, pixels, quantile, resample, shrink, type Box, type Gray, type Rgb, type Size, type Sprite } from '../../game/picture/raster.js';
import { Dye } from './dye.js';
import { figuresIn } from './figures.js';
import { layOut, SHEET, type Placed } from './layout.js';
import { changedAreas, dyed, dyedPart } from './part.js';
import { redrawn, redrawnPart } from './redraw.js';
import type { Compared } from './proof.js';
import type { RepaintWish } from './requests.js';
import { change, missing, seated, seatOf, settle } from './seat.js';
import { backdropFor, drawSheet, flat, type Colour } from './sheet.js';

export interface RepaintPicture { name: string; image: Sprite; /** Cells of a packed sheet. A new shape stays in its own. */ cell?: Size | undefined }
interface Figure { picture: number; box: Box; /** Which drawing of the sheets it is. Two files may hold the same one. */ drawing: number }
export interface RepaintPlan { pictures: RepaintPicture[]; figures: Figure[]; plain: Colour; room: number; sheets: Array<{ image: Rgb; placed: Placed[] }> }

/** Room for a new shape around a figure, as a part of its length. */
const ROOM = 0.2;
/** As a part of what the part mostly measures, an area large enough to learn its colours from. */
const LARGE = 0.15;
/** Drawn differently by no more than this, two figures are one drawing: a frame, and the same frame in its packed sheet. */
const SAME = 24;

/** The same drawing, perhaps in another size. The first is the smaller one. */
function sameDrawing(a: Rgb, b: Rgb): boolean {
  if (Math.abs(a.w - b.w) < 2 && Math.abs(a.h - b.h) < 2) {
    // Cut out by another tool, one may have a row more.
    const w = Math.min(a.w, b.w), h = Math.min(a.h, b.h);
    for (const [ax, ay, bx, by] of [[0, 0, 0, 0], [a.w - w, a.h - h, b.w - w, b.h - h]] as const) {
      let same = true;
      for (let y = 0; same && y < h; y++) for (let x = 0; same && x < w * 3; x++) same = Math.abs(a.data[((ay + y) * a.w + ax) * 3 + x]! - b.data[((by + y) * b.w + bx) * 3 + x]!) < 12;
      if (same) return true;
    }
  }
  if (Math.abs(a.w * b.h / (a.h * b.w) - 1) > 0.03) return false;
  const tiny = { w: 16, h: 16 }, rough = change(resample(a, tiny, 'box'), resample(b, tiny, 'box'), 0.7);
  return quantile(rough.data, 1) < SAME && quantile(change(a, resample(b, a, 'lanczos'), Math.max(1, Math.max(a.w, a.h) / 60)).data, 1) < SAME;
}

/** Every drawing once, on as few sheets as they fit on. */
export function planRepaint(pictures: RepaintPicture[], { as, redraw }: Pick<RepaintWish, 'as' | 'redraw'>): RepaintPlan {
  const found = pictures.flatMap(({ image }, picture) => figuresIn(image).map(box => ({ picture, box })));
  const plain = backdropFor(found.map(({ picture, box }) => ({ picture: pictures[picture]!.image, box })), redraw ? as : null), room = redraw ? ROOM : 0;
  const drawings: Array<{ tile: Rgb; of: number[]; first: number }> = [];
  // The largest copy is the one to paint from.
  for (const { i, tile } of found.map(({ picture, box }, i) => ({ i, tile: flat(pictures[picture]!.image, box, plain) })).sort((a, b) => b.tile.w * b.tile.h - a.tile.w * a.tile.h || a.i - b.i)) {
    const same = drawings.find(one => sameDrawing(tile, one.tile));
    if (same) { same.of.push(i); same.first = Math.min(same.first, i); } else drawings.push({ tile, of: [i], first: i });
  }
  drawings.sort((a, b) => a.first - b.first);
  const figures = found.map((figure, i) => ({ ...figure, drawing: drawings.findIndex(one => one.of.includes(i)) })), tiles = drawings.map(one => one.tile);
  return { pictures, figures, plain, room, sheets: layOut(tiles, room).map(placed => ({ placed, image: drawSheet(SHEET, tiles, placed, plain) })) };
}

/** A colour of the part before and after, from pictures that were done earlier. */
export interface KnownColours { before: Sprite; after: Sprite }
export interface Repainted { pictures: Sprite[]; unsure: string[] }

interface Seen { figure: Figure; name: string; own: Sprite; before: Rgb; after: Rgb; unit: number; window: Box }

/** Takes over what the edits changed at the part. Every other pixel stays the original's, whatever the model did to it. */
export function takeOver({ pictures, figures, plain, room, sheets }: RepaintPlan, edits: Rgb[], redraw: boolean, known: KnownColours[] = []): Repainted {
  const seen: Seen[] = [], done = pictures.map(({ image }) => ({ ...image, data: image.data.slice() }));
  for (const [n, { image, placed }] of sheets.entries()) {
    const edit = settle(image, edits[n]!, plain);
    for (const place of placed) {
      const pad = Math.floor(room * Math.max(place.w, place.h)), seat = seatOf(image, edit, place, 12 + pad);
      for (const figure of figures.filter(one => one.drawing === place.of)) {
        const { image: whole } = pictures[figure.picture]!, unit = Math.sqrt(figure.box.w * figure.box.h / (place.w * place.h));
        const window = pad ? roomAround(figure, figures, pictures[figure.picture]!, Math.floor(pad * unit)) : figure.box;
        const kx = place.w / figure.box.w, ky = place.h / figure.box.h, at = { x: place.x + (window.x - figure.box.x) * kx, y: place.y + (window.y - figure.box.y) * ky, w: window.w * kx, h: window.h * ky };
        seen.push({ figure, window, unit, name: nameOf(figure, figures, pictures), own: crop(whole, window), before: flat(whole, window, plain), after: seated(edit, place, at, window, seat) });
      }
    }
  }
  const results: Array<{ image: Sprite; part: Gray }> = [], areas = seen.map(one => changedAreas(one.before, one.after, one.unit));
  const parts = areas.map(area => components(area)), largest = seen.map((one, i) => Math.max(0, ...parts[i]!.sizes) / one.unit ** 2).filter(size => size > 0), typical = quantile(largest, 0.5);
  if (redraw) {
    for (const [i, one] of seen.entries()) { const { image, soft } = redrawn(one.own, one.after, redrawnPart(one.before, one.after, areas[i]!, typical, one.unit), plain, one.unit); results.push({ image, part: soft }); }
  } else {
    const alphas = seen.map(({ own }) => grayOf(own, i => own.data[i * 4 + 3]! / 255)), trust = seen.map((one, i) => trusted(one.before, alphas[i]!, one.unit));
    // Where the figure came out smaller, the background would be learnt as a colour of the part.
    for (const [i, one] of seen.entries()) { const bare = missing(one.after, alphas[i]!, plain); for (let p = 0; p < bare.data.length; p++) if (bare.data[p]) areas[i]!.data[p] = trust[i]!.data[p] = 0; }
    // What the part is tells its colours, and its colours tell better what the part is. A small area may be a belt
    // the model liked better in green: it counts only when it changed the way the large ones did.
    let found: Gray[] = seen.map((one, i) => grayOf(one.own, p => areas[i]!.data[p] && parts[i]!.sizes[parts[i]!.data[p]!]! >= LARGE * typical * one.unit ** 2 ? 1 : 0)), dye = new Dye();
    for (let round = 0; round < 3; round++) {
      dye = new Dye();
      for (const { before, after } of known) learnFrom(dye, before, after);
      for (const [i, one] of seen.entries()) for (let p = 0; p < found[i]!.data.length; p++) {
        if (found[i]!.data[p] === 1 && alphas[i]!.data[p]! > 0.8) dye.add(one.own.data, p * 4, one.after.data, p * 3, trust[i]!.data[p]!);
      }
      if (dye.empty) break;
      dye.learn();
      found = seen.map((one, i) => dyedPart(one.own, one.before, one.after, areas[i]!, dye, one.unit));
    }
    for (const [i, one] of seen.entries()) results.push({ part: found[i]!, image: dye.empty ? one.own : dyed(one.own, found[i]!, dye) });
  }
  for (const [i, { figure, window }] of seen.entries()) putBack(done[figure.picture]!, results[i]!.image, window);
  return { pictures: done, unsure: doubts(seen, results.map(one => one.part), pictures, redraw) };
}
/** Every drawing once, as it was and as it is now. */
export function compared({ pictures, figures, room }: RepaintPlan, done: Sprite[]): Compared[] {
  return figures.filter((figure, i) => figures.findIndex(one => one.drawing === figure.drawing) === i).map(figure => {
    const picture = pictures[figure.picture]!, box = room ? roomAround(figure, figures, picture, Math.floor(room * Math.max(figure.box.w, figure.box.h))) : figure.box;
    return { name: nameOf(figure, figures, pictures), before: crop(picture.image, box), after: crop(done[figure.picture]!, box) };
  });
}

/** How far a pixel tells what became of its colour. Beside a line the painting may show another place of the figure, and at its outside nothing at all. */
function trusted(before: Rgb, alpha: Gray, unit: number): Gray {
  const lines = edges(before), outside = expand(maskOf(alpha, i => alpha.data[i]! < 0.5), pixels(1.5 * unit));
  return grayOf(alpha, i => (outside.data[i] ? 0.02 : 1) / (1 + (lines.data[i]! / 12) ** 2));
}
/** The colours of the part in pictures done earlier, so that a second try for a few frames gets the same ones. */
function learnFrom(dye: Dye, before: Sprite, after: Sprite): void {
  if (before.w !== after.w || before.h !== after.h) return;
  for (let i = 0; i < before.data.length; i += 4) {
    if (before.data[i + 3]! > 204 && [0, 1, 2].some(c => before.data[i + c] !== after.data[i + c])) dye.add(before.data, i, after.data, i, 3);
  }
}

/** How far a new shape may reach: not out of the picture, nor into its neighbour in a packed sheet. */
function roomAround({ box, picture }: Figure, figures: Figure[], { image, cell }: RepaintPicture, pad: number): Box {
  let left = Math.max(0, box.x - pad), top = Math.max(0, box.y - pad), right = Math.min(image.w, box.x + box.w + pad), bottom = Math.min(image.h, box.y + box.h + pad);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  if (cell) {
    const x = Math.floor(middle.x / cell.w) * cell.w, y = Math.floor(middle.y / cell.h) * cell.h;
    left = Math.min(box.x, Math.max(left, x)); top = Math.min(box.y, Math.max(top, y)); right = Math.max(box.x + box.w, Math.min(right, x + cell.w)); bottom = Math.max(box.y + box.h, Math.min(bottom, y + cell.h));
  }
  for (const { picture: of, box: other } of figures) {
    if (of !== picture || other === box) continue;
    if (other.y < bottom && other.y + other.h > top) {
      if (other.x >= box.x + box.w) right = Math.min(right, Math.floor((box.x + box.w + other.x) / 2)); else if (other.x + other.w <= box.x) left = Math.max(left, Math.ceil((other.x + other.w + box.x) / 2));
    }
    if (other.x < right && other.x + other.w > left) {
      if (other.y >= box.y + box.h) bottom = Math.min(bottom, Math.floor((box.y + box.h + other.y) / 2)); else if (other.y + other.h <= box.y) top = Math.max(top, Math.ceil((other.y + other.h + box.y) / 2));
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
function putBack(to: Sprite, part: Sprite, { x, y }: Box): void {
  for (let j = 0; j < part.h; j++) to.data.set(part.data.subarray(j * part.w * 4, (j + 1) * part.w * 4), ((y + j) * to.w + x) * 4);
}
function nameOf(figure: Figure, figures: Figure[], pictures: RepaintPicture[]): string {
  const { name: file } = pictures[figure.picture]!, short = path.posix.basename(file), name = pictures.some(one => one.name !== file && path.posix.basename(one.name) === short) ? file : short, own = figures.filter(one => one.picture === figure.picture);
  return own.length > 1 ? `${name} (${own.indexOf(figure) + 1} of ${own.length})` : name;
}

function doubts(seen: Seen[], parts: Gray[], pictures: RepaintPicture[], redraw: boolean): string[] {
  // One line for a drawing, not for each of its copies.
  const once = seen.flatMap((one, i) => seen.findIndex(other => other.figure.drawing === one.figure.drawing) === i ? [{ one, part: parts[i]! }] : []).map(({ one, part }) => {
    const solid = maskOf(one.own, i => one.own.data[i * 4 + 3]! > 128), area = Math.max(1, count(solid)), taken = part.data.reduce((sum, v) => sum + v, 0) / area;
    const rest = shrink(maskOf(solid, i => solid.data[i] && !part.data[i]), 1), off = change(one.before, one.after, Math.max(0.7, 1.3 * one.unit)); let other = 0;
    for (let i = 0; i < rest.data.length; i++) if (rest.data[i] && off.data[i]! > 30) other++;
    return { one, taken, other: other / area, cut: redraw && touches(part, one, pictures[one.figure.picture]!.image) };
  });
  const shown = once.filter(({ taken }) => taken > 0.002), typical = quantile(shown.map(({ taken }) => taken), 0.5);
  const say = (which: typeof once, text: string) => which.length ? [`${which.map(({ one }) => one.name).join(', ')}: ${text}`] : [];
  if (!shown.length) return ['Nothing changed in any picture. Say in --part what it is and where it is, as somebody would who points at it.'];
  return [
    ...say(once.filter(({ taken }) => taken <= 0.002), 'nothing changed here. Is the part hidden in it?'),
    ...say(shown.filter(({ taken }) => shown.length > 3 && taken < typical / 4), 'much less changed here than in the others.'),
    ...say(shown.filter(({ taken }) => shown.length > 3 && taken > 1.35 * typical && taken > typical + 0.1), 'more changed here than in the others, perhaps also something beside the part. See-through figures come out like this: paint such a one by itself.'),
    ...say(shown.filter(({ other }) => other > 0.2), 'the model painted other things differently as well. They were left as they were, but the edge of the part may be off.'),
    ...say(shown.filter(({ cut }) => cut), 'the new shape reaches the edge of its picture and is cut off there.'),
  ];
}
/** Whether the new part lies on an edge of the picture where the figure had left room. */
function touches(part: Gray, { own, window }: Seen, image: Size): boolean {
  let at = 0;
  const look = (x: number, y: number) => { const i = y * own.w + x; if (part.data[i]! > 0.5 && !own.data[i * 4 + 3]) at++; };
  for (let x = 0; x < own.w; x++) { if (!window.y) look(x, 0); if (window.y + own.h === image.h) look(x, own.h - 1); }
  for (let y = 0; y < own.h; y++) { if (!window.x) look(0, y); if (window.x + own.w === image.w) look(own.w - 1, y); }
  return at > 2;
}
