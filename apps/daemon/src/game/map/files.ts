import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { setImmediate as breath } from 'node:timers/promises';
import { GAME_MAP_DIR, GAME_MAP_TRIPS, gameMapAreaFaults, gameMapFaults, gameMapThings, isGameFlatMap, isGameMapArea, isGameMapName, isGameMapPainted, isGameSideMap, PRODUCT_CLI_NAME, type EngineProfile, type GameFlatMap, type GameMap, type GameMapArea, type GameMapReport, type GameSideMap } from '@openpixo/contracts';
import { renameHeld } from '../../held-rename.js';
import { isWebProject, webProjectCwd } from '../../publish/web-project.js';
import { checkMap as check, type CheckedMap } from './check.js';
import { layOver, type Laid } from './over/lay.js';
import { unlike } from './rooms.js';
import { checkSide } from './side/check.js';
import { layTrips } from './trips.js';

const MOST_BYTES = 8 * 1024 * 1024;
const TRIP = /^\d{1,3}\.json$/u;
const isFolder = (dir: string) => lstat(dir).then(info => info.isDirectory(), () => false);
const under = (...parts: string[]): string => path.posix.join(...parts);
export const inProject = (projectDir: string, relative: string): string => path.join(projectDir, ...relative.split('/'));

/** Where a game keeps its maps: a folder its engine loads files from. Relative to the project. */
export async function mapFolder(projectDir: string, profile: EngineProfile): Promise<string> {
  if (profile.engine === 'godot') return under(path.posix.dirname(profile.evidence.find(file => file === 'project.godot' || file.endsWith('/project.godot')) ?? 'project.godot'), GAME_MAP_DIR);
  if (!isWebProject(profile, projectDir)) return GAME_MAP_DIR;
  const game = webProjectCwd(profile), dir = inProject(projectDir, game);
  // A bundler serves `public` as the root of the page. A plain page serves its own folder.
  const served = await isFolder(path.join(dir, 'public')) || /\bvite\b/u.test(await readFile(path.join(dir, 'package.json'), 'utf8').catch(() => ''));
  return under(game, served ? 'public' : '.', GAME_MAP_DIR);
}

/** A folder may be a link. What it holds is the game's only while it lies in the game. */
async function isInside(projectDir: string, relative: string): Promise<boolean> {
  const [root, real] = await Promise.all([realpath(projectDir), realpath(inProject(projectDir, relative))]).catch(() => ['', '']), way = path.relative(root!, real!);
  return Boolean(real) && !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
}

