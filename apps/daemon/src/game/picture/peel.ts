import { goesBeyond, type GamePictureCut, type GamePictureList, type GamePictureScene, type GamePictureScenePart } from '@openpixo/contracts';
import { ambient, restLight } from './ambient.js';
import { attach } from './attach.js';
import { settle, wideBox, wideCanvas } from './beyond.js';
import { compose } from './compose.js';
import { cutOut } from './cut.js';
import { fitMarks } from './fit.js';
import { thingsOf, type Alike } from './flaws.js';
import { overlay, sprite } from './images.js';
import { restPastEdge, thrownLights, type Lamp, type ThrownLight } from './light.js';
import { hull, pieces } from './outline.js';
import { overhang } from './overhang.js';
import { add, blur, boxOf, boxesOf, count, crop, delta, density, expand, fade, grayOf, grown, maskOf, mix, nearest, pixels, resample, type Box, type Ids, type Mask, type Rgb, type Size, type Sprite } from './raster.js';
import { PictureReport } from './report.js';
import { cutLayers, EXTEND, liveWriting, thrownLights as lightWords, walkPrompt } from './requests.js';
import type { LayerThings } from './segment.js';
import { shards } from './shards.js';
import { emptyStage, retone } from './stage.js';
import { walkFrames, walkSheet } from './walk.js';
import { takeWriting } from './writing.js';

/** What the game moves or breaks takes its light with it. */
const CARRIED = new Set(['player', 'actor', 'pickup']);

/** Saved pictures by name: plate0 is the picture itself. Null for an edit that is not there yet. */
export interface PictureSource {
  readonly name: string;
  read(key: string): Promise<Rgb>;
  /** An edit of something that only exists after the cut. The cut goes on without it when there is none. */
  late(key: string, input: Rgb, prompt: string): Promise<Rgb | null>;
  /** More of a listed kind, which went away with the last layer. */
  readonly taken?: Alike[];
  /** What is wrong with the edits themselves. */
  readonly notes?: Array<[id: string, action: string]>;
}
export interface PeeledPicture {
  scene: GamePictureScene;
  sprites: Map<string, Sprite>;
  stage: Rgb;
  beyond?: Rgb;
  lights: ThrownLight[];
  rest?: Sprite;
  /** Everything put back together, to compare with the picture. */
  again: Rgb;
  /** What to change in the list, the most important first. */
  report: string[];
}

