import { initializeProjectGit, runProjectGit, type ProjectGitRunner } from '../projects/git.js';
import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveDocumentsDirectory } from '@openpixo/platform';
import { isSandboxModeEnabled } from '../sandbox-mode.js';
import { folderHoldsExistingWork } from './plan.js';
import { draftVisualInventoryText } from './visual-inventory.js';
import {
  GAME_ENGINE_IDS,
  GAME_PERSPECTIVES,
  GAME_VISUAL_FILE,
  GameArchitectureSchema,
  gameFolderNameProblem,
  gameStarterModules,
  gameTemplateConflicts,
  type CreateGameFromTemplateRequest,
  type GameProjectSetup,
  type GameTemplateSummary,
  type GameCreationReasonCode,
  type GameTemplateGitResult,
} from '@openpixo/contracts';

const TEMPLATE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const exec = promisify(execFile);
/** Cover candidates in preference order; they sit beside `files/`, so projects never copy them. */
const COVER_FILES = [['cover.webp', 'image/webp'], ['cover.png', 'image/png']] as const;

export interface GameTemplateCover { file: string; contentType: string }

/**
 * The catalog cover of one template directory, or null. Only a template id
 * that passes the listing's id rule can name a directory, so the id never
 * reaches the filesystem as a path fragment.
 */
export async function resolveGameTemplateCover(templatesRoot: string, id: string): Promise<GameTemplateCover | null> {
  if (!TEMPLATE_ID.test(id)) return null;
  // Match the listing exactly, even on case-insensitive filesystems and for directory links.
  const entries = await readdir(templatesRoot, { withFileTypes: true });
  if (!entries.some(entry => entry.name === id && entry.isDirectory())) return null;
  await readTemplateManifest(templatesRoot, id);
  return findCover(templatesRoot, id);
}

async function findCover(templatesRoot: string, id: string): Promise<GameTemplateCover | null> {
  for (const [name, contentType] of COVER_FILES) {
    const file = path.join(templatesRoot, id, name);
    try {
      if ((await stat(file)).isFile()) return { file, contentType };
    } catch { /* try the next candidate */ }
  }
  return null;
}

/** A package a template ships, by the name its game imports it with. */
export type InstantPackages = Readonly<Record<string, { version: string; file: string }>>;

/**
 * The packages in a template's `instant/`, which beside `files/` is never copied, or
 * null. The sample a new user opens first plays on them while its own are installed.
 */
export async function readInstantPackages(templatesRoot: string, id: unknown): Promise<InstantPackages | null> {
  if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) return null;
  const dir = path.join(templatesRoot, id, 'instant');
  try {
    const listed = Object.entries(JSON.parse(await readFile(path.join(dir, 'packages.json'), 'utf8')) as InstantPackages);
    if (!listed.length || listed.some(([, entry]) => typeof entry.version !== 'string' || path.basename(entry.file) !== entry.file)) return null;
    return Object.fromEntries(listed.map(([name, entry]) => [name, { version: entry.version, file: path.join(dir, entry.file) }]));
  } catch { return null; }
}

export class GameTemplateError extends Error {
  constructor(readonly reasonCode: GameCreationReasonCode, message: string) { super(message); }
}

export function gameTemplateErrorCode(error: unknown): GameCreationReasonCode {
  return error instanceof GameTemplateError ? error.reasonCode : 'CREATE_FAILED';
}

/** Windows Known Folder resolution includes OneDrive and redirected Documents. */
export async function defaultGameParentDir(): Promise<string> {
  let knownFolder = '';
  if (process.platform === 'win32') {
    try {
      const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments)'],
      { windowsHide: true, timeout: 5000, encoding: 'utf8' });
      knownFolder = result.stdout.trim();
    } catch { /* The daemon also works without a desktop host or PowerShell. */ }
  }
  return path.join(resolveDocumentsDirectory(knownFolder, homedir(), isSandboxModeEnabled()), 'OpenPixo Games');
}

async function readTemplateManifest(templatesRoot: string, id: string): Promise<GameTemplateSummary> {
  const manifest = JSON.parse(await readFile(path.join(templatesRoot, id, 'template.json'), 'utf8')) as GameTemplateSummary;
  if (manifest.id !== id || !GAME_ENGINE_IDS.includes(manifest.engine) ||
      typeof manifest.name !== 'string' || !manifest.name.trim() ||
      typeof manifest.description !== 'string' || !manifest.description.trim() ||
      (manifest.nameZhCN !== undefined && (typeof manifest.nameZhCN !== 'string' || !manifest.nameZhCN.trim())) ||
      (manifest.descriptionZhCN !== undefined && (typeof manifest.descriptionZhCN !== 'string' || !manifest.descriptionZhCN.trim())) ||
      (manifest.genres !== undefined && (!Array.isArray(manifest.genres) || !manifest.genres.length ||
        !manifest.genres.every(genre => typeof genre === 'string' && /^[a-z0-9-]+$/.test(genre)))) ||
      (manifest.perspectives !== undefined && (!Array.isArray(manifest.perspectives) || !manifest.perspectives.length ||
        new Set(manifest.perspectives).size !== manifest.perspectives.length ||
        !manifest.perspectives.every(view => GAME_PERSPECTIVES.includes(view)))) ||
      (manifest.architecture !== undefined && !GameArchitectureSchema.safeParse(manifest.architecture).success) ||
      !(await stat(path.join(templatesRoot, id, 'files'))).isDirectory()) {
    throw new Error(`Invalid game template: ${id}`);
  }
  return manifest;
}

