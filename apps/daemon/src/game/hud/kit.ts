import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { GAME_HUD_DIR, GAME_HUD_PARTS, GAME_HUD_STYLES, checkedGameHudManifest, gameHudStyleFaults, type EngineProfile, type GameHudFileState, type GameHudInstalled, type GameHudManifest, type GameHudPart, type GameHudPreset, type GameHudPreviewRequest,
  type GameHudPreviewSide, type GameHudStyle } from '@openpixo/contracts';
import { ENGINE_NAMES, webProjectCwd } from '../../publish/web-project.js';
import { gameDataFolder, gamePath, gameSdkFile, readSdkFile, type GameSdkFile } from '../sdk-file.js';
import { readGameFiles } from '../shipping/files.js';

const HOME = 'openpixo-hud';
/** The file that draws a part. A bar and hearts share one. */
const CODE: Record<GameHudPart, { web: string; godot: string }> = {
  'damage-numbers': { web: 'pixo-labels', godot: 'pixo_labels.gd' }, 'health-bar': { web: 'pixo-health', godot: 'pixo_health.gd' }, hearts: { web: 'pixo-health', godot: 'pixo_health.gd' },
};
const OURS = /(?:^|\/)pixo[-_](?:labels|health)\.(?:[jt]s|gd)$/u, TESTS = /\.(?:test|spec)\.\w+$/u;
/** What a file of the game says when it draws this part. The file name alone does not tell a bar from hearts. */
const MENTIONS: Record<GameHudPart, RegExp> = {
  'damage-numbers': /\bpixo[-_]labels\b|\bphaserLabels\b|\bPixoLabels\b/u, 'health-bar': /\bphaserHealthBar\b|\bcreateHealthView\b|\bPixoHealthBar\b/u, hearts: /\bphaserHearts\b|\bheartSockets\b|\bPixoHearts\b/u,
};

export class GameHudError extends Error { constructor(readonly status: 400 | 403 | 404 | 409, message: string) { super(message); } }

/** One game, and the bundled `game-sdk` folder. */
export interface HudGame { projectDir: string; sdkDir: string; profile: EngineProfile }

export const hudManifest = async (sdkDir: string): Promise<GameHudManifest> => checkedGameHudManifest(JSON.parse(await readSdkFile(sdkDir, HOME, 'presets.json')));
export const presetsFor = ({ presets }: GameHudManifest, { engine }: EngineProfile): GameHudPreset[] => presets.filter(one => one.engines.includes(engine));
export function hudPreset(manifest: GameHudManifest, profile: EngineProfile, id: string): GameHudPreset {
  const mine = presetsFor(manifest, profile), found = manifest.presets.find(one => one.id === id), name = (engine: EngineProfile['engine']) => engine === 'phaser' ? 'Phaser' : ENGINE_NAMES[engine] ?? 'this kind of project';
  if (!found) throw new GameHudError(404, `There is no HUD preset "${id}".${mine.length ? ` Use one of ${mine.map(one => one.id).join(', ')}.` : ''}`);
  if (!mine.includes(found)) throw new GameHudError(400, `The HUD preset "${id}" works in ${found.engines.map(name).join(' and ')}, not in ${name(profile.engine)}.`);
  return found;
}

const plain = (text: string) => text.replace(/\r\n/gu, '\n');
/** Git changes line ends on Windows. That is nobody's edit. */
export const textHash = (text: string): string => createHash('sha256').update(plain(text)).digest('hex');

/** A file of the game as it is now, or where it would go. `folders` are missing and would be made for it, the innermost first. */
export interface HudFile { file: string; path: string; bytes: Buffer | null; text: string | null; folders: string[] }
/** Refuses a place that leaves the project or cannot hold a file, before anything is written. */
export async function lookAt(projectDir: string, file: string): Promise<HudFile> {
  const target = await gamePath(projectDir, file), root = await realpath(projectDir), folders: string[] = [], named = (place: string) => path.relative(root, place).split(path.sep).join('/');
  for (let folder = path.dirname(target); ; folder = path.dirname(folder)) {
    const info = await stat(folder).catch(() => null);
    if (info?.isDirectory()) break;
    if (info) throw new GameHudError(409, `${named(folder)} is a file, so ${file} cannot be put into it.`);
    folders.push(named(folder));
  }
  const bytes = await readFile(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error.code === 'EISDIR' ? new GameHudError(409, `${file} is a folder.`) : error;
  });
  return { file, path: target, bytes, text: bytes && plain(bytes.toString('utf8')), folders };
}

/** Where a part lies in this game: the settings, and the code with what it should say. */
export async function hudPlaces({ projectDir, sdkDir, profile }: HudGame, part: GameHudPart): Promise<{ style: string; code: GameSdkFile }> {
  const folder = await gameDataFolder(projectDir, profile, GAME_HUD_DIR), code = await gameSdkFile({ projectDir, sdkDir, profile, home: HOME, ...CODE[part], godotFolder: folder, command: 'game hud apply' });
  if (!code) throw new GameHudError(400, 'There is no HUD code for this engine.');
  return { style: path.posix.join(folder, `${part}.json`), code };
}