/** Takes a picture apart by its list. Reads saved edits and never asks for one that costs, except through `late`. */
export async function peel(list: GamePictureList, source: PictureSource): Promise<PeeledPicture> {
  const picture = await source.read('plate0'), { w, h } = picture, u = Math.min(w, h) / 1000;
  const read = async (key: string) => resample(await source.read(key), picture, 'lanczos'), report = new PictureReport(), layers = cutLayers(list), words = liveWriting(list);
  const { clean, writing } = words ? takeWriting(picture, { erased: await source.read('writing'), map: await source.read('writing-map') }, u) : { clean: picture, writing: [] };
  if (words && clean === picture) report.warn(95, 'writing', 'nothing of "remove" was found. Name the exact words and things in it');
  const plates = [clean];
  for (let i = 1; i <= layers.length; i++) plates.push(await read(`plate${i}`));

  for (const [id, action] of source.notes ?? []) report.warn(92, id, action);

  const removed: Mask = { w, h, data: new Uint8Array(w * h) }, found: LayerThings[] = [], alike = source.taken ?? [];
  for (const [i, layer] of layers.entries()) {
    const map = await source.read(`map${i + 1}`), { ids, things, seated } = thingsOf(layer, map, { scene: i ? plates[i]! : picture, before: plates[i]!, after: plates[i + 1]!, alike: i + 1 === layers.length ? alike : [] }, report);
    if (seated.off) { const back = nearest(seated.labels, picture); add(removed, maskOf(picture, at => back.data[at])); }
    else { const flat = resample(map, picture, 'linear'); add(removed, maskOf(picture, at => Math.max(flat.data[at * 3]!, flat.data[at * 3 + 1]!, flat.data[at * 3 + 2]!) > 100)); }
    found.push({ ids, things });
  }
  takeAlong(alike, found, report);
  for (const { ids } of found) add(removed, maskOf(picture, at => ids.data[at]));

  const lit = lightWords(list).length > 0, last = lit ? await read('unlit') : plates[layers.length]!, spill: Mask = maskOf(picture, () => false), blocked: Mask = maskOf(picture, () => false);
  const around = goesBeyond(list) ? wideBox(picture) : { x: 0, y: 0 }, parts: GamePictureScenePart[] = [], sprites = new Map<string, Sprite>(), lamps: Lamp[] = [];
  for (const [i, { ids: mapped, things }] of found.entries()) {
    const before = plates[i]!, below = plates[i + 1]!, deeper: Ids = found[i + 1]?.ids ?? { w, h, data: new Int32Array(w * h) }, deeperSizes = sizesOf(deeper);
    const ids = fitMarks(mapped, delta(before, below), deeper, u), boxes = boxesOf(ids);
    found[i]!.ids = ids;
    add(removed, maskOf(picture, at => ids.data[at]));
    // The original's own pixels wherever nothing nearer or lit was in the way.
    const face = i ? original(before, clean, picture, spill, blocked, writing.length > 0, u) : clean;
    for (const [k, thing] of things.entries()) {
      const box = boxes.get(k + 1);
      if (!box) { report.warn(95, thing.name, 'too small. Group this detail with its parent'); continue; }
      const own = crop(ids, box), size = own.data.reduce((sum, id) => sum + (id === k + 1 ? 1 : 0), 0), inside = (test: (at: number) => unknown) => {
        let n = 0;
        for (let at = 0; at < own.data.length; at++) if (own.data[at] === k + 1 && test((box.y + Math.floor(at / box.w)) * w + box.x + at % box.w)) n++;
        return n / size;
      };
      // The whole footprint of a small attachment, with its shackle, rim or shadow outside the map.
      if (thing.walks || inside(at => deeper.data[at]) > 0.9) {
        const foot = grown(box, Math.round(Math.max(7 * u, 0.12 * Math.sqrt(size))), picture);
        fill(removed, foot); fill(spill, foot);
      }
      const window = grown(box, Math.round((['player', 'actor', 'solid', 'scenery'].includes(thing.does ?? '') ? 95 : 15) * u), picture);
      // One unbroken surface when much of it was hidden.
      const art = inside(at => blocked.data[at]) > 0.2 && evenness(before, ids, k + 1, box) < 25 ? before : face;
      const cut = cutOut({ thing, id: k + 1, art: crop(art, window), behind: crop(below, window), ids: crop(ids, window), deeper: crop(deeper, window), deeperSizes, u, report });
      const shade = maskOf(window, at => cut.shadow.data[at]! > 0.04);
      stamp(removed, shade, window); stamp(spill, shade, window);
      if (thing.light) lamps.push({ id: thing.name, layer: i, box, carried: Boolean(thing.breaks) || CARRIED.has(thing.does ?? '') });
      const part = await dress(thing, cut, window, u, source, picture, around);
      for (const [key, image] of part.sprites) {
        if (sprites.has(key)) throw new Error(`${key}: give each item a unique id`);
        sprites.set(key, image);
      }
      parts.push({ id: thing.name, kind: thing.id, layer: layers[i]!.name, z: (layers.length - i) * 100 + (k + 1) * Math.min(1, 45 / things.length) - (cut.guessed ? 46 : 0), ...part.place,
        ...(thing.does ? { does: thing.does } : {}) });
    }
    if (things.some(thing => thing.light)) {
      // No lit pixels on what the light falls on, even at the edge of the beam.
      const rise = blur(grayOf(picture, at => ids.data[at] ? 0 : Math.max(0, (before.data[at * 3]! - below.data[at * 3]! + before.data[at * 3 + 1]! - below.data[at * 3 + 1]! + before.data[at * 3 + 2]! - below.data[at * 3 + 2]!) / 3)), 10 * u);
      add(spill, expand(maskOf(picture, at => rise.data[at]! > 19), Math.round(14 * u))); add(removed, spill);
    }
    add(blocked, expand(maskOf(picture, at => ids.data[at]), pixels(u)));
  }

  // Where a light reached, the original is not the unlit surface.
  let glowing: Mask = maskOf(picture, () => false);
  if (lit) {
    const change = delta(blur(plates[layers.length]!, 9 * u), blur(last, 9 * u));
    glowing = expand(maskOf(picture, at => change.data[at]! > 8 || spill.data[at]), Math.round(40 * u));
  }
  attach(parts, list, sprites, u);
  const lights = lamps.length ? thrownLights(lamps, found.map(one => one.ids), plates, last, u) : [], empty = emptyStage(clean, last, removed, u, glowing);
  const stage = lit ? ambient({ stage: empty, parts, sprites, lights }, clean, removed, lamps, u) : empty;
  const scene: GamePictureScene = { name: source.name, source: list.picture, width: w, height: h, shaded: true, parts, writing, lights: [] };
  let beyond: Rgb | undefined;
  if (goesBeyond(list)) {
    const wide = wideCanvas(stage), answer = await source.late('beyond', wide.canvas, EXTEND);
    const settled = answer && settle(stage, answer, u);
    if (settled) { beyond = settled.image; scene.beyond = settled.box; }
    else if (answer) report.warn(50, 'beyond', 'the scenery that came back does not go on from the picture. Delete beyond.png beside the edits to have it painted again');
  }
  scene.lights = lights.map(({ id, box, behind, blend }) => ({ id, ...box, behind, blend }));
  const all = { stage, parts, sprites, lights }, rest = lights.length ? restLight(all, clean, found.map(one => one.ids), u) : undefined;
  if (rest) scene.restBlend = 'normal';
  const again = compose({ ...all, rest });
  compare(again, clean, found, u, report);
  return { scene, sprites, stage, ...(beyond ? { beyond } : {}), lights, ...(rest ? { rest: restPastEdge(rest, u) } : {}), again, report: report.lines() };
}

