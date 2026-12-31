import { homedir } from 'node:os';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Game scripts and configs that name a path outside the project folder.
 *
 * 2026-12-17 毒茶 run (D7): asked for a Windows build, the agent wrote a
 * packaging script whose Electron candidates climbed out of the game into the
 * OpenPixo checkout (`path.resolve(root, '..', '..', '..', '..', 'OpenPixo', …)`)
 * and shipped that electron.exe. The game never declared electron, so the build
 * worked only on that PC. `game verify` fails such a project so the agent fixes it.
 *
 * The scan is static and deliberately conservative. A relative path is resolved
 * from the file's own folder, the deepest base a script could mean, so a climb is
 * reported only when even that base leaves the project. A project inside a git
 * repository may use the rest of that repository (a shared `tsconfig`, a local
 * package). An absolute path outside the project is reported wherever a game or a
 * tool may use it: no other computer has it. In a data file it may be a mere record,
 * such as where a picture came from. When no code names that entry nobody can tell
 * (the game may walk through the whole list), so it is told and fails nothing: a check
 * that is red over a record makes the agent change the record.
 */
export interface OutsideProjectReference {
  /** Project-relative, with forward slashes. */
  file: string;
  /** 1-based. */
  line: number;
  /** The path as written, slashes normalised. */
  reference: string;
  /** In a data file, in an entry that no code of the game names: used by the game, or a mere record. */
  unsure?: true;
}

const SKIPPED_DIRECTORIES = new Set([
  'node_modules', 'dist', 'build', 'builds', 'release', 'releases', 'out',
  'library', 'temp', 'logs', 'obj', 'bin', 'target', 'coverage',
]);
/** Output folders such as `dist-desktop`, `dist-electron` or `release-win`. */
const BUILD_OUTPUT_PREFIX = /^(?:dist|build|release|out)[-_.]/;
/** A folder that builds are written to, by its name. */
export const isBuildOutputDirName = (name: string): boolean => SKIPPED_DIRECTORIES.has(name.toLowerCase()) || BUILD_OUTPUT_PREFIX.test(name.toLowerCase());
const SCANNED_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx', '.json',
  '.py', '.sh', '.bash', '.ps1', '.psm1', '.bat', '.cmd',
  '.gd', '.cs', '.vdf', '.toml', '.yml', '.yaml',
]);
const CODE = /\.(?:[cm]?[jt]s|[jt]sx|py|sh|bash|ps1|psm1|bat|cmd|gd|cs)$/i;
/** Tests name an entry also to make sure that it stays out of the game. */
const TEST_CODE = /(?:^|\/)(?:tests?|specs?|__tests__)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.\w+$/i;
/** JSON that a tool reads by itself, so that no code of the project names its entries. */
const TOOL_JSON = /(?:^|\/)(?:package|[jt]sconfig(?:\.[^/]+)?|electron-builder|[^/]+\.conf(?:ig)?)\.json$/i;
const LOCKFILE = /(?:^|-)lock\.(?:json|ya?ml)$|^npm-shrinkwrap\.json$/i;
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 1_000_000;
const MAX_LINE_CHARS = 4000;
const MAX_REFERENCES = 20;
const SHOWN_REFERENCES = 12;