export async function listGameTemplates(templatesRoot: string): Promise<GameTemplateSummary[]> {
  const entries = await readdir(templatesRoot, { withFileTypes: true });
  const templates: GameTemplateSummary[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !TEMPLATE_ID.test(entry.name)) continue;
    const manifest = await readTemplateManifest(templatesRoot, entry.name);
    templates.push({
      id: manifest.id, name: manifest.name, engine: manifest.engine, description: manifest.description,
      ...(manifest.nameZhCN !== undefined ? { nameZhCN: manifest.nameZhCN } : {}),
      ...(manifest.descriptionZhCN !== undefined ? { descriptionZhCN: manifest.descriptionZhCN } : {}),
      ...(manifest.genres !== undefined ? { genres: [...manifest.genres] } : {}),
      ...(manifest.perspectives && { perspectives: [...manifest.perspectives] }),
      ...(manifest.architecture && { architecture: { ...manifest.architecture } }),
      ...(await findCover(templatesRoot, manifest.id) ? { coverUrl: `/api/game-templates/${manifest.id}/cover` } : {}),
    });
  }
  return templates;
}

/** Only the two web starters load the view configuration and copied helper files. */
function checkWebStarter(id: string, setup?: GameProjectSetup): boolean {
  const web = id === 'phaser3-vite' || id === 'threejs-vite';
  if (!web && setup?.modules?.length) {
    throw new GameTemplateError('INVALID_REQUEST', 'Choose phaser3-vite or threejs-vite to install extra gameplay modules.');
  }
  return web;
}

/** Reject a conflicting camera or built-in system before spending a picker token or writing files. */
export function requireGameTemplate(templates: GameTemplateSummary[], id: string, setup?: GameProjectSetup): GameTemplateSummary {
  const template = templates.find(item => item.id === id);
  if (!template) throw new GameTemplateError('TEMPLATE_NOT_FOUND', 'Unknown game template');
  checkWebStarter(id, setup);
  const conflicts = gameTemplateConflicts(template, setup);
  if (conflicts.length) {
    const conflict = conflicts.map(({ field, requested, supported }) =>
      `${field} ${requested} (supports ${supported.join(', ')})`).join(', ');
    throw new GameTemplateError('INVALID_REQUEST', `Template ${id} conflicts with ${conflict}. Choose a compatible starter or change the setup.`);
  }
  return template;
}

/** Resolve the chosen parent once; a project name can only name one child. */
export async function resolveGameTemplateTarget(parentDir: string, name: string, allowMissingParent = false): Promise<string> {
  if (gameFolderNameProblem(name)) {
    throw new GameTemplateError('INVALID_NAME', 'name must be a valid folder name without path separators or ..');
  }
  return path.join(await resolveGameTemplateParent(parentDir, allowMissingParent), name);
}

