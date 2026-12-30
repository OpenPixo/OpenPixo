import { GAME_HIDDEN } from './game-hidden.js';

/**
 * Tells how much of the hero of a Phaser game lies behind something else at one moment, and behind what.
 *
 * It only measures: which painted places of the figure have something painted in front of them, going by the list of
 * what is drawn that `GAME_WATCHER` keeps. Whether a player had lost the hero is worked out in `game-hidden.ts`, the same
 * for every engine. The daemon's `playtest-godot-hidden.ts` measures the same for Godot: change both together.
 */
export const GAME_HIDDEN_PAGE = {
  /** Cells along the longer side of the figure, and pixels of the window to a cell of what is in front of it. */
  figure: 16, cell: 4, most: 128,
} as const;

/** Evaluated in the page after `GAME_WATCHER`. */
export const GAME_HIDER = `(() => {
  if (window.__pixoHidden || !window.__pixoWatch) return;
  const grids = new Map(), near = new Map(), rooms = new WeakMap(), tracks = new WeakMap(); let was = null, first = true, asked = -1000, movedAt = -1e9, before = '';
  const WAYS = { D: [1, 0], A: [-1, 0], S: [0, 1], W: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
  /** How strongly a picture is painted, cell by cell. Null when it cannot be read. */
  const grid = (frame, wide, high) => {
    const key = frame.source.image, all = grids.get(key) || grids.set(key, new Map()).get(key), name = [frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, wide, high].join();
    if (all.has(name)) return all.get(name);
    let found = null;
    try {
      const canvas = document.createElement('canvas'); canvas.width = wide; canvas.height = high;
      const pen = canvas.getContext('2d', { willReadFrequently: true }); pen.imageSmoothingQuality = 'high'; pen.drawImage(key, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, wide, high);
      const { data } = pen.getImageData(0, 0, wide, high), cells = new Float32Array(wide * high); for (let i = 0; i < cells.length; i++) cells[i] = data[i * 4 + 3] / 255;
      found = { wide, high, cells };
    } catch { /* Then nothing is said about it. */ }
    all.set(name, found); return found;
  };
  const picture = thing => (thing.it.type === 'Image' || thing.it.type === 'Sprite' || thing.it.type === 'NineSlice') && thing.it.frame && thing.one.mask && !(thing.one.flags & 1);
  const masked = it => { for (let up = it; up; up = up.parentContainer) if (up.mask) return true; return false; };
  // Drawn by a rule of its own, it may well leave the hero out, so nobody can tell from here.
  const plain = it => !masked(it) && !it.isCropped && (it.blendMode ?? 0) <= 0 && (!it.pipeline || !it.defaultPipeline || it.pipeline === it.defaultPipeline);
  const mine = (it, own) => { for (let up = it; up; up = up.parentContainer) if (own.has(up)) return true; return false; };
  const meet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  /** How strongly a thing is painted at a place of the window. */
  const at = (thing, x, y) => {
    const { it } = thing, [a, b, c, d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, wx = (x - ox) / kx - e, wy = (y - oy) / ky - f, area = a * d - b * c; if (!area) return 0;
    const u = (wx * d - wy * c) / area, v = (a * wy - b * wx) / area; if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0;
    if (it.type === 'Rectangle') return it.fillAlpha * thing.alpha;
    const side = value => Math.max(4, Math.min(${GAME_HIDDEN_PAGE.most}, 2 ** Math.ceil(Math.log2(value / ${GAME_HIDDEN_PAGE.cell}))));
    const cells = thing.cells && thing.cells.frame === it.frame ? thing.cells : thing.cells = { frame: it.frame, grid: grid(it.frame, side(Math.hypot(a * kx, b * ky)), side(Math.hypot(c * kx, d * ky))) }, from = cells.grid;
    return from ? from.cells[Math.floor(v * from.high) * from.wide + Math.floor(u * from.wide)] * thing.alpha : 0;
  };
  Object.defineProperty(window, '__pixoHidden', { configurable: true, value: {
    /** Of the figure made of these game objects: the hidden part from 0 to 1, what hides most of it, and its box. Null when nobody can tell. */
    see(ms, own) {
      const { order, boxOf } = window.__pixoWatch.drawn(ms), W = innerWidth, H = innerHeight;
      // Somebody's bar, ring or shadow is not the figure.
      const body = order.map((thing, i) => ({ thing, i, box: boxOf(thing) })).filter(({ thing, box }) => mine(thing.it, own) && picture(thing) && thing.alpha > 0.3 && box[3] - box[1] > (box[2] - box[0]) * 0.5);
      const tallest = body.length ? body.reduce((a, b) => b.box[3] - b.box[1] > a.box[3] - a.box[1] ? b : a) : null, whole = tallest && tallest.box;
      // What came up right over the hero is a menu, a curtain or a flash of light, until the hero got out of it.
      for (const thing of order) if (!thing.known) { thing.known = true; thing.up = !first && (!whole || meet(boxOf(thing), whole)); } else if (thing.up && whole && !meet(boxOf(thing), whole)) thing.up = false;
      first = false; if (!whole) { was = null; return null; }
      const by = was && was.it === tallest.thing.it ? [tallest.thing.world[4] - was.x, tallest.thing.world[5] - was.y] : [0, 0], far = Math.hypot(...by) > 1;
      was = { it: tallest.thing.it, x: tallest.thing.world[4], y: tallest.thing.world[5] };
      if (body.some(({ thing }) => masked(thing.it))) return null;
      const parts = body.filter(({ box }) => meet(box, whole)), covers = [];
      for (let i = parts[0].i + 1; i < order.length; i++) {
        const thing = order[i], { it } = thing; if (mine(it, own) || !(picture(thing) || it.type === 'Rectangle' && it.isFilled) || !meet(boxOf(thing), whole)) continue;
        // What goes where the hero goes is held by the hero or is the outline that shows through.
        const last = near.get(it), x = thing.world[4], y = thing.world[5], still = last && ms - last.ms < 350, one = { x, y, ms, with: still ? last.with : 0, moved: Boolean(still && (last.moved || Math.hypot(x - last.x, y - last.y) > 0.5)) };
        if (far && last) one.with = Math.hypot(x - last.x - by[0], y - last.y - by[1]) < 0.7 ? one.with + 1 : 0;
        near.set(it, one);
        const box = boxOf(thing);
        if (one.with > 1 || picture(thing) && it.frame === tallest.thing.it.frame) { if (picture(thing) && box[3] - box[1] > (box[2] - box[0]) * 0.5) parts.push({ thing, i, box }); continue; }
        if (thing.up || !plain(it)) continue;
        covers.push({ thing, i, still: !one.moved, name: it.type === 'Rectangle' ? String(it.name || 'rectangle').slice(0, 60) : thing.one.kind });
      }
      if (near.size > 400) for (const [it, one] of near) if (ms - one.ms > 1000) near.delete(it);
      let all = 0, gone = 0;
      for (const { thing, i } of parts) {
        const [a, b, c, d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, across = Math.hypot(a * kx, b * ky), down = Math.hypot(c * kx, d * ky), most = Math.max(across, down), cells = value => Math.max(3, Math.round(${GAME_HIDDEN_PAGE.figure} * value / most));
        const from = grid(thing.it.frame, cells(across), cells(down)); if (!from) return null;
        const room = across * down / from.cells.length;
        for (let v = 0; v < from.high; v++) for (let u = 0; u < from.wide; u++) {
          const ink = from.cells[v * from.wide + u] * room; if (ink < room * 0.35) continue;
          const s = (u + 0.5) / from.wide, t = (v + 0.5) / from.high, x = (a * s + c * t + e) * kx + ox, y = (b * s + d * t + f) * ky + oy; if (x < 0 || y < 0 || x > W || y > H) continue;
          let through = 1; for (const cover of covers) if (cover.i > i) { const by = at(cover.thing, x, y); if (by > 0) { through *= 1 - by; cover.share = (cover.share || 0) + by * ink; } }
          all += ink; gone += (1 - through) * ink;
        }
      }
      if (!all) return null;
      const part = Math.round(gone / all * 100) / 100, shares = new Map(); for (const { name, share = 0 } of covers) shares.set(name, (shares.get(name) || 0) + share);
      const [name] = [...shares].reduce((a, b) => b[1] > a[1] ? b : a, ['', 0]);
      if (part >= ${GAME_HIDDEN.back}) {
        const cover = covers.filter(one => one.name === name).reduce((a, b) => (b.share || 0) > (a.share || 0) ? b : a);
        if (cover.still && cover.thing.layer === tallest.thing.layer && picture(cover.thing) && !this.room(ms, own, cover.thing.it)) return { part: 0, name, box: whole };
      }
      return { part, name, box: whole };
    },
    /** In a round nobody says who the hero is: the figure that goes where the held keys point, more than one way, and stands while none is held. */
    follow(ms, hold) {
      if (ms - asked < 95 || window.__pixoWatch.last() !== ms) return;
      const keys = hold.join(), same = keys === before && ms - asked < 400, to = [0, 0]; asked = ms; before = keys; for (const key of hold) { const by = WAYS[key.length > 4 ? key : key.slice(-1).toUpperCase()]; if (by) { to[0] += by[0]; to[1] += by[1]; } }
      const long = Math.hypot(...to), { order, boxOf } = window.__pixoWatch.drawn(ms); let hero = null;
      for (const thing of order) {
        if (!picture(thing)) continue;
        const { it, world: [, , , , x, y] } = thing, one = tracks.get(it) || { right: 0, wrong: 0, ways: new Set() }, by = same && one.ms > ms - 400 ? [x - one.x, y - one.y] : [0, 0], went = Math.hypot(...by);
        if (went > 2) { if (long && by[0] * to[0] + by[1] * to[1] > went * long * 0.6) { one.right++; one.ways.add(keys); } else one.wrong++; }
        const moves = went > 2; one.x = x; one.y = y; one.ms = ms; tracks.set(it, one);
        const box = boxOf(thing), enough = one.right >= 12 && one.ways.size > 1 && one.wrong < one.right * 0.2 && (box[2] - box[0]) * (box[3] - box[1]) < innerWidth * innerHeight * 0.2 && box[3] - box[1] > (box[2] - box[0]) * 0.5;
        if (enough && (!hero || one.right > hero.one.right)) hero = { thing, one, moves };
      }
      const seen = this.see(ms, new Set(hero ? [hero.thing.it] : [])); if (!hero) return;
      // A menu holds the hero still, and what lies over them then is meant to.
      if (hero.moves) movedAt = ms;
      if (seen && seen.part >= ${GAME_HIDDEN.back} && ms - movedAt < 2500) window.__pixoWatch.tell(['h', Math.round(ms), seen.part, seen.name, Math.round(hero.one.x), Math.round(hero.one.y)]);
    },
    /** Whether something is wide enough to stay behind it. In one pose it may be and in another not, so a no is asked again. */
    room(ms, own, it) {
      const last = rooms.get(it); if (last && (last.yes || ms - last.ms < 300)) return last.yes;
      const yes = Boolean(this.behind(ms, own, it)); rooms.set(it, { ms, yes }); return yes;
    },
    /** How far it is, in the world, to where the figure would be gone behind a thing: halfway up and as far up as it goes, as its foot may be solid. Null where half a step aside would show it again. */
    behind(ms, own, it) {
      const { order, boxOf } = window.__pixoWatch.drawn(ms), cover = order.find(thing => thing.it === it); if (!cover || !picture(cover) || !plain(it)) return null;
      const body = order.filter(thing => mine(thing.it, own) && picture(thing) && thing.layer === cover.layer).map(thing => ({ thing, box: boxOf(thing) })).filter(({ box }) => box[3] - box[1] > (box[2] - box[0]) * 0.5).sort((a, b) => b.box[3] - b.box[1] - a.box[3] + a.box[1])[0];
      if (!body || masked(body.thing.it)) return null;
      const box = boxOf(cover), [a, b, c, d, e, f] = body.thing.at, [kx, ox, ky, oy] = cover.layer.at, across = Math.hypot(a * kx, b * ky), down = Math.hypot(c * kx, d * ky), cells = value => Math.max(3, Math.round(${GAME_HIDDEN_PAGE.figure} * value / Math.max(across, down)));
      const from = grid(body.thing.it.frame, cells(across), cells(down)); if (!from) return null;
      const points = []; let all = 0, left = Infinity, right = -Infinity; for (let v = 0; v < from.high; v++) for (let u = 0; u < from.wide; u++) { const ink = from.cells[v * from.wide + u], s = (u + 0.5) / from.wide, t = (v + 0.5) / from.high; if (ink >= 0.35) { const x = (a * s + c * t + e) * kx + ox; points.push([x, (b * s + d * t + f) * ky + oy, ink]); all += ink; left = Math.min(left, x); right = Math.max(right, x); } }
      const wide = right - left, step = Math.max(2, wide / 12), rows = [];
      // Nobody stands behind something with the feet in front of its own.
      for (let low = box[3] - (box[3] - box[1]) * 0.2; low > box[1] + (body.box[3] - body.box[1]) * 0.6; low -= step * 2) {
        let run = 0, start = 0, best = null;
        for (let x = box[0] - wide / 2; x <= box[2] + wide / 2; x += step) {
          const dx = x - (left + right) / 2, dy = low - body.box[3]; let shows = 0; for (const [px, py, ink] of points) if ((shows += (1 - at(cover, px + dx, py + dy)) * ink) > all * (1 - ${GAME_HIDDEN.gone})) break;
          if (shows <= all * (1 - ${GAME_HIDDEN.gone})) { if (!run) start = dx; run++; if (!best || run * step > best.room) best = { room: run * step, by: [(start + dx) / 2 / kx, dy / ky] }; } else run = 0;
        }
        if (best && best.room >= wide * ${GAME_HIDDEN.room}) rows.push(best.by);
      }
      return rows.length ? { name: cover.one.kind, by: [...new Set([rows[rows.length >> 1], rows.at(-1)])] } : null;
    },
  } });
})()`;