const COMMENT_LINE = /^(?:\/\/|\/\*|\*|#|;|<!--|::|rem\s)/i;
const WINDOWS_ABSOLUTE = /(?<![A-Za-z0-9_$%])[A-Za-z]:(?:\\{1,2}|\/(?!\/))[^\s'"`<>|*?,;)\]}]*/g;
const POSIX_ABSOLUTE = /(?<![\w.:/~$-])(?:\/(?:Users|home|root|opt|mnt|Volumes|Applications|private|tmp)\/[^\s'"`/<>|,;)\]}]+[^\s'"`<>|,;)\]}]*|~\/[^\s'"`<>|,;)\]}]+)/g;
const INLINE_CLIMB = /(?<=^|[\s=:("'`,[])(?:\.\.[\\/]+)+[^\s'"`<>|,;)\]}*?]*/g;
const STRING_LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;

function slashes(value: string): string {
  return value.replace(/\\{1,2}/g, '/');
}

/** `../../x` with at least one named segment after the climb, or null. */
function climb(value: string): string | null {
  const normal = path.posix.normalize(slashes(value));
  if (!normal.startsWith('../')) return null;
  const rest = normal.replace(/^(?:\.\.\/)+/, '');
  return rest && rest !== '.' && rest !== '..' ? normal : null;
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Windows paths compare case-insensitively on a Windows host. */
function insideAbsolute(root: string, written: string): boolean {
  if (/^[A-Za-z]:/.test(written)) {
    if (process.platform !== 'win32') return false;
    return inside(root.toLowerCase(), path.win32.normalize(written).toLowerCase());
  }
  const expanded = written.startsWith('~/') ? path.join(homedir(), written.slice(2)) : written;
  return inside(root, path.resolve(expanded));
}

/** Comma-separated runs of string literals, joined as one path (`'..', '..', 'OpenPixo'`). */
function literalRuns(line: string): string[] {
  const runs: string[][] = [];
  let current: string[] = [];
  let end = 0;
  const close = () => { if (current.length) runs.push(current); current = []; };
  for (const match of line.matchAll(STRING_LITERAL)) {
    if (!/^\s*,\s*$/.test(line.slice(end, match.index))) close();
    end = match.index! + match[0].length;
    const text = match[2]!;
    // An interpolated template literal is not a fixed path segment.
    if (match[1] === '`' && text.includes('${')) close();
    else current.push(slashes(text));
  }
  close();
  return runs.map(run => path.posix.join(...run));
}

function referencesInLine(line: string): Array<{ kind: 'absolute' | 'relative'; reference: string }> {
  const found = new Map<string, 'absolute' | 'relative'>();
  for (const match of line.matchAll(WINDOWS_ABSOLUTE)) found.set(match[0].replace(/\\\\/g, '\\'), 'absolute');
  for (const match of line.matchAll(POSIX_ABSOLUTE)) found.set(match[0], 'absolute');
  for (const run of literalRuns(line)) {
    const relative = climb(run);
    if (relative) found.set(relative, 'relative');
  }
  for (const match of line.matchAll(INLINE_CLIMB)) {
    const relative = climb(match[0]);
    if (relative) found.set(relative, 'relative');
  }
  return [...found].map(([reference, kind]) => ({ kind, reference }));
}

async function exists(file: string): Promise<boolean> {
  try { await stat(file); return true; } catch { return false; }
}

/** The work tree of the git repository the project is in, or null. */
async function gitWorkTree(projectRoot: string): Promise<string | null> {
  for (let dir = projectRoot; ; dir = path.dirname(dir)) {
    if (await exists(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

async function scannedFiles(projectRoot: string): Promise<string[]> {
  const files: string[] = [];
  const pending = [projectRoot];
  while (pending.length && files.length < MAX_FILES) {
    const dir = pending.shift()!;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isBuildOutputDirName(entry.name)) pending.push(full);
      } else if (entry.isFile() && SCANNED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
        && !LOCKFILE.test(entry.name) && !entry.name.endsWith('.min.js')) {
        files.push(full);
        if (files.length >= MAX_FILES) break;
      }
    }
  }
  return files;
}

/** Every text in a JSON file, with the nearest name around it. None when the file is not readable as JSON. */
function namedTexts(json: string): Array<{ name: string; text: string }> {
  const texts: Array<{ name: string; text: string }> = [];
  const walk = (value: unknown, name: string): void => {
    if (typeof value === 'string') texts.push({ name, text: slashes(value) });
    else if (Array.isArray(value)) for (const item of value) walk(item, name);
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) walk(item, key);
  };
  try { walk(JSON.parse(json), ''); } catch { return []; }
  return texts;
}

/** Whether code of the game, its tests aside, names an entry of a data file. */
function codeReader(projectRoot: string, files: readonly string[]): (name: string) => Promise<boolean> {
  let code: Promise<string[]> | undefined;
  const read = async () => {
    const texts: string[] = [];
    for (const file of files) {
      const relative = slashes(path.relative(projectRoot, file));
      if (CODE.test(relative) && !TEST_CODE.test(relative)) texts.push(await readFile(file, 'utf8').catch(() => ''));
    }
    return texts;
  };
  const known = new Map<string, boolean>([['', true]]);
  return async name => {
    if (!known.has(name)) {
      const word = new RegExp(`(?<![\\w$])${name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\w$])`);
      known.set(name, (await (code ??= read())).some(text => word.test(text)));
    }
    return known.get(name)!;
  };
}

export async function findOutsideProjectReferences(projectDir: string): Promise<OutsideProjectReference[]> {
  const projectRoot = path.resolve(projectDir);
  const workTree = await gitWorkTree(projectRoot);
  const references: OutsideProjectReference[] = [];
  const files = await scannedFiles(projectRoot);
  const readByCode = codeReader(projectRoot, files);
  for (const file of files) {
    let text: string;
    try {
      if ((await stat(file)).size > MAX_FILE_BYTES) continue;
      text = await readFile(file, 'utf8');
    } catch { continue; }
    if (text.includes('\0')) continue;
    const base = path.dirname(file);
    const relativeFile = slashes(path.relative(projectRoot, file));
    let data: ReturnType<typeof namedTexts> | undefined = relativeFile.toLowerCase().endsWith('.json') && !TOOL_JSON.test(relativeFile) ? undefined : [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (line.length > MAX_LINE_CHARS || COMMENT_LINE.test(line.trim())) continue;
      for (const { kind, reference } of referencesInLine(line)) {
        const allowed = kind === 'absolute'
          ? insideAbsolute(projectRoot, reference)
          : inside(projectRoot, path.resolve(base, reference)) || (workTree !== null && inside(workTree, path.resolve(base, reference)));
        if (allowed) continue;
        const written = slashes(reference), names = (data ??= namedTexts(text)).filter(entry => entry.text.includes(written)).map(entry => entry.name);
        const unsure = names.length > 0 && !(await Promise.all(names.map(readByCode))).includes(true);
        if (unsure && references.filter(each => each.unsure).length >= SHOWN_REFERENCES) continue;
        references.push({ file: relativeFile, line: index + 1, reference: reference.slice(0, 160), ...(unsure ? { unsure } : {}) });
        if (references.filter(each => !each.unsure).length >= MAX_REFERENCES) return references;
      }
    }
  }
  return references;
}

export function formatUnsureReferences(references: readonly OutsideProjectReference[]): string {
  return [
    'These data files name a path outside the project folder, in an entry that no code of the game names:',
    ...references.map(ref => `- ${ref.file}:${ref.line}: ${ref.reference}`),
    'If the game loads it, it works only on this computer: bring the file into the project. If it only notes where something came from, leave it as it is.',
  ].join('\n');
}

export function formatOutsideProjectReferences(references: readonly OutsideProjectReference[]): string {
  const shown = references.slice(0, SHOWN_REFERENCES).map(ref => `- ${ref.file}:${ref.line}: ${ref.reference}`);
  if (references.length > SHOWN_REFERENCES) shown.push(`- and ${references.length - SHOWN_REFERENCES} more`);
  return [
    'These game files point outside the project folder, so the game would build or run only on this computer:',
    ...shown,
    'Keep what the game needs inside the project: declare tools such as electron in its package.json at an exact version, load them from the project, and use paths inside the project folder.',
  ].join('\n');
}
