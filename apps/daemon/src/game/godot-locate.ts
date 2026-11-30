import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';

/**
 * Finding Godot where Windows users actually keep it.
 *
 * Godot for Windows is a zip holding `Godot_v4.x-stable_win64.exe`: it is
 * unpacked anywhere, never lands on PATH and is never named `godot`. Steam,
 * Scoop and winget each keep it somewhere else again. A PATH lookup alone told
 * nearly every Windows user who had downloaded Godot that it was missing.
 *
 * Only places Godot is known to be unpacked or installed are read, and below
 * them only folders named after Godot, so a lookup stays a few directory
 * listings. Read-only: nothing is written and nothing is run.
 */

/** An editor executable as the download, Steam, Scoop and winget name it. */
const GODOT_EXE = /^godot(?:[_.-][\w.-]*)?\.exe$/i;
/** The console wrapper beside each editor exe, and tools merely named after Godot. */
const NOT_EDITOR = /console|mcp|server|export|template|setup|install/i;
const GODOT_DIR = /godot/i;
/** Folder depth below a search root that is still read, and only through Godot-named folders. */
const MAX_DEPTH = 2;
/** Results are kept briefly: a burst of lookups reads the disk once, and "check again" still sees a new install. */
const CACHE_MS = 3_000;

export type GodotSearchEnv = Partial<Record<'USERPROFILE' | 'LOCALAPPDATA' | 'ProgramFiles' | 'ProgramFiles(x86)' | 'SystemDrive', string>>;

export function isGodotEditorExecutable(fileName: string): boolean {
  return GODOT_EXE.test(fileName) && !NOT_EDITOR.test(fileName);
}

function entries(dir: string): Dirent[] {
  try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function isFile(file: string, entry: Dirent): boolean {
  if (entry.isFile()) return true;
  // winget's Links folder holds symbolic links to the real exe.
  if (!entry.isSymbolicLink()) return false;
  try { return statSync(file).isFile(); } catch { return false; }
}

function isDirectory(file: string, entry: Dirent): boolean {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try { return statSync(file).isDirectory(); } catch { return false; }
}

/** Godot editor executables in `dir`, and in Godot-named folders below it. */
function collect(dir: string, depth: number, found: string[]): void {
  for (const entry of entries(dir)) {
    const full = path.join(dir, entry.name);
    if (isGodotEditorExecutable(entry.name) && isFile(full, entry)) found.push(full);
    // "Extract all" names the folder after the zip, `Godot_v4.3-stable_win64.exe` included.
    else if (depth < MAX_DEPTH && GODOT_DIR.test(entry.name) && isDirectory(full, entry)) collect(full, depth + 1, found);
  }
}

/** Steam library folders, read from Steam's own list so a library on another drive counts. */
function steamLibraries(steamRoot: string): string[] {
  const libraries = [steamRoot];
  try {
    const vdf = readFileSync(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libraries.push(match[1]!.replace(/\\\\/g, '\\'));
  } catch { /* no Steam, or no extra libraries */ }
  return [...new Set(libraries)];
}

/** Folders to read, in order of preference: package managers, Steam, then where people unpack zips. */
/** Local drives whose top-level Godot folders are read; later letters are usually network drives, which can stall a read. */
const LOCAL_DRIVES = ['C:', 'D:', 'E:', 'F:'];

export function godotSearchRoots(env: GodotSearchEnv, drives: readonly string[] = LOCAL_DRIVES): string[] {
  const roots: string[] = [];
  const home = env.USERPROFILE?.trim();
  const local = env.LOCALAPPDATA?.trim();
  const programFiles = env.ProgramFiles?.trim();
  const programFilesX86 = env['ProgramFiles(x86)']?.trim();
  const systemDrive = (env.SystemDrive?.trim() || 'C:').toUpperCase();
  if (local) roots.push(path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(local, 'Microsoft', 'WinGet', 'Packages'));
  if (home) roots.push(path.join(home, 'scoop', 'apps', 'godot', 'current'), path.join(home, 'scoop', 'shims'));
  if (programFilesX86) {
    for (const library of steamLibraries(path.join(programFilesX86, 'Steam'))) roots.push(path.join(library, 'steamapps', 'common', 'Godot Engine'));
  }
  if (local) roots.push(path.join(local, 'Programs'));
  if (programFiles) roots.push(programFiles);
  if (programFilesX86) roots.push(programFilesX86);
  if (home) roots.push(path.join(home, 'Downloads'), path.join(home, 'Desktop'), path.join(home, 'Documents'), home);
  // Top-level Godot folders such as `D:\Godot`.
  for (const drive of drives.length ? [systemDrive, ...drives] : []) roots.push(drive + path.sep);
  return [...new Set(roots)];
}

function version(file: string): number[] {
  const match = path.basename(file).match(/v(\d+)\.(\d+)(?:\.(\d+))?/i);
  // Steam and package-manager names carry no version; they track the current release.
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : [4, 0, 0];
}

/** Newest first; at the same version the plain build before the .NET one, which needs an SDK for C#. */
function preferred(a: string, b: string): number {
  const [va, vb] = [version(a), version(b)];
  for (let i = 0; i < 3; i += 1) if (va[i] !== vb[i]) return vb[i]! - va[i]!;
  return Number(/mono/i.test(path.basename(a))) - Number(/mono/i.test(path.basename(b)));
}

/** The best Godot editor in `dir` or the Godot-named folders below it. */
export function findGodotIn(dir: string): string | null {
  const found: string[] = [];
  collect(dir, 0, found);
  return found.sort(preferred)[0] ?? null;
}

let cache: { key: string; at: number; value: string | null } | null = null;

/**
 * Godot installed somewhere other than PATH, or null. Windows only: elsewhere
 * Godot comes from a package manager or a path the user sets in Settings.
 */
export function findInstalledGodot(
  env: GodotSearchEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  drives: readonly string[] = LOCAL_DRIVES,
): string | null {
  if (platform !== 'win32') return null;
  const roots = godotSearchRoots(env, drives);
  const key = roots.join('\0');
  const now = Date.now();
  if (cache && cache.key === key && now - cache.at < CACHE_MS) return cache.value;
  let value: string | null = null;
  for (const root of roots) {
    value = findGodotIn(root);
    if (value) break;
  }
  cache = { key, at: now, value };
  return value;
}

/**
 * A Godot path from Settings that names the folder Godot was unpacked into
 * (what people copy from Explorer's address bar) rather than the executable:
 * the executable in it, or null when the path is not such a folder.
 */
export function godotInConfiguredFolder(configured: string): string | null {
  if (!path.isAbsolute(configured)) return null;
  try {
    return statSync(configured).isDirectory() ? findGodotIn(configured) : null;
  } catch { return null; }
}

/**
 * The Godot program's own folder, not a game: a Godot editor executable at its
 * top level and no `project.godot`. Returns the executable, or null.
 */
export function godotInstallFolderExecutable(dir: string): string | null {
  const top = entries(dir);
  if (top.some(entry => entry.name.toLowerCase() === 'project.godot')) return null;
  const editors = top
    .filter(entry => isGodotEditorExecutable(entry.name) && isFile(path.join(dir, entry.name), entry))
    .map(entry => path.join(dir, entry.name));
  return editors.sort(preferred)[0] ?? null;
}

export function resetGodotLocateCacheForTests(): void {
  cache = null;
}
