import Phaser from 'phaser';
import { lettersBelow, onLetters } from './letters';

/**
 * A painted plate, such as a panel, a sign, a pill or a key cap, and what lies on it. The plate keeps the size it has in the design and its
 * painted shape. Letters and icons have their size in the design too, and get smaller only until they are clear of the frame. The picture
 * is measured, so there are no numbers to guess.
 *
 *   const lap = plate(this, 640, 40, 'pill', 'Lap 1', { width: 144, height: 52, style: { fontFamily, fontSize: 28 } });  // always this size
 *   lap.text!.setText('Lap 100');
 *   const goods = plate(this, 160, 100, 'pill', [wood, count, stone, stones], { height: 36 });   // pictures and texts in a row: always
 *                                                                                                  // this high, as wide as they need
 *   const page = plate(this, 640, 360, 'panel', [title, lines], { down: true });                  // as large as what is in it
 *   const start = plate(this, 640, 640, 'button', 'Start', { width: 220, height: 64 }).setInteractive({ useHandCursor: true });
 */
export interface PlateWish {
  /** The size in the design. A side that is left out follows what lies on the plate. */
  width?: number; height?: number;
  /** For a single text. Its `fontSize` is as large as the letters may get. */
  style?: Phaser.Types.GameObjects.Text.TextStyle;
  /** Between two things, below each other with `down`. */
  gap?: number; down?: boolean;
}
type Thing = Phaser.GameObjects.Image | Phaser.GameObjects.Text | Phaser.GameObjects.Container;
export type Plate = Phaser.GameObjects.Container & { /** The single text. */ text?: Phaser.GameObjects.Text; /** After a change the plate cannot see, such as another picture. */ refit(): void };

/** Smaller letters are hard to read, and the console says so. */
const LEAST = 16;
/** What stays free between the frame and what lies on the plate, as a part of its height. */
const AIR = { x: 0.15, y: 0.02 };

