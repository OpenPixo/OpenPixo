import Phaser from 'phaser';

/**
 * Painted panels and buttons for Phaser, and words that stay inside their frame. The picture is measured: how far its corners reach
 * and where its free middle begins, so there are no numbers to guess.
 *
 *   const panel = plate(this, 640, 360, 'panel', 520, 300);          // its corners keep their size, the plain middle grows (WebGL)
 *   const button = this.add.image(640, 640, 'button');               // or a picture as it was painted
 *   const label = words(this, button, 'Start', { fontFamily, fontSize: 32, color: '#fff' });
 *   label.setText('Start the next night');                           // too long: the letters get smaller, the button stays
 */
type Plate = Phaser.GameObjects.Image | Phaser.GameObjects.NineSlice;

/** A painted panel of any size. `shown` is how big its border is drawn: 0.5 suits a picture painted at twice the size. */
export function plate(scene: Phaser.Scene, x: number, y: number, key: string, width: number, height: number, shown = 1): Phaser.GameObjects.NineSlice {
  const texture = scene.textures.get(key), { corners } = measured(texture.get());
  return scene.add.nineslice(x, y, key, undefined, width / shown, height / shown, corners.left, corners.right, corners.top, corners.bottom).setScale(shown);
}

/**
 * Words in the free middle of a plate. `fontSize` is the size of their letters when there is room enough, `least` the smallest a player
 * can read: a text that needs smaller ones has to be shorter, and the console says so. Words and plate move together in one Container.
 */
export function words(scene: Phaser.Scene, on: Plate, says: string, style: Phaser.Types.GameObjects.Text.TextStyle = {}, least = 16): Phaser.GameObjects.Text {
  const largest = Math.round(parseFloat(String(style.fontSize ?? 28))), text = scene.add.text(0, 0, says, { align: 'center', ...style, fontSize: largest }).setOrigin(0.5).setDepth(on.depth);
  on.parentContainer?.add(text);
  const set = text.setText, fit = (): void => {
    const { room } = measured(on.frame), wide = on.displayWidth - (room.left + room.right) * on.scaleX, high = on.displayHeight - (room.top + room.bottom) * on.scaleY;
    // A line is a third higher than its letters, and that rim may lie on the frame.
    const fits = (width: number | null, smallest: number): boolean => {
      text.setWordWrapWidth(width, true);
      for (let size = largest; size >= Math.min(smallest, largest); size--) { text.setFontSize(size); if (text.width <= wide && text.height - size * 0.35 <= high) return true; }
      return false;
    };
    // In one line as long as the letters stay two thirds as large, then in as many as there is room for.
    if (!fits(null, Math.max(least, (largest * 2) / 3)) && !fits(wide, least)) console.warn(`"${text.text}" does not fit its plate with letters of ${least} px. Make it shorter or the plate larger.`);
    text.setPosition(on.x + (0.5 - on.originX) * on.displayWidth + ((room.left - room.right) / 2) * on.scaleX, on.y + (0.5 - on.originY) * on.displayHeight + ((room.top - room.bottom) / 2) * on.scaleY);
  };
  text.setText = value => { const before = text.text; set.call(text, value); if (text.text !== before) fit(); return text; };
  fit();
  return text;
}

