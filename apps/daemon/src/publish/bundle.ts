import { createHash } from 'node:crypto';
import { GAME_EXPORT_LIMITS, type PublicGameFile } from '@openpixo/contracts';
import { lstat, open, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { containsPath, isPortableSegment } from '../projects/path-policy.js';

/**
 * Early copies of the upload rules in specs/current/publish-and-rooms.md, for fast
 * errors only. The cloud enforces the real rules and owns the configured caps, so
 * a refusal the daemon lets through still comes back from the server.
 */
export const PUBLISH_ALLOWED_EXTENSIONS = new Set(['html', 'js', 'mjs', 'css', 'json', 'wasm', 'png', 'jpg', 'jpeg', 'gif', 'webp',
  'svg', 'avif', 'ico', 'mp3', 'ogg', 'wav', 'm4a', 'opus', 'webm', 'mp4', 'ttf', 'otf', 'woff', 'woff2', 'txt', 'xml', 'csv', 'atlas', 'fnt',
  'tmx', 'tsx', 'tmj', 'tsj', 'ldtk', 'bin', 'glb', 'gltf', 'ktx2', 'hdr', 'pxmo']);
export const PUBLISH_PRECHECK_CAPS = { fileBytes: 50 * 1024 * 1024, files: 2000, pathLength: 512 };
/** An export stays on the user's own disk, so it also takes game files that a public link refuses (`local` below). */
const LOCAL_EXPORT_EXTENSIONS = new Set([...PUBLISH_ALLOWED_EXTENSIONS, 'fbx', 'obj', 'mtl', 'dae', 'stl', 'ply', 'vrm', 'vrma', 'drc', 'skel', 'moc3',
  'exr', 'bmp', 'tga', 'dds', 'ktx', 'basis', 'aac', 'flac', 'oga', 'ogv', 'mid', 'glsl', 'vert', 'frag', 'wgsl', 'vtt', 'srt', 'webmanifest']);
const maxFileBytes = (local: boolean) => local ? GAME_EXPORT_LIMITS.totalBytes : PUBLISH_PRECHECK_CAPS.fileBytes;

/** The game host answers these paths itself on every game's subdomain. */
const RESERVED_ROOTS = new Set(['__rooms', '__openpixo']);
const MAX_REFUSED_NAMED = 20;
const HASH_CONCURRENCY = 2;
const OUTPUT_DIRECTORIES = ['dist', 'build', 'out', 'www'];
/** A folder published as-is keeps its project files next to the game; those are not game content. */
const STATIC_ROOT_SKIPPED = /^(package(-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig.*\.json|(vite|webpack|rollup|eslint|prettier)\.config\.[^/]+|.*\.md|licen[cs]e(\.txt)?|notice(\.txt)?)$/iu;

export type BundleFile = PublicGameFile;

export interface PublishBundle {
  rootDir: string;
  files: BundleFile[];
  totalBytes: number;
}

/** A plain reason plus the paths to name. `code` is what the job reports. */
export class PublishBundleError extends Error {
  constructor(readonly code: 'PUBLISH_REFUSED' | 'PUBLISH_NO_OUTPUT', message: string, readonly refusedFiles?: string[]) { super(message); }
}

/** A folder or data file whose name says it is not for players. A game may still use one, such as a quiz's `history.json`. */
function looksPrivate(name: string): boolean {
  return /^(?:exports|private|secrets?|credentials?|history)$/iu.test(name) ||
    (/\.(?:json|txt|xml|csv|bin)$/iu.test(name) &&
      /(?:^|[-_.])(?:secrets?|credentials?|auth|tokens?|passwords?|private[-_]?key|id_rsa|service[-_]?account|history)(?:[-_.]|$)/iu.test(name));
}

/** Every delivery uses the same path rules. Never treat a source map, lockfile,
 * credential or editor backup as a playable asset, even inside a build.
 */
function privatePath(name: string): boolean {
  return name.startsWith('.') || STATIC_ROOT_SKIPPED.test(name) ||
    /^(?:node_modules|__history|__MACOSX|coverage|backups?)$/iu.test(name) ||
    /\.map$/iu.test(name) || looksPrivate(name);
}

function safeSegment(name: string): boolean {
  return isPortableSegment(name) && !name.startsWith('.') && !/[\x7f\u202a-\u202e\u2066-\u2069]/u.test(name);
}

async function containedDirectory(root: string, candidate: string): Promise<string | null> {
  const dir = path.resolve(root, candidate);
  if (!containsPath(root, dir) || path.relative(root, dir) === '') return null;
  let current = root;
  for (const part of path.relative(root, dir).split(path.sep)) {
    if (!safeSegment(part) || privatePath(part)) return null;
    current = path.join(current, part);
    if (!(await lstat(current).catch(() => null))?.isDirectory()) return null;
  }
  return await realpath(dir) === dir ? dir : null;
}

async function configText(cwd: string, name: string): Promise<string> {
  const file = path.join(cwd, name);
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) return '';
  return readFile(file, 'utf8').catch(() => '');
}

const isFile = (file: string) => lstat(file).then(value => value.isFile() && value.nlink === 1, () => false);

/** Reads the output folder a build config names. A config it cannot read just falls through to the usual names. */
async function configuredOutputDirectories(cwd: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(cwd).catch(() => [] as string[]);
  for (const name of entries.filter(entry => /^(vite|webpack|rollup)\.config\.[cm]?[jt]s$/u.test(entry)).sort()) {
    const text = await configText(cwd, name);
    const quoted = /\boutDir\s*:\s*['"`]([^'"`]+)['"`]/u.exec(text)?.[1]
      ?? /\bpath\s*:\s*path\.(?:resolve|join)\(\s*__dirname\s*,\s*['"`]([^'"`]+)['"`]\s*\)/u.exec(text)?.[1]
      ?? /\bdir\s*:\s*['"`]([^'"`]+)['"`]/u.exec(text)?.[1];
    if (quoted) found.push(quoted);
  }
  try {
    const manifest = JSON.parse(await configText(cwd, 'package.json')) as { scripts?: Record<string, unknown> };
    const script = manifest.scripts?.build;
    const flag = typeof script === 'string' ? /--(?:out-?dir|dist-dir)[ =]['"]?([^\s'"]+)/u.exec(script)?.[1] : undefined;
    if (flag) found.push(flag);
  } catch { /* A static folder has no manifest. */ }
  return found;
}

export interface BuildOutput {
  rootDir: string;
  /** Canonical path selected during discovery. Detects replacement of a parent by a link. */
  resolvedRoot?: string;
  /** True when the project folder itself is the game and no build produced it. */
  staticRoot: boolean;
}

/** Picks the folder to upload. It must stay inside the project and hold a root index.html. */
export async function findBuildOutput(projectDir: string, cwd: string, hasBuildCommand: boolean): Promise<BuildOutput> {
  if (!(await lstat(projectDir)).isDirectory() || path.basename(projectDir).startsWith('.')) {
    throw new PublishBundleError('PUBLISH_NO_OUTPUT', 'Choose a visible game folder without links.');
  }
  const root = await realpath(projectDir);
  const base = cwd === '.' ? root : await containedDirectory(root, cwd);
  if (!base) throw new PublishBundleError('PUBLISH_NO_OUTPUT', 'The game folder must be inside the project.');
  if (!hasBuildCommand && await isFile(path.join(base, 'index.html'))) return { rootDir: base, resolvedRoot: base, staticRoot: true };
  const candidates = [...new Set([...await configuredOutputDirectories(base), ...OUTPUT_DIRECTORIES])];
  for (const candidate of candidates) {
    const real = await containedDirectory(base, candidate);
    if (real && await isFile(path.join(real, 'index.html'))) return { rootDir: real, resolvedRoot: real, staticRoot: !hasBuildCommand };
  }
  throw new PublishBundleError('PUBLISH_NO_OUTPUT', hasBuildCommand
    ? `The build finished, but no folder with an index.html was found (looked in ${candidates.join(', ')}).`
    : 'No build output with an index.html was found. Add a build script, or put index.html in the game folder.');
}

interface WalkedFile { relative: string; size: number }

interface Refusal { path: string; reason: string }

/** Lists what would be uploaded. Dot segments are private by convention and are never sent. */
async function walk(rootDir: string, staticRoot: boolean, refusals: Refusal[], local: boolean): Promise<WalkedFile[]> {
  const files: WalkedFile[] = [];
  const pending = [''];
  while (pending.length) {
    const directory = pending.pop()!;
    const dir = path.join(rootDir, directory);
    if (await realpath(dir) !== dir) throw new PublishBundleError('PUBLISH_REFUSED', 'The game folder changed. Review the files again.');
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = directory ? `${directory}/${entry.name}` : entry.name;
      if (privatePath(entry.name)) {
        // A build is sent whole, so leaving out a file its game loads would break the game for players without a word.
        if (!staticRoot && !entry.name.startsWith('.') && looksPrivate(entry.name)) {
          refusals.push({ path: entry.isDirectory() ? `${relative}/` : relative, reason: 'a name that looks private, so rename it if the game needs it' });
        }
        continue;
      }
      const absolute = path.join(rootDir, relative);
      if (!safeSegment(entry.name) || relative.length > PUBLISH_PRECHECK_CAPS.pathLength) {
        refusals.push({ path: relative, reason: 'a file name that cannot be used' });
        continue;
      }
      const info = await lstat(absolute);
      if (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1)) {
        refusals.push({ path: relative, reason: 'a link that could reference data outside the build' });
      } else if (info.isDirectory()) {
        pending.push(relative);
      } else if (info.isFile()) {
        // The user selects from eligible static assets. A project may also contain source documents.
        if (staticRoot && (publishPathProblem(relative, local) || info.size > maxFileBytes(local))) continue;
        files.push({ relative, size: info.size });
      }
      if (files.length > PUBLISH_PRECHECK_CAPS.files) {
        throw new PublishBundleError('PUBLISH_REFUSED', `This build has more than ${PUBLISH_PRECHECK_CAPS.files} files, which is over the limit for a public link.`);
      }
    }
  }
  return files.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
}

export function publishPathProblem(relative: string, local = false): string | null {
  if (relative.length > PUBLISH_PRECHECK_CAPS.pathLength) return 'a file name that is too long';
  if (!relative.split('/').every(safeSegment)) return "a file name that can't be used";
  if (relative.split('/').some(privatePath)) return 'a private file';
  if (RESERVED_ROOTS.has(relative.split('/')[0]!.toLowerCase())) return 'a folder name OpenPixo reserves';
  const name = relative.slice(relative.lastIndexOf('/') + 1);
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  return (local ? LOCAL_EXPORT_EXTENSIONS : PUBLISH_ALLOWED_EXTENSIONS).has(extension) ? null : 'file type not allowed';
}

/** Password prompts on an anonymous game link are how phishing pages are hosted, so the server refuses them too. */
export function htmlHasPasswordInput(html: string): boolean {
  return /<input\b[^>]*\btype\s*=\s*(?:["']\s*password\s*["']|password\b)/iu.test(html);
}

/** Bound the read to the inspected size and recheck both identity and content before sending. */
export async function readPublicFile(rootDir: string, file: { path: string; size: number; sha256?: string }, local = false): Promise<Buffer> {
  const changed = () => new PublishBundleError('PUBLISH_REFUSED', 'The game files changed. Review the files again.', [file.path]);
  if (publishPathProblem(file.path, local) || file.size > maxFileBytes(local)) throw changed();
  const absolute = path.join(rootDir, file.path);
  if (await realpath(absolute) !== absolute) throw changed();
  const handle = await open(absolute, 'r');
  try {
    const info = await handle.stat();
    const visible = await lstat(absolute);
    if (!info.isFile() || info.nlink !== 1 || info.size !== file.size || info.ino !== visible.ino ||
        info.dev !== visible.dev || await realpath(absolute) !== absolute) throw changed();
    const body = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < body.length) {
      const { bytesRead } = await handle.read(body, offset, body.length - offset, offset);
      if (!bytesRead) throw changed();
      offset += bytesRead;
    }
    if ((await handle.stat()).size !== file.size ||
        (file.sha256 && createHash('sha256').update(body).digest('hex') !== file.sha256)) throw changed();
    return body;
  } finally { await handle.close(); }
}

function refuse(refusals: Refusal[]): PublishBundleError {
  const named = refusals.slice(0, MAX_REFUSED_NAMED);
  const reasons = [...new Set(refusals.map(item => item.reason))].join('; ');
  const count = refusals.length === 1 ? '1 file' : `${refusals.length} files`;
  return new PublishBundleError('PUBLISH_REFUSED', `${count} in this build can't go on a public link (${reasons}).`, named.map(item => item.path));
}

export interface CollectBundleOptions {
  publicFiles?: PublicGameFile[];
  /** For a file on the user's own disk instead of a public link. */
  local?: boolean;
  /**
   * The most a game may hold on the account's plan, as the cloud reported it. Plans differ, so
   * there is no size every account shares: without a number the cloud's own refusal at
   * publish-begin, which comes before any upload, is the only size check.
   */
  maxTotalBytes?: number;
}

/** Walks, checks and hashes one build folder. Nothing leaves the machine here. */
async function inspectBundle({ rootDir: candidate, resolvedRoot, staticRoot }: BuildOutput, { maxTotalBytes, publicFiles, local = false }: CollectBundleOptions): Promise<PublishBundle> {
  const rootDir = await realpath(candidate);
  if (!(await lstat(candidate)).isDirectory() || (resolvedRoot !== undefined && rootDir !== resolvedRoot)) {
    throw new PublishBundleError('PUBLISH_REFUSED', 'The game folder changed. Review the files again.');
  }
  const refusals: Refusal[] = [];
  const eligible = await walk(rootDir, staticRoot, refusals, local);
  const selected = publicFiles && new Map(publicFiles.map(file => [file.path, file]));
  const walked = selected ? eligible.filter(file => selected.has(file.relative)) : eligible;
  if (selected && walked.length !== selected.size) throw new PublishBundleError('PUBLISH_REFUSED', 'Selected game files are missing. Review the files again.');
  if (refusals.length) throw refuse(refusals);
  if (!walked.some(file => file.relative === 'index.html')) {
    throw new PublishBundleError('PUBLISH_NO_OUTPUT', 'The build folder has no index.html at its root.');
  }
  let totalBytes = 0;
  for (const file of walked) {
    totalBytes += file.size;
    const problem = publishPathProblem(file.relative, local);
    if (problem) refusals.push({ path: file.relative, reason: problem });
    else if (file.size > maxFileBytes(local)) refusals.push({ path: file.relative, reason: `larger than ${maxFileBytes(local) / (1024 * 1024)} MB` });
  }
  if (refusals.length) throw refuse(refusals);
  if (maxTotalBytes !== undefined && maxTotalBytes > 0 && totalBytes > maxTotalBytes) {
    throw new PublishBundleError('PUBLISH_REFUSED', `This build is ${Math.ceil(totalBytes / (1024 * 1024))} MB; your plan's public link holds at most ${Math.floor(maxTotalBytes / (1024 * 1024))} MB.`);
  }
  const files: BundleFile[] = new Array(walked.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(HASH_CONCURRENCY, walked.length) }, async () => {
    while (next < walked.length) {
      const index = next++;
      const file = walked[index]!;
      const bytes = await readPublicFile(rootDir, { path: file.relative, size: file.size }, local);
      const digest = createHash('sha256').update(bytes).digest('hex');
      const expected = selected?.get(file.relative);
      if (expected && (expected.size !== file.size || expected.sha256 !== digest)) {
        throw new PublishBundleError('PUBLISH_REFUSED', 'Selected game files changed. Review the files again.', [file.relative]);
      }
      if (/\.html$/iu.test(file.relative) && htmlHasPasswordInput(bytes.toString('utf8'))) {
        refusals.push({ path: file.relative, reason: 'a page with a password box' });
      }
      files[index] = { path: file.relative, size: file.size, sha256: digest };
    }
  }));
  if (refusals.length) throw refuse(refusals);
  return { rootDir, files, totalBytes };
}

/** Never use the review listing as the bundle. Only the creator's explicit selection can leave a static game. */
export async function reviewPublicFiles(output: BuildOutput, local = false): Promise<PublicGameFile[]> {
  return (await inspectBundle(output, { local })).files;
}

export function isPublicSelection(value: unknown, local = false): value is PublicGameFile[] {
  return Array.isArray(value) && value.length > 0 && value.length <= PUBLISH_PRECHECK_CAPS.files &&
    value.every(file => file && typeof file.path === 'string' && !publishPathProblem(file.path, local)
      && typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(file.sha256)
      && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= maxFileBytes(local))
    && new Set(value.map(file => file.path)).size === value.length && value.some(file => file.path === 'index.html');
}

export async function collectBundle(output: BuildOutput, options: CollectBundleOptions = {}): Promise<PublishBundle> {
  if (output.staticRoot ? !isPublicSelection(options.publicFiles, options.local) : options.publicFiles !== undefined) {
    throw new PublishBundleError('PUBLISH_REFUSED', 'Review the public files first. In the CLI, use --review-files, then --public-files with the edited JSON.');
  }
  return inspectBundle(output, options);
}