export async function mapNames(projectDir: string, folder: string): Promise<string[]> {
  if (!await isInside(projectDir, folder)) return [];
  const files = await readdir(inProject(projectDir, folder), { withFileTypes: true }).catch(() => []);
  return files.filter(file => file.isFile() && file.name.endsWith('.json')).map(file => file.name.slice(0, -5)).filter(isGameMapName).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** The JSON of a map file, or null when there is no such file. */
export async function readMapFile(projectDir: string, folder: string, name: string): Promise<unknown> {
  const file = inProject(projectDir, under(folder, `${name}.json`)), info = await lstat(file).catch(() => null);
  if (!info?.isFile() || !await isInside(projectDir, under(folder, `${name}.json`))) return null;
  if (info.size > MOST_BYTES) throw new Error(`${name}.json is too large for a map`);
  const text = await readFile(file, 'utf8');
  try { return JSON.parse(text.replace(/^\uFEFF/u, '')); } catch (error) { throw new Error(`${name}.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
}

export async function writeWhole(file: string, data: string | Buffer): Promise<void> {
  const part = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  try { await writeFile(part, data); await renameHeld(part, file); } catch (error) { await rm(part, { force: true }); throw error; }
}

/** The measured corners of a grid take a line for each row of cells. */
const formatGrid = (grid: object, by: string): string => `{\n${Object.entries(grid).filter(([, value]) => value !== undefined).map(([key, value]) => `${by}  ${JSON.stringify(key)}: ${
  (key === 'nodes' || key === 'rows') && Array.isArray(value) ? `[\n${value.map(row => `${by}    ${JSON.stringify(row)}`).join(',\n')}\n${by}  ]` : JSON.stringify(value)}`).join(',\n')}\n${by}}`;

/** A painted place that is no isometric room. */
export function formatFlatMap(map: GameFlatMap): string {
  const list = (items: readonly unknown[], one: (item: unknown) => string) => items.length ? `[\n${items.map(item => `    ${one(item)}`).join(',\n')}\n  ]` : '[]';
  return `{\n${Object.entries(map).filter(([, value]) => value !== undefined).map(([key, value]) => `  ${JSON.stringify(key)}: ${
    !Array.isArray(value) ? JSON.stringify(value) : list(value, item => key === 'grids' ? formatGrid(item as object, '    ') : JSON.stringify(item))}`).join(',\n')}\n}\n`;
}

/** One line for each thing, so that a person or an agent can find and move it. */
export function formatMap(map: GameMap): string {
  const list = (items: readonly unknown[]) => items.length ? `[\n${items.map(item => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]` : '[]';
  const named = (items: object, by = '    ') => !Object.keys(items).length ? '{}' : `{\n${Object.entries(items).map(([key, item]) => `${by}${JSON.stringify(key)}: ${JSON.stringify(item)}`).join(',\n')}\n${by.slice(2)}}`;
  const ground = ({ kinds, rows, ...own }: GameMap['ground']) => `{\n${[`    "kinds": ${named(kinds, '      ')}`, ...Object.entries(own).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`),
    `    "rows": [\n${rows.map(row => `      ${JSON.stringify(row)}`).join(',\n')}\n    ]`].join(',\n')}\n  }`;
  return `{\n${Object.entries(map).filter(([, value]) => value !== undefined).map(([key, value]) => `  ${JSON.stringify(key)}: ${
    key === 'ground' ? ground(map.ground) : key === 'over' && isGameMapPainted(map) ? formatGrid(map.over, '  ')
      : key === 'kinds' ? named(value as object) : Array.isArray(value) && value.some(item => item && typeof item === 'object' && !Array.isArray(item)) ? list(value) : JSON.stringify(value)}`).join(',\n')}\n}\n`;
}

/** The same for a place seen from the side: a line for each line of its ground. */
export function formatSideMap(map: GameSideMap): string {
  const list = (items: readonly unknown[], by: string) => `[\n${items.map(item => `${by}  ${JSON.stringify(item)}`).join(',\n')}\n${by}]`;
  const pictures = (all: object) => `{\n${Object.entries(all).map(([key, value]) => `    ${JSON.stringify(key)}: ${Array.isArray(value) && value.length ? list(value, '    ') : JSON.stringify(value)}`).join(',\n')}\n  }`;
  return `{\n${Object.entries(map).filter(([, value]) => value !== undefined).map(([key, value]) => `  ${JSON.stringify(key)}: ${
    key === 'pictures' ? pictures(value as object) : Array.isArray(value) && value.some(item => item && typeof item === 'object') ? list(value, '  ') : JSON.stringify(value)}`).join(',\n')}\n}\n`;
}

export interface LookedAt { report: GameMapReport; map?: GameMap; /** A place seen from the side. */ side?: GameSideMap; checked?: CheckedMap; /** A place that is laid over its painting. */ laid?: Laid; area?: GameMapArea; trips?: Array<{ map: GameMap; checked: CheckedMap }>; /** The map this one is held against. */ like?: string }

/** What came of a file nobody expected, such as one that only looks like a map, is a fault of that file. The others are still told. */
function checkMap(value: unknown): CheckedMap {
  try { return check(value); } catch (error) { return { report: { name: String((value as GameMap | null)?.name ?? ''), ok: false, faults: [message(error)], findings: [] } }; }
}

/** Reads and checks one map, or lays and checks the trips of a wild area. Changes no file. `first` stops at the first trip, which is enough to draw it. */
export async function lookAtMap(projectDir: string, folder: string, name: string, only?: 'first'): Promise<LookedAt | null> {
  const file = under(folder, `${name}.json`), broken = (faults: string[], title = name): LookedAt => ({ report: { id: name, file, name: title, ok: false, faults, findings: [] } });
  let value: unknown;
  try { value = await readMapFile(projectDir, folder, name); } catch (error) { return broken([message(error)]); }
  if (value === null) return null;
  if (isGameSideMap(value)) {
    try {
      const report = { id: name, file, ...checkSide(value) };
      return { report, ...(report.faults.length ? {} : { side: value }) };
    } catch (error) { return broken([message(error)], String(value.name ?? name)); }
  }
  let laid: Laid | undefined;
  if (isGameFlatMap(value) || isGameMapPainted(value)) {
    const title = String(value.name ?? name);
    try {
      const done = await layOver(projectDir, folder, value);
      if ('faults' in done) return broken(done.faults, title);
      laid = done; value = done.value;
      if (isGameFlatMap(value)) return { laid, report: { id: name, file, name: title, ok: true, faults: [], findings: [], flat: true, size: [done.painting.width, done.painting.height], over: done.report } };
    } catch (error) { return broken([message(error)], title); }
  }
  if (!isGameMapArea(value)) {
    const checked = checkMap(value), over = laid ? { over: laid.report } : {};
    if (!checked.floor) return { report: { id: name, file, ...checked.report, ...over }, checked };
    const map = value as GameMap, { like } = map, looked: LookedAt = { report: { id: name, file, ...checked.report, ...over }, checked, map, ...(laid ? { laid } : {}), ...(like && like !== name ? { like } : {}) };
    if (looked.like && !only) {
      let fault: string | undefined;
      try {
        const model = await readMapFile(projectDir, folder, looked.like), wrong = model === null ? [`There is no map called ${like}, which "like" names`] : gameMapFaults(model);
        if (wrong[0]) fault = model === null ? wrong[0] : `${like}: ${wrong[0]}`;
        else looked.report.findings = [...looked.report.findings, ...unlike(looked.like, map, checked.floor.things, model as GameMap, gameMapThings(model as GameMap))];
      } catch (error) { fault = message(error); }
      if (fault) return { ...looked, report: { ...looked.report, ok: false, faults: [fault] } };
    }
    return looked;
  }
  const faults = gameMapAreaFaults(value);
  if (faults.length) return broken(faults, String(value.name ?? name));
  const area = value, pieces = new Map<string, GameMap>();
  try {
    for (const one of new Set([area.start, area.end, ...area.pieces])) {
      const piece = await readMapFile(projectDir, folder, one);
      if (piece === null) throw new Error(`There is no map called ${one}`);
      const wrong = gameMapFaults(piece);
      if (wrong.length) throw new Error(`${one}: ${wrong[0]}`);
      pieces.set(one, piece as GameMap);
      // A trip only tells what comes from joining. What is wrong in a piece shows in the piece.
      await breath();
      if (!only && !checkMap(piece).report.ok) throw new Error(`${one} has problems of its own. Settle them first: ${PRODUCT_CLI_NAME} game map ${one}`);
    }
    const trips: NonNullable<LookedAt['trips']> = [];
    for (const map of layTrips(area, pieces).slice(0, only ? 1 : undefined)) {
      // The app and the running game share this thread.
      await breath();
      const checked = checkMap(map);
      if (checked.report.faults.length) throw new Error(`A trip of ${map.joined!.length} pieces cannot be used: ${checked.report.faults[0]}`);
      trips.push({ map, checked });
    }
    // One mistake comes back in every trip that joins the same pieces. It is told once.
    const told = new Set<string>(), findings = trips.flatMap(({ checked }) => checked.report.findings).filter(found => {
      if (found.level !== 'problem') return false;
      const { at: _at, ...what } = found, key = JSON.stringify(what).replaceAll(/"\d+-/gu, '"');
      return !told.has(key) && Boolean(told.add(key));
    });
    const wanted = area.trips ?? GAME_MAP_TRIPS, sizes = trips.map(({ checked }) => checked.report);
    if (!only && trips.length < wanted) findings.push({ level: 'problem', kind: 'few-trips', at: [0, 0], found: trips.length, wanted });
    return { area, trips, report: { id: name, file, name: area.name, ok: !findings.length, faults: [], findings, trips: trips.length,
      walkable: Math.round(sizes.reduce((sum, one) => sum + (one.walkable ?? 0), 0) / sizes.length), longest: Math.max(...sizes.map(one => one.longest ?? 0)) } };
  } catch (error) { return { ...broken([message(error)], area.name), area }; }
}
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** The maps of a game, for whoever asks again and again: only what changed since is checked once more. */
export class MapWatch {
  private readonly known = new Map<string, { uses: string[]; stamp: string; report: GameMapReport }>();
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly projectDir: string, private readonly folder: string) {}

  /** One look at a time: whoever asks meanwhile finds the work done. `wanted` says whether anybody still waits for it. */
  look(wanted: () => boolean): Promise<GameMapReport[]> {
    const next = this.last.then(() => wanted() ? this.all(wanted) : []);
    this.last = next.catch(() => {});
    return next;
  }

  private async all(wanted: () => boolean): Promise<GameMapReport[]> {
    const names = await mapNames(this.projectDir, this.folder), reports: GameMapReport[] = [];
    // Taken before anything is read, so that a change in between is seen the next time.
    const stamps = new Map(await Promise.all(names.map(async name => [name, await lstat(inProject(this.projectDir, under(this.folder, `${name}.json`))).then(({ size, mtimeMs }) => `${size} ${mtimeMs}`, () => '')] as const)));
    const stamp = (uses: string[]) => uses.map(name => `${name} ${stamps.get(name) ?? ''}`).join('\n');
    for (const old of this.known.keys()) if (!stamps.has(old)) this.known.delete(old);
    for (const name of names) {
      let one = this.known.get(name);
      if (one?.stamp !== stamp(one?.uses ?? [])) {
        if (!wanted()) return [];
        await breath();
        const looked = await lookAtMap(this.projectDir, this.folder, name);
        if (!looked) continue;
        const { area, like } = looked, uses = [...new Set([name, ...(like ? [like] : []), ...(area ? [area.start, area.end, ...area.pieces] : [])])];
        this.known.set(name, one = { uses, stamp: stamp(uses), report: { ...looked.report, version: createHash('sha256').update(stamp(uses)).digest('hex').slice(0, 12) } });
      }
      reports.push(one!.report);
    }
    return reports;
  }
}

/** Writes the trips that hold, `<folder>/<name>/1.json` and on, in place of the last ones. */
export async function saveTrips(projectDir: string, folder: string, name: string, trips: readonly GameMap[]): Promise<void> {
  const dir = inProject(projectDir, under(folder, name));
  for (const old of await readdir(dir).catch(() => [])) if (TRIP.test(old)) await rm(path.join(dir, old));
  for (const [i, trip] of trips.entries()) await writeWhole(path.join(dir, `${i + 1}.json`), formatMap(trip));
}
