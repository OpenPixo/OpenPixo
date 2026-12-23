import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveOnPath } from '../runtimes/executables.js';

/**
 * Node.js and npm where the search path does not lead.
 *
 * The daemon can have a Node.js without npm on PATH while a complete Node.js sits in
 * `C:\Program Files\nodejs`: a source build started with its own pinned Node.js, or an app
 * that was already open when the user installed Node.js. A PATH lookup alone then told people
 * who have Node.js to install it.
 *
 * An npm found this way is only used together with the Node.js beside it, for npm itself, for
 * the packages' scripts and for the game: npm of one Node.js version is never paired with
 * another version. So only a complete folder counts, and `packageManagerPathEnv` puts it first
 * on the child's PATH. Read-only: nothing is run.
 *
 * Packaged builds rarely get here: their PATH ends with the bundled Node.js, which has npm.
 */

const windows = process.platform === 'win32';
const NODE_FILE = windows ? 'node.exe' : 'node';
const NPM_FILE = windows ? 'npm.cmd' : 'npm';
const PACKAGE_MANAGER_FILE = /^(?:npm|pnpm|yarn|bun)(?:\.(?:exe|cmd|bat))?$/iu;

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

/** The folder of a Node.js with a working npm. An uninstall can leave `npm.cmd` without what it starts. */
function isCompleteNode(dir: string): boolean {
  return isFile(path.join(dir, NODE_FILE)) && isFile(path.join(dir, NPM_FILE))
    && (!windows || isFile(path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')));
}

/** Where the Node.js installer for Windows puts it. */
function installerFolder(): string | null {
  const programFiles = windows ? process.env.ProgramFiles?.trim() : undefined;
  return programFiles ? path.join(programFiles, 'nodejs') : null;
}

/** The Node.js the Windows installer made, for a daemon whose PATH has none. */
export function findInstalledNode(): string | null {
  const dir = installerFolder();
  return dir && isCompleteNode(dir) ? path.join(dir, NODE_FILE) : null;
}

/** npm beside the Node.js on PATH (or beside the file a link there points to), else in the installer's folder. */
export function findInstalledNpm(): string | null {
  const node = resolveOnPath('node');
  const dirs = [installerFolder()];
  if (node) {
    let real = node;
    try { real = realpathSync(node); } catch { /* the link leads nowhere */ }
    dirs.unshift(path.dirname(node), path.dirname(real));
  }
  const dir = dirs.find(candidate => candidate !== null && isCompleteNode(candidate));
  return dir ? path.join(dir, NPM_FILE) : null;
}

function searchDirs(): string[] {
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
}

function isOnPath(dir: string): boolean {
  // `path.relative` compares as the platform does, so case and a trailing slash do not matter on Windows.
  return searchDirs().some(entry => path.relative(entry, dir) === '');
}

/** The Node.js that belongs to a package manager found off PATH, or null when PATH decides as usual. */
export function nodeOfPackageManager(executable: string): string | null {
  const dir = path.dirname(executable);
  const node = path.join(dir, NODE_FILE);
  return PACKAGE_MANAGER_FILE.test(path.basename(executable)) && !isOnPath(dir) && isFile(node) ? node : null;
}

/**
 * What a package manager's process needs on PATH so that it, the scripts it runs and a package
 * manager those call by name are all found. Empty when the daemon's own PATH already does that.
 */
export function packageManagerPathEnv(executable: string): { PATH?: string } {
  if (!PACKAGE_MANAGER_FILE.test(path.basename(executable))) return {};
  const own = path.dirname(executable);
  if (nodeOfPackageManager(executable)) return { PATH: [own, ...searchDirs()].join(path.delimiter) };
  const node = resolveOnPath('node') ?? findInstalledNode();
  const missing = [own, ...(node ? [path.dirname(node)] : [])].filter(dir => path.isAbsolute(dir) && !isOnPath(dir));
  return missing.length ? { PATH: [...searchDirs(), ...missing].join(path.delimiter) } : {};
}
