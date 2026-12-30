/**
 * Says where a line could be seen that should not be there, at the moment a picture of a Phaser game is taken.
 *
 * It names only places: where a painting that repeats starts again, and where a cut-out picture has one straight side.
 * Whether a player sees a line there is decided on the picture itself, in `game-look.ts`, the same for every engine.
 * The daemon's `playtest-godot-look.ts` says the same for Godot: change both together. Everything is in window pixels.
 */
import { GAME_LOOK_PAGE as P } from './game-look.js';
import { GAME_LOOK_TEXTS } from './game-look-text-page.js';

/** Evaluated in the page after `GAME_WATCHER`, whose list of what is drawn it reads. */
export const GAME_LOOKER = `(() => {
  if (window.__pixoLook || !window.__pixoWatch) return;
  const N = ${P.mask}, small = new Map(); let news = [];
  const whole = value => Math.round(value * 10) / 10, upright = thing => Math.abs(thing.at[1]) + Math.abs(thing.at[2]) < 0.5;
  const cell = (mask, x, y) => Boolean(parseInt(mask[(y * N + x) >> 2], 16) & (8 >> (x & 3)));
  /** Whether something is painted there, strong enough to be taken for a thing of its own. A tiled picture fills its place. */
  const there = (thing, x, y, covers, boxOf) => {
    if (thing.alpha < 0.5) return false;
    const { it, one } = thing, box = boxOf(thing), inside = x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
    if (it.type === 'TileSprite') return inside;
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
${GAME_LOOK_TEXTS}
  Object.defineProperty(window, '__pixoLook', { configurable: true, value: { see(ms, pictured) {
    const { order, boxOf, covers, plain } = window.__pixoWatch.drawn(ms), lines = [], W = innerWidth, H = innerHeight;
    const above = (i, x, y) => { for (let j = i + 1; j < order.length; j++) if (order[j].alpha >= 0.9 && there(order[j], x, y, covers, boxOf)) return true; return false; };
    const seam = (i, name, axis, at, from, to, tile) => {
      const end = axis === 'x' ? H : W; if (lines.length >= ${P.lines} || at < ${P.border} || at > (axis === 'x' ? W : H) - ${P.border}) return;
      lines.push({ kind: 'repeat', name, axis, at: whole(at), tile: whole(tile), open: open(Math.max(0, from), Math.min(end, to), other => !(axis === 'x' ? above(i, at, other) : above(i, other, at))) });
    };
    const rows = new Map();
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
      if (it.type !== 'Image' && it.type !== 'Sprite' || !one.mask || one.flags || it.mask) return;
      // Several pictures of one family in a row, or in a column.
      for (const [axis, low, high1, side1, side2, big] of [['x', box[0], box[2], box[1], box[3], wide >= W * ${P.tile} && high >= H * 0.35], ['y', box[1], box[3], box[0], box[2], high >= H * ${P.tile} && wide >= W * 0.35]]) if (big) {
        const key = [axis, thing.layer.id, one.kind, Math.round(side1 / 6), Math.round(side2 / 6)].join('|'); (rows.get(key) || rows.set(key, []).get(key)).push({ i, axis, low, high: high1, side1, side2, name: one.name });
      }
      // One side of its painted part is straight and the other is not: it may have been cut off there.
      if (it.isCropped || high < H * 0.15 || wide < W * 0.04 || wide > W * 1.5) return;
      const columns = Array.from({ length: N }, (_, x) => { let sum = 0; for (let y = 0; y < N; y++) sum += cell(one.mask, x, y) ? 1 : 0; return sum; }), first = columns.findIndex(sum => sum > 1), last = columns.findLastIndex(sum => sum > 1); if (last - first < 3) return;
      const rowsPainted = Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => x).some(x => cell(one.mask, x, y))).filter(Boolean).length, left = columns[first] / rowsPainted, right = columns[last] / rowsPainted;
      if (Math.max(left, right) < 0.5 || Math.min(left, right) > 0.5 || lines.length >= ${P.lines}) return;
      const [a, , , d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, place = [e * kx + ox, (e + a) * kx + ox, f * ky + oy, (f + d) * ky + oy], column = left > right ? first : last, into = left > right ? 1 : -1;
      const x = place[0] + (place[1] - place[0]) * (column + 0.5) / N, inner = (place[1] - place[0]) / N * into; if (x < ${P.border} || x > W - ${P.border}) return;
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
      row.slice(1).forEach((one, k) => { const before = row[k], gap = one.low - before.high; if (gap > -4 && gap < 3) seam(Math.max(one.i, before.i), one.name, one.axis, (one.low + before.high) / 2, Math.max(one.side1, before.side1), Math.min(one.side2, before.side2), one.high - one.low); });
    }
    // Words name copies too, so they come first.
    const said = pictured ? texts(order, boxOf, covers, above, ms) : {};
    return JSON.stringify({ lines: lines.filter(line => line.open.length), copies: news.splice(0), ...said });
  } } });
})()`;
