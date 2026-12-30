/**
 * Says which words stand on the screen at the moment a picture of a Phaser game is taken, and which pixels are their
 * ink, from the canvas each text was painted on. Whether a player can read them is decided on the picture, in
 * `game-look-text.ts`. Part of `GAME_LOOKER`, and in window pixels like it.
 */
import { GAME_LOOK_TEXT_PAGE as T } from './game-look-text.js';

export const GAME_LOOK_TEXTS = `
  const inkOf = new WeakMap(); let inks = 0, fresh = [], paper = null, dot = null;
  const sheet = () => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; canvas.pen = canvas.getContext('2d', { willReadFrequently: true }); return canvas; };
  const packed = bits => { let text = ''; for (let i = 0; i < bits.length; i += 8192) text += String.fromCharCode(...bits.subarray(i, i + 8192)); return btoa(text); };
  // A colour in any spelling. A gradient has none: such words are left alone.
  const colourOf = (it, tinted) => {
    if (typeof it.style.color !== 'string') return null;
    dot ||= sheet(); paper ||= sheet();
    dot.pen.clearRect(0, 0, 1, 1); dot.pen.fillStyle = it.style.color; dot.pen.fillRect(0, 0, 1, 1);
    const own = dot.pen.getImageData(0, 0, 1, 1).data; if (own[3] < 200) return null;
    const by = tinted ? it.tintTopLeft : 0xffffff; return { own, shown: [by >> 16 & 255, by >> 8 & 255, by & 255].map((part, i) => Math.round(own[i] * part / 255)) };
  };
  /** Its letters, and all it paints with their rims and shadows, as bits at the size of the window. Sent once. */
  const ink = (it, wide, high) => {
    const { style, canvas } = it, tinted = Boolean(it.isTinted), key = [it.text, wide, high, canvas.width, canvas.height, style.color, style.stroke, style.strokeThickness, style._font, tinted ? it.tintTopLeft : ''].join('|');
    const known = inkOf.get(it); if (known && known.key === key) return known.id;
    const colour = colourOf(it, tinted), made = { key, id: 0 }; inkOf.set(it, made); if (!colour || inks >= ${T.inks}) return 0;
    paper.width = wide; paper.height = high; paper.pen.imageSmoothingQuality = 'high'; paper.pen.drawImage(canvas, 0, 0, wide, high);
    const { data } = paper.pen.getImageData(0, 0, wide, high), letters = new Uint8Array(Math.ceil(wide * high / 8)), own = new Uint8Array(letters.length), [r, g, b] = colour.own;
    for (let i = 0, at = 0; i < wide * high; i++, at += 4) {
      const alpha = data[at + 3]; if (alpha < 24) continue; own[i >> 3] |= 128 >> (i & 7);
      if (alpha >= 150 && Math.abs(data[at] - r) < 60 && Math.abs(data[at + 1] - g) < 60 && Math.abs(data[at + 2] - b) < 60) letters[i >> 3] |= 128 >> (i & 7);
    }
    made.id = ++inks; fresh.push([made.id, wide, high, colour.shown, packed(letters), packed(own)]); return made.id;
  };
  /** The painted plate these words lie on, and how its picture is drawn there: the nearest thing under their middle, when that is a picture. */
  const plateOf = (order, i, x, y, boxOf, covers) => {
    let j = i - 1; while (j >= 0 && !there(order[j], x, y, covers, boxOf)) j--;
    const thing = order[j], it = thing && thing.it, nine = it && it.type === 'NineSlice'; if (!thing || !nine && it.type !== 'Image' && it.type !== 'Sprite' || !upright(thing) || it.isCropped) return null;
    for (let up = it; up; up = up.parentContainer) if (up.mask) return null;
    // Shapes a game draws itself are not in the list, and a box behind these words is often one of them. It comes right before them.
    const own = order[i].it, beside = (own.parentContainer || own.displayList || {}).list || [], last = beside.indexOf(own);
    for (let k = last - 1; k >= (own.parentContainer ? 0 : Math.max(0, last - 3)) && beside[k] !== it; k--) if (beside[k].type === 'Graphics' && beside[k].visible && (beside[k].commandBuffer || []).length) return null;
    // A painting that fills the window is no plate, nor is a wide piece of one from its top to its bottom, and a copy of it takes time.
    const box = boxOf(thing), [across, down] = [(box[2] - box[0]) / innerWidth, (box[3] - box[1]) / innerHeight]; if (Math.min(across, down) >= 0.85 || Math.max(across, down) >= 0.98 && Math.min(across, down) >= 0.35) return null;
    const copy = copyOf(thing); if (!copy) return null;
    const [a, , , d, e, f] = thing.at, [kx, ox, ky, oy] = thing.layer.at, { frame } = it, sides = nine ? [it.leftWidth, it.rightWidth, it.topHeight, it.bottomHeight] : [0, 0, 0, 0];
    const along = (from, by, k, o, own, first, last) => { const start = from * k + o, end = (from + by) * k + o, unit = by * k / own; return [start, start + first * unit, end - last * unit, end].map(whole); };
    return { name: thing.one.name.replace(/@\\d+x\\d+$/, ''), copy, x: along(e, a, kx, ox, it.width, sides[0], sides[1]), y: along(f, d, ky, oy, it.height, sides[2], sides[3]), slice: [sides[0] / frame.cutWidth, 1 - sides[1] / frame.cutWidth, sides[2] / frame.cutHeight, 1 - sides[3] / frame.cutHeight].map(part => Math.round(part * 1e4) / 1e4), unit: ky, grows: [false, false] };
  };
  const texts = (order, boxOf, covers, above, ms) => {
    const found = [];
    for (const [i, thing] of order.entries()) {
      const { it } = thing; if (found.length >= ${T.texts}) break;
      if (it.type !== 'Text' || thing.alpha < ${T.alpha} || !thing.words || !it.canvas || it.isCropped || it.tintFill || !upright(thing) || thing.at[0] <= 0 || thing.at[3] <= 0) continue;
      // What scrolls behind a mask is cut on purpose.
      let masked = false; for (let up = it; up; up = up.parentContainer) masked ||= Boolean(up.mask); if (masked) continue;
      const box = boxOf(thing), wide = Math.round(box[2] - box[0]), high = Math.round(box[3] - box[1]);
      if (wide < 4 || high < 6 || wide > ${T.wide} || high > ${T.wide} || box[2] < 1 || box[3] < 1 || box[0] > innerWidth - 1 || box[1] > innerHeight - 1) continue;
      const id = ink(it, wide, high); if (!id) continue;
      const plate = plateOf(order, i, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, boxOf, covers), size = /^[\\d.]+(px)?$/.test(it.style.fontSize) ? parseFloat(it.style.fontSize) : 0;
      found.push({ words: thing.words, ink: id, at: [Math.round(box[0]), Math.round(box[1])], stood: Math.round(Math.min(ms - thing.since, 9999)), fixed: thing.layer.moved <= 1, open: ![0.1, 0.3, 0.5, 0.7, 0.9].some(part => above(i, box[0] + wide * part, box[1] + high * 0.3) || above(i, box[0] + wide * part, box[1] + high * 0.7)),
        ...(plate && size > 0 ? { plate: { ...plate, font: [size, Math.round(high / it.height * 1000) / 1000], pin: [it.originX, it.originY], wraps: Boolean(it.style.wordWrapWidth || it.style.wordWrapCallback) } } : {}) });
    }
    return { texts: found, inks: fresh.splice(0) };
  };`;
