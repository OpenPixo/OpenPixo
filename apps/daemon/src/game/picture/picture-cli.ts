import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_PICTURE_ASSET_DIR, GAME_PICTURE_LIST_DIR, GAME_PICTURE_PLAYER_DIR, PRODUCT_CLI_NAME, goesBeyond, isGamePictureName, parseGamePictureList, type AgentImageModelsResponse,
  type GamePictureList, type GamePicturePlayerResponse, type GamePictureResult, type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { webProjectCwd } from '../../publish/web-project.js';
import { mediaPainter } from './painter.js';
import { peel } from './peel.js';
import { installPicturePlayer } from './player.js';
import { EXTEND, cutLayers, pictureEditCount, pictureEdits, walkPrompt } from './requests.js';
import { saveProof, saveScene } from './save.js';
import { recordCutScreen } from './screen.js';
import { PictureWorkshop, StillPainting } from './workshop.js';

export const GAME_PICTURE_USAGE = `${PRODUCT_CLI_NAME} game picture <name> [--list] [--no-paint] [--wait <seconds>] [--model <image model>] [--project <id>] [--json]
  Takes a screen's picture apart into the pieces the game is built from, by the list in ${GAME_PICTURE_LIST_DIR}/<name>.json.
  Every piece is the picture's own pixels, so the game starts out looking like it. Writes ${GAME_PICTURE_ASSET_DIR}/<name>/ and, in a Phaser game, the player in ${GAME_PICTURE_PLAYER_DIR}/.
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
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}) };
    const get = async <T>(url: string): Promise<T> => {
      const response = await fetch(base + url, { headers }), data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
      return data;
    };
    const project = `/api/projects/${encodeURIComponent(projectId)}`, { projectDir, profile } = await get<GameVerifyContext>(`${project}/game/verify/context`);
    const list = await readList(projectDir, name), total = pictureEditCount(list);
    if (values.list) {
      if (json) print({ name, status: 'listed', edits: { done: 0, total } });
      else console.log([`${total} picture edits:`, ...describe(list)].join('\n'));
      return;
    }

    const model = values.model ?? (values['no-paint'] ? '' : await agentImageModel(get));
    const say = (line: string) => { if (!json) console.error(line); };
    const workshop = new PictureWorkshop(projectDir, name, list, { say, until: Date.now() + wait * 1000,
      painter: values['no-paint'] ? null : mediaPainter({ base, projectId, model, headers, agent: Boolean(token) }) });
    await workshop.open();
    let cut;
    try { await workshop.paint(); say('Cutting'); cut = await peel(list, workshop); } catch (error) {
      if (!(error instanceof StillPainting)) throw error;
      const edits = workshop.progress();
      if (json) print({ name, status: 'painting', edits });
      else console.log(`${edits.done} of ${edits.total} picture edits are there, more are being painted. Run the same command again to go on.`);
      process.exitCode = 2;
      return;
    }
    const game = webProjectCwd(profile), folder = path.posix.join(game, GAME_PICTURE_ASSET_DIR, name), look = await saveProof(workshop.file('.'), cut);
    await saveScene(path.join(projectDir, ...folder.split('/')), cut);
    await recordCutScreen(path.join(projectDir, ...game.split('/')), name, list.picture);
    const player = profile.engine === 'phaser' ? await installPicturePlayer(path.join(projectDir, ...game.split('/')), (await get<GamePicturePlayerResponse>(`${project}/game/picture/player`)).files) : null;
    const { parts, writing } = cut.scene;
    const result: GamePictureResult = { name, status: 'ready', edits: { done: total, total }, folder, writing, improve: cut.report, look: look.map(file => `${workshop.folder}/${file}`),
      parts: parts.map(({ id, kind, does, x, y, w, h }) => ({ id, kind, ...(does ? { does } : {}), x, y, w, h })),
      ...(player === 'changed' ? { player: `${GAME_PICTURE_PLAYER_DIR} was changed by hand and stays as it is` } : {}) };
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
async function agentImageModel(get: <T>(url: string) => Promise<T>): Promise<string> {
  const { selected, automatic, selectedUnavailable } = await get<AgentImageModelsResponse>('/api/media/agent-image-models'), model = selectedUnavailable ? automatic : selected ?? automatic;
  if (!model) throw new Error('No image model can run here. Connect one, or pass --model.');
  return model;
}
const describe = (list: GamePictureList): string[] => [
  ...pictureEdits(list).map(edit => `- ${edit.key}, from ${edit.from}: ${edit.prompt}`),
  ...cutLayers(list).flatMap(layer => layer.parts!).flatMap(part => part.walks ? [`- walk-${part.id}: ${walkPrompt(part.walks)}`] : []),
  ...(goesBeyond(list) ? [`- beyond: ${EXTEND}`] : []),
];
const print = (result: GamePictureResult) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
function ready({ folder, parts, writing, improve, look, player }: GamePictureResult, plays: boolean): string {
  return [`${parts!.length} parts in ${folder}`, ...parts!.map(part => `  ${part.id}${part.does ? ` (${part.does})` : ''} ${part.x},${part.y} ${part.w}x${part.h}`),
    ...(writing!.length ? [`Live writing: ${writing!.map((one, i) => `${i} at ${one.x},${one.y} ${one.w}x${one.h} ${one.color}`).join('; ')}`] : []),
    ...(plays ? [`Read ${GAME_PICTURE_PLAYER_DIR}/README.md, then build the screen with it.`] : ['There is no player for this engine. scene.json says where every part of atlas.png stands.']),
    ...(player ? [player] : []),
    `Look at ${look!.join(', ')} before building on it.`,
    ...(improve!.length ? ['Change in the list and run this again:', ...improve!.map(line => `- ${line}`)] : [])].join('\n');
}
