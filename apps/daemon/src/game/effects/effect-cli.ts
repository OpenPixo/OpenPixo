import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_EFFECT_GLOW, GAME_EFFECT_WORK_DIR, PRODUCT_CLI_NAME, gameEffectFaults, gameEffectGoesOn, gameEffectParts, isGameEffectName, type GameEffect, type GameEffectKitResponse, type GameEffectReport, type GameEffectResult,
  type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { inProject, installGameSdkFile, writeWhole } from '../sdk-file.js';
import { cutSheet } from './cut.js';
import { drawEffect, glow, readArt, standIn, type Art } from './draw.js';
import { filmEffect } from './film.js';

const CLI = PRODUCT_CLI_NAME;
export const GAME_EFFECT_USAGE = `${CLI} game effect [<name>] [--over <picture> [--zoom <n>]] [--at x,y] [--size <n>] [--aim <degrees>] [--from x,y --speed <pixels a second>] [--then <name>] [--project <id>] [--json]
       ${CLI} game effect add <setup> [--as <name>]
       ${CLI} game effect cut <sheet.png> --grid <columns>x<rows> --names a,b,-,c [--light]
  Blows, explosions, spells and shots made of painted pieces that each have their own time. One file for each: effects/<name>.json (public/effects/ in a web game with a build step), its pictures in effects/art/.
    add puts a setup to start from into the game, and the code that plays effects. Without a name the command lists the setups and the effects of the game.
    <name> checks the effect and draws 12 of its moments in one picture. Parts that are not painted yet are plain blobs there, so that sizes and timing can be settled first.
      --over draws it over a picture of the game, such as a frame of a playtest. --at is then the spot in that picture, --zoom how many of its pixels one pixel of the game takes (default 1).
      --from makes it fly from there to --at, and --then plays another effect where it arrives.
    cut turns a painted sheet into parts, trimmed and as large as the effects need them. --names go row by row, - skips a cell. --light is for light painted on black, everything else is made with --transparent.
  Exits with 1 while something is wrong.`;

