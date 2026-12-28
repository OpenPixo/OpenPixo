import { createHash } from 'node:crypto';
import nodeModule from 'node:module';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCT_CLI_NAME, type EngineProfile, type GameMapReaderResponse } from '@openpixo/contracts';
import { isWebProject, webProjectCwd } from '../../publish/web-project.js';
import { inProject, mapFolder, writeWhole } from './files.js';

const HOME = 'openpixo-map';
const NOTE = /^(?:#|\/\/) [^\n]*sha256=([0-9a-f]{64})[^\n]*\n/u;
const plain = (text: string) => text.replace(/\r\n/gu, '\n');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const isFolder = (dir: string) => lstat(dir).then(info => info.isDirectory(), () => false);

/** The code a game reads its maps with. The first line records what it was, so that one somebody changed is left alone. */
export async function mapReader(projectDir: string, sdkDir: string, profile: EngineProfile): Promise<GameMapReaderResponse['reader']> {
  const note = (comment: string, body: string) => `${comment} Added by "${PRODUCT_CLI_NAME} game map", which keeps this file up to date. Changing it stops updates. sha256=${hash(body)}\n${body}`;
  if (profile.engine === 'godot') return { file: path.posix.join(await mapFolder(projectDir, profile), 'pixo_map.gd'), text: note('#', plain(await readFile(path.join(sdkDir, HOME, 'godot', 'pixo_map.gd'), 'utf8'))) };
  if (!isWebProject(profile, projectDir)) return null;
  const game = webProjectCwd(profile), dir = inProject(projectDir, game), source = plain(await readFile(path.join(sdkDir, HOME, 'web', 'pixo-map.ts'), 'utf8'));
  const typed = await lstat(path.join(dir, 'tsconfig.json')).then(() => true, () => false) || /"typescript"\s*:/u.test(await readFile(path.join(dir, 'package.json'), 'utf8').catch(() => ''));
  const home = await isFolder(path.join(dir, 'src')) ? 'src' : '.';
  if (typed) return { file: path.posix.join(game, home, 'pixo-map.ts'), text: note('//', source) };
  const strip = (nodeModule as unknown as { stripTypeScriptTypes?: (code: string) => string }).stripTypeScriptTypes;
  if (!strip) throw new Error('This version of Node cannot turn the map reader into JavaScript. Add a tsconfig.json to the game, or update OpenPixo.');
  return { file: path.posix.join(game, home, 'pixo-map.js'), text: note('//', strip(source)) };
}

export async function installMapReader(projectDir: string, { file, text }: NonNullable<GameMapReaderResponse['reader']>): Promise<'installed' | 'current' | 'changed'> {
  const target = inProject(projectDir, file), before = await readFile(target, 'utf8').then(plain, () => null);
  if (before === text) return 'current';
  if (before !== null && NOTE.exec(before)?.[1] !== hash(before.replace(NOTE, ''))) return 'changed';
  await writeWhole(target, text);
  return 'installed';
}