export function plate(scene: Phaser.Scene, x: number, y: number, key: string, on: string | Thing[], { width = 0, height = 0, style = {}, gap = 8, down = false }: PlateWish = {}): Plate {
  const { image, found: { room, corners } } = measured(scene.textures.get(key).get()), tall = image.height, text = typeof on === 'string' ? scene.add.text(0, 0, on, { align: 'center', fontSize: 28, ...style }).setOrigin(0.5) : undefined;
  const things: Thing[] = text ? [text] : on as Thing[], back = scene.add.image(0, 0, key), inside = scene.add.container(0, 0, things), whole = scene.add.container(x, y, [back, inside]) as Plate;
  const largest = text ? parseFloat(String(text.style.fontSize)) : 0, edge = { x: room.left + room.right + 2 * AIR.x * tall, y: room.top + room.bottom + 2 * AIR.y * tall }, ends = corners.left + corners.right;
  let drawn = '', said = '';
  // A line is a third higher than its letters. What is empty above and below them needs no room.
  const empty = (one: Thing) => one instanceof Phaser.GameObjects.Text ? parseFloat(String(one.style.fontSize)) * 0.3 * one.scaleY : 0;
  const size = (one: Thing) => ({ w: one.displayWidth, h: one.displayHeight - (down ? 0 : empty(one)) });
  const refit = (): void => {
    if (text) text.setWordWrapWidth(null).setFontSize(largest);
    const seen = things.filter(one => one.visible), sizes = seen.map(size), sum = (of: 'w' | 'h') => sizes.reduce((all, one) => all + one[of], gap * Math.max(0, sizes.length - 1)), most = (of: 'w' | 'h') => Math.max(1, ...sizes.map(one => one[of]));
    const needs = down ? { x: most('w'), y: Math.max(1, sum('h') - (seen.length ? (empty(seen[0]!) + empty(seen.at(-1)!)) / 2 : 0)) } : { x: sum('w'), y: most('h') };
    // Smaller things need a smaller plate, and that has a thinner rim: a few rounds.
    let by = 1, shown = 1;
    for (let i = 0; i < 6; i++) {
      shown = Math.min(1, height ? height / tall : needs.y * by / Math.max(1, tall - edge.y), width ? width / Math.max(1, ends) : 1);
      by = Math.max(0.05, Math.min(1, width ? (width - edge.x * shown) / needs.x : 1, height ? (height - edge.y * shown) / needs.y : 1));
    }
    // Never narrower than it was painted: a square key cap stays square.
    const least = Math.min(image.width, tall) * shown, w = Math.round(width || Math.max(needs.x * by + edge.x * shown, least)), h = Math.round(height || Math.max(needs.y * by + edge.y * shown, width ? 0 : least));
    if (text) {
      text.setFontSize(Math.max(1, Math.floor(largest * by)));
      const free = { x: w - edge.x * shown, y: h - edge.y * shown };
      // A single text goes on in a second line before it is too small to read.
      if (largest * by < LEAST && width && height) {
        // Phaser throws when not even one letter fits the width.
        text.setFontSize(LEAST).setWordWrapWidth(Math.max(free.x, LEAST * 1.5), true);
        if (text.width > free.x || text.height - LEAST * 0.3 > free.y) text.setWordWrapWidth(null).setFontSize(Math.max(1, Math.floor(largest * by)));
      }
      onLetters(text);
    } else {
      inside.setScale(by);
      let at = -(down ? sum('h') : needs.x) / 2;
      seen.forEach((one, i) => {
        const { w: wide, h: high } = sizes[i]!, along = down ? high : wide, middle = at + along / 2, origin = one instanceof Phaser.GameObjects.Container ? { x: 0.5, y: 0.5 } : { x: one.originX, y: one.originY };
        const low = one instanceof Phaser.GameObjects.Text ? lettersBelow(one) * one.scaleY : 0;
        one.setPosition((down ? 0 : middle) + (origin.x - 0.5) * one.displayWidth, (down ? middle : 0) + (origin.y - 0.5) * one.displayHeight - low);
        at += along + gap;
      });
    }
    inside.setPosition((room.left - room.right) / 2 * shown, (room.top - room.bottom) / 2 * shown);
    const name = `${key}@${w}x${h}`;
    if (name !== drawn) { back.setTexture(paint(scene, name, image, corners, shown, w, h)).setDisplaySize(w, h); whole.setSize(w, h); drawn = name; }
    if (whole.input) (whole.input.hitArea as Phaser.Geom.Rectangle).setSize?.(w, h);
    for (const one of seen) if (one instanceof Phaser.GameObjects.Text && one.text && by < 1) {
      const letters = parseFloat(String(one.style.fontSize)) * (text ? 1 : by * one.scaleY);
      if (letters < LEAST && said !== one.text) { said = one.text; console.warn(`"${one.text}" has letters of ${Math.floor(letters)} px on its plate. Make it shorter, or put less on the plate.`); }
    }
  };
  for (const one of things) if (one instanceof Phaser.GameObjects.Text) {
    const set = one.setText;
    one.setText = value => { const before = one.text; set.call(one, value); if (one.text !== before) refit(); return one; };
  }
  whole.text = text; whole.refit = refit;
  refit();
  return whole;
}

/** The plate at its size: corners as thick as they show, the plain middle grown. At twice the size, so that a large window stays sharp. */
function paint(scene: Phaser.Scene, name: string, image: HTMLCanvasElement, corners: PlateSides, shown: number, w: number, h: number): string {
  if (scene.textures.exists(name)) return name;
  const canvas = scene.textures.createCanvas(name, w * 2, h * 2)!, pen = canvas.context, by = shown * 2;
  // Canvas makes thin lines of a much larger picture ragged. Half by half they stay smooth.
  let from = image, left = 1;
  while (by / left < 0.5) { const half = document.createElement('canvas'); half.width = Math.max(1, from.width >> 1); half.height = Math.max(1, from.height >> 1); half.getContext('2d')!.drawImage(from, 0, 0, half.width, half.height); from = half; left /= 2; }
  const cut = (a: number, b: number, length: number, full: number, real: number) => { const k = real / length; return { from: [0, a * k, (length - b) * k, real], to: [0, a * by, full - b * by, full] }; };
  const x = cut(corners.left, corners.right, image.width, w * 2, from.width), y = cut(corners.top, corners.bottom, image.height, h * 2, from.height);
  pen.imageSmoothingEnabled = true; pen.imageSmoothingQuality = 'high';
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const sw = x.from[i + 1]! - x.from[i]!, sh = y.from[j + 1]! - y.from[j]!, dx = Math.round(x.to[i]!), dy = Math.round(y.to[j]!), dw = Math.round(x.to[i + 1]!) - dx, dh = Math.round(y.to[j + 1]!) - dy;
    if (sw > 0 && sh > 0 && dw > 0 && dh > 0) pen.drawImage(from, x.from[i]!, y.from[j]!, sw, sh, dx, dy, dw, dh);
  }
  canvas.refresh();
  return name;
}

