import type { GamePictureWriting } from '@openpixo/contracts';
import { boxOf, boxesOf, components, count, crop, delta, expand, farFrom, maskOf, middleColour, pixels, resample, retained, spread, type Box, type Gray, type Ids, type Mask, type Rgb } from './raster.js';

/** A mark this large is a thing and no writing: 60 by 60 at a short side of 1000. */
const THING = 3600;

/**
 * Behind a figure or a crowd the edit paints the place anew, with the road they stood on. Patches in the shape of the figures would lie on the old
 * road in pieces (tower-path, 2026-12-30), so what the edit changed around them comes along. Each change comes whole or not at all: a title
 * at the end of the reach would lose half its letters.
 */
function behind(mark: Mask, close: Mask, change: Gray, u: number): Mask | null {
  const things = retained(mark, mark, THING * u * u);
  if (!things.n) return null;
  const reach = spread(things, expand(maskOf(mark, i => close.data[i] || change.data[i]! > 13), Math.round(6 * u)), Math.round(150 * u));
  const strong = components(expand(maskOf(mark, i => change.data[i]! > 40), Math.round(11 * u), Math.round(3 * u))), held = new Float64Array(strong.sizes.length);
  for (let i = 0; i < strong.data.length; i++) if (reach.data[i]) held[strong.data[i]!]!++;
  return maskOf(mark, i => strong.data[i] ? held[strong.data[i]!]! > strong.sizes[strong.data[i]!]! / 2 : reach.data[i]);
}

const hex = (colour: readonly number[]) => '#' + colour.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');

/** Lower than this is a stroke, such as those of 二, or the dot of an i, and no line of its own: in thousandths of the short side, and beside the highest line. */
const LINE = 10, BESIDE = 0.45;
/** The rows of each line in one block of words, with the gaps between them shared out. */
function linesOf(ink: Mask, u: number): Array<{ from: number; to: number }> {
  if (!count(ink)) return [{ from: 0, to: ink.h }];
  const bands: Array<{ from: number; to: number }> = [], own = boxOf(ink);
  for (let y = own.y; y < own.y + own.h; y++) {
    let n = 0;
    for (let x = 0; x < ink.w; x++) n += ink.data[y * ink.w + x]!;
    // A single speck does not hold two lines together.
    if (n < Math.max(1, own.w * 0.015)) continue;
    const last = bands.at(-1);
    if (last && last.to === y) last.to++; else bands.push({ from: y, to: y + 1 });
  }
  const high = Math.max(...bands.map(band => band.to - band.from)), lines = bands.filter(band => band.to - band.from >= Math.max(LINE * u, BESIDE * high));
  if (lines.length < 2) return [{ from: 0, to: ink.h }];
  return lines.map((band, i) => ({ from: i ? Math.round((lines[i - 1]!.to + band.from) / 2) : 0, to: lines[i + 1] ? Math.round((band.to + lines[i + 1]!.from) / 2) : ink.h }));
}

/**
 * How far off the nearest colour is that the edit still shows within a few pixels. What it only moved by a pixel or two is not gone, such as
 * the small picture beside some words (camp-day, 2026-12-30: ticks and smiles came back with a bite out of them).
 */
function gone(source: Rgb, erased: Rgb, change: Gray, u: number): Gray {
  const { w, h } = source, reach = Math.max(1, Math.round(3 * u)), data = change.data.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (data[i]! <= FAINT) continue;
    const r = source.data[i * 3]!, g = source.data[i * 3 + 1]!, b = source.data[i * 3 + 2]!;
    let least = data[i]!;
    for (let py = Math.max(0, y - reach), low = Math.min(h - 1, y + reach); py <= low; py++) for (let px = Math.max(0, x - reach), far = Math.min(w - 1, x + reach); px <= far; px++) {
      const j = (py * w + px) * 3, off = Math.max(Math.abs(erased.data[j]! - r), Math.abs(erased.data[j + 1]! - g), Math.abs(erased.data[j + 2]! - b));
      if (off < least) least = off;
    }
    data[i] = least;
  }
  return { w, h, data };
}
/** A colour this far off is another one. Outlines and shadows differ less. */
const PLAIN = 40, FAINT = 26;

/** Where the letters of a line really stood. A map draws a line larger or further to one side (camp-day, 2026-12-30: 19 pixels). */
function lettersOf(letters: Mask, line: Box, others: readonly Box[]): { at: Box; mask: Mask; n: number } {
  const beside = others.filter(other => other.y < line.y + line.h && line.y < other.y + other.h), air = Math.round(line.h / 2), mid = line.x + line.w / 2;
  const from = Math.max(0, line.x - air, ...beside.filter(other => other.x + other.w <= mid).map(other => other.x + other.w)), to = Math.min(letters.w, line.x + line.w + air, ...beside.filter(other => other.x >= mid).map(other => other.x));
  const at = { x: from, y: line.y, w: Math.max(1, to - from), h: line.h }, mask = crop(letters, at);
  return { at, mask, n: count(mask) };
}