const pair = (text: string | undefined, name: string): [number, number] | undefined => {
  if (text === undefined) return undefined;
  const parts = text.split(',').map(Number);
  if (parts.length !== 2 || !parts.every(Number.isFinite)) throw new Error(`--${name} takes two numbers, such as 640,400`);
  return parts as [number, number];
};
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
      over: { type: 'string' }, zoom: { type: 'string' }, at: { type: 'string' }, size: { type: 'string' }, aim: { type: 'string' }, from: { type: 'string' }, speed: { type: 'string' }, then: { type: 'string' }, as: { type: 'string' },
      grid: { type: 'string' }, names: { type: 'string' }, light: { type: 'boolean' }, project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID, [first, second] = positionals, usage = () => new Error(`Usage: ${GAME_EFFECT_USAGE}`);
    if (positionals.length > (first === 'add' || first === 'cut' ? 2 : 1)) throw usage();
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_EFFECT_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
    const get = async <T>(url: string): Promise<T> => {
      const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}${url}`, { headers: { Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
      return data;
    };
    const [{ projectDir }, kit] = [await get<GameVerifyContext>('/game/verify/context'), await get<GameEffectKitResponse>('/game/effects/kit')], game = new Effects(projectDir, kit);
    // `projectile-hit` comes along with `projectile`.
    const setups = Object.keys(kit.setups).filter(name => !(name.endsWith('-hit') && name.slice(0, -4) in kit.setups)), result: GameEffectResult = { effects: [], setups };

    if (first === 'add') {
      if (!second || !setups.includes(second)) throw new Error(`Choose a setup: ${setups.join(', ')}`);
      const name = values.as ?? second;
      if (!isGameEffectName(name) || ['add', 'cut'].includes(name)) throw new Error('--as takes a name in lowercase letters, numbers, - and _');
      const files = [second, `${second}-hit`].filter(setup => setup in kit.setups).map(setup => ({ name: name + setup.slice(second.length), text: kit.setups[setup]! }));
      for (const file of files) if (await game.has(file.name)) throw new Error(`${game.file(file.name)} is there already. Change it, or choose another name with --as`);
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
      const name = path.basename(first.replaceAll('\\', '/'), '.json'), at = pair(values.at, 'at'), from = pair(values.from, 'from'), over = values.over === undefined ? null : path.resolve(projectDir, values.over);
      if (!isGameEffectName(name)) throw usage();
      if (values.zoom !== undefined && !over) throw new Error('--zoom belongs to --over');
      const report = await game.check(name), effect = report.ok ? await game.read(name) : null;
      if (effect) {
        const zoom = above(values.zoom, 'zoom', 1), then = values.then === undefined ? undefined : await game.sound(values.then), picture = over ? await readPicture(over) : null;
        const inGame = ([x, y]: [number, number]): [number, number] => [x / zoom, y / zoom], end = at ? inGame(at) : picture ? inGame([picture.width / 2, picture.height / 2]) : [0, 0] as [number, number];
        // Something that flies is shown flying, also when nobody says from where.
        const aim = Number(values.aim ?? 0) * Math.PI / 180, start = from ? inGame(from) : gameEffectGoesOn(effect) && effect.layers.some(layer => layer.aimed) ? [end[0] - 340 * Math.cos(aim), end[1] - 340 * Math.sin(aim)] as const : undefined;
        if (!Number.isFinite(aim)) throw new Error('--aim takes degrees: 0 points right, -90 up');
        const arts = await game.pictures([effect, ...(then ? [then] : [])]);
        const frames = await filmEffect(kit.script, effect, { at: end, from: start, speed: above(values.speed, 'speed', 700), then, size: above(values.size, 'size', 1), aim }, art => arts.get(art)?.width ?? 0);
        const sheet = await drawEffect(frames, arts, { over, zoom, flies: start !== undefined });
        report.drawing = `${GAME_EFFECT_WORK_DIR}/${name}.jpg`;
        Object.assign(report, { seconds: sheet.seconds, most: sheet.most, size: sheet.size });
        await writeWhole(inProject(projectDir, report.drawing), sheet.image);
      }
      result.effects.push(report);
    } else for (const name of await game.names()) result.effects.push(await game.check(name));

    if (result.effects.length && kit.player) result.player = { file: kit.player.file, state: await installGameSdkFile(projectDir, kit.player) };
    if (!kit.player) result.notes = [...result.notes ?? [], 'There is no player for this engine. The file format is plain enough to play it with code of your own.'];
    if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); else console.log(tell(result, first).join('\n'));
    if (result.effects.some(report => !report.ok)) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

async function readPicture(file: string): Promise<{ width: number; height: number }> {
  return readArt(file).catch(() => { throw new Error(`${file} is no picture that can be read`); });
}

/** The effects of one game. */
class Effects {
  constructor(private readonly dir: string, private readonly kit: GameEffectKitResponse) {}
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
  async sound(name: string): Promise<GameEffect> {
    const report = await this.check(name);
    if (!report.ok) throw new Error(`${report.file}: ${report.faults.join('; ')}`);
    return this.read(name);
  }
  async check(name: string): Promise<GameEffectReport> {
    const effect = await this.read(name), faults = gameEffectFaults(effect), missing: GameEffectReport['missing'] = [];
    if (!faults.length) for (const part of gameEffectParts(effect)) {
      if (await this.there(this.art(part))) continue;
      if (part === GAME_EFFECT_GLOW) { await writeWhole(inProject(this.dir, this.art(part)), await glow()); continue; }
      const paint = effect.paint?.[part];
      missing.push({ part, ...(paint ? { paint } : {}) });
    }
    return { name, file: this.file(name), ok: !faults.length, faults, missing };
  }
  /** The largest every part is ever drawn, over all effects. */
  async largest(): Promise<Map<string, number>> {
    const most = new Map<string, number>(), top = (value: unknown): number => typeof value === 'number' ? value : Array.isArray(value) ? Math.max(...value.map(one => Array.isArray(one) ? Number(one[1]) : Number(one))) : 1;
    for (const name of await this.names()) {
      const effect = await this.read(name).catch(() => null);
      if (!effect || gameEffectFaults(effect).length) continue;
      for (const layer of effect.layers) for (const part of [layer.art].flat()) most.set(part, Math.max(most.get(part) ?? 0, top(layer.size ?? 100) * top(layer.grow) * top(layer.wide)));
    }
    return most;
  }
  async pictures(effects: readonly GameEffect[]): Promise<Map<string, Art>> {
    const arts = new Map<string, Art>();
    for (const { layers } of effects) for (const layer of layers) for (const part of [layer.art].flat()) {
      if (arts.has(part)) continue;
      const file = this.art(part);
      arts.set(part, await readArt(await this.there(file) ? await readFile(inProject(this.dir, file)) : standIn(layer.light === true)));
    }
    return arts;
  }
}

function tell({ effects, written, player, setups, notes }: GameEffectResult, first: string | undefined): string[] {
  return [
    ...(first === undefined ? [`Setups to start from: ${setups!.join(', ')}.`, ...(effects.length ? [] : ['This game has no effects yet.'])] : []),
    ...(written ? [`Written: ${written.join(', ')}.`] : []),
    ...effects.flatMap(({ file, faults, missing, drawing, seconds, most, size }) => [
      `${file}${seconds === undefined ? '' : `: ${seconds} s, at most ${most} pieces at once, reaches over ${size!.join(' by ')} pixels`}`,
      ...faults.map(fault => `  - ${fault}.`),
      ...(missing.length ? ['  Still to paint:', ...missing.map(({ part, paint }) => `  - ${part}${paint ? `: ${paint}` : ''}`)] : []),
      ...(drawing ? [`  Look at ${drawing}. It is flat, so what lies on the ground or behind a figure covers it there.`] : []),
    ]),
    ...(notes ?? []),
    ...(player ? [player.state === 'changed' ? `${player.file} was changed by hand and stays as it is.` : `The game plays its effects with ${player.file}.`] : []),
  ];
}