/** More of a listed kind: cut like the listed one, as things of the last layer with numbers of their own. */
function takeAlong(alike: Alike[], found: LayerThings[], report: PictureReport): void {
  const last = found[found.length - 1]!, names = new Set(found.flatMap(({ things }) => things.flatMap(thing => [thing.id, thing.name])));
  for (const { like, dx, dy, at: place } of alike) {
    const from = found.find(({ things }) => things.some(thing => thing.name === like)), at = from ? from.things.findIndex(thing => thing.name === like) + 1 : 0;
    if (!from) continue;
    const { light: _, walks: __, ...thing } = from.things[at - 1]!, { w, h } = last.ids, own: number[] = [];
    from.ids.data.forEach((id, i) => { const x = i % w + dx, y = Math.floor(i / w) + dy; if (id === at && x >= 0 && y >= 0 && x < w && y < h) own.push(y * w + x); });
    // On a panel of the list it is painted on that panel, and nobody has seen what is under it.
    const under = found.find(({ ids }) => own.filter(i => ids.data[i]).length > 0.5 * own.length);
    if (under) { report.warn(60, like, `another one at ${place.x},${place.y} stays painted on ${under.things[under.ids.data[own.find(i => under.ids.data[i])!]! - 1]!.name}. Raise "count" and say in "what" where both are, if it changes in play`); continue; }
    let n = 2;
    while (names.has(thing.id + n)) n++;
    names.add(thing.id + n);
    last.things.push({ ...thing, name: thing.id + n });
    for (const i of own) if (!last.ids.data[i]) last.ids.data[i] = last.things.length;
  }
}
function sizesOf(ids: Ids): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const id of ids.data) if (id) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return sizes;
}
function fill(mask: Mask, box: Box): void { for (let y = box.y; y < box.y + box.h; y++) mask.data.fill(1, y * mask.w + box.x, y * mask.w + box.x + box.w); }
function stamp(mask: Mask, part: Mask, box: Box): void {
  for (let i = 0; i < part.data.length; i++) if (part.data[i]) mask.data[(box.y + Math.floor(i / box.w)) * mask.w + box.x + i % box.w] = 1;
}
/** The picture's own pixels where nothing nearer was in the way, and the edit in the picture's tone where something was. */
function original(plate: Rgb, clean: Rgb, picture: Rgb, spill: Mask, blocked: Mask, written: boolean, u: number): Rgb {
  // Right beside a figure lies the rest of its outline: faint on a dark wall, and plain to see once the figure has gone.
  const beside = expand(blocked, pixels(6 * u)), before = delta(clean, plate), toned = retone(clean, plate, maskOf(plate, i => !beside.data[i] && !spill.data[i] && before.data[i]! < 40), u);
  const change = delta(clean, toned), broad = blur(grayOf(plate, i => Math.min(change.data[i]!, 54)), 7 * u), erased = written ? delta(picture, clean) : null;
  const own = maskOf(plate, i => !spill.data[i] && !blocked.data[i] && (beside.data[i] ? change.data[i]! < 10 : change.data[i]! < 25 || broad.data[i]! < 40 || (erased && erased.data[i]! > 0)));
  const sure = density(own, 4 * u);
  return mix(toned, clean, i => own.data[i] ? fade((sure.data[i]! - 0.45) / 0.4) : 0);
}
/** How much the colours of a thing vary, averaged over the channels. */
function evenness(art: Rgb, ids: Ids, id: number, box: Box): number {
  const sum = [0, 0, 0], squares = [0, 0, 0];
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
    const i = y * ids.w + x;
    if (ids.data[i] !== id) continue;
    n++;
    for (let c = 0; c < 3; c++) { const v = art.data[i * 3 + c]!; sum[c]! += v; squares[c]! += v * v; }
  }
  return sum.reduce((all, v, c) => all + Math.sqrt(Math.max(0, squares[c]! / n - (v / n) ** 2)) / 3, 0);
}