/** Canonical parent directory; throws the reason a path cannot hold a new game. */
export async function resolveGameTemplateParent(parentDir: string, allowMissing = false): Promise<string> {
  if (typeof parentDir !== 'string' || !path.isAbsolute(parentDir)) {
    throw new GameTemplateError('PARENT_NOT_ABSOLUTE', 'parentDir must be absolute');
  }
  let parent: string;
  try {
    parent = await realpath(parentDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      if (allowMissing) {
        const ancestor = path.dirname(parentDir);
        if (ancestor !== parentDir) return path.join(await resolveGameTemplateParent(ancestor, true), path.basename(parentDir));
      }
      throw new GameTemplateError('PARENT_NOT_FOUND', 'parentDir not found');
    }
    if (code === 'ENOTDIR') throw new GameTemplateError('PARENT_NOT_DIRECTORY', 'parentDir must be a directory');
    throw new GameTemplateError('PARENT_UNREADABLE', `Cannot access parentDir (${code ?? 'unknown'}): ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!(await stat(parent)).isDirectory()) throw new GameTemplateError('PARENT_NOT_DIRECTORY', 'parentDir must be a directory');
  return parent;
}

export async function copyGameTemplate(
  templatesRoot: string,
  input: CreateGameFromTemplateRequest,
  validateTarget?: (target: string) => Promise<void>,
  catalog?: GameTemplateSummary[],
  sdkRoot?: string,
): Promise<string> {
  const template = requireGameTemplate(catalog ?? await listGameTemplates(templatesRoot), input.templateId, input.setup);
  const target = await resolveGameTemplateTarget(input.parentDir, input.name, input.createParent === true);
  // Import policy runs before the first write, including data-root and
  // credential-directory rejection. The directory is then claimed exclusively.
  await validateTarget?.(target);
  const starter = await starterFiles(templatesRoot, template, input.setup, sdkRoot);
  if (input.createParent === true) {
    const parent = path.dirname(target);
    await mkdir(parent, { recursive: true });
    // Do not follow an ancestor swapped for a symlink between preflight and mkdir.
    if (await realpath(parent) !== parent) throw new GameTemplateError('TARGET_REJECTED', 'Parent directory changed while creating the game');
  }
  try {
    await mkdir(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new GameTemplateError('TARGET_EXISTS', 'Target already exists');
    throw error;
  }
  await writeStarterFiles(starter, target);
  return target;
}

/** Git for Windows, which an undo writes files with, has its own idea of line endings. */
export const sameButForLineEndings = (a: Buffer, b: Buffer) => a.equals(b)
  || a.toString('latin1').replaceAll('\r\n', '\n') === b.toString('latin1').replaceAll('\r\n', '\n');

/** What someone may have in a new game's folder before its starter comes. Theirs stays. */
const OWN_NOTES = /^(AGENTS\.md|README\.md|\.gitignore)$/i;

/** What Godot writes beside a file: the id of a script, and the import settings of a picture or a sound. */
const GODOT_ID = /^uid:\/\/\w+\s*$/u;
const GODOT_IMPORT = /^\[remap\]/u;
const holds = (target: string, file: string, own: RegExp) => readFile(path.join(target, file), 'utf8').then(text => own.test(text), () => false);

/**
 * Copy a starter into a project folder that already exists (the folder the user chose, or a
 * managed project), beside the notes, art and plan it may hold. Every check comes before the
 * first write, and nothing of the user's is overwritten.
 * `replaces`: the starter this project was made with. Its files make way for the new one, but
 * only while each is still as it was copied, with nothing of a game beside them.
 * `visualTarget`: the picture the Phaser starter's first screen is drafted from.
 * `changed` gets every file it wrote or removed, also when it fails half way. The answer names the
 * project's new entries, and every file the two starters do not have in common (`swapped`), which
 * also counts what it left alone or what an earlier try had moved.
 */
export async function copyGameTemplateInto(
  templatesRoot: string, template: GameTemplateSummary, target: string, setup?: GameProjectSetup, sdkRoot?: string,
  { replaces, visualTarget, changed = new Set() }: { replaces?: GameTemplateSummary | undefined; visualTarget?: string | undefined; changed?: Set<string> } = {},
): Promise<{ entries: string[]; swapped: string[] }> {
  const starter = await starterFiles(templatesRoot, template, setup, sdkRoot);
  const before = replaces ? await starterFiles(templatesRoot, replaces, setup, sdkRoot) : new Map<string, Buffer>();
  const written = [...starter, ...before];
  if (visualTarget) {
    // The app's own draft of the first screen is not the user's work either.
    const draft = Buffer.from(draftVisualInventoryText(visualTarget, setup));
    written.push([GAME_VISUAL_FILE, draft]);
    if (template.id === 'phaser3-vite') starter.set(GAME_VISUAL_FILE, draft);
    if (replaces?.id === 'phaser3-vite') before.set(GAME_VISUAL_FILE, draft);
  }
  const swapped = [...new Set([...before.keys(), ...starter.keys()])].filter(file => !before.has(file) || !starter.get(file)?.equals(before.get(file)!));
  const shipped = new Set(written.map(([file]) => file));
  // A file that is already as the new starter has it stays, so it is no change of whoever asked for this copy.
  const untouched = new Set<string>(), inPlace = new Set<string>();
  for (const [file, contents] of written) {
    const there = await readFile(path.join(target, file)).catch(() => null);
    if (!there || !sameButForLineEndings(there, contents)) continue;
    // What Godot wrote beside it is removed first, so a swap that is cut short leaves none of that alone.
    if (await holds(target, `${file}.uid`, GODOT_ID)) untouched.add(`${file}.uid`);
    if (!shipped.has(`${file}.import`) && await holds(target, `${file}.import`, GODOT_IMPORT)) untouched.add(`${file}.import`);
    untouched.add(file);
    if (starter.get(file)?.equals(there)) inPlace.add(file);
  }
  if (await folderHoldsExistingWork(target, { ownPlan: true, texts: true, starter: untouched })) {
    throw new GameTemplateError('TARGET_EXISTS', 'This project already holds files, so a starter would overwrite them');
  }
  const present = new Set((await readdir(target)).filter(name => !untouched.has(name)).map(name => name.toLowerCase()));
  for (const file of [...starter.keys()]) {
    if (OWN_NOTES.test(file) && present.has(file.toLowerCase())) starter.delete(file);
    else if (!untouched.has(file) && await lstat(path.join(target, file)).catch(() => null)) {
      throw new GameTemplateError('TARGET_EXISTS', `This project already holds ${file}, so a starter would overwrite it`);
    }
  }
  const leaving = [...untouched].filter(file => !inPlace.has(file));
  if (template.engine !== 'godot' && untouched.has('project.godot')) {
    // Only Godot reads its cache and its import settings, and it makes the cache again after an undo.
    // A link is not followed, and what a Godot that is still open holds on to stays.
    const cache = path.join(target, '.godot');
    if ((await lstat(cache).catch(() => null))?.isDirectory()) await rm(cache, { recursive: true, force: true }).catch(() => undefined);
    leaving.unshift(...(await godotImports(target)).filter(file => !untouched.has(file)));
  }
  const folders = new Set<string>();
  for (const file of leaving) {
    await rm(path.join(target, file));
    changed.add(file);
    for (let folder = path.posix.dirname(file); folder !== '.'; folder = path.posix.dirname(folder)) folders.add(folder);
  }
  // Folders this leaves empty go too, the deepest first. Any other stays.
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) await rmdir(path.join(target, folder)).catch(() => undefined);
  await writeStarterFiles(new Map([...starter].filter(([file]) => !inPlace.has(file))), target, changed);
  return { entries: [...new Set([...starter.keys()].map(file => file.split('/')[0]!))], swapped };
}

/** The import settings Godot wrote in a project, but for those in Workshop packs, which stay as they came. Enters no linked folder. */
async function godotImports(target: string, folder = ''): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(path.join(target, folder), { withFileTypes: true })) {
    const file = folder + entry.name;
    if (entry.isDirectory()) {
      if (!/^(?:\..*|node_modules)$/u.test(entry.name) && file.toLowerCase() !== 'assets/packs') found.push(...await godotImports(target, `${file}/`));
    } else if (entry.isFile() && file.endsWith('.import') && await holds(target, file, GODOT_IMPORT)) found.push(file);
  }
  return found;
}

/**
 * Every file a starter puts into a project, by its path there. Read before claiming the project
 * directory. Only framework-selected module ids become filenames. No pitch, notes or external
 * paths enter the starter.
 */
async function starterFiles(
  templatesRoot: string, template: GameTemplateSummary, setup?: GameProjectSetup,
  sdkRoot = path.resolve(templatesRoot, '../game-sdk'),
): Promise<Map<string, Buffer>> {
  if (!TEMPLATE_ID.test(template.id)) throw new GameTemplateError('TEMPLATE_NOT_FOUND', 'Unknown game template');
  const web = checkWebStarter(template.id, setup);
  const root = path.join(templatesRoot, template.id, 'files');
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files.set(path.relative(root, file).replaceAll('\\', '/'), await readFile(file));
  }
  const modules = gameStarterModules(template.id, setup);
  if (web && (setup?.perspective || modules.length)) {
    const config = { perspective: setup?.perspective ?? (modules.includes('platformer') ? 'side-2d' : null), modules };
    files.set('src/openpixo-view.json', Buffer.from(JSON.stringify(config, null, 2) + '\n'));
  }
  for (const id of modules) files.set(`src/openpixo/${id}.ts`, await readFile(path.join(sdkRoot, 'openpixo-gameplay', id + '.ts')));
  return files;
}

async function writeStarterFiles(files: ReadonlyMap<string, Buffer>, target: string, changed?: Set<string>): Promise<void> {
  for (const [file, contents] of files) {
    await mkdir(path.dirname(path.join(target, file)), { recursive: true });
    await writeFile(path.join(target, file), contents, { flag: 'wx' });
    changed?.add(file);
  }
}

/** Only newly copied template folders call this; imported folders are never initialized. */
export async function initializeGameTemplateGit(target: string, templateId: string,
  runGit: ProjectGitRunner = (args, input) => runProjectGit(target, args, { input })): Promise<GameTemplateGitResult> {
  try {
    await initializeProjectGit(runGit, `Initial project from ${templateId}`);
    return { status: 'initialized' };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { status: 'skipped', reasonCode: 'GIT_MISSING' }
      : { status: 'failed', reasonCode: 'GIT_INIT_FAILED', message: error instanceof Error ? error.message : String(error) };
  }
}
