import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PICTURE_GODOT_DIR, GAME_PICTURE_PLAYER_DIR, PRODUCT_CLI_NAME, type GamePicturePlayerResponse } from '@openpixo/contracts';

const NOTE = /^\/\/ [^\n]*sha256=([0-9a-f]{64})[^\n]*\n/u;
const plain = (text: string) => text.replace(/\r\n/gu, '\n').replace(NOTE, '');
const hash = (files: GamePicturePlayerResponse['files']) =>
  files.filter(file => file.name.endsWith('.ts')).reduce((sum, file) => sum.update(`${file.name}\n${plain(file.text)}`), createHash('sha256')).digest('hex');

/** The script and the guide that belong to the cuts of a Godot game. They are always the newest ones. */
export async function installGodotPicture(gameDir: string, files: GamePicturePlayerResponse['files']): Promise<void> {
  const dir = path.join(gameDir, ...GAME_PICTURE_GODOT_DIR.split('/'));
  await mkdir(dir, { recursive: true });
  for (const { name, text } of files) {
    if (path.basename(name) !== name) throw new Error('The files for the cut picture could not be read');
    await writeFile(path.join(dir, name), text);
  }
}

/**
 * Puts the player of cut pictures into a Phaser game, or brings it up to date. The first line of its
 * index records what it was, so that one somebody changed is recognised and left alone.
 */
export async function installPicturePlayer(gameDir: string, files: GamePicturePlayerResponse['files']): Promise<'installed' | 'current' | 'changed'> {
  const dir = path.join(gameDir, ...GAME_PICTURE_PLAYER_DIR.split('/')), index = path.join(dir, 'index.ts'), now = hash(files);
  const before = await readFile(index, 'utf8').catch(() => null), recorded = before === null ? null : NOTE.exec(before.replace(/\r\n/gu, '\n'))?.[1];
  if (before !== null) {
    if (recorded === now) return 'current';
    const present = await Promise.all(files.map(async ({ name }) => ({ name, text: await readFile(path.join(dir, name), 'utf8').catch(() => '') })));
    // Files that are new in this version were not there to be changed.
    if (recorded !== hash(present.filter(file => file.text))) return 'changed';
  }
  await mkdir(dir, { recursive: true });
  for (const { name, text } of files) {
    if (path.basename(name) !== name) throw new Error('The picture player could not be read');
    await writeFile(path.join(dir, name), name === 'index.ts' ? `// Added by "${PRODUCT_CLI_NAME} game picture", which keeps this folder up to date. Changing a file stops updates. sha256=${now}\n${plain(text)}` : text);
  }
  return 'installed';
}
