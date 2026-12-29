import path from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_MAP_WORK_DIR, PRODUCT_CLI_NAME, gameMapFindingText, isGameMapName, type GameMap, type GameMapReaderResponse, type GameMapReport, type GameMapResult, type GameMapsResponse,
  type GameSideMap, type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { drawMap } from './draw.js';
import { formatMap, formatSideMap, inProject, lookAtMap, mapFolder, readMapFile, saveTrips, writeWhole } from './files.js';
import { groundWork } from './ground.js';
import { installMapReader } from './reader.js';
import { laidFrom } from './side/check.js';
import { drawSide } from './side/draw.js';
import { sideGroundWork } from './side/work.js';

export const GAME_MAP_USAGE = `${PRODUCT_CLI_NAME} game map [<name>] [--ground] [--project <id>] [--json]
  Checks a place of an isometric or a side-view game, draws it before anything is painted, and puts the code that reads it into the game.
  The place is one file, maps/<name>.json (public/maps/ in a web game with a build step). A file with "pieces" is a wild area: it is joined into trips, maps/<name>/1.json and on.
  A file with "side": 1 is seen from the side: a platformer, a runner, a side-scroller.
    Without a name it lists the maps of the game and what is wrong with each.
    --ground prepares the next section of the ground to paint over. Paint it, then run the same command again. The last run joins them and writes "pictures" into the map.
      Seen from the side, one painted sheet is enough for every place of the same "look". Once it is there, laying a place out again costs nothing.
  Exits with 1 while a problem is left.`;

/** How many trips of a wild area are drawn. They are all checked. */
const DRAWN_TRIPS = 3;

