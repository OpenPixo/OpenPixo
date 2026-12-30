import { cutLayers, told } from './requests.js';
import type { GamePictureList } from '@openpixo/contracts';
import { largeEnough, lookAlikes, markedWrong, stillStands, takenOut } from './leftover.js';
import { boxesOf, delta, edges, maskOf, nearest, resample, type Box, type Ids, type Rgb } from './raster.js';
import { seat } from './register.js';
import { PictureReport } from './report.js';
import { anotherPlace, strayed } from './scenery.js';
import { layerThings, readMap, type LayerThings, type Thing } from './segment.js';

/** Another one of a listed thing, at `at`, so far away from the listed one. */
export interface Alike { like: string; dx: number; dy: number; at: Box }
/** What an edit got wrong. The first is about every plate, the others about the last one: what stands there stands on the empty stage. */
export interface Flaws { strayed?: true; standing?: string[]; alike?: Alike[]; /** Things whose map marks something else. No other plate helps there. */ wrong?: Array<{ name: string; x: number; y: number }> }
export const flawCount = ({ strayed: off, standing = [], alike = [] }: Flaws): number => (off ? 1 : 0) + standing.length + alike.length;
export const samePlace = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < 0.5 * Math.min(a.w, b.w) && Math.abs(a.y - b.y) < 0.5 * Math.min(a.h, b.h);

/** The things of one layer at the picture's size, and the map they come from, laid where the edit really took something away. */
export function thingsOf(layer: GamePictureList['layers'][number], map: Rgb, { scene, before, after, alike = [] }: { scene: Rgb; before: Rgb; after: Rgb; alike?: Alike[] }, report: PictureReport): LayerThings & { seated: ReturnType<typeof seat> } {
  const u = Math.min(scene.w, scene.h) / 1000, canonical = { w: Math.round(scene.w / u), h: Math.round(scene.h / u) }, change = delta(before, after);
  // Those that went along are not in the map, and would pull it over to them.
  for (const { at } of alike) for (let y = at.y; y < at.y + at.h; y++) change.data.fill(0, y * scene.w + at.x, y * scene.w + at.x + at.w);
  const seated = seat(readMap(map, canonical, layer.parts!.length), change), { ids, things } = layerThings(layer, seated.labels, resample(scene, canonical, 'lanczos'), report);
  return { ids: nearest(ids, scene), things, seated };
}

/** Every plate of a list by number, 0 being the picture without its live words. */
export interface Plates { picture: Rgb; plate(i: number): Promise<Rgb>; map(i: number): Promise<Rgb> }

/** Whether the edit painted another place between the things it took away. `map` shows those in any colour. */
export function placeFlaw(before: Rgb, after: Rgb, map: Rgb): ReturnType<typeof strayed> | null {
  const flat = resample(map, before, 'linear'), found = strayed(before, after, maskOf(before, i => Math.max(flat.data[i * 3]!, flat.data[i * 3 + 1]!, flat.data[i * 3 + 2]!) > 100), Math.min(before.w, before.h) / 1000);
  return anotherPlace(found) ? found : null;
}
/** What of the list, and what like it, is left on the empty stage. */
export async function stageFlaws(list: GamePictureList, plates: Plates, stage: Rgb): Promise<{ standing: string[]; alike: Alike[]; wrong: NonNullable<Flaws['wrong']>; /** What the list calls each thing. */ asked: Map<string, string> }> {
  const { picture } = plates, u = Math.min(picture.w, picture.h) / 1000, layers = cutLayers(list), lines = edges(stage), standing: string[] = [], wrong: NonNullable<Flaws['wrong']> = [], alike: Array<Alike & { much: number }> = [], asked = new Map<string, string>();
  const all: Array<{ thing: Thing; id: number; box: Box; ids: Ids; i: number; before: Rgb; after: Rgb }> = [];
  let before = await plates.plate(0);
  for (const [i, layer] of layers.entries()) {
    const after = i + 1 === layers.length ? stage : await plates.plate(i + 1), start = before;
    const { ids, things } = thingsOf(layer, await plates.map(i + 1), { scene: i ? before : picture, before, after }, new PictureReport()), boxes = boxesOf(ids);
    things.forEach((thing, k) => { const box = boxes.get(k + 1); if (box && largeEnough(box, u)) all.push({ thing, id: k + 1, box, ids, i, before: start, after }); });
    before = after;
  }
  const others = lookAlikes(stage, lines), most = new Map<string, number>();
  for (const { thing } of all) most.set(thing.id, Math.max(most.get(thing.id) ?? 0, thing.area));
  for (const { thing, id, box, ids, i, before: start, after } of all) {
    asked.set(thing.name, told(thing));
    // Something the live words took along is on neither plate, and only the picture shows that it is gone.
    if (stillStands(takenOut(ids, id, box, i ? start : picture, u), stage, lines, u)) {
      if (markedWrong(ids, id, start, after, u)) wrong.push({ name: thing.name, x: box.x, y: box.y }); else standing.push(thing.name);
      continue;
    }
    // Of several of a kind the one that shows the most speaks for all. Words on a card are no part of what its neighbours share.
    if (thing.area < most.get(thing.id)!) continue;
    for (const { dx, dy, like } of others(takenOut(ids, id, box, start, u))) {
      const x = Math.max(0, box.x + dx), y = Math.max(0, box.y + dy), at = { x, y, w: Math.min(picture.w, box.x + dx + box.w) - x, h: Math.min(picture.h, box.y + dy + box.h) - y };
      // What the list names there is a thing of its own.
      if (all.some(one => samePlace(one.box, at) && Math.max(one.box.w * one.box.h, at.w * at.h) < 2 * Math.min(one.box.w * one.box.h, at.w * at.h))) continue;
      const other = alike.findIndex(one => samePlace(one.at, at)), found = { like: thing.name, dx, dy, at, much: like };
      if (other < 0) alike.push(found); else if (like > alike[other]!.much) alike[other] = found;
    }
  }
  return { standing, wrong, alike: alike.map(({ much: _, ...one }) => one).sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y), asked };
}
