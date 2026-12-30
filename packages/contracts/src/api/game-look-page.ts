/**
 * Says where a line could be seen that should not be there, at the moment a picture of a Phaser game is taken.
 *
 * It names only places: where a painting that repeats starts again, where a cut-out picture has one straight side, where
 * a picture that the browser repeats has faded out, and where a figure is painted only down to a straight line.
 * Whether a player sees a line there is decided on the picture itself, in `game-look.ts`, the same for every engine.
 * The daemon's `playtest-godot-look.ts` says the same for Godot: change both together. Everything is in window pixels.
 */
import { GAME_LOOK_PAGE as P } from './game-look.js';
import { GAME_LOOK_TEXTS } from './game-look-text-page.js';

/** Evaluated in the page after `GAME_WATCHER`, whose list of what is drawn it reads. */
export const GAME_LOOKER = `(() => {
  if (window.__pixoLook || !window.__pixoWatch) return;
  const N = ${P.mask}, small = new Map(), feet = new Map(); let news = [];
  const whole = value => Math.round(value * 10) / 10, upright = thing => Math.abs(thing.at[1]) + Math.abs(thing.at[2]) < 0.5;
  const cell = (mask, x, y) => Boolean(parseInt(mask[(y * N + x) >> 2], 16) & (8 >> (x & 3)));
  /** Where the part of a picture lies that is drawn: a crop leaves the rest out. Null when that cannot be said. */
  const shown = (thing, boxOf) => {
    const { it } = thing, box = boxOf(thing); if (!it.isCropped) return box;
    const crop = it._crop, frame = it.frame; if (!crop || !frame || !frame.realWidth || frame.trimmed || it.flipX || it.flipY) return null;
    const x = share => box[0] + (box[2] - box[0]) * share / frame.realWidth, y = share => box[1] + (box[3] - box[1]) * share / frame.realHeight; return [x(crop.x), y(crop.y), x(crop.x + crop.width), y(crop.y + crop.height)];
  };
  /** Whether something is painted there, strong enough to be taken for a thing of its own. A tiled picture fills its place. */
  const there = (thing, x, y, covers, boxOf) => {
    if (thing.alpha < 0.5) return false;
    const { it, one } = thing, box = it.isCropped ? shown(thing, boxOf) || boxOf(thing) : boxOf(thing), inside = x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
    if (it.type === 'TileSprite') return inside;
    if (!inside) return false;
    if (it.type === 'Rectangle') return inside && it.isFilled && it.fillAlpha * thing.alpha >= 0.5;
    return one.mask && !(one.flags & 1) ? covers(thing, x, y) : false;
  };
  // Pieces of a line that nothing hides, from one end of it to the other.
  const open = (from, to, free) => {
    const found = [], step = ${P.step}; let start = null;
    for (let at = from + step / 2; ; at += step) { const ok = at < to && free(at); if (ok && start === null) start = at - step / 2; if (!ok && start !== null) { found.push([whole(start), whole(Math.min(to, at - step / 2))]); start = null; } if (at >= to) return found; }
  };
  /** Sends a small copy of a picture once, for the shape of its sides. */
  const copyOf = (thing) => {
    const { frame } = thing.it; if (small.has(frame)) return small.get(frame);
    let id = 0;
    try {
      const by = Math.min(1, ${P.copy} / Math.max(frame.cutWidth, frame.cutHeight)), canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(frame.cutWidth * by)); canvas.height = Math.max(1, Math.round(frame.cutHeight * by));
      const pen = canvas.getContext('2d'); pen.imageSmoothingQuality = 'high'; pen.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, canvas.width, canvas.height);
      id = small.size + 1; news.push([id, canvas.toDataURL('image/png').split(',')[1]]);
    } catch { /* A picture that cannot be read has no known sides. */ }
    small.set(frame, id); return id;
  };
  /** The lowest painted row of a picture that is wide there and not at its top, else -1. */
  const lowest = (mask) => {
    if (feet.has(mask)) return feet.get(mask);
    const across = new Set(), sums = Array.from({ length: N }, (_, y) => { let sum = 0; for (let x = 0; x < N; x++) if (cell(mask, x, y)) { sum++; across.add(x); } return sum; }), top = sums.findIndex(sum => sum > 1), low = sums.findLastIndex(sum => sum > 1), found = low - top < 3 || sums[low] < across.size / 2 || sums[top] > across.size / 2 ? -1 : low;
    feet.set(mask, found); return found;
  };
${GAME_LOOK_TEXTS}
  Object.defineProperty(window, '__pixoLook', { configurable: true, value: { see(ms, pictured) {
    const { order, boxOf, covers, plain } = window.__pixoWatch.drawn(ms), lines = [], W = innerWidth, H = innerHeight;
    const above = (i, x, y) => { for (let j = i + 1; j < order.length; j++) if (order[j].alpha >= 0.9 && there(order[j], x, y, covers, boxOf)) return true; return false; };
    const seam = (i, name, axis, at, from, to, tile, beside) => {
      const end = axis === 'x' ? H : W; if (lines.length >= ${P.lines} || at < ${P.border} || at > (axis === 'x' ? W : H) - ${P.border}) return;
      lines.push({ kind: 'repeat', name, ...(beside && beside !== name ? { beside } : {}), axis, at: whole(at), tile: whole(tile), open: open(Math.max(0, from), Math.min(end, to), other => !(axis === 'x' ? above(i, at, other) : above(i, other, at))) });
    };
    const rows = new Map();
    // WebGL repeats a picture when both its sides are powers of two. Where it fades out at one side, a thin line of the other one shows.
    const wrapped = (thing, i, box) => {
      const { it, one } = thing, frame = it.frame, source = frame && frame.source; if (thing.alpha < 0.5 || it.isCropped || !source || !source.isPowerOf2 || source.scaleMode === 1 || !source.glTexture || frame.cutWidth !== source.width || frame.cutHeight !== source.height) return;
      if (source.glTexture.wrapS !== undefined && source.glTexture.wrapS !== 10497) return;
      const [a, , , d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, place = [e * kx + ox, (e + a) * kx + ox, f * ky + oy, (f + d) * ky + oy], painted = (side, last) => { let sum = 0; for (let k = 0; k < N; k++) sum += cell(one.mask, side < 2 ? last ? N - 1 : 0 : k, side < 2 ? k : last ? N - 1 : 0) ? 1 : 0; return sum; };
      ['left', 'right', 'top', 'bottom'].forEach((side, k) => {
        const upright = k < 2, at = place[k], [from, to] = upright ? [box[1], box[3]] : [box[0], box[2]], end = upright ? H : W; if (to - from < end * 0.15 || at < ${P.border} || at > (upright ? W : H) - ${P.border} || lines.length >= ${P.lines}) return;
        if (painted(k, k % 2) || painted(k, 1 - k % 2) < N / 4) return;
        const copy = copyOf(thing); if (copy) lines.push({ kind: 'wrap', name: one.name, axis: upright ? 'x' : 'y', at: whole(at), tile: whole(upright ? box[2] - box[0] : box[3] - box[1]), copy, side, place: place.map(whole), size: [frame.cutWidth, frame.cutHeight], open: open(Math.max(0, from), Math.min(end, to), other => !(upright ? above(i, at, other) : above(i, other, at))) });
      });
    };
    // Its lowest painted row is wide and its topmost one is not. Small ones count too: a bust in a ring is 48 px high.
    const foot = (thing, i, box) => {
      const { it, one } = thing, wide = box[2] - box[0]; if (it.isCropped || box[3] - box[1] < H * 0.06 || wide < W * 0.035 || wide > W * 1.5 || lines.length >= ${P.lines}) return;
      const low = lowest(one.mask); if (low < 0) return;
      const [a, , , d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, place = [e * kx + ox, (e + a) * kx + ox, f * ky + oy, (f + d) * ky + oy], row = (place[3] - place[2]) / N, y = place[2] + row * (low + 0.5), inner = Math.max(row, 4); if (row <= 0 || y < ${P.end} || y > H - ${P.end}) return;
      const free = x => {
        const u = Math.floor((x - place[0]) / (place[1] - place[0]) * N); if (u < 0 || u >= N || !cell(one.mask, u, low)) return false;
        if (above(i, x, y - inner) || above(i, x, y + inner)) return false;
        for (let j = i - 1; j >= 0; j--) if (there(order[j], x, y - inner * 1.5, covers, boxOf)) return there(order[j], x, y + inner * 1.5, covers, boxOf);
        return true;
      };
      const pieces = open(Math.max(0, box[0]), Math.min(W, box[2]), free), copy = pieces.length && copyOf(thing); if (copy) lines.push({ kind: 'cut', name: one.name, axis: 'y', at: whole(y), tile: whole(box[3] - box[1]), copy, side: 'bottom', place: place.map(whole), open: pieces });
    };
    order.forEach((thing, i) => {
      const { it, one } = thing; if (thing.alpha < 0.15 || !upright(thing)) return;
      const box = boxOf(thing), wide = box[2] - box[0], high = box[3] - box[1];
      if (it.type === 'TileSprite') {
        const from = it.displayFrame, name = from && plain(it.displayTexture.key); if (!from) return;
        for (const [axis, low, size, length, by, moved, scale, across, room] of [['x', box[0], wide, from.width, it.width, it.tilePositionX, it.tileScaleX, W, high / H], ['y', box[1], high, from.height, it.height, it.tilePositionY, it.tileScaleY, H, wide / W]]) {
          const unit = size / by, tile = Math.abs(length * scale * unit); if (tile < across * ${P.tile} || size < across * 0.6 || room < 0.25) continue;
          const first = low - moved * scale * unit;
          for (let k = Math.ceil((Math.max(0, low) - first) / tile); first + k * tile < Math.min(across, low + size); k++) if (first + k * tile > low + 1) seam(i, name, axis, first + k * tile, axis === 'x' ? box[1] : box[0], axis === 'x' ? box[3] : box[2], tile);
        }
        return;
      }
      if (it.type !== 'Image' && it.type !== 'Sprite' || !one.mask || it.mask) return;
      wrapped(thing, i, box);
      if (one.flags) return;
      // Several pictures of one family in a row, or in a column.
      const part = shown(thing, boxOf); if (part) for (const [axis, low, high1, side1, side2, W1, H1] of [['x', part[0], part[2], part[1], part[3], W, H], ['y', part[1], part[3], part[0], part[2], H, W]]) if (high1 - low >= W1 * ${P.tile} && side2 - side1 >= H1 * 0.35) {
        const key = [axis, thing.layer.id, one.kind, Math.round(side1 / 6), Math.round(side2 / 6)].join('|'); (rows.get(key) || rows.set(key, []).get(key)).push({ i, axis, low, high: high1, side1, side2, name: one.name });
      }
      foot(thing, i, box);
      // One side of its painted part is straight and the other is not: it may have been cut off there.
      if (it.isCropped || high < H * 0.15 || wide < W * 0.04 || wide > W * 1.5) return;
      const columns = Array.from({ length: N }, (_, x) => { let sum = 0; for (let y = 0; y < N; y++) sum += cell(one.mask, x, y) ? 1 : 0; return sum; }), first = columns.findIndex(sum => sum > 1), last = columns.findLastIndex(sum => sum > 1); if (last - first < 3) return;
      const rowsPainted = Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => x).some(x => cell(one.mask, x, y))).filter(Boolean).length, left = columns[first] / rowsPainted, right = columns[last] / rowsPainted;
      if (Math.max(left, right) < 0.5 || Math.min(left, right) > 0.5 || lines.length >= ${P.lines}) return;
      const [a, , , d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, place = [e * kx + ox, (e + a) * kx + ox, f * ky + oy, (f + d) * ky + oy], column = left > right ? first : last, into = left > right ? 1 : -1;
      const x = place[0] + (place[1] - place[0]) * (column + 0.5) / N, inner = (place[1] - place[0]) / N * into; if (x < ${P.end} || x > W - ${P.end}) return;
      // Beyond the line there has to be what also lies behind the picture. Something that only begins there covers the cut or belongs to it.
      const free = y => {
        const v = Math.floor((y - place[2]) / (place[3] - place[2]) * N); if (v < 0 || v >= N || !cell(one.mask, column, v)) return false;
        if (above(i, x + inner, y) || above(i, x - inner, y)) return false;
        for (let j = i - 1; j >= 0; j--) if (there(order[j], x - inner * 1.5, y, covers, boxOf)) return there(order[j], x + inner * 1.5, y, covers, boxOf);
        return true;
      };
      const copy = copyOf(thing); if (copy) lines.push({ kind: 'cut', name: one.name, axis: 'x', at: whole(x), tile: whole(wide), copy, side: left > right ? 'left' : 'right', place: place.map(whole), open: open(Math.max(0, Math.min(place[2], place[3])), Math.min(H, Math.max(place[2], place[3])), free) });
    });
    for (const row of rows.values()) {
      row.sort((a, b) => a.low - b.low); const across = row[0].axis === 'x' ? W : H;
      // Only what goes on from one end of the window to the other is a background. Three cards side by side are not.
      if (row.length < 2 || row[0].low > across * 0.03 || row.at(-1).high < across * 0.97) continue;
      row.slice(1).forEach((one, k) => {
        const before = row[k], gap = one.low - before.high, from = Math.max(one.side1, before.side1), to = Math.min(one.side2, before.side2);
        // Where one lies over the other a little, the line is at the end of the upper one. Cards lie over each other too, so that counts only for what fills the window.
        const over = gap <= -4 && gap > -0.2 * (one.high - one.low) && from <= 4 && to >= (one.axis === 'x' ? H : W) - 4;
        if (gap > -4 && gap < 3 || over) seam(Math.max(one.i, before.i), one.name, one.axis, !over ? (one.low + before.high) / 2 : one.i > before.i ? one.low : before.high, from, to, one.high - one.low, before.name);
      });
    }
    // Words name copies too, so they come first.
    const said = pictured ? texts(order, boxOf, covers, above, ms) : {};
    return JSON.stringify({ lines: lines.filter(line => line.open.length), copies: news.splice(0), ...said });
  } } });
})()`;