const known = new WeakMap<Phaser.Textures.Frame, PaintedPlate>();
function measured(frame: Phaser.Textures.Frame): PaintedPlate {
  let plate = known.get(frame);
  if (!plate) {
    const { cutX, cutY, cutWidth: width, cutHeight: height } = frame, canvas = document.createElement('canvas'), pen = canvas.getContext('2d', { willReadFrequently: true })!;
    canvas.width = width; canvas.height = height; pen.drawImage(frame.source.image as HTMLImageElement, cutX, cutY, width, height, 0, 0, width, height);
    const third = Math.floor(Math.min(width, height) / 3), found = measurePaintedPlate({ width, height, data: pen.getImageData(0, 0, width, height).data });
    if (!found) console.warn(`${frame.texture.key} has no free middle to put words in.`);
    known.set(frame, plate = found ?? { room: { left: 0, top: 0, right: 0, bottom: 0 }, corners: { left: third, top: third, right: third, bottom: third } });
  }
  return plate;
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
  const wide = right - left + 1, high = bottom - top + 1;
  if (wide < 12 || high < 8) return null;
  const cx = (left + right) >> 1, cy = (top + bottom) >> 1;
  const off = (a: number, b: number): number => { let most = 0; for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(cells[a * 4 + c]! - cells[b * 4 + c]!)); return most; };

  // How thick the frame is on one side: many rays go from the middle outwards until the colour changes. A gap between two planks is
  // passed, because behind it comes the same wood again. Each ray counts from where the plate ends for it, so a side may be round.
  const frame = (upright: boolean, by: 1 | -1): number => {
    const mid = upright ? cx : cy, span = Math.floor((upright ? wide : high) * 0.22), length = upright ? high : wide, found: number[] = [];
    for (let i = mid - span; i <= mid + span; i++) {
      const cell = (at: number): number => (upright ? at * w + i : i * w + at), inside = (at: number): boolean => at >= 0 && at < (upright ? h : w) && cells[cell(at) * 4 + 3]! >= 128;
      let at = upright ? cy : cx, end = upright ? (by > 0 ? h - 1 : 0) : by > 0 ? w - 1 : 0;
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
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) far[y * w + x] = there(x, y) ? Math.min(near(x - 1, y) + 1, near(x, y - 1) + 1, near(x - 1, y - 1) + Math.SQRT2, near(x + 1, y - 1) + Math.SQRT2) : 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) if (there(x, y)) far[y * w + x] = Math.min(far[y * w + x]!, near(x + 1, y) + 1, near(x, y + 1) + 1, near(x + 1, y + 1) + Math.SQRT2, near(x - 1, y + 1) + Math.SQRT2);
  for (let y = 0; y < h; y++) { let a = 0, b = w - 1; while (a < w && !there(a, y)) a++; while (b > a && !there(b, y)) b--; for (let x = 0; x < w; x++) if (far[y * w + x]! <= thin || x < a + thick.left || x > b - thick.right) free[y * w + x] = 0; }
  for (let x = 0; x < w; x++) { let a = 0, b = h - 1; while (a < h && !there(x, a)) a++; while (b > a && !there(x, b)) b--; for (let y = 0; y < h; y++) if (y < a + thick.top || y > b - thick.bottom) free[y * w + x] = 0; }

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
  const other = (at: number, upright: boolean): number => {
    let sum = 0; const from = upright ? top : left, to = upright ? bottom : right;
    for (let i = from; i <= to; i++) sum += Math.min(80, upright ? off(i * w + at, i * w + cx) : off(at * w + i, cy * w + i));
    return sum / (to - from + 1);
  };
  const grows = (upright: boolean): [number, number] => {
    const mid = upright ? cx : cy, span = Math.floor((upright ? wide : high) * 0.1), first = upright ? left : top, last = upright ? right : bottom;
    let usual = 0; for (let i = -span; i <= span; i++) usual = Math.max(usual, other(mid + i, upright));
    let a = mid, b = mid; while (a > first && other(a - 1, upright) <= usual * 1.5 + 5) a--; while (b < last && other(b + 1, upright) <= usual * 1.5 + 5) b++;
    return [a, b];
  };
  const across = grows(true), down = grows(false);
  const sides = (l: number, t: number, r: number, b: number): PlateSides => ({ left: Math.ceil(l * width / w), top: Math.ceil(t * height / h), right: Math.ceil((w - 1 - r) * width / w), bottom: Math.ceil((h - 1 - b) * height / h) });
  return { room: sides(room.left, room.top, room.right, room.bottom), corners: sides(across[0], down[0], across[1], down[1]) };
}