export async function runGameMapCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_MAP_USAGE); return; }
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      ground: { type: 'boolean' }, project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID, name = positionals[0] === undefined ? null : path.basename(positionals[0].replaceAll('\\', '/'), '.json');
    if (positionals.length > 1 || (name !== null && !isGameMapName(name)) || (values.ground && name === null)) throw new Error(`Usage: ${GAME_MAP_USAGE}`);
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_MAP_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
    const get = async <T>(url: string): Promise<T> => {
      const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}${url}`, { headers: { Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
      return data;
    };
    const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

    if (name === null) {
      const all = await get<GameMapsResponse>('/game/maps');
      if (json) print({ maps: all.maps.map(inWords) }); else console.log(all.maps.length ? all.maps.map(report => tell(report).join('\n')).join('\n\n') : 'This game has no maps yet.');
      if (all.maps.some(report => !report.ok)) process.exitCode = 1;
      return;
    }

    const { projectDir, profile } = await get<GameVerifyContext>('/game/verify/context'), folder = await mapFolder(projectDir, profile);
    const looked = await lookAtMap(projectDir, folder, name);
    if (!looked) throw new Error(`Write the map first: ${path.posix.join(folder, `${name}.json`)}`);
    const { report, map, side, checked, trips } = looked, result: GameMapResult = inWords(report);
    const drawn = trips ? trips.slice(0, DRAWN_TRIPS).map((trip, i) => ({ ...trip, file: `${name}-trip-${i + 1}.png` })) : map && checked ? [{ map, checked, file: `${name}.png` }] : [];
    result.drawing = [];
    for (const one of drawn) {
      const file = path.posix.join(GAME_MAP_WORK_DIR, one.file);
      await writeWhole(inProject(projectDir, file), await drawMap(one.map, one.checked.floor!, one.checked.view!, one.checked.report.findings, one.checked.open));
      result.drawing.push(file);
    }
    if (side) {
      const file = path.posix.join(GAME_MAP_WORK_DIR, `${name}.png`);
      await writeWhole(inProject(projectDir, file), await drawSide(side, report.findings));
      result.drawing.push(file);
    }
    if (trips) await saveTrips(projectDir, folder, name, trips.filter(({ checked: { report: { ok } } }) => ok).map(trip => trip.map));
    if (!report.faults.length) {
      const { reader } = await get<GameMapReaderResponse>(`/game/maps/reader${side ? '?for=side' : ''}`);
      if (reader) result.reader = { file: reader.file, state: await installMapReader(projectDir, reader) };
    }
    if (values.ground && side) {
      // Laying it out again is what settles this one.
      const open = report.findings.filter(({ level, kind }) => level === 'problem' && kind !== 'old-pictures');
      if (open.length) throw new Error(`Settle the problems of ${name} before its ground is painted:\n${problems({ ...report, findings: open }).join('\n')}`);
      result.ground = await sideGroundWork(projectDir, name, side, folder);
      if (result.ground.side) {
        const now = await readMapFile(projectDir, folder, name) as GameSideMap | null;
        if (!now || laidFrom(now) !== result.ground.side.of) throw new Error(`${name} was changed while it was laid out. Run this again`);
        await writeWhole(inProject(projectDir, report.file), formatSideMap({ ...now, pictures: result.ground.side }));
        result.findings = result.findings.filter(({ kind }) => kind !== 'old-pictures');
        result.ok = true;
      }
    } else if (values.ground) {
      if (!map) throw new Error(trips ? 'The ground of a wild area is painted piece by piece. Run --ground for each of its pieces' : report.faults[0]);
      // Ground is paid for. It waits until nothing has to be moved any more.
      if (!report.ok) throw new Error(`Settle the problems of ${name} before its ground is painted:\n${problems(report).join('\n')}`);
      result.ground = await groundWork(projectDir, name, map, folder);
      if (result.ground.pictures) {
        // Joining takes a while, and somebody may have moved things in the file meanwhile. Only the pictures are ours.
        const now = await readMapFile(projectDir, folder, name) as GameMap | null;
        if (!now || JSON.stringify([now.tile, now.ground, now.camera]) !== JSON.stringify([map.tile, map.ground, map.camera])) throw new Error(`The ground of ${name} was changed while it was joined. Run this again`);
        await writeWhole(inProject(projectDir, report.file), formatMap({ ...now, pictures: result.ground.pictures }));
      }
    }
    if (json) print(result); else console.log(tellResult(result).join('\n'));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

const inWords = <T extends GameMapReport>(report: T) => ({ ...report, findings: report.findings.map(found => ({ ...found, text: gameMapFindingText(found) })) });
/** Numbered like the marks in the drawing. */
const problems = ({ findings }: GameMapReport) => findings.flatMap((found, i) => found.level === 'problem' ? [`  ${i + 1}. ${gameMapFindingText(found)}`] : []);
function tell(report: GameMapReport): string[] {
  const { faults, findings, size, side, walkable, longest, trips, own } = report, notes = findings.filter(found => found.level === 'note');
  return [
    `${report.file} (${report.name})${size ? `: ${size[0]} by ${size[1]} ${side ? 'pixels, seen from the side' : 'cells'}` : ''}${trips ? `: ${trips} trips` : ''}${walkable ? `, ${walkable} to walk on, the longest way is ${longest}` : ''}`,
    ...faults.map(fault => `  - ${fault}`), ...problems(report),
    ...(notes.length ? ['  Good to know:', ...notes.map(found => `  - ${gameMapFindingText(found)}`)] : []),
    ...(own ? [`  Fields that only the game reads: ${own.join(', ')}.`] : []),
    ...(report.ok ? ['  No problems.'] : []),
  ];
}
function tellResult(result: GameMapResult): string[] {
  const { drawing, reader, ground } = result;
  return [
    ...tell(result), ...(drawing?.length ? [`Look at ${drawing.join(', ')} beside the picture of this place.`] : []),
    ...(reader ? [reader.state === 'changed' ? `${reader.file} was changed by hand and stays as it is.` : `The game reads its maps with ${reader.file}.`] : []),
    ...(ground?.status === 'paint' ? [`Ground: ${ground.sections.done} of ${ground.sections.total} sections are painted. Paint over ${ground.guide} (${ground.size!.join('x')}) into ${ground.painting}, then run this again.`,
      `  Its colours: ${ground.colors!.map(({ color, name }) => `${color} ${name}`).join(', ')}`, ...(ground.hint ? [`  ${ground.hint}.`] : [])] : []),
    ...(ground?.side ? [`The place is laid out: ${[...ground.side.ground, ...ground.side.front].map(picture => picture.file).join(', ')}${ground.side.back?.length ? ` and ${ground.side.back.length === 1 ? 'one layer' : `${ground.side.back.length} layers`} behind it` : ''}`] : []),
    ...(ground?.pictures ? [`The ground is finished: ${ground.pictures.map(picture => picture.file).join(', ')}`] : []),
  ];
}
