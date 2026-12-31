/**
 * Says what `game-look-text.ts` has to know at the moment a picture of a Phaser game is taken: which words stand where,
 * and what lies under and over them.
 *
 * It names only places. Whether a player can read the words is decided on the picture itself, the same for every engine.
 * The daemon's `playtest-godot-look.ts` says the same for Godot: change both together. Everything is in window pixels.
 */
import { GAME_LOOK_LIMITS } from './game-look.js';
import { GAME_LOOK_TEXTS } from './game-look-text-page.js';

/** Evaluated in the page after `GAME_WATCHER`, whose list of what is drawn it reads. */
export const GAME_LOOKER = `(() => {
  if (window.__pixoLook || !window.__pixoWatch) return;
  const small = new Map(); let news = [];
  const whole = value => Math.round(value * 10) / 10, upright = thing => Math.abs(thing.at[1]) + Math.abs(thing.at[2]) < 0.5;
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
  /** Sends a small copy of a picture once. */
  const copyOf = (thing) => {
    const { frame } = thing.it; if (small.has(frame)) return small.get(frame);
    let id = 0;
    try {
      const by = Math.min(1, ${GAME_LOOK_LIMITS.copy} / Math.max(frame.cutWidth, frame.cutHeight)), canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(frame.cutWidth * by)); canvas.height = Math.max(1, Math.round(frame.cutHeight * by));
      const pen = canvas.getContext('2d'); pen.imageSmoothingQuality = 'high'; pen.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, canvas.width, canvas.height);
      id = small.size + 1; news.push([id, canvas.toDataURL('image/png').split(',')[1]]);
    } catch { /* A picture that cannot be read says nothing. */ }
    small.set(frame, id); return id;
  };
${GAME_LOOK_TEXTS}
  Object.defineProperty(window, '__pixoLook', { configurable: true, value: { see(ms) {
    const { order, boxOf, covers } = window.__pixoWatch.drawn(ms);
    const above = (i, x, y) => { for (let j = i + 1; j < order.length; j++) if (order[j].alpha >= 0.9 && there(order[j], x, y, covers, boxOf)) return true; return false; };
    // Words name the copies of their plates, so they come first.
    const said = texts(order, boxOf, covers, above, ms);
    return JSON.stringify({ copies: news.splice(0), ...said });
  } } });
})()`;
