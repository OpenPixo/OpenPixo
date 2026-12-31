/**
 * Writes down what a Phaser game draws while a fast playtest runs, and tells a player what is on the screen.
 *
 * It only looks: between two frames, on the clock that stands still, and it asks the game for nothing but its
 * state. What the notes mean is worked out in `game-watch.ts`, the same for every engine. The daemon's
 * `playtest-godot-watch.ts` writes the same notes for Godot: change both together.
 *
 * A note is one line of JSON:
 * - `["p", number, name, kind, wide, high, mask, flags]` a picture. The mask says for 32 x 32 cells where it is painted.
 * - `["l", number, kx, ox, ky, oy]` a layer: a place of the world is at (x * kx + ox, y * ky + oy) in the window.
 * - `["s", ms, [[thing, picture, layer, group, a, b, c, d, e, f, alpha, tint, look], ...], [gone, ...]]` one moment, with what changed.
 * - `["g", number, inside, name]` a figure or a layer made of several things. A thing names the nearest it is in as its group.
 * - `["t", thing, words]` a text, `["f", { field: value }, ms]` state fields that changed.
 * - `["h", ms, part, name, x, y]` most of the hero was covered at this moment, by what and where (`game-hidden-page.ts`).
 * - `["i", ms, "click" | "press", what, [things under it, the topmost first]]` input. The runner adds these.
 * - `["hands", ms, true | false]` from now on something is held, or the pointer moves, or nothing any more. Godot's runner adds these.
 */

/** Cells of a mask in each direction. */
export const GAME_WATCH_MASK = 32;
/** Game time between two looks: thirty a second, as a Godot playtest has frames. */
export const GAME_WATCH_LOOK_MS = 33;
/** Game time between two looks at the state: as often as a player is asked. */
export const GAME_WATCH_STATE_MS = 100;
/** Real time the looks may take beside the game time they cover: a hundredth, so a round of ten minutes gets at most six seconds longer. */
export const GAME_WATCH_COST = 0.01;
/** What `flags` of a picture says. */
export const GAME_WATCH_FLAGS = { soft: 1, text: 2, shape: 4, sparks: 8 } as const;
export const GAME_WATCH_NOTES = { things: 1500, pictures: 4000, fields: 240, seen: 120 } as const;

