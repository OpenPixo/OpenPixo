import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { GAME_EFFECT_WORK_DIR, PRODUCT_CLI_NAME, gameEffectFaults, gameEffectGoesOn, gameEffectParts, gameEffectShapes, gameEffectUses, isGameEffectName, type GameEffect, type GameEffectDrawRequest, type GameEffectDrawResponse, type GameEffectKitResponse,
  type GameEffectReport, type GameEffectResult, type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { inProject, installGameSdkFile, writeWhole } from '../sdk-file.js';
import { cutSheet } from './cut.js';
import { askPlayer, type EffectPlayer } from './kit.js';

const CLI = PRODUCT_CLI_NAME;
export const GAME_EFFECT_USAGE = `${CLI} game effect [<name>] [--over <picture> [--zoom <n>]] [--at x,y] [--size <n>] [--aim <degrees>] [--from x,y --speed <pixels a second>] [--then <name>] [--to x,y] [--set <dial>=<n>[..<n>],...] [--project <id>] [--json]
       ${CLI} game effect add <setup> [--as <name>]
       ${CLI} game effect cut <sheet.png> --grid <columns>x<rows> --names a,b,-,c [--light]
  Visual effects made of layers in 3D space that each have their own time, for 2D and 3D games: what bursts, strikes or flies, and what lasts, holds, connects two spots or follows the game while it runs. Shaders draw them, also ones of your own. One file for each: effects/<name>.json (public/effects/ in a web game with a build step), painted parts in effects/art/.
    add puts a setup to start from into the game with the effects that it uses, and the code that plays effects. Without a name the command lists the setups and the effects of the game.
    <name> checks the effect and draws 12 of its moments in one picture.
      --over draws it over a picture of the game, such as a frame of a playtest. --at is then the spot in that picture, --zoom how many of its pixels one pixel of the game takes (default 1).
      --from makes it fly from there to --at, and --then plays another effect where it arrives.
      --to is what it points at: a beam ends there. --set turns its dials: charge=0..1,fire=0..1 one after the other, charge=0.5 leaves it there. Without it every dial of an effect that goes on is turned from 0 to 1.
      A shape that the game gives has a stand-in: a blade that swings for a trail, an oval as tall as a figure for the rest.
    cut turns a painted sheet into parts for layers with the look "art", trimmed and as large as the effects need them. --names go row by row, - skips a cell. --light is for light painted on black, everything else is made with --transparent.
  Exits with 1 while something is wrong.`;

const pair = (text: string | undefined, name: string): [number, number] | undefined => {
  if (text === undefined) return undefined;
  const parts = text.split(',').map(Number);
  if (parts.length !== 2 || !parts.every(Number.isFinite)) throw new Error(`--${name} takes two numbers, such as 640,400`);
  return parts as [number, number];
};
const PICTURE = 1600, PART = 512;
/** charge=0..1,fire=1 */
const dialSpans = (text: string, dials: Record<string, number>): Record<string, [number, number]> => Object.fromEntries(text.split(',').map(one => {
  const [dial = '', value = ''] = one.split('=').map(part => part.trim()), [low = NaN, high = low, ...rest] = value.split('..').map(part => part === '' ? NaN : Number(part));
  if (!Object.hasOwn(dials, dial)) throw new Error(`It has no dial "${dial}". ${Object.keys(dials).length ? `Its dials: ${Object.keys(dials).join(', ')}` : 'It has none'}`);
  if (rest.length || ![low, high].every(Number.isFinite)) throw new Error('--set takes charge=0..1 or charge=0.5, several with commas');
  return [dial, [low, high]];
}));
const above = (text: string | undefined, name: string, none: number): number => {
  const value = text === undefined ? none : Number(text);
  if (!(value > 0) || !Number.isFinite(value)) throw new Error(`--${name} takes a number above 0`);
  return value;
};

export async function runGameEffectCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_EFFECT_USAGE); return; }
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      over: { type: 'string' }, zoom: { type: 'string' }, at: { type: 'string' }, size: { type: 'string' }, aim: { type: 'string' }, from: { type: 'string' }, speed: { type: 'string' }, then: { type: 'string' }, to: { type: 'string' }, set: { type: 'string' }, as: { type: 'string' },
      grid: { type: 'string' }, names: { type: 'string' }, light: { type: 'boolean' }, project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID, [first, second] = positionals, usage = () => new Error(`Usage: ${GAME_EFFECT_USAGE}`);
    if (positionals.length > (first === 'add' || first === 'cut' ? 2 : 1)) throw usage();
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_EFFECT_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
    const ask = async <T>(url: string, body?: object): Promise<T> => {
      const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}${url}`, { headers: { Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
      return data;
    };
    const [{ projectDir }, kit] = [await ask<GameVerifyContext>('/game/verify/context'), await ask<GameEffectKitResponse>('/game/effects/kit')], player = await askPlayer(kit.script), game = new Effects(projectDir, kit, player);
    // `projectile-hit` comes along with `projectile`, `swing-hit` with `swing`.
    const setups = Object.keys(kit.setups).filter(name => !(name.endsWith('-hit') && name.slice(0, -4) in kit.setups)), result: GameEffectResult = { effects: [], setups };

    if (first === 'add') {
      if (!second || !setups.includes(second)) throw new Error(`Choose a setup: ${setups.join(', ')}`);
      const name = values.as ?? second;
      if (!isGameEffectName(name) || ['add', 'cut'].includes(name)) throw new Error('--as takes a name in lowercase letters, numbers, - and _');
      const files = [second, `${second}-hit`].filter(setup => setup in kit.setups).map(setup => ({ name: name + setup.slice(second.length), text: kit.setups[setup]! }));
      for (const file of files) if (await game.has(file.name)) throw new Error(`${game.file(file.name)} is there already. Change it, or choose another name with --as`);
      // The effects it uses come along under their own names. One that the game has already is the game's.
      for (const { text } of files) for (const used of gameEffectUses(JSON.parse(text) as GameEffect)) if (used in kit.setups && !files.some(file => file.name === used) && !await game.has(used)) files.push({ name: used, text: kit.setups[used]! });
      result.written = files.map(file => game.file(file.name));
      for (const file of files) await writeWhole(inProject(projectDir, game.file(file.name)), file.text);
      for (const file of files) result.effects.push(await game.check(file.name));
    } else if (first === 'cut') {
      const grid = /^(\d{1,2})x(\d{1,2})$/u.exec(values.grid ?? ''), names = values.names?.split(',').map(name => name.trim()).map(name => name === '-' || !name ? null : name.replace(/\.png$/u, ''));
      if (!second || !grid || !names) throw usage();
      const columns = Number(grid[1]), rows = Number(grid[2]), wrong = names.find(name => name && !isGameEffectName(name));
      if (!columns || !rows || names.length > columns * rows) throw new Error(`--grid ${values.grid} has ${columns * rows} cells, and --names names ${names.length}`);
      if (wrong) throw new Error(`"${wrong}" is no name for a part: lowercase letters, numbers, - and _`);
      const largest = await game.largest(), parts = await cutSheet(path.resolve(projectDir, second), columns, rows, names, values.light === true, name => largest.get(name) ?? null);
      result.written = [];
      for (const part of parts) { await writeWhole(inProject(projectDir, game.art(part.name)), part.image); result.written.push(game.art(part.name)); }
      const cut = parts.filter(part => part.cut).map(part => part.name), unused = parts.filter(part => !largest.has(part.name)).map(part => part.name);
      result.notes = [...(cut.length ? [`${cut.join(', ')}: runs into the drawing next to it or off the sheet, so something is missing or not its own. Look at it.`] : []), ...(unused.length ? [`No effect uses ${unused.join(', ')} yet.`] : [])];
    } else if (first !== undefined) {
      const name = path.basename(first.replaceAll('\\', '/'), '.json'), at = pair(values.at, 'at'), from = pair(values.from, 'from'), to = pair(values.to, 'to'), over = values.over === undefined ? null : path.resolve(projectDir, values.over);
      if (!isGameEffectName(name)) throw usage();
      if (values.zoom !== undefined && !over) throw new Error('--zoom belongs to --over');
      const report = await game.check(name), effect = report.ok ? (await game.whole(name)).effect : null;
      if (effect) {
        const zoom = above(values.zoom, 'zoom', 1), then = values.then === undefined ? undefined : await game.sound(values.then), picture = over ? await readPicture(over) : null;
        const inGame = ([x, y]: [number, number]): [number, number] => [x / zoom, y / zoom], end = at ? inGame(at) : picture ? inGame([picture.width / 2, picture.height / 2]) : [0, 0] as [number, number];
        const aim = Number(values.aim ?? 0) * Math.PI / 180;
        if (!Number.isFinite(aim)) throw new Error('--aim takes degrees: 0 points right, -90 up');
        const shapes = gameEffectShapes(effect), goesOn = gameEffectGoesOn(effect), dials = values.set !== undefined ? dialSpans(values.set, effect.dials ?? {}) : Object.fromEntries(goesOn ? Object.keys(effect.dials ?? {}).map(dial => [dial, [0, 1] as [number, number]]) : []);
        // Something that flies is shown flying, also when nobody says from where.
        const start: [number, number] | undefined = from ? inGame(from) : goesOn && !to && !Object.keys(dials).length && !shapes.length && effect.layers.some(layer => layer.aimed) ? [end[0] - 340 * Math.cos(aim), end[1] - 340 * Math.sin(aim)] : undefined;
        const { drawing, faults } = await ask<GameEffectDrawResponse>('/game/effects/draw', { effect, at: end, speed: above(values.speed, 'speed', 700), size: above(values.size, 'size', 1), aim, art: await game.pictures([effect, ...(then ? [then] : [])]), dials, ...(start ? { from: start } : {}), ...(to ? { to: inGame(to) } : {}), ...(then ? { then } : {}),
          ...(picture ? { over: { image: picture.image, width: picture.width / zoom, height: picture.height / zoom } } : {}) } satisfies GameEffectDrawRequest);
        if (faults.length) Object.assign(report, { ok: false, faults });
        else if (drawing) {
          report.drawing = `${GAME_EFFECT_WORK_DIR}/${name}.jpg`;
          Object.assign(report, { seconds: drawing.seconds, most: drawing.most, size: drawing.size, ...(Object.keys(dials).length ? { dials } : {}), ...(shapes.length ? { shapes } : {}) });
          await writeWhole(inProject(projectDir, report.drawing), Buffer.from(drawing.image, 'base64'));
        } else result.notes = ['It was checked but not drawn: that takes Microsoft Edge or Google Chrome on this computer. Look at it in the running game.'];
      }
      result.effects.push(report);
    } else for (const name of await game.names()) result.effects.push(await game.check(name));

    if (result.effects.length && kit.player) result.player = { file: kit.player.file, state: await installGameSdkFile(projectDir, kit.player) };
    if (result.effects.length && kit.noise) await game.noise(kit.noise);
    if (!kit.player) result.notes = [...result.notes ?? [], 'There is no player for this engine. The file format is plain enough to play it with code of your own.'];
    if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); else console.log(tell(result, first).join('\n'));
    if (result.effects.some(report => !report.ok)) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

/** A picture of the game, small enough to send, with the size it really has. */
async function readPicture(file: string): Promise<{ width: number; height: number; image: string }> {
  try {
    const { width, height } = await sharp(file).metadata();
    return { width, height, image: (await sharp(file).flatten({ background: '#000' }).resize({ width: PICTURE, height: PICTURE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()).toString('base64') };
  } catch { throw new Error(`${file} is no picture that can be read`); }
}

/** The effects of one game. */
class Effects {
  constructor(private readonly dir: string, private readonly kit: GameEffectKitResponse, private readonly player: EffectPlayer) {}
  file(name: string): string { return `${this.kit.folder}/${name}.json`; }
  art(part: string): string { return `${this.kit.folder}/art/${part}.png`; }
  private there(file: string): Promise<boolean> { return lstat(inProject(this.dir, file)).then(info => info.isFile(), () => false); }
  has(name: string): Promise<boolean> { return this.there(this.file(name)); }
  async names(): Promise<string[]> {
    const files = await readdir(inProject(this.dir, this.kit.folder), { withFileTypes: true }).catch(() => []);
    return files.filter(file => file.isFile() && file.name.endsWith('.json')).map(file => file.name.slice(0, -5)).filter(isGameEffectName).sort();
  }
  async read(name: string): Promise<GameEffect> {
    const text = await readFile(inProject(this.dir, this.file(name)), 'utf8').catch(() => { throw new Error(`There is no ${this.file(name)}. Start one with \`${CLI} game effect add <setup> --as ${name}\``); });
    try { return JSON.parse(text.replace(/^\uFEFF/u, '')) as GameEffect; } catch (error) { throw new Error(`${this.file(name)} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  }
  /** The effect with those that it uses in their place, and what keeps them from playing. */
  async whole(name: string): Promise<{ effect: GameEffect; faults: string[] }> {
    const files = new Map<string, GameEffect>(), faults: string[] = [];
    const load = async (one: string): Promise<GameEffect> => {
      const effect = await this.read(one), wrong = gameEffectFaults(effect, this.player);
      files.set(one, effect);
      faults.push(...wrong.map(fault => one === name ? fault : `${this.file(one)}: ${fault}`));
      if (!wrong.length) for (const used of gameEffectUses(effect)) if (!files.has(used)) { if (await this.has(used)) await load(used); else faults.push(`"use" names ${used}, and there is no ${this.file(used)}`); }
      return effect;
    };
    const effect = await load(name);
    if (faults.length) return { effect, faults };
    try {
      const whole = this.player.whole(effect, one => files.get(one)!, [name]);
      return { effect: whole, faults: whole === effect ? [] : gameEffectFaults(whole, this.player, true) };
    } catch (error) { return { effect, faults: [error instanceof Error ? error.message : String(error)] }; }
  }
  async sound(name: string): Promise<GameEffect> {
    const { effect, faults } = await this.whole(name);
    if (faults.length) throw new Error(`${this.file(name)}: ${faults.join('; ')}`);
    return effect;
  }
  async check(name: string): Promise<GameEffectReport> {
    const { effect, faults } = await this.whole(name), missing: string[] = [];
    if (!faults.length) for (const part of gameEffectParts(effect)) if (!await this.there(this.art(part))) missing.push(part);
    return { name, file: this.file(name), ok: !faults.length, faults, missing };
  }
  /** GDScript would take seconds to work the noise out, so the Godot player reads it. */
  async noise(file: string): Promise<void> {
    const size = 256;
    if (!await this.there(file)) await writeWhole(inProject(this.dir, file), await sharp(this.player.noise(size), { raw: { width: size, height: size, channels: 4 } }).removeAlpha().png().toBuffer());
  }
  /** The largest every part is ever drawn, over all effects. */
  async largest(): Promise<Map<string, number>> {
    const most = new Map<string, number>(), top = (value: unknown): number => typeof value === 'number' ? value : Array.isArray(value) ? Math.max(...value.map(one => Array.isArray(one) ? Number(one[1]) : Number(one))) : 1;
    for (const name of await this.names()) {
      const found = await this.whole(name).catch(() => null);
      if (!found || found.faults.length) continue;
      for (const layer of found.effect.layers) for (const part of [layer.art ?? []].flat()) most.set(part, Math.max(most.get(part) ?? 0, top(layer.size ?? 100) * top(layer.grow) * top(layer.wide)));
    }
    return most;
  }
  /** The painted parts there are, small enough to send. */
  async pictures(effects: readonly GameEffect[]): Promise<Record<string, string>> {
    const arts: Record<string, string> = {};
    for (const part of new Set(effects.flatMap(gameEffectParts))) if (await this.there(this.art(part))) arts[part] = (await sharp(inProject(this.dir, this.art(part))).resize({ width: PART, height: PART, fit: 'inside', withoutEnlargement: true }).png().toBuffer()).toString('base64');
    return arts;
  }
}

function tell({ effects, written, player, setups, notes }: GameEffectResult, first: string | undefined): string[] {
  return [
    ...(first === undefined ? [`Setups to start from: ${setups!.join(', ')}.`, ...(effects.length ? [] : ['This game has no effects yet.'])] : []),
    ...(written ? [`Written: ${written.join(', ')}.`] : []),
    ...effects.flatMap(({ file, faults, missing, drawing, seconds, most, size, dials, shapes }) => [
      `${file}${seconds === undefined ? '' : `: ${seconds} s, at most ${most} pieces at once, reaches over ${size!.join(' by ')} pixels`}`,
      ...faults.map(fault => `  - ${fault}.`),
      ...(missing.length ? [`  Still to paint: ${missing.join(', ')}.`] : []),
      ...(dials ? [`  Drawn with ${Object.entries(dials).map(([dial, [low, high]]) => low === high ? `${dial} at ${low}` : `${dial} from ${low} to ${high}`).join(', then ')}. In the game its code turns them.`] : []),
      ...(shapes ?? []).map(({ name, trail }) => `  The game gives it the shape "${name}" in every frame. Here ${trail ? 'a swinging blade' : 'an oval as tall as a figure'} stands in for it.`),
      ...(drawing ? [`  Look at ${drawing}. It is flat, so what lies on the ground or behind a figure covers it there.`] : []),
    ]),
    ...(notes ?? []),
    ...(player ? [player.state === 'changed' ? `${player.file} was changed by hand and stays as it is.` : `The game plays its effects with ${player.file}.`] : []),
  ];
}
