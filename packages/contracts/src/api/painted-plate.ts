/**
 * Finds the free middle of a painted plate: a button, a card, a HUD pill, a scroll. Words that stay in it touch no frame.
 *
 * In the test rounds of 2026-12 agents guessed how thick a painted frame is ("10 px at the side, 6 at the top"), and words lay on
 * the frame of their plate: the last number of a resource strip on its end cap, a button's word over its golden rim. The picture
 * itself knows. The starters' helpers (`ui/painted_frame.gd`, `src/painted-plate.ts`) measure the same way when the game runs, and
 * a playtest uses this one to say which words are too large. Change all three together: `painted-plate.test.ts` compares them.
 */

/** Pixels from the left, top, right and bottom side of the picture. */
export interface PlateSides { left: number; top: number; right: number; bottom: number }
export interface PaintedPlate {
  /** What to keep free for the frame. */
  room: PlateSides;
  /** How far curls, nails or leaves in the corners reach into the room, across and down. 0 without any. Words beside or between them are fine. */
  curls: { x: number; y: number };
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

  // What is painted in the corners of the room, further in than the frame is thick: the room reaches a little into a round corner, and
  // the rim there is no curl. A plank or a gap goes on to the middle of its row or column, a curl does not.
  const short = Math.floor(Math.min(wide, high) * 0.4), strange = (x: number, y: number): boolean => off(y * w + x, y * w + cx) > STEP * 2 && off(y * w + x, cy * w + x) > STEP * 2 && off(y * w + x, cy * w + cx) > STEP * 2;
  const corner = (across: 1 | -1, down: 1 | -1): Uint8Array => {
    const found = new Uint8Array(short * short), rim = Math.max(across > 0 ? thick.left : thick.right, down > 0 ? thick.top : thick.bottom) + 1.5;
    for (let v = 0; v < short; v++) for (let u = 0; u < short; u++) { const x = across > 0 ? room.left + u : room.right - u, y = down > 0 ? room.top + v : room.bottom - v; if (far[y * w + x]! > rim && strange(x, y)) found[v * short + u] = 1; }
    return found;
  };
  // Curls are painted alike in two corners, the one as a mirror of the other. Grain, knots in the wood and the things of a painting are not.
  const alike = (one: Uint8Array, other: Uint8Array): boolean => {
    let all = 0, same = 0;
    one.forEach((on, i) => { if (!on) return; all++; const u = i % short, v = (i - u) / short; for (let b = Math.max(0, v - 2); b <= Math.min(short - 1, v + 2); b++) for (let a = Math.max(0, u - 2); a <= Math.min(short - 1, u + 2); a++) if (other[b * short + a]) { same++; return; } });
    return all > 3 && same >= all * 0.6;
  };
  const drawn = [corner(1, 1), corner(-1, 1), corner(1, -1), corner(-1, -1)] as const; let curls = { x: 0, y: 0 };
  for (const [a, b] of [[0, 1], [2, 3], [0, 2], [1, 3]] as const) if (alike(drawn[a], drawn[b]) && alike(drawn[b], drawn[a])) for (const one of [drawn[a], drawn[b]]) one.forEach((on, i) => { if (on) curls = { x: Math.max(curls.x, i % short + 1), y: Math.max(curls.y, Math.floor(i / short) + 1) }; });
  if (Math.min(curls.x, curls.y) < 3 || Math.max(curls.x, curls.y) > short - 1) curls = { x: 0, y: 0 };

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
  return { room: sides(room.left, room.top, room.right, room.bottom), curls: { x: Math.ceil(curls.x * width / w), y: Math.ceil(curls.y * height / h) }, corners: sides(across[0], down[0], across[1], down[1]) };
}
