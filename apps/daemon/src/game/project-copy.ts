import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, readdir, realpath, rmdir, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';

const MAX_ENTRIES = 100_000;
const MAX_BYTES = 4 * 1024 ** 3;
/** Signing keys and logs are never part of running a game. */
const PRIVATE_FILE = /\.(?:pem|p12|pfx|keystore|jks|key|log)$/iu;

const isOutside = (relative: string) => path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep);

export interface GameCopyOptions {
  /** What the error messages call the copy. */
  label: string;
  /** Leave this entry out. `relativeDir` is the lower-case folder it sits in, '' at the root. */
  skip: (name: string, relativeDir: string, isDirectory: boolean) => boolean;
  /** Installed packages: leave them out, or give the copy its own folder of links to the same files. */
  packages?: 'skip' | 'link';
}

/**
 * Copy a game so a check can run in it. A game file is never hard-linked, and nothing outside
 * the game's folder is followed, so whatever runs in the copy leaves the game alone.
 */
export async function copyGameFiles(source: string, destination: string, options: GameCopyOptions): Promise<{ files: number; bytes: number }> {
  let bytes = 0, entries = 0, files = 0;
  const refuse = (file: string) => new Error(`${options.label} require regular project files without links: ${path.relative(source, file).replaceAll('\\', '/')}`);
  async function walk(from: string, to: string): Promise<void> {
    await mkdir(to);
    const relativeDir = path.relative(source, from).toLowerCase();
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const name = entry.name.toLowerCase();
      const src = path.join(from, entry.name), dest = path.join(to, entry.name);
      if (name === 'node_modules') {
        if (options.packages === 'link') await linkPackages(src, dest);
        continue;
      }
      if (PRIVATE_FILE.test(name) || options.skip(name, relativeDir, entry.isDirectory())) continue;
      if (++entries > MAX_ENTRIES) throw new Error(`${options.label}: too many files in the copy`);
      const info = await lstat(src);
      if (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1) || (entry.isDirectory() && path.relative(src, await realpath(src)))) throw refuse(src);
      if (entry.isDirectory() && info.isDirectory()) await walk(src, dest);
      else if (entry.isFile() && info.isFile()) {
        bytes += info.size;
        if (bytes > MAX_BYTES) throw new Error(`${options.label}: the copy exceeds 4 GiB`);
        await copyFile(src, dest, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
        files++;
      } else throw refuse(src);
    }
  }
  if (!isOutside(path.relative(source, destination))) throw new Error(`${options.label}: the scratch folder must be outside the game`);
  await walk(source, destination);
  return { files, bytes };
}

/**
 * The game's installed packages for a copy of it: real folders holding hard links to the same
 * files, which takes no space and little time. A link to the whole folder would not do. The web
 * bundler keeps its cache in there, and two servers sharing one break each other, and it refuses
 * to serve fonts and styles whose real path is outside the game. Packages are only read, and a
 * hard link can be deleted without touching the original.
 */
async function linkPackages(from: string, to: string): Promise<void> {
  const root = await realpath(from);
  async function linkEntry(src: string, dest: string, top: boolean): Promise<void> {
    const name = path.basename(src);
    // Vite's and other tools' caches belong to the server that wrote them.
    if (top && (name.startsWith('.vite') || name === '.cache')) return;
    const info = await lstat(src);
    if (info.isDirectory()) { await walk(src, dest, false); return; }
    if (info.isFile()) {
      // Another drive, or a sandbox that allows no links: an ordinary copy does the same job.
      await link(src, dest).catch(() => copyFile(src, dest));
      return;
    }
    if (!info.isSymbolicLink()) return;
    // pnpm links each package to its store inside the same folder; point the copy at its own.
    const real = await realpath(src).catch(() => null);
    if (!real) return;
    const relative = path.relative(root, real);
    const target = isOutside(relative) ? real : path.join(to, relative);
    if ((await lstat(real)).isDirectory()) await symlink(target, dest, process.platform === 'win32' ? 'junction' : 'dir');
    else if (process.platform === 'win32') await copyFile(real, dest);
    else await symlink(target, dest);
  }
  async function walk(src: string, dest: string, top: boolean): Promise<void> {
    await mkdir(dest, { recursive: true });
    const names = await readdir(src);
    for (let at = 0; at < names.length; at += 32) {
      await Promise.all(names.slice(at, at + 32).map(name => linkEntry(path.join(src, name), path.join(dest, name), top)));
    }
  }
  await walk(root, to, true);
}

/**
 * Delete a copy. Links are removed as links, never followed: on Windows the packages of the copy
 * hold junctions, and following one that leads back into the game would delete the game's own files.
 */
export async function removeGameCopy(dir: string): Promise<void> {
  const info = await lstat(dir).catch(() => null);
  if (!info) return;
  if (!info.isDirectory()) { await unlink(dir); return; }
  const names = await readdir(dir);
  for (let at = 0; at < names.length; at += 32) {
    await Promise.all(names.slice(at, at + 32).map(name => removeGameCopy(path.join(dir, name))));
  }
  await rmdir(dir);
}