/** Evaluated in the page after `GAME_DRAWING_HOOK`. */
export const GAME_WATCHER = `(() => {
  if (window.__pixoWatch) return;
  const real = window.__openpixoClock.real, N = ${GAME_WATCH_MASK}, SMALL = ['__DEFAULT', '__WHITE', '__NORMAL', '__MISSING'];
  const PICTURES = ['Image', 'Sprite', 'NineSlice', 'TileSprite'], SHAPES = ['Rectangle', 'Arc', 'Ellipse', 'Polygon', 'Triangle', 'Star', 'Line', 'Graphics', 'Curve'];
  let notes = [], pictures = new Map(), layers = new Map(), things = new Map(), fields = new Map(), ids = 0, stamp = 0, order = [], every = ${GAME_WATCH_LOOK_MS}, due = -1, stateDue = -1, cost = 0, looks = 0, since = 0, seenAt = -1;
  const tenth = value => Math.round(value * 10) / 10, fine = value => Math.round(value * 1000) / 1000;
  const picture = (key, make) => { let one = pictures.get(key); if (!one && pictures.size < ${GAME_WATCH_NOTES.pictures}) { one = { id: pictures.size + 1, ...make() }; pictures.set(key, one); notes.push(['p', one.id, one.name, one.kind, one.wide, one.high, one.mask, one.flags]); } return one; };
  // Where a picture is painted, as bits of a grid, and whether it is only a soft light or a shadow.
  const mask = frame => {
    const began = real();
    try {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = N;
      const pen = canvas.getContext('2d', { willReadFrequently: true });
      pen.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, N, N);
      const data = pen.getImageData(0, 0, N, N).data; let bits = '', firm = 0, painted = 0;
      for (let i = 0; i < N * N; i += 4) { let four = 0; for (let j = 0; j < 4; j++) { const alpha = data[(i + j) * 4 + 3]; if (alpha > 90) { four |= 8 >> j; painted++; } if (alpha > 190) firm++; } bits += four.toString(16); }
      return { mask: painted ? bits : '', flags: painted && firm > N * N * 0.04 ? 0 : 1 };
    } catch { return { mask: '', flags: 0 }; }
    // Done once for each picture, so it says nothing about what the looks to come will cost.
    finally { cost -= real() - began; }
  };
  // Its file name: a path, and the size a picture was cut to for one place, say nothing about what it is.
  const plain = key => String(key).replace(/\\/\\d+x\\d+(?:\\/.*)?$/, '').split('/').filter(Boolean).at(-1) || String(key);
  const inFamily = name => name.replace(/[-_ ./]*\\d+$/, '') || name;
  const pictureOf = it => {
    const type = it.type;
    if (type === 'Text' || type === 'BitmapText') return picture('text', () => ({ name: 'text', kind: 'text', wide: 0, high: 0, mask: '', flags: ${GAME_WATCH_FLAGS.text} }));
    if (type === 'ParticleEmitter') return picture('sparks', () => ({ name: 'sparks', kind: 'sparks', wide: 0, high: 0, mask: '', flags: ${GAME_WATCH_FLAGS.sparks} }));
    if (PICTURES.includes(type)) {
      const { frame, texture } = it; if (!frame || !texture || SMALL.includes(texture.key)) return null;
      const move = it.anims && it.anims.isPlaying && it.anims.currentAnim ? String(it.anims.currentAnim.key) : '', light = it.blendMode === 1 || it.blendMode === 3 ? 'light ' : '';
      return picture(light + texture.key + '/' + frame.name + '/' + move, () => {
        const base = plain(texture.key), own = frame.name === '__BASE' ? base : (/^\\d+$/.test(frame.name) ? base + ' ' + frame.name : plain(frame.name)), found = mask(frame);
        return { name: own.slice(0, 60), kind: (move || inFamily(own)).slice(0, 60), wide: frame.cutWidth, high: frame.cutHeight, mask: found.mask, flags: light ? 1 : found.flags };
      });
    }
    return SHAPES.includes(type) ? picture(type, () => ({ name: type.toLowerCase(), kind: type.toLowerCase(), wide: 0, high: 0, mask: '', flags: ${GAME_WATCH_FLAGS.shape} })) : null;
  };
  // What a shape or a lot of lines looks like, as one number: it changes when they are drawn anew.
  const look = it => {
    if (it.type === 'ParticleEmitter') return it.getAliveParticleCount && it.getAliveParticleCount() > 0 ? 1 : 0;
    if (it.type === 'Graphics') { const list = it.commandBuffer || []; let sum = list.length; for (let i = 0; i < list.length; i += Math.max(1, list.length >> 6)) sum = (sum * 31 + (Math.round((+list[i] || 0) * 10) | 0)) | 0; return sum; }
    return it.fillColor === undefined ? 0 : (it.isFilled ? it.fillColor : 0) + Math.round((it.fillAlpha || 0) * 100) * 7 + (it.strokeColor || 0) % 1000;
  };
  const layerOf = (camera, x, y) => {
    let known = layers.get(camera); if (!known) layers.set(camera, known = new Map());
    const key = x + ',' + y; let one = known.get(key); if (!one) known.set(key, one = { id: ++ids, camera, x, y, at: [], moved: 0 });
    return one;
  };
  // Where the camera has its places in the window now.
  const refresh = (one, game, page) => {
    if (one.stamp === stamp) return one;
    one.stamp = stamp;
    const { camera, x, y } = one, zx = camera.zoomX ?? camera.zoom ?? 1, zy = camera.zoomY ?? camera.zoom ?? 1, kx = page.width / game.scale.width, ky = page.height / game.scale.height, ox = camera.width * camera.originX, oy = camera.height * camera.originY;
    const at = [fine(zx * kx), tenth(page.left + (camera.x + ox - (camera.scrollX * x + ox) * zx) * kx), fine(zy * ky), tenth(page.top + (camera.y + oy - (camera.scrollY * y + oy) * zy) * ky)];
    if (at.some((value, i) => value !== one.at[i])) { one.at = at; one.moved++; notes.push(['l', one.id, ...at]); }
    return one;
  };
  /** Goes through everything drawn, and writes down what is not as it was. */
  const see = (ms, room = 80) => {
    const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.scale && item.canvas && item.canvas.isConnected).at(-1);
    stamp++; order = []; seenAt = ms;
    if (!game || !game.scale.width) return;
    const page = game.canvas.getBoundingClientRect(), changed = [], gone = [], words = [];
    const visit = (list, camera, parent, alpha, group, sx, sy) => { for (const it of list) {
      if (!it || !it.visible || order.length >= ${GAME_WATCH_NOTES.things}) continue;
      const strength = alpha * (it.alpha ?? 1); if (strength < 0.04) continue;
      let thing = things.get(it);
      const inside = Array.isArray(it.list) && it.type !== 'ParticleEmitter', frame = it.frame, move = it.anims && it.anims.isPlaying ? it.anims.currentAnim : null;
      const one = inside ? null : thing && frame && thing.frame === frame && thing.move === move && thing.mode === it.blendMode ? thing.one : pictureOf(it); if (!inside && !one) continue;
      if (!thing) things.set(it, thing = { id: ++ids, last: null, text: null });
      thing.stamp = stamp;
      const fx = parent ? sx : it.scrollFactorX ?? 1, fy = parent ? sy : it.scrollFactorY ?? 1, turn = it.rotation || 0, ax = it.scaleX ?? 1, ay = it.scaleY ?? 1, x = it.x || 0, y = it.y || 0;
      const kept = thing.x === x && thing.y === y && thing.ax === ax && thing.ay === ay && thing.turn === turn && thing.parent === parent;
      if (!kept) {
        // Its own turn and size, then those of the containers around it.
        const cos = Math.cos(turn), sin = Math.sin(turn), a = cos * ax, b = sin * ax, c = -sin * ay, d = cos * ay, p = parent;
        thing.world = p ? [p[0] * a + p[2] * b, p[1] * a + p[3] * b, p[0] * c + p[2] * d, p[1] * c + p[3] * d, p[0] * x + p[2] * y + p[4], p[1] * x + p[3] * y + p[5]] : [a, b, c, d, x, y];
        thing.x = x; thing.y = y; thing.ax = ax; thing.ay = ay; thing.turn = turn; thing.parent = parent; thing.since = ms;
      }
      if (inside) { if (thing.inside !== group) { thing.inside = group; notes.push(['g', thing.id, group, String(it.name || '').slice(0, 60)]); } visit(it.list, camera, thing.world, strength, thing.id, fx, fy); continue; }
      if (thing.camera !== camera || thing.fx !== fx || thing.fy !== fy) { thing.camera = camera; thing.fx = fx; thing.fy = fy; thing.layer = layerOf(camera, fx, fy); }
      const layer = refresh(thing.layer, game, page), wide = Math.abs(it.width || 0), high = Math.abs(it.height || 0), words1 = one.flags === ${GAME_WATCH_FLAGS.text};
      if (!kept || thing.one !== one || thing.wide !== wide || thing.high !== high || thing.flipX !== it.flipX || thing.flipY !== it.flipY || thing.ox !== it.displayOriginX || thing.oy !== it.displayOriginY) {
        const [a, b, c, d, e, f] = thing.world, ox = it.displayOriginX || 0, oy = it.displayOriginY || 0;
        // From the painted cut of its picture to the world: a picture may have been trimmed, turned round or stretched.
        let u0 = -ox, v0 = -oy, u = wide, v = high;
        if (!words1 && frame && frame.realWidth && (it.type === 'Image' || it.type === 'Sprite')) {
          const kw = wide / frame.realWidth, kh = high / frame.realHeight; u = frame.cutWidth * kw; v = frame.cutHeight * kh; u0 += (frame.x || 0) * kw; v0 += (frame.y || 0) * kh;
          if (it.flipX) { u0 = wide - 2 * ox - u0; u = -u; } if (it.flipY) { v0 = high - 2 * oy - v0; v = -v; }
        }
        thing.at = [tenth(a * u), tenth(b * u), tenth(c * v), tenth(d * v), tenth(a * u0 + c * v0 + e), tenth(b * u0 + d * v0 + f)]; thing.box = null; thing.last = null;
        thing.wide = wide; thing.high = high; thing.flipX = it.flipX; thing.flipY = it.flipY; thing.ox = it.displayOriginX; thing.oy = it.displayOriginY;
      }
      if (thing.moved !== layer.moved) { thing.moved = layer.moved; thing.box = null; thing.since = ms; }
      thing.one = one; thing.frame = frame; thing.move = move; thing.mode = it.blendMode; thing.alpha = strength; thing.it = it; thing.group = group || 0;
      if (outside(boxOf(thing), room)) { thing.stamp = 0; continue; }
      order.push(thing);
      const shown = Math.round(strength * 50) * 2, tint = it.isTinted || it.tintFill ? it.tintTopLeft ?? 0xffffff : 0xffffff, version = one.flags & ${GAME_WATCH_FLAGS.shape | GAME_WATCH_FLAGS.sparks} ? look(it) : 0;
      if (!thing.last || thing.shown !== shown || thing.tint !== tint || thing.version !== version || thing.was !== one) {
        if (thing.shown !== shown) thing.since = ms;
        thing.shown = shown; thing.tint = tint; thing.version = version; thing.was = one; thing.last = true;
        changed.push([thing.id, one.id, layer.id, thing.group, ...thing.at, shown, tint, version]);
      }
      if (words1 && thing.text !== it.text) { thing.text = it.text; thing.words = String(it.text || '').replace(/\\s+/g, ' ').trim().slice(0, 60); words.push(['t', thing.id, thing.words]); }
    } };
    for (const scene of game.scene.getScenes(true)) if (scene.sys.settings.visible) visit(scene.children.list, scene.cameras.main, null, 1, 0, 1, 1);
    for (const [it, thing] of things) if (thing.stamp !== stamp) { if (thing.last) gone.push(thing.id); things.delete(it); }
    // Even when nothing changed: that is what a click in vain looks like.
    notes.push(['s', Math.round(ms), changed, gone]);
    notes.push(...words);
  };
  /** Its place in the window: left, top, right, bottom. */
  const boxOf = thing => {
    if (thing.box) return thing.box;
    const [a, b, c, d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at;
    const x0 = e + Math.min(0, a, c, a + c), x1 = e + Math.max(0, a, c, a + c), y0 = f + Math.min(0, b, d, b + d), y1 = f + Math.max(0, b, d, b + d);
    return thing.box = [x0 * kx + ox, y0 * ky + oy, x1 * kx + ox, y1 * ky + oy];
  };
  const outside = (box, by) => box[2] < -by || box[3] < -by || box[0] > innerWidth + by || box[1] > innerHeight + by;
  /** Whether a place in the window lies on what is painted of a thing. */
  const covers = (thing, x, y) => {
    const box = boxOf(thing); if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return false;
    if (thing.one.flags & ${GAME_WATCH_FLAGS.text}) return true;
    if (!thing.one.mask) return false;
    const [a, b, c, d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, wx = (x - ox) / kx - e, wy = (y - oy) / ky - f, area = a * d - b * c; if (!area) return false;
    const u = (wx * d - wy * c) / area, v = (a * wy - b * wx) / area; if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
    const cell = Math.floor(v * N) * N + Math.floor(u * N); return Boolean(parseInt(thing.one.mask[cell >> 2], 16) & (8 >> (cell & 3)));
  };
  // Light and shadows are drawn over things without hiding them.
  const hides = thing => thing.one.mask && !(thing.one.flags & 1) && thing.alpha > 0.3;
  const under = (x, y) => { const found = []; for (let i = order.length - 1; i >= 0 && found.length < 6; i--) if ((hides(order[i]) || order[i].one.flags & 2) && covers(order[i], x, y)) found.push(order[i]); return found; };
  const spot = thing => {
    const box = boxOf(thing), mx = (box[0] + box[2]) / 2, my = (box[1] + box[3]) / 2, w = box[2] - box[0], h = box[3] - box[1], tries = [[0, 0]];
    for (const far of [0.12, 0.24, 0.36, 0.46]) for (let i = 0; i < 8; i++) tries.push([Math.cos(i * Math.PI / 4) * far, Math.sin(i * Math.PI / 4) * far]);
    for (const [u, v] of tries) {
      const x = mx + u * w, y = my + v * h; if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1 || !covers(thing, x, y)) continue;
      const top = under(x, y).find(other => !(other.one.flags & 2)); if (!top || top === thing || thing.one.flags & 2 || top.group && top.group === thing.group) return [Math.round(x), Math.round(y)];
    }
    return null;
  };
  const flat = state => {
    const found = {}; let count = 0;
    const visit = (value, path, deep) => {
      if (count >= ${GAME_WATCH_NOTES.fields}) return;
      if (typeof value === 'number') { if (Number.isFinite(value)) { found[path] = Math.round(value * 100) / 100; count++; } }
      else if (typeof value === 'string') { found[path] = value.slice(0, 40); count++; } else if (typeof value === 'boolean') { found[path] = value; count++; }
      else if (value && typeof value === 'object' && deep < 3) {
        if (Array.isArray(value)) { if (value.length <= 24) value.forEach((item, i) => visit(item, path + '.' + (item && typeof item === 'object' ? item.id ?? item.name ?? i : i), deep + 1)); else { found[path + '.length'] = value.length; count++; } }
        else for (const key of Object.keys(value)) visit(value[key], path ? path + '.' + key : key, deep + 1);
      }
    };
    visit(state, '', 0); return found;
  };
  /** The page's own buttons and words, for a game that is no Phaser game or puts some above it. */
  const inPage = () => {
    const found = [];
    for (const element of document.querySelectorAll('button, a, input, select, [role="button"], h1, h2, h3, p, span, label')) {
      if (found.length >= 60) break;
      const box = element.getBoundingClientRect(), words = (element.innerText || element.value || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
      if (!words || box.width < 4 || box.height < 4 || outside([box.left, box.top, box.right, box.bottom], 0)) continue;
      const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2), top = document.elementFromPoint(x, y); if (!top || !(element.contains(top) || top.contains(element))) continue;
      const press = element.matches('button, a, input, select, [role="button"]'); if (!press && element.closest('button, a, [role="button"]')) continue;
      found.push({ name: element.id || element.tagName.toLowerCase(), text: words, box: [box.left, box.top, box.width, box.height].map(Math.round), ...(press ? { press } : {}), at: [x, y] });
    }
    return found;
  };
  Object.defineProperty(window, '__pixoWatch', { configurable: true, value: {
    /** One look, when it is time for one. Gives back the state it read, so that the player need not ask for it again. */
    look(ms, read) {
      if (due >= 0 && ms < due) return null;
      const began = real(); due = ms + every - 1; see(ms); let state = null;
      if (ms >= stateDue) {
        stateDue = ms + ${GAME_WATCH_STATE_MS} - 1; state = read(); const news = {}; let any = false;
        for (const [name, value] of Object.entries(flat(state))) if (fields.get(name) !== value) { fields.set(name, value); news[name.slice(0, 80)] = value; any = true; }
        if (any) notes.push(['f', news, Math.round(ms)]);
      }
      // A full screen of monsters must not make the playtest slow: then it looks less often.
      cost += real() - began;
      if (++looks % 60 === 0) { const most = Math.max((real() - since) * 0.12, every * 60 * ${GAME_WATCH_COST}); if (since && cost > most && every < 100) every *= 1.5; else if (cost < most / 3 && every > ${GAME_WATCH_LOOK_MS}) every /= 1.5; since = real(); cost = 0; }
      return state;
    },
    /** When it last looked, and a note from whoever measures something in the same look. */
    last: () => seenAt,
    tell(note) { notes.push(note); },
    /** The notes since the last time. */
    notes() { const said = notes; notes = []; return said; },
    under: (x, y) => under(x, y).map(thing => thing.id),
    every: () => every,
    /** What is drawn at this moment, for the page part of game-look: the topmost last, with the means to say where. With beyond, also what lies outside of the window. */
    drawn(ms, beyond) { if (beyond) { see(ms, Infinity); seenAt = -1; } else if (seenAt !== ms) see(ms); return { order, boxOf, covers, plain }; },
    /** What a player sees now, the topmost first. */
    seen(ms) {
      let all = null; const own = new Map();
      const list = () => {
        if (all) return all;
        if (seenAt !== ms) see(ms);
        all = inPage(); for (const item of all) own.set(item, null);
        for (let i = order.length - 1; i >= 0 && all.length < ${GAME_WATCH_NOTES.seen}; i--) {
          const thing = order[i], { one } = thing; if (thing.alpha < 0.3 || one.flags & ~2 || !one.mask && !(one.flags & 2) || one.flags & 2 && !thing.words) continue;
          const box = boxOf(thing); if (outside(box, 0) || box[2] - box[0] < 2 || box[3] - box[1] < 2) continue;
          const item = { name: one.name, box: [box[0], box[1], box[2] - box[0], box[3] - box[1]].map(Math.round), ...(one.flags & 2 ? { text: thing.words } : {}), ...(thing.it.input && thing.it.input.enabled ? { press: true } : {}), at: [Math.round((box[0] + box[2]) / 2), Math.round((box[1] + box[3]) / 2)] };
          own.set(item, thing); all.push(item);
        }
        return all;
      };
      const find = name => { const wanted = String(name).toLowerCase(); return list().filter(item => item.name.toLowerCase().includes(wanted) || item.text && item.text.toLowerCase().includes(wanted)); };
      return {
        get things() { return list(); },
        /** Everything with this in its name or words. */
        find,
        /** Where to click on a thing, by its name or as one of the things: a painted place of it that nothing covers. The biggest first, because a figure often has a small picture of itself in a list. Null when there is none. */
        spot(what) {
          for (const item of what && typeof what === 'object' ? [what] : find(what).sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])) { list(); const thing = own.get(item), place = thing ? spot(thing) : own.has(item) ? item.at : null; if (place) return place; }
          return null;
        },
      };
    },
  } });
})()`;
