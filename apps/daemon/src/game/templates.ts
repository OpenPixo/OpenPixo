import { initializeProjectGit, runProjectGit, type ProjectGitRunner } from '../projects/git.js';
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveDocumentsDirectory } from '@openpixo/platform';
import { isSandboxModeEnabled } from '../sandbox-mode.js';
import {
  GAME_ENGINE_IDS,
  GAME_PERSPECTIVES,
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
  const starter = await prepareStarter(templatesRoot, template, input.setup, sdkRoot);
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
  await copyStarterFiles(starter, target);
  return target;
}

/**
 * Copy a starter into a project folder that already exists (the folder the user
 * chose, or a managed project). Never overwrites; the caller checks it is empty.
 */
export async function copyGameTemplateInto(
  templatesRoot: string, template: GameTemplateSummary, target: string, setup?: GameProjectSetup, sdkRoot?: string,
): Promise<string[]> {
  return copyStarterFiles(await prepareStarter(templatesRoot, template, setup, sdkRoot), target);
}

// Resolve the SDK before claiming the project directory. Only framework-selected
// module ids become filenames. No pitch, notes or external paths enter the starter.
async function prepareStarter(
  templatesRoot: string, template: GameTemplateSummary, setup?: GameProjectSetup,
  sdkRoot = path.resolve(templatesRoot, '../game-sdk'),
) {
  if (!TEMPLATE_ID.test(template.id)) throw new GameTemplateError('TEMPLATE_NOT_FOUND', 'Unknown game template');
  const web = checkWebStarter(template.id, setup);
  const files = path.join(templatesRoot, template.id, 'files');
  const entries = await readdir(files);
  const modules = gameStarterModules(template.id, setup);
  const config = web && (setup?.perspective || modules.length)
    ? { perspective: setup?.perspective ?? (modules.includes('platformer') ? 'side-2d' : null), modules } : null;
  const sources = await Promise.all(modules.map(async id => ({
    id, contents: await readFile(path.join(sdkRoot, 'openpixo-gameplay', id + '.ts')),
  })));
  return { files, entries, config, sources };
}

async function copyStarterFiles(starter: Awaited<ReturnType<typeof prepareStarter>>, target: string) {
  const { files, entries, config, sources } = starter;
  const viewConfig = path.join('src', 'openpixo-view.json');
  const defaultView = path.join(files, viewConfig);
  for (const entry of entries) {
    await cp(path.join(files, entry), path.join(target, entry), {
      recursive: true, force: false, errorOnExist: true,
      ...(config && { filter: (source: string) => source !== defaultView }),
    });
  }
  if (config) {
    await writeFile(path.join(target, viewConfig), JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
  }
  if (sources.length) {
    const destination = path.join(target, 'src', 'openpixo');
    await mkdir(destination);
    for (const { id, contents } of sources) {
      await writeFile(path.join(destination, id + '.ts'), contents, { flag: 'wx' });
    }
  }
  return entries;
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