const known = new WeakMap<Phaser.Textures.Frame, { image: HTMLCanvasElement; found: PaintedPlate }>();
/** The picture without the empty rim around it, and what it says about itself. */
function measured(frame: Phaser.Textures.Frame): { image: HTMLCanvasElement; found: PaintedPlate } {
  const before = known.get(frame);
  if (before) return before;
  const { cutX, cutY, cutWidth, cutHeight } = frame, take = (x: number, y: number, w: number, h: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(frame.source.image as HTMLImageElement, cutX + x, cutY + y, w, h, 0, 0, w, h);
    return canvas;
  };
  const pixels = (canvas: HTMLCanvasElement) => canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;
  const all = pixels(take(0, 0, cutWidth, cutHeight)); let l = cutWidth, t = cutHeight, r = 0, b = 0;
  for (let y = 0; y < cutHeight; y++) for (let x = 0; x < cutWidth; x++) if (all[(y * cutWidth + x) * 4 + 3]! > 127) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
  if (r <= l) { l = t = 0; r = cutWidth; b = cutHeight; }
  const image = take(l, t, r - l, b - t), { width, height } = image, third = Math.floor(Math.min(width, height) / 3), found = measurePaintedPlate({ width, height, data: pixels(image) });
  if (!found) console.warn(`${frame.texture.key} has no free middle to put things on.`);
  const mine = { image, found: found ?? { room: { left: 0, top: 0, right: 0, bottom: 0 }, corners: { left: third, top: third, right: third, bottom: third } } };
  known.set(frame, mine);
  return mine;
}

/** Pixels from the left, top, right and bottom side of the picture. */
export interface PlateSides { left: number; top: number; right: number; bottom: number }
export interface PaintedPlate {
  /** What to keep free for the frame. */
  room: PlateSides;
  /** What may not be stretched when the plate gets another size: its corners and what is painted beside them. */
  corners: PlateSides;
}
export interface PlatePixels { width: number; height: number; /** RGBA, a row after the other. */ data: Uint8Array | Uint8ClampedArray }

/** Measured on a small copy: a frame that cannot be seen there is no frame. */
const SMALL = 128;
/** So much darker, lighter or of another colour is a line of a frame and no grain of wood. */
const STEP = 24;

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

