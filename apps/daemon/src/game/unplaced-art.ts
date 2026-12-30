import path from 'node:path';
import type { EngineProfile, GameLookUnplaced } from '@openpixo/contracts';
import { isWebProject, webProjectCwd } from '../publish/web-project.js';
import { readGameFiles, type GameText } from './shipping/files.js';

const FILE = String.raw`(?:res://)?[\w@./ -]+\.(?:png|webp|jpe?g)`, QUOTED = new RegExp(String.raw`(['"\x60])(${FILE})\1`, 'giu');
const LOADS = /\b(?:pre)?load\w*\b|\.load\b/iu, SHOWS = /\badd\.|\bdraw|\bTextureRect\b|\bSprite2D\b|\.texture\b/u;
/** The words of a row that only says under which name a picture is loaded. A row with a place or a price is read by the game itself. */
const PLAIN = new Set(['key', 'url', 'path', 'file', 'src', 'texture', 'tex', 'image', 'img', 'load', 'preload']);
/** How far below its first line a loop still belongs to it. */
const LOOP_LINES = 6, SHORTEST = 5;

/**
 * Pictures the game loads and never uses. Two fallen trunks were painted and loaded for r2-escape-run
 * (2026-12-30, src/game/assets.ts:52), and where they belong the player ran over brown bars drawn in code.
 *
 * Only what is certain: the name under which a picture is loaded stands nowhere else in the game, no code puts names of
 * that kind together, and the list it stands in is read by nothing but the loading. Everything else is passed over.
 */
export async function unplacedArt(projectDir: string, profile: EngineProfile): Promise<GameLookUnplaced[]> {
  const godot = profile.engine === 'godot', root = godot ? path.posix.dirname(profile.evidence.find(file => /(?:^|\/)project\.godot$/u.test(file)) ?? 'project.godot') : isWebProject(profile, projectDir) ? webProjectCwd(profile) : null;
  if (root === null) return [];
  const { texts, pictures } = await readGameFiles(path.join(projectDir, ...root.split('/')), godot);
  return findUnplacedArt(texts, pictures).map(one => ({ ...one, file: path.posix.join(root, one.file), picture: path.posix.join(root, one.picture) }));
}

