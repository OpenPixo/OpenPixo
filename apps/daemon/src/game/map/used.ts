import path from 'node:path';
import { GAME_MAP_DIR, PRODUCT_CLI_NAME, canWalkGame, isGameMapArea, isGameMapName, type EngineProfile } from '@openpixo/contracts';
import { isWebProject, webProjectCwd } from '../../publish/web-project.js';
import { readGameFiles, type GameText } from '../shipping/files.js';
import { mapFolder, mapNames, readMapFile } from './files.js';

const NAMED = new RegExp(`\\b${GAME_MAP_DIR}/([^\\s'"\`)<>]*)`, 'gu'), WHOLE = /^[\w./-]+\.\w+$/u;
const ours = (file: string) => /(?:^|\/)(?:pixo-(?:map|side)\.[jt]s|pixo_(?:map|side)\.gd)$/u.test(file);

/**
 * The maps no code of the game names. A shop was laid out and checked without one mistake, and the game never opened the
 * file: it had boxes of its own, turned by a quarter, and people stood in the tables (night-shop, 2026-12-30).
 */
export async function unusedMaps(projectDir: string, profile: EngineProfile): Promise<Array<{ name: string; file: string }>> {
  const godot = profile.engine === 'godot';
  // Of other engines nobody knows how they name a file.
  if (!godot && !isWebProject(profile, projectDir)) return [];
  const folder = await mapFolder(projectDir, profile), names = await mapNames(projectDir, folder);
  if (!names.length) return [];
  const root = godot ? path.posix.dirname(folder) : webProjectCwd(profile), { texts } = await readGameFiles(path.join(projectDir, ...root.split('/')), godot);
  // A piece of a wild area comes into the game with its trips, and a model only shows how others should look.
  const parts = new Set<string>();
  for (const name of names) { const value = await readMapFile(projectDir, folder, name).catch(() => null); if (isGameMapArea(value)) for (const part of [value.start, value.end, ...value.pieces ?? []]) parts.add(part); else if (value && typeof value === 'object' && 'like' in value && typeof value.like === 'string') parts.add(value.like); }
  const inMaps = (file: string) => new RegExp(`(?:^|/)${GAME_MAP_DIR}/[^/]+\\.json$|(?:^|/)${GAME_MAP_DIR}/[^/]+/\\d+\\.json$`, 'u').test(file);
  const named = namedMaps(texts.filter(({ file }) => !ours(file) && !inMaps(file) && !/(?:^|\/)(?:package(?:-lock)?|tsconfig[^/]*)\.json$|\.(?:test|spec)\.\w+$/u.test(file)));
  return named === 'any' ? [] : names.filter(name => !named.has(name) && !parts.has(name)).map(name => ({ name, file: path.posix.join(folder, `${name}.json`) }));
}

/** The maps named in the code, or `any` when it puts their names together while it runs. */
function namedMaps(texts: readonly GameText[]): Set<string> | 'any' {
  const found = new Set<string>();
  for (const { text } of texts) {
    for (const [, rest] of text.matchAll(NAMED)) {
      if (!WHOLE.test(rest!)) return 'any';
      const [first] = rest!.split('/'), name = path.posix.basename(first!, '.json');
      if (first !== name || rest!.includes('/')) found.add(name);
    }
    for (const [, name] of text.matchAll(/([\w-]+)\.json\b/gu)) if (isGameMapName(name!)) found.add(name!);
  }
  return found;
}

/** What nobody has tried of the places a game has maps for: a map its code does not know, and a place no hero was sent through. */
export async function untriedPlaces(projectDir: string, profile: EngineProfile, walked: readonly string[] = []): Promise<string[]> {
  if (!canWalkGame(profile.engine)) return [];
  const names = await mapNames(projectDir, await mapFolder(projectDir, profile)), unused = names.length ? await unusedMaps(projectDir, profile) : [];
  const left = names.filter(name => !walked.includes(name) && !unused.some(one => one.name === name));
  return [...(unused.length ? [unusedMapsText(unused)] : []), ...(left.length ? [`Nobody has walked through ${left.slice(0, 6).join(', ')}${left.length > 6 ? ` and ${left.length - 6} more` : ''} yet. A player finds the wall that is none in the first minute: \`${PRODUCT_CLI_NAME} game playtest --walk\` sends the hero everywhere, after a script that brings it there.`] : [])];
}

export const unusedMapText = (file: string): string => `${file} is not named anywhere in the game's code, so nothing it says counts in the game: what is solid, where one walks and what is drawn come from somewhere else. Load it, or delete it`;
export const unusedMapsText = (all: ReadonlyArray<{ file: string }>): string => all.length === 1 ? `${unusedMapText(all[0]!.file)}.`
  : `These maps are not named anywhere in the game's code, so nothing they say counts in the game: ${all.map(({ file }) => file).join(', ')}. Load them, or delete them. ${PRODUCT_CLI_NAME} game map <name> shows what each says.`;
