import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_PICTURE_ASSET_DIR, GAME_PICTURE_GODOT_DIR, GAME_PICTURE_LIST_DIR, GAME_PICTURE_PLAYER_DIR, PRODUCT_CLI_NAME, gamePictureAssetDir, goesBeyond, isGamePictureName, parseGamePictureList, type GamePictureList,
  type GamePicturePlayerResponse, type GamePictureResult, type GameVerifyContext } from '@openpixo/contracts';
import { webProjectCwd } from '../../publish/web-project.js';
import { callerOf } from './caller.js';
import { StillPainting } from './edits.js';
import { PaintFailed } from './painter.js';
import { peel } from './peel.js';
import { installGodotPicture, installPicturePlayer } from './player.js';
import { EXTEND, cutLayers, pictureEditCount, pictureEdits, walkPrompt } from './requests.js';
import { saveGodotScene, saveProof, saveScene } from './save.js';
import { recordCutScreen } from './screen.js';
import { PictureWorkshop } from './workshop.js';

export const GAME_PICTURE_USAGE = `${PRODUCT_CLI_NAME} game picture <name> [--list] [--no-paint] [--wait <seconds>] [--model <image model>] [--project <id>] [--json]
  Takes a screen's picture apart into the pieces the game is built from, by the list in ${GAME_PICTURE_LIST_DIR}/<name>.json.
  Every piece is the picture's own pixels, so the game starts out looking like it. In a Phaser game it writes ${GAME_PICTURE_ASSET_DIR}/<name>/ and
  the player in ${GAME_PICTURE_PLAYER_DIR}/. In a Godot game it writes ${GAME_PICTURE_GODOT_DIR}/<name>/ with every piece as its own picture and <name>.tscn, a scene that opens as the picture.
    --list prints the picture edits the list needs, without making any.
    --no-paint cuts again from the edits that are there.
    --wait is how long to wait for edits (default 110). While some are still on their way it exits with 2: run the same command again.`;