export function measurePaintedPlate({ width, height, data }: PlatePixels): PaintedPlate | null {
  const scale = Math.max(1, Math.max(width, height) / SMALL), w = Math.max(1, Math.round(width / scale)), h = Math.max(1, Math.round(height / scale));
  // Colours weighed with their alpha, so that what cannot be seen does not count.
  const cells = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w)), y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
    const sum = [0, 0, 0, 0];
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * width + u) * 4, alpha = data[i + 3]!; for (let c = 0; c < 3; c++) sum[c]! += data[i + c]! * alpha / 255; sum[3]! += alpha; }
    for (let c = 0; c < 4; c++) cells[(y * w + x) * 4 + c] = sum[c]! / ((x1 - x0) * (y1 - y0));
  }
  const there = (x: number, y: number): boolean => cells[(y * w + x) * 4 + 3]! >= 128;
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (there(x, y)) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  const wide = right - left + 1;
  // The board itself, without the ropes it hangs on or the post it stands on: there the picture gets much narrower at once. A round plate does so little by little.
  const filled = Array.from({ length: h }, (_, y) => { let n = 0; for (let x = left; x <= right; x++) if (there(x, y)) n++; return n; }), widest = Math.max(...filled);
  let tallest = [top, top - 1];
  for (let y = top, from = top; y <= bottom; y++) { if (filled[y]! < widest * 0.7) from = y + 1; else if (y - from > tallest[1]! - tallest[0]!) tallest = [from, y]; }
  const edge = (y: number, by: 1 | -1, last: number): number => {
    const on = y + by * 3; if ((last - on) * by < 0 || filled[on]! > widest * 0.45) return last;
    while (filled[y + by]! >= widest * 0.5) y += by; return y;
  };
  let top0 = edge(tallest[0]!, -1, top), bottom0 = edge(tallest[1]!, 1, bottom);
  // Several things in one picture are no plate.
  if (bottom0 - top0 < (bottom - top) * 0.3) { top0 = top; bottom0 = bottom; }
  const high = bottom0 - top0 + 1;
  if (wide < 12 || high < 8) return null;
  const board = (x: number, y: number): boolean => y >= top0 && y <= bottom0 && there(x, y);
  // From the middle, but not from the gap between two planks: the line there whose colour is the usual one.
  const usual = [0, 1, 2].map(c => { const all: number[] = []; for (let y = top0 + (high >> 2); y <= bottom0 - (high >> 2); y++) for (let x = left + (wide >> 2); x <= right - (wide >> 2); x++) all.push(cells[(y * w + x) * 4 + c]!); return median(all); });
  const calm = (mid: number, reach: number, upright: boolean): number => {
    const sum = (at: number): number => { let all = 0; const other = upright ? (top0 + bottom0) >> 1 : (left + right) >> 1, span = (upright ? high : wide) >> 2; for (let i = other - span; i <= other + span; i++) for (let c = 0; c < 3; c++) all += Math.abs(cells[((upright ? i * w + at : at * w + i)) * 4 + c]! - usual[c]!); return all; };
    let best = mid, least = sum(mid) * 0.7; for (let i = 1; i <= reach; i++) for (const at of [mid - i, mid + i]) if (sum(at) < least) { least = sum(at); best = at; }
    return best;
  };
  const cx = calm((left + right) >> 1, Math.min(4, wide >> 4), true), cy = calm((top0 + bottom0) >> 1, Math.min(4, high >> 3), false);
  const off = (a: number, b: number): number => { let most = 0; for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(cells[a * 4 + c]! - cells[b * 4 + c]!)); return most; };

  // How thick the frame is on one side: many rays go from the middle outwards until the colour changes. A gap between two planks is
  // passed, because behind it comes the same wood again. Each ray counts from where the plate ends for it, so a side may be round.
  const frame = (upright: boolean, by: 1 | -1): number => {
    const mid = upright ? cx : cy, span = Math.floor((upright ? wide : high) * 0.22), length = upright ? high : wide, found: number[] = [];
    for (let i = mid - span; i <= mid + span; i++) {
      const cell = (at: number): number => (upright ? at * w + i : i * w + at), inside = (at: number): boolean => at >= 0 && at < w + h && (upright ? board(i, at) : at < w && board(at, i));
      let at = upright ? cy : cx, end = upright ? (by > 0 ? bottom0 : top0) : by > 0 ? w - 1 : 0;
      while (end !== at && !inside(end)) end -= by;
      for (let free = at; ;) {
        while (at !== end && inside(at + by) && off(cell(free), cell(at + by)) <= STEP) { at += by; free = Math.abs(at - free) > 2 ? free + by : free; }
        // `at` is the last free cell. Does the same colour come again and stay for a while?
        let same = 0, on = at + by;
        while (on !== end + by && same < length * 0.1) { same = off(cell(at), cell(on)) <= STEP ? same + 1 : 0; on += by; }
        if (same < length * 0.1) break;
        at = on - by; free = at;
      }
      found.push(Math.abs(end - at));
    }
    return median(found);
  };
  const thick = { left: frame(false, -1), right: frame(false, 1), top: frame(true, -1), bottom: frame(true, 1) }, thin = Math.min(thick.left, thick.right, thick.top, thick.bottom);

  // Free is what lies further from the outside than the frame is thick, in every direction.
  const far = new Float32Array(w * h), free = new Uint8Array(w * h).fill(1);
  const near = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : far[y * w + x]!);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) far[y * w + x] = board(x, y) ? Math.min(near(x - 1, y) + 1, near(x, y - 1) + 1, near(x - 1, y - 1) + Math.SQRT2, near(x + 1, y - 1) + Math.SQRT2) : 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) if (board(x, y)) far[y * w + x] = Math.min(far[y * w + x]!, near(x + 1, y) + 1, near(x, y + 1) + 1, near(x + 1, y + 1) + Math.SQRT2, near(x - 1, y + 1) + Math.SQRT2);
  for (let y = 0; y < h; y++) { let a = 0, b = w - 1; while (a < w && !board(a, y)) a++; while (b > a && !board(b, y)) b--; for (let x = 0; x < w; x++) if (far[y * w + x]! <= thin || x < a + thick.left || x > b - thick.right) free[y * w + x] = 0; }
  for (let x = 0; x < w; x++) { let a = 0, b = h - 1; while (a < h && !board(x, a)) a++; while (b > a && !board(x, b)) b--; for (let y = 0; y < h; y++) if (y < a + thick.top || y > b - thick.bottom) free[y * w + x] = 0; }

  // The largest box in it: each row in turn is the lowest one, `tall` says how far up a column is free from there.
  const tall = new Int32Array(w); let room = { left: 0, top: 0, right: -1, bottom: -1 }, most = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) tall[x] = free[y * w + x] ? tall[x]! + 1 : 0;
    const open: { x: number; tall: number }[] = [];
    for (let x = 0; x <= w; x++) {
      const now = x < w ? tall[x]! : 0; let from = x;
      while (open.length && open[open.length - 1]!.tall >= now) { const one = open.pop()!; from = one.x; if (one.tall * (x - from) > most) { most = one.tall * (x - from); room = { left: from, top: y - one.tall + 1, right: x - 1, bottom: y }; } }
      open.push({ x: from, tall: now });
    }
  }
  // Letters leave a little room above and below them, so only the middle of the height has to keep off round corners.
  const slack = Math.round((room.bottom - room.top) * 0.14), clear = (x: number): boolean => { for (let y = room.top + slack; y <= room.bottom - slack; y++) if (!free[y * w + x]) return false; return true; };
  while (room.left > 0 && clear(room.left - 1)) room.left--;
  while (room.right < w - 1 && clear(room.right + 1)) room.right++;
  // Too little, or something is painted there: an icon, or a picture that is no plate at all.
  if ((room.right - room.left + 1) * (room.bottom - room.top + 1) < wide * high * 0.24) return null;
  const middle = [0, 1, 2].map(c => { const all: number[] = []; for (let y = room.top; y <= room.bottom; y++) for (let x = room.left; x <= room.right; x++) all.push(cells[(y * w + x) * 4 + c]!); return median(all); });
  let painted = 0, all = 0;
  for (let y = room.top; y <= room.bottom; y++) for (let x = room.left; x <= room.right; x++) { all++; if ([0, 1, 2].some(c => Math.abs(cells[(y * w + x) * 4 + c]! - middle[c]!) > 64)) painted++; }
  if (painted > all * 0.12) return null;

  // What can grow looks the same all along: from the middle outwards until a column or a row looks different.
  // A thin curl in a corner changes few cells of a column, but those a lot, so they are counted as well.
  const other = (at: number, upright: boolean): { all: number; much: number } => {
    let sum = 0, much = 0; const from = upright ? top : left, to = upright ? bottom : right;
    for (let i = from; i <= to; i++) { const by = upright ? off(i * w + at, i * w + cx) : off(at * w + i, cy * w + i); sum += Math.min(80, by); if (by > STEP * 2) much++; }
    return { all: sum / (to - from + 1), much };
  };
  const grows = (upright: boolean): [number, number] => {
    const mid = upright ? cx : cy, span = Math.floor((upright ? wide : high) * 0.1), first = upright ? left : top, last = upright ? right : bottom;
    let all = 0, much = 0; for (let i = -span; i <= span; i++) { const one = other(mid + i, upright); all = Math.max(all, one.all); much = Math.max(much, one.much); }
    const same = (at: number): boolean => { const one = other(at, upright); return one.all <= all * 1.5 + 5 && one.much <= much + 1; };
    let a = mid, b = mid; while (a > first && same(a - 1)) a--; while (b < last && same(b + 1)) b++;
    return [a, b];
  };
  const across = grows(true), down = grows(false);
  const sides = (l: number, t: number, r: number, b: number): PlateSides => ({ left: Math.ceil(l * width / w), top: Math.ceil(t * height / h), right: Math.ceil((w - 1 - r) * width / w), bottom: Math.ceil((h - 1 - b) * height / h) });
  return { room: sides(room.left, room.top, room.right, room.bottom), corners: sides(across[0], down[0], across[1], down[1]) };
}