/** The first line that `gameSdkFile` writes. It says what the rest was. */
const NOTE = /^(?:#|\/\/) [^\n]*sha256=([0-9a-f]{64})[^\n]*\n/u;
export const codeState = (text: string | null, wanted: string): GameHudFileState => text === null ? 'missing' : text === wanted ? 'current' : NOTE.exec(text)?.[1] === textHash(text.replace(NOTE, '')) ? 'outdated' : 'edited';

function parsed(text: string | null): Record<string, unknown> | null {
  try { const value: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/u, '')); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null; } catch { return null; }
}
const settingsOf = (part: GameHudPart, given: Record<string, unknown>): GameHudStyle => Object.fromEntries(Object.keys(GAME_HUD_STYLES[part]).flatMap(name => name in given ? [[name, given[name] as GameHudStyle[string]]] : []));
/** The settings as a file. What else stands in the one that is there belongs to the game and stays. */
export function styleText({ id, part, style }: Pick<GameHudPreset, 'id' | 'part' | 'style'>, version: unknown, before: string | null): string {
  const own = Object.entries(parsed(before) ?? {}).filter(([name]) => name !== 'preset' && name !== 'version' && !(name in GAME_HUD_STYLES[part]));
  return `${JSON.stringify({ preset: id, version, ...style, ...Object.fromEntries(own) }, null, 2)}\n`;
}
/** `written` are the hashes of settings that were put into this game before, also by an older version with other values. */
export function styleState(text: string | null, part: GameHudPart, { version, presets }: GameHudManifest, written: readonly string[]): GameHudFileState {
  if (text === null) return 'missing';
  const given = parsed(text), named = presets.find(one => one.part === part && one.id === given?.preset);
  if (named && text === styleText(named, version, text)) return 'current';
  return (named && Number.isInteger(given!.version) && text === styleText(named, given!.version, text)) || written.includes(textHash(text)) ? 'outdated' : 'edited';
}
export function styleFaults(text: string | null, part: GameHudPart): string[] {
  const given = parsed(text);
  return text === null ? [] : given ? gameHudStyleFaults(part, given) : ['The file is no readable JSON object.'];
}

/** The parts that other source files of the game mention. That is no proof that they work. */
export async function usedParts({ projectDir, profile }: HudGame): Promise<Set<GameHudPart>> {
  const godot = profile.engine === 'godot', root = godot ? path.posix.dirname(await gameDataFolder(projectDir, profile, GAME_HUD_DIR)) : webProjectCwd(profile);
  const texts = (await readGameFiles(path.join(projectDir, ...root.split('/')), godot)).texts.filter(({ file }) => !OURS.test(file) && !TESTS.test(file));
  return new Set(GAME_HUD_PARTS.filter(part => texts.some(({ text }) => MENTIONS[part].test(text))));
}

/** What is in the game already. Code without settings counts too, unless the other part that it draws has some. */
export async function installedHud(game: HudGame, manifest: GameHudManifest, written: readonly string[]): Promise<GameHudInstalled[]> {
  const looked = await Promise.all([...new Set(presetsFor(manifest, game.profile).map(one => one.part))].map(async part => {
    const places = await hudPlaces(game, part);
    return { part, places, style: await lookAt(game.projectDir, places.style), code: await lookAt(game.projectDir, places.code.file) };
  }));
  const there = looked.filter(({ style, code }, i) => style.text !== null || (code.text !== null && !looked.some((other, k) => other.code.file === code.file && (other.style.text !== null || k < i))));
  const used = there.length ? await usedParts(game) : null;
  return there.map(({ part, places, style, code }) => {
    const preset = parsed(style.text)?.preset;
    return {
      part, preset: typeof preset === 'string' ? preset.slice(0, 40) : null, faults: styleFaults(style.text, part), used: used!.has(part),
      style: { file: style.file, state: styleState(style.text, part, manifest, written) }, code: { file: code.file, state: codeState(code.text, places.code.text) },
    };
  });
}

/** What a number in this game means, by its own settings. Settings that nothing uses say nothing about the numbers it shows. */
export async function numbersShow({ projectDir }: HudGame, installed: readonly GameHudInstalled[]): Promise<unknown> {
  const mine = installed.find(one => one.part === 'damage-numbers' && one.used);
  return mine && parsed((await lookAt(projectDir, mine.style.file)).text)?.shows;
}

/** What a preview shows side by side. `current` is the file in the game for the part that is compared, or the only one there. */
export async function previewSides(game: HudGame, manifest: GameHudManifest, { presets }: GameHudPreviewRequest): Promise<GameHudPreviewSide[]> {
  const others = presets.filter(id => id !== 'current').map(id => hudPreset(manifest, game.profile, id)), sides = new Map<string, GameHudPreviewSide>(others.map(({ id, part, name, style }) => [id, { preset: id, part, name, style }]));
  if (presets.includes('current')) {
    const compared = new Set(others.map(one => one.part)), there: { part: GameHudPart; file: HudFile }[] = [];
    for (const part of new Set(presetsFor(manifest, game.profile).map(one => one.part))) {
      if (others.length && !compared.has(part)) continue;
      const file = await lookAt(game.projectDir, (await hudPlaces(game, part)).style);
      if (file.text !== null) there.push({ part, file });
    }
    if (!there.length) throw new GameHudError(404, others.length ? 'This game has no settings for what is compared yet. Leave "current" out.' : 'This game has no HUD settings yet. Name a preset.');
    if (there.length > 1) throw new GameHudError(400, `This game has settings for ${there.map(one => one.part).join(' and ')}. Name a preset of the one to look at beside "current".`);
    const { part, file } = there[0]!, faults = styleFaults(file.text, part);
    if (faults.length) throw new GameHudError(400, `${file.file} cannot be shown. ${faults.join(' ')}`);
    sides.set('current', { preset: 'current', part, name: { en: 'In the game now', zh: '游戏里现在的' }, style: settingsOf(part, parsed(file.text)!) });
  }
  const shown = presets.map(id => sides.get(id)!);
  if (new Set(shown.map(one => one.part === 'damage-numbers')).size > 1) throw new GameHudError(400, 'Compare damage numbers with damage numbers, and health with health.');
  return shown;
}