/** Takes live words and numbers out of the picture, and says where they stood and how they looked. What the map shows in green goes with them, and is no place for words. */
export function takeWriting(source: Rgb, edits: { erased: Rgb; map: Rgb }, u: number): { clean: Rgb; writing: GamePictureWriting[] } {
  const { w, h } = source, erased = resample(edits.erased, source, 'lanczos'), map = resample(edits.map, source, 'linear');
  const inked = (own: number, ...others: [number, number]): Mask => {
    const ink = maskOf(source, i => map.data[i * 3 + own]! > 110 && map.data[i * 3 + own]! > Math.max(map.data[i * 3 + others[0]]!, map.data[i * 3 + others[1]]!) + 55), kept = retained(ink, ink, Math.max(1, 2 * u * u));
    return maskOf(source, i => kept.data[i]);
  };
  const words = inked(0, 1, 2), rest = inked(1, 0, 2), mark = maskOf(source, i => words.data[i] || rest.data[i]);
  if (!count(mark)) return { clean: source, writing: [] };
  const change = delta(source, erased), close = expand(mark, Math.round(4 * u)), tight = expand(words, Math.round(4 * u)), wide = expand(words, Math.round(6 * u));
  const region = maskOf(source, i => tight.data[i] || (wide.data[i] && change.data[i]! > 5));
  const lines = components(expand(region, Math.round(11 * u), Math.round(2 * u))), writing: GamePictureWriting[] = [];
  // Two lines on one plate are close enough to count as one block, and are two words for the game.
  const blocks = [...boxesOf(lines)].flatMap(([id, whole]) => {
    const own = crop(lines, whole), marked = crop(words, whole);
    return linesOf(maskOf(whole, i => own.data[i] === id && marked.data[i]), u).map(({ from, to }) => ({ id, box: { ...whole, y: whole.y + from, h: to - from } }));
  });
  // Taken out are the letters that went away where the map marked some, and what it marked where none did. Things go as they were marked.
  const away = gone(source, erased, change, u), things = retained(mark, mark, THING * u * u), touched: Ids = { w, h, data: Int32Array.from(close.data, (on, i) => on && away.data[i]! > PLAIN ? 1 : 0) };
  const spots = spread(touched, maskOf(source, i => away.data[i]! > PLAIN), Math.round(60 * u)), found = retained(maskOf(source, i => spots.data[i]), maskOf(source, () => true), Math.max(1, 6 * u * u));
  const letterMask = maskOf(source, i => found.data[i]), taken: Mask = maskOf(source, i => found.data[i] || things.data[i] || rest.data[i]);
  for (const { id, box } of blocks) {
    const own = crop(lines, box), art = crop(source, box), after = crop(erased, box), changed = crop(change, box), marked = crop(words, box), around = crop(region, box);
    const letters = maskOf(box, i => own.data[i] === id && marked.data[i]), stroke = maskOf(box, i => own.data[i] === id && around.data[i]);
    if (!count(letters)) continue;
    let ink: Mask = maskOf(box, i => letters.data[i] && changed.data[i]! > 40);
    if (!count(ink)) ink = letters;
    const tone = middleColour(art, ink), mean = (tone[0] + tone[1] + tone[2]) / 3;
    let fill = maskOf(box, i => ink.data[i] && farFrom(art, i, tone) < 70);
    if (count(fill) < 0.2 * count(ink)) fill = ink;
    const light = (from: Rgb, i: number) => (from.data[i * 3]! + from.data[i * 3 + 1]! + from.data[i * 3 + 2]!) / 3, beside = expand(fill, Math.max(1, Math.round(2 * u)));
    const rim = maskOf(box, i => beside.data[i] && stroke.data[i] && !fill.data[i] && changed.data[i]! > 13 && farFrom(art, i, tone) > 95 && light(art, i) < Math.min(light(after, i) - 10, mean - 90));
    const drawn = boxOf(stroke), line = { ...drawn, x: box.x + drawn.x, y: box.y + drawn.y }, real = lettersOf(letterMask, line, blocks.filter(other => other.box !== box).map(other => other.box));
    const at = { box: line, size: boxOf(fill).h };
    if (real.n > 0.3 * count(fill)) {
      const own = boxOf(real.mask), air = Math.round(4 * u), x = Math.max(0, own.x - air), y = Math.max(0, own.y - air), lettering = crop(source, real.at), plain = maskOf(real.at, i => real.mask.data[i] && farFrom(lettering, i, tone) < 70);
      at.box = { x: real.at.x + x, y: real.at.y + y, w: Math.min(real.at.w, own.x + own.w + air) - x, h: Math.min(real.at.h, own.y + own.h + air) - y };
      // As high as the letters are, without the outline that went with them.
      if (count(plain)) at.size = boxOf(plain).h;
    } else letters.data.forEach((on, i) => { if (on) taken.data[(box.y + Math.floor(i / box.w)) * w + box.x + i % box.w] = 1; });
    writing.push({ ...at.box, size: at.size, color: hex(middleColour(art, fill)),
      ...(count(rim) > 0.12 * count(fill) ? { edge: hex(middleColour(art, rim)) } : {}) });
  }
  // An outline, a shadow or the frame of a small bar goes with what was marked: the edit took them away as well.
  const around = expand(taken, Math.round(4 * u)), beyond = expand(taken, Math.round(6 * u)), seeds: Ids = { w, h, data: Int32Array.from(taken.data) };
  const near = spread(seeds, maskOf(source, i => around.data[i] || away.data[i]! > FAINT), Math.round(60 * u)), place = behind(mark, close, change, u);
  const along = maskOf(source, i => near.data[i] || place?.data[i]), beside = expand(along, pixels(4 * u));
  const data = source.data.slice();
  for (let i = 0; i < taken.data.length; i++) if (around.data[i] || along.data[i] || ((beside.data[i] || beyond.data[i]) && change.data[i]! > 5)) data.set(erased.data.subarray(i * 3, i * 3 + 3), i * 3);
  return { clean: { w, h, data }, writing };
}
