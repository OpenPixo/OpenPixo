import { createHash, randomBytes } from 'node:crypto';
import nodeModule from 'node:module';
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCT_CLI_NAME, type EngineProfile } from '@openpixo/contracts';
import { resolveSafeReal } from '../projects.js';
import { renameHeld } from '../held-rename.js';
import { isWebProject, webProjectCwd } from '../publish/web-project.js';

const NOTE = /^(?:#|\/\/) [^\n]*sha256=([0-9a-f]{64})[^\n]*\n/u;
const plain = (text: string) => text.replace(/\r\n/gu, '\n');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const isFolder = (dir: string) => lstat(dir).then(info => info.isDirectory(), () => false);
export const inProject = (projectDir: string, relative: string): string => path.join(projectDir, ...relative.split('/'));

/** Validate both caller paths and any existing directory links before reading or creating SDK files. */
export function gamePath(projectDir: string, file: string): Promise<string> {
  return resolveSafeReal(projectDir, path.relative(projectDir, path.resolve(projectDir, file)).split(path.sep).join('/'), { baseDir: projectDir });
}

export async function writeWhole(file: string, data: string | Buffer): Promise<void> {
  const part = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  try { await writeFile(part, data); await renameHeld(part, file); } catch (error) { await rm(part, { force: true }); throw error; }
}

/** A folder of data that the game's engine loads files from, such as `maps`. Relative to the project. */
export async function gameDataFolder(projectDir: string, profile: EngineProfile, name: string): Promise<string> {
  if (profile.engine === 'godot') return path.posix.join(path.posix.dirname(profile.evidence.find(file => file === 'project.godot' || file.endsWith('/project.godot')) ?? 'project.godot'), name);
  if (!isWebProject(profile, projectDir)) return name;
  const game = webProjectCwd(profile), dir = inProject(projectDir, game);
  // A bundler serves `public` as the root of the page. A plain page serves its own folder.
  const served = await isFolder(path.join(dir, 'public')) || /\bvite\b/u.test(await readFile(await gamePath(projectDir, path.join(dir, 'package.json')), 'utf8').catch(() => ''));
  return path.posix.join(game, served ? 'public' : '.', name);
}

/** TypeScript of the SDK for a game or a check that runs plain JavaScript. */
export function asJavaScript(source: string): string {
  const strip = (nodeModule as unknown as { stripTypeScriptTypes?: (code: string) => string }).stripTypeScriptTypes;
  if (!strip) throw new Error('This version of Node cannot turn the file into JavaScript. Add a tsconfig.json to the game, or update OpenPixo.');
  return strip(source);
}
export const readSdkFile = async (sdkDir: string, home: string, ...file: string[]): Promise<string> => plain(await readFile(path.join(sdkDir, home, ...file), 'utf8'));

export interface GameSdkFile { file: string; text: string }
/** A file of the SDK as a game in this engine takes it. The first line records what it was, so that one somebody changed is left alone. */
export async function gameSdkFile({ projectDir, sdkDir, profile, home, godot, web, godotFolder, command }: {
  projectDir: string; sdkDir: string; profile: EngineProfile; home: string; godot: string; web: string; godotFolder: string; command: string;
}): Promise<GameSdkFile | null> {
  const note = (comment: string, body: string) => `${comment} Added by "${PRODUCT_CLI_NAME} ${command}", which keeps this file up to date. Changing it stops updates. sha256=${hash(body)}\n${body}`;
  if (profile.engine === 'godot') return { file: path.posix.join(godotFolder, godot), text: note('#', await readSdkFile(sdkDir, home, 'godot', godot)) };
  if (!isWebProject(profile, projectDir)) return null;
  const game = webProjectCwd(profile), dir = inProject(projectDir, game), source = await readSdkFile(sdkDir, home, 'web', `${web}.ts`);
  const typed = await lstat(path.join(dir, 'tsconfig.json')).then(() => true, () => false) || /"typescript"\s*:/u.test(await readFile(await gamePath(projectDir, path.join(dir, 'package.json')), 'utf8').catch(() => ''));
  const folder = await isFolder(path.join(dir, 'src')) ? 'src' : '.';
  return typed ? { file: path.posix.join(game, folder, `${web}.ts`), text: note('//', source) } : { file: path.posix.join(game, folder, `${web}.js`), text: note('//', asJavaScript(source)) };
}

export async function installGameSdkFile(projectDir: string, { file, text }: GameSdkFile): Promise<'installed' | 'current' | 'changed'> {
  const target = await gamePath(projectDir, file), before = await readFile(target, 'utf8').then(plain, (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (before === text) return 'current';
  if (before !== null && NOTE.exec(before)?.[1] !== hash(before.replace(NOTE, ''))) return 'changed';
  await writeWhole(target, text);
  return 'installed';
}
