import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { gameMapFaults, gameMapWalkFaults, isGameFlatMap, isGameMapPainted, isGameSideMap, type EngineProfile, type GameFlatMap, type GameMap, type GameWalkReport, type GameWalkTrace } from '@openpixo/contracts';
import { inProject, mapFolder, mapNames, readMapFile } from './files.js';
import { placePainting, type Placed } from './over/placed.js';
import { unusedMaps, unusedMapsText } from './used.js';

/** A walk is compared with the place it was in, not with every place of the game. */
const MOST_MAPS = 6;
interface Shown { name: string; map: GameMap | GameFlatMap; painting: Buffer; /** From a pixel of the painting to the map. */ onto: [number, number, number, number] }

/**
 * What a walk through the running game says about the maps of its project: where the hero went through what a map calls solid, or was
 * stopped where it is open, and who else went through it or beside their road. The painting of the place is looked for in the pictures of the walk, so the game has to tell nothing.
 * `picture` gives the picture of a view, as the walk named it. `place` is the map it was held against, also when both agree.
 */
export async function mapWalk(projectDir: string, profile: EngineProfile, trace: Pick<GameWalkTrace, 'views' | 'trail' | 'stops' | 'others'>, picture: (name: string) => Buffer | null | undefined | Promise<Buffer | null | undefined>): Promise<{ lines: string[]; place?: NonNullable<GameWalkReport['place']> }> {
  const unused = await unusedMaps(projectDir, profile), lines = unused.length ? [unusedMapsText(unused)] : [], folder = await mapFolder(projectDir, profile), shown: Shown[] = [];
  for (const name of await mapNames(projectDir, folder)) { const one = await paintingOf(projectDir, folder, name).catch(() => null); if (one && shown.length < MOST_MAPS) shown.push(one); }
  if (!shown.length) return { lines };
  let best: { of: Shown; placed: Placed; at: [number, number, number, number]; size: [number, number] } | undefined;
  // Any view will do that shows enough of the place. The world is the same in all of them.
  for (const view of trace.views.slice(0, 2)) {
    const image = await picture(view.picture);
    if (!image) continue;
    const { width = 0, height = 0 } = await sharp(image).metadata();
    for (const of of shown) { const placed = await placePainting(image, of.painting); if (placed && placed.alike > (best?.placed.alike ?? 0)) best = { of, placed, at: view.at, size: [width, height] }; }
    if (best) break;
  }
  if (!best) return { lines };
  const { of: { name, map, onto }, placed: { scale, left, top }, at, size: [width, height] } = best;
  // From the world to a part of the picture, to its pixels, to the painting's, to the map's.
  const across = width / scale * onto[0], down = height / scale * onto[2];
  const faults = gameMapWalkFaults(map, trace, [at[0] * across, at[1] * across - left / scale * onto[0] + onto[1], at[2] * down, at[3] * down - top / scale * onto[2] + onto[3]]);
  return { lines: [...lines, ...faults.map(({ text }) => `${name}: ${text}.`)], place: { name, file: path.posix.join(folder, `${name}.json`), wrong: [...new Set(faults.map(({ kind }) => kind))] } };
}

async function paintingOf(projectDir: string, folder: string, name: string): Promise<Shown | null> {
  const map = await readMapFile(projectDir, folder, name) as GameMap | GameFlatMap | null;
  if (!map || isGameSideMap(map)) return null;
  if (isGameFlatMap(map)) return { name, map, painting: await readFile(inProject(projectDir, map.over.file)), onto: [1, 0, 1, 0] };
  if (gameMapFaults(map).length) return null;
  if (isGameMapPainted(map)) return !map.over.nodes ? null : { name, map, painting: await readFile(inProject(projectDir, map.over.file)), onto: [1, 0, 1, 0] };
  const [ground] = map.pictures ?? [];
  if (!ground) return null;
  const painting = await readFile(inProject(projectDir, path.posix.join(path.posix.dirname(folder), ground.file))), { width = 1, height = 1 } = await sharp(painting).metadata();
  return { name, map, painting, onto: [ground.width / width, ground.left, ground.height / height, ground.top] };
}