export function findUnplacedArt(texts: readonly GameText[], pictures: readonly string[]): GameLookUnplaced[] {
  const code = texts.filter(({ file }) => /\.(?:gd|cs|[cm]?[jt]sx?)$/iu.test(file) && !/\.(?:test|spec|d)\.\w+$/iu.test(file)), found: GameLookUnplaced[] = [];
  const all = texts.map(({ text }) => plain(text)).join('\n'), built = buildsNames(code);
  const said = new Set(code.flatMap(({ text }) => [...text.matchAll(/(["'\x60])([\w./:-]{2,60})\1/gu)].map(match => plain(match[2]!))));
  const begins = (key: string) => [...key.matchAll(/[-_.:/]|(?<=\D)(?=\d)/gu)].some(({ index }) => index > 1 && said.has(plain(key.slice(0, index))));
  for (const { file, text } of code) {
    const lines = text.split(/\r?\n/u);
    for (const [index, line] of lines.entries()) {
      const files = [...line.matchAll(QUOTED)]; if (files.length !== 1) continue;
      const wanted = files[0]![2]!.replace(/^res:\/\//u, '').replace(/^\.?\//u, ''), picture = pictures.find(one => one === wanted || one === `public/${wanted}`); if (!picture) continue;
      const name = nameOf(line, files[0]![2]!); if (!name || plain(name.key).length < SHORTEST) continue;
      // The name or the file is spoken of somewhere else: in code, a scene or the data of a level.
      if ([name.key, path.posix.basename(wanted).replace(/\.\w+$/u, '')].some(word => times(all, plain(word)) > times(plain(line), plain(word)))) continue;
      if (begins(name.key) || built.some(pattern => pattern.test(name.key)) || name.row && !onlyLoaded(code, lines, index)) continue;
      found.push({ name: name.key, picture, file, line: index + 1 });
    }
  }
  return found;
}

const plain = (text: string): string => text.toLowerCase().replaceAll(/[-_]/gu, '');
const times = (text: string, word: string): number => text.split(word).length - 1;

/** The name a line gives its picture: `load.image('x', 'x.png')`, `const X := preload("x.png")` or a row of a list. */
function nameOf(line: string, file: string): { key: string; row: boolean } | null {
  const escaped = file.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&'), quoted = String.raw`['"\x60]${escaped}['"\x60]`;
  const loaded = new RegExp(String.raw`\bload\.(?:image|spritesheet)\(\s*(['"\x60])([^'"\x60$]+)\1\s*,\s*${quoted}`, 'u').exec(line); if (loaded) return { key: loaded[2]!, row: false };
  const held = new RegExp(String.raw`^\s*(?:export\s+|static\s+|@onready\s+)*(?:const|let|var)\s+(\w+)\b[^='"]*=\s*(?:(?:pre)?load\(\s*)?${quoted}\s*\)?\s*;?\s*$`, 'u').exec(line); if (held) return { key: held[1]!, row: false };
  const strings = [...line.matchAll(/(['"`])([^'"`]*)\1/gu)].map(match => match[2]!).filter(text => text !== file), words = line.replaceAll(/(['"`])[^'"`]*\1/gu, ' ').match(/[A-Za-z_]\w*|\d+/gu) ?? [];
  const other = words.filter(word => !PLAIN.has(word));
  if (strings.length === 1 && !other.length && !/^[\s\W]*$/u.test(strings[0]!) && /[:,]/u.test(line)) return { key: strings[0]!, row: true };
  return !strings.length && other.length === 1 && new RegExp(String.raw`^\s*${other[0]}\s*:`, 'u').test(line) ? { key: other[0]!, row: true } : null;
}

/** Whether everything that reads the list around this line loads pictures with it. */
function onlyLoaded(code: readonly GameText[], lines: readonly string[], index: number): boolean {
  const indent = (line: string) => /^\s*/u.exec(line)![0].length;
  let list: string | undefined, from = index;
  while (--from >= 0) { const line = lines[from]!; if (!line.trim() || indent(line) >= indent(lines[index]!)) continue; list = /^\s*(?:export\s+|static\s+)*(?:const|let|var)\s+(\w+)\b.*[[{(]\s*$/u.exec(line)?.[1]; break; }
  if (!list) return false;
  const word = new RegExp(String.raw`\b${list}\b`, 'u'); let loops = 0;
  for (const { text } of code) {
    const rows = text.split(/\r?\n/u);
    for (const [at, row] of rows.entries()) {
      if (!word.test(row) || new RegExp(String.raw`(?:const|let|var)\s+${list}\b`, 'u').test(row) || /^\s*(?:import|export)\b/u.test(row) || new RegExp(String.raw`^\s*${list},?\s*$`, 'u').test(row)) continue;
      const loop = rows.slice(at, at + LOOP_LINES).join('\n'); if (!LOADS.test(loop) || SHOWS.test(loop)) return false;
      loops++;
    }
  }
  return loops > 0;
}

/** Every way the game puts a name together while it runs, as a pattern of the names that can come of it. */
function buildsNames(code: readonly GameText[]): RegExp[] {
  const ways = new Set<string>(), literal = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&'), any = '\u0000';
  for (const { text } of code) {
    for (const [, body] of text.matchAll(/`([^`\n]*\$\{[^`\n]*)`/gu)) ways.add(body!.replaceAll(/\$\{(?:[^{}]|\{[^{}]*\})*\}/gu, any));
    for (const [, , body] of text.matchAll(/(["'])((?:(?!\1)[^\n])*%[\d.]*[sdi](?:(?!\1)[^\n])*)\1/gu)) ways.add(body!.replaceAll(/%[\d.]*[sdi]/gu, any));
    for (const [, , body] of text.matchAll(/(["'])((?:(?!\1)[^\n])*\{\w*\}(?:(?!\1)[^\n])*)\1/gu)) ways.add(body!.replaceAll(/\{\w*\}/gu, any));
    for (const [, , body] of text.matchAll(/(["'])((?:(?!\1)[^\n])+)\1\s*\+/gu)) ways.add(body! + any);
    for (const [, , body] of text.matchAll(/\+\s*(["'])((?:(?!\1)[^\n])+)\1/gu)) ways.add(any + body!);
  }
  // `${a}-${b}` could be any name. There its first part has to be in the code as well, which `begins` looks for.
  return [...ways].filter(way => /\p{L}/u.test(way)).map(way => new RegExp(`^${way.split(any).map(literal).join('.+')}$`, 'iu'));
}
