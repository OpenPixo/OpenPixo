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
  const texts = (order, boxOf, above, ms) => {
    const found = [];
    for (const [i, thing] of order.entries()) {
      const { it } = thing; if (found.length >= ${T.texts}) break;
      if (it.type !== 'Text' || thing.alpha < ${T.alpha} || !thing.words || !it.canvas || it.isCropped || it.tintFill || !upright(thing) || thing.at[0] <= 0 || thing.at[3] <= 0) continue;
      // What scrolls behind a mask is cut on purpose.
      let masked = false; for (let up = it; up; up = up.parentContainer) masked ||= Boolean(up.mask); if (masked) continue;
      const box = boxOf(thing), wide = Math.round(box[2] - box[0]), high = Math.round(box[3] - box[1]);
      if (wide < 4 || high < 6 || wide > ${T.wide} || high > ${T.wide} || box[2] < 1 || box[3] < 1 || box[0] > innerWidth - 1 || box[1] > innerHeight - 1) continue;
      const id = ink(it, wide, high); if (id) found.push({ words: thing.words, ink: id, at: [Math.round(box[0]), Math.round(box[1])], stood: Math.round(Math.min(ms - thing.since, 9999)), fixed: thing.layer.moved <= 1, open: ![0.1, 0.3, 0.5, 0.7, 0.9].some(part => above(i, box[0] + wide * part, box[1] + high * 0.3) || above(i, box[0] + wide * part, box[1] + high * 0.7)) });
    }
    return { texts: found, inks: fresh.splice(0) };
  };`;