/** The sprite with its shadow painted under it, its walking pictures and its broken pieces, and where it all stands. */
async function dress(thing: LayerThings['things'][number], cut: ReturnType<typeof cutOut>, window: Box, u: number, source: PictureSource, picture: Size, around: { x: number; y: number }) {
  const { colour, alpha, shadow } = cut, body = sprite(window.w, window.h);
  for (let i = 0; i < alpha.data.length; i++) {
    for (let c = 0; c < 3; c++) body.data[i * 4 + c] = Math.round(colour.data[i * 3 + c]!);
    body.data[i * 4 + 3] = Math.round(alpha.data[i]! * 255);
  }
  const own = boxOf(maskOf(window, i => body.data[i * 4 + 3])), all = boxOf(maskOf(window, i => body.data[i * 4 + 3] || shadow.data[i]! > 0)), figure = crop(body, own);
  let pad = 0, frames: Sprite[] | null = null;
  if (thing.walks) {
    const sheet = walkSheet(figure), answer = await source.late(`walk-${thing.name}`, sheet.sheet, walkPrompt(thing.walks));
    frames = answer && walkFrames(figure, sheet, answer, u);
    if (frames) pad = sheet.pad;
  }
  const left = Math.min(all.x, own.x - pad), width = Math.max(all.x + all.w, own.x + own.w + pad) - left, blank = sprite(width, all.h);
  for (let y = 0; y < all.h; y++) for (let x = 0; x < all.w; x++) blank.data[(y * width + all.x - left + x) * 4 + 3] = Math.round(shadow.data[(all.y + y) * window.w + all.x + x]! * 255);
  const images = [figure, ...frames ?? []].map((image, k): [string, Sprite] => {
    const frame: Sprite = { ...blank, data: blank.data.slice() };
    overlay(frame, image, own.x - left - (k ? pad : 0), own.y - all.y);
    return [thing.name + (k ? `#${k}` : ''), frame];
  });
  const cutOff = { image: images[0]![1], x: window.x + left, y: window.y + all.y }, whole = frames ? cutOff : overhang(cutOff, thing.does, picture, { x: -around.x, y: -around.y });
  const first = whole.image, at = { x: whole.x, y: whole.y }, { w, h } = first;
  images[0]![1] = first;
  // Its body without the shadow. What was added outside the picture has none.
  let mask = maskOf(first, i => {
    const x = i % w + at.x - window.x, y = Math.floor(i / w) + at.y - window.y;
    return x >= 0 && y >= 0 && x < window.w && y < window.h ? body.data[(y * window.w + x) * 4 + 3]! > 127 : first.data[i * 4 + 3]! > 127;
  });
  if (!count(mask)) mask = maskOf(first, i => first.data[i * 4 + 3]);
  const shapes = pieces(mask, u), bits: GamePictureCut[] = [];
  if (thing.breaks) shards(first, thing.breaks, thing.area, u).forEach(({ sprite: image, cut: bit }, k) => { images.push([`${thing.name}.${k}`, image]); bits.push({ ...bit, x: bit.x + at.x, y: bit.y + at.y }); });
  return { sprites: images, place: { ...at, w, h, outline: hull(mask), ...(shapes.length > 1 ? { shapes } : {}), ...(frames ? { poses: 4, pad } : {}), ...(bits.length ? { bits } : {}) } };
}

/** What does not come back like the picture is worth a better word in the list. */
function compare(again: Rgb, picture: Rgb, found: LayerThings[], u: number, report: PictureReport): void {
  const off = blur(delta(again, picture), 1.5 * u), covered = new Uint8Array(off.data.length);
  for (const { ids, things } of found) {
    const seen = new Float64Array(things.length + 1), wrong = new Float64Array(things.length + 1);
    ids.data.forEach((id, i) => { if (id && !covered[i]) { seen[id]!++; if (off.data[i]! > 32) wrong[id]!++; } });
    things.forEach((thing, k) => {
      const lost = seen[k + 1]! > 50 * u * u ? wrong[k + 1]! / seen[k + 1]! : 0;
      if (lost > 0.1) report.warn(90, thing.name, `${Math.round(lost * 100)} percent of it differs from the picture. Describe its whole surface in "what", or set "solid" to true`);
    });
    ids.data.forEach((id, i) => { if (id) covered[i] = 1; });
  }
  let open = 0, lost = 0;
  covered.forEach((v, i) => { if (!v) { open++; if (off.data[i]! > 32) lost++; } });
  if (lost > 0.35 * open) report.warn(70, 'stage', `${Math.round(lost / open * 100)} percent of the empty stage was repainted`);
}