export async function runGamePictureCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h') || args.length < 2) { console.log(GAME_PICTURE_USAGE); return; }
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      list: { type: 'boolean' }, 'no-paint': { type: 'boolean' }, wait: { type: 'string' }, model: { type: 'string' },
      project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    // Also taken by its file: art/picture/battle.json is battle.
    const name = path.basename((positionals[0] ?? '').replaceAll('\\', '/'), '.json'), wait = values.wait === undefined ? 110 : Number(values.wait);
    if (positionals.length !== 1 || !isGamePictureName(name)) throw new Error(`Usage: ${GAME_PICTURE_USAGE}`);
    if (!Number.isFinite(wait) || wait < 0 || wait > 3600) throw new Error('--wait must be 0 to 3600 seconds');
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_PICTURE_USAGE}`);
    const { project, get, painter } = await callerOf(projectId, values['daemon-url']), { projectDir, profile } = await get<GameVerifyContext>(`${project}/game/verify/context`);
    const list = await readList(projectDir, name), total = pictureEditCount(list);
    if (values.list) {
      if (json) print({ name, status: 'listed', edits: { done: 0, total } });
      else console.log([`${total} picture edits:`, ...describe(list)].join('\n'));
      return;
    }

    const say = (line: string) => { if (!json) console.error(line); };
    const workshop = new PictureWorkshop(projectDir, name, list, { say, until: Date.now() + wait * 1000, painter: values['no-paint'] ? null : await painter(values.model) });
    await workshop.open();
    let cut;
    try { await workshop.paint(); say('Cutting'); cut = await peel(list, workshop); } catch (error) {
      const edits = workshop.progress();
      if (error instanceof PaintFailed) throw new Error(pictureStopped(error, edits));
      if (!(error instanceof StillPainting)) throw error;
      if (json) print({ name, status: 'painting', edits });
      else console.log(`${edits.done} of ${edits.total} picture edits are there, more are being painted. Run the same command again to go on.`);
      process.exitCode = 2;
      return;
    }
    const game = webProjectCwd(profile), folder = path.posix.join(game, gamePictureAssetDir(profile.engine), name), look = await saveProof(workshop.file('.'), cut);
    const gameDir = path.join(projectDir, ...game.split('/')), shipped = async (query = '') => (await get<GamePicturePlayerResponse>(`${project}/game/picture/player${query}`)).files;
    const godot = profile.engine === 'godot' ? await saveGodotScene(gameDir, cut) : null;
    if (godot) await installGodotPicture(gameDir, await shipped('?engine=godot')); else await saveScene(path.join(projectDir, ...folder.split('/')), cut);
    await recordCutScreen(gameDir, name, list.picture);
    const player = profile.engine === 'phaser' ? await installPicturePlayer(gameDir, await shipped()) : null, kept = player === 'changed' ? `${GAME_PICTURE_PLAYER_DIR} was changed by hand and stays as it is` : godot?.kept;
    const { parts, writing } = cut.scene;
    const result: GamePictureResult = { name, status: 'ready', edits: { done: total, total }, folder, writing, improve: cut.report, look: look.map(file => `${workshop.folder}/${file}`),
      parts: parts.map(({ id, kind, does, x, y, w, h }) => ({ id, kind, ...(does ? { does } : {}), x, y, w, h })),
      ...(godot ? { scene: path.posix.join(game, godot.scene) } : {}), ...(kept ? { player: kept } : {}) };
    if (json) print(result);
    else console.log(ready(result, player !== null));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

async function readList(projectDir: string, name: string): Promise<GamePictureList> {
  const file = `${GAME_PICTURE_LIST_DIR}/${name}.json`, text = await readFile(path.join(projectDir, ...file.split('/')), 'utf8').catch(() => null);
  if (text === null) throw new Error(`Write the list of what is in the picture first: ${file}`);
  try { return parseGamePictureList(JSON.parse(text.replace(/^\uFEFF/u, ''))); } catch (error) { throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`); }
}
/** One edit did not come. A caller who only reads that it failed takes the whole picture for lost, and patches the scene together by hand. */
export const pictureStopped = ({ message, again }: PaintFailed, { done, total }: { done: number; total: number }): string =>
  `${message.replace(/(?<![.!?])$/u, '.')} ${done} of ${total} picture edits are there and stay.${again ? ' Run the same command again, now or later: it asks only for what is missing.' : ' Once that is put right, the same command asks only for what is missing.'}`;
const describe = (list: GamePictureList): string[] => [
  ...pictureEdits(list).map(edit => `- ${edit.key}, from ${edit.from}: ${edit.prompt}`),
  ...cutLayers(list).flatMap(layer => layer.parts!).flatMap(part => part.walks ? [`- walk-${part.id}: ${walkPrompt(part.walks)}`] : []),
  ...(goesBeyond(list) ? [`- beyond: ${EXTEND}`] : []),
];
const print = (result: GamePictureResult) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
function ready({ folder, parts, writing, improve, look, player, scene }: GamePictureResult, plays: boolean): string {
  return [`${parts!.length} parts in ${folder}`, ...parts!.map(part => `  ${part.id}${part.does ? ` (${part.does})` : ''} ${part.x},${part.y} ${part.w}x${part.h}`),
    ...(writing!.length ? [`Live writing: ${writing!.map((one, i) => `${i} at ${one.x},${one.y} ${one.w}x${one.h} ${one.color}`).join('; ')}`] : []),
    ...(scene ? [`${scene} opens as the picture. Read ${GAME_PICTURE_GODOT_DIR}/README.md, then build the screen from it.`] : plays ? [`Read ${GAME_PICTURE_PLAYER_DIR}/README.md, then build the screen with it.`] : ['There is no player for this engine. scene.json says where every part of atlas.png stands.']),
    ...(player ? [player] : []),
    `Look at ${look!.join(', ')} before building on it.`,
    ...(improve!.length ? ['Change in the list and run this again:', ...improve!.map(line => `- ${line}`)] : [])].join('\n');
}
