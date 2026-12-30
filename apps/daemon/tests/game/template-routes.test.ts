import type { ApiErrorResponse, CheckGameTargetResponse, CreateGameFromTemplateResponse, GameEngineOption, GameTemplatesResponse, ImportFolderResponse } from '@openpixo/contracts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { expect, it, vi } from 'vitest';
import * as store from '../../src/db.js';
import * as projects from '../../src/projects.js';
import { signDesktopImportToken, verifyDesktopImportToken } from '../../src/desktop-auth.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { registerImportRoutes } from '../../src/import-export-routes.js';
import { registerGameTemplateRoutes } from '../../src/routes/game-templates.js';
import * as templateCatalog from '../../src/game/templates.js';

it('uses folder import authorization and registration, rejecting before copying', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpixo-template-route-'));
  const data = path.join(root, 'data');
  await mkdir(data);
  const secret = randomBytes(32);
  const consumed = new Map<string, number>();
  const db = store.openDatabase(data, { dataDir: data });
  let server: Server | undefined;
  try {
    const app = express();
    app.use(express.json());
    const folderImporter = registerImportRoutes(app, {
      db, http: { sendApiError }, node: { fs, path }, ids: { randomId: randomUUID },
      paths: { PROJECTS_DIR: path.join(data, 'projects'), RUNTIME_DATA_DIR_CANONICAL: await realpath(data) },
      imports: projects, projectStore: store, conversations: store, projectFiles: store,
      uploads: { importUpload: { single: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next() } },
      validation: {
        validateProjectSkillId: async () => ({ ok: true, id: null }),
      },
      auth: {
        desktopAuthSecret: () => secret, isDesktopAuthGateActive: () => true,
        consumedImportNonces: consumed, pruneExpiredImportNonces: () => {},
        verifyDesktopImportToken,
      },
    } as unknown as Parameters<typeof registerImportRoutes>[1]);
    registerGameTemplateRoutes(app, {
      http: { sendApiError } as Parameters<typeof registerGameTemplateRoutes>[1]['http'],
      folderImporter, templatesRoot: fileURLToPath(new URL('../../../../game-templates/', import.meta.url)),
    });
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const base = `http://127.0.0.1:${address.port}`;
    const token = (dir: string) => signDesktopImportToken(secret, dir, { nonce: randomUUID(), exp: new Date(Date.now() + 60_000).toISOString() });
    const post = (endpoint: string, body: unknown, auth?: string) => fetch(base + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { 'x-pixo-desktop-import-token': auth } : {}) },
      body: JSON.stringify(body),
    });
    const input = { templateId: 'phaser3-sample-platformer', parentDir: root, name: 'game' };
    expect((await post('/api/projects/game-from-template', input)).status).toBe(403);
    expect((await readdir(root)).sort()).toEqual(['data']);
    expect((await post('/api/projects/game-from-template', input, token(data))).status).toBe(403);
    const auth = token(root);
    // The preflight applies the same gate but never spends the token.
    const check = async (body: unknown, header?: string) => {
      const response = await post('/api/projects/game-from-template/check', body, header);
      expect(response.status).toBe(200);
      return await response.json() as CheckGameTargetResponse;
    };
    expect(await check({ parentDir: root, name: 'game' })).toMatchObject({ status: 'picker-required', message: 'token missing' });
    expect(await check({ parentDir: root, name: 'bad:name' }, auth)).toEqual({ status: 'invalid-name', nameProblem: 'characters' });
    expect(await check({ parentDir: path.join(root, 'missing'), name: 'game' }, token(path.join(root, 'missing'))))
      .toMatchObject({ status: 'invalid-parent' });
    expect(await check({ parentDir: root, name: 'data' }, auth)).toMatchObject({ status: 'exists' });
    expect(await check({ parentDir: data, name: 'blocked' }, token(data)))
      .toMatchObject({ status: 'rejected', message: 'cannot import the data directory' });
    expect(await check({ parentDir: root, name: 'game' }, auth))
      .toEqual({ status: 'available', target: path.join(await realpath(root), 'game') });
    expect((await readdir(root)).sort()).toEqual(['data']);
    // An incompatible plan is a setup error. The same picker token can be used for a corrected request.
    const conflict = await post('/api/projects/game-from-template', {
      ...input, templateId: 'phaser3-survivors', setup: { perspective: 'isometric-2d' },
    }, auth);
    expect(conflict.status).toBe(400);
    expect((await conflict.json() as ApiErrorResponse).error.details).toMatchObject({ reasonCode: 'INVALID_REQUEST' });
    const noModules = await post('/api/projects/game-from-template', {
      ...input, templateId: 'godot4-2d', setup: { modules: ['inventory'] },
    }, auth);
    expect(noModules.status).toBe(400);
    expect((await noModules.json() as ApiErrorResponse).error.message).toContain('phaser3-vite');
    expect((await readdir(root)).sort()).toEqual(['data']);
    const created = await post('/api/projects/game-from-template', input, auth);
    expect(created.status).toBe(200);
    const body = await created.json() as CreateGameFromTemplateResponse;
    expect(['initialized', 'skipped']).toContain(body.git.status);
    expect(body.project.metadata).toMatchObject({ baseDir: path.join(await realpath(root), 'game'), importedFrom: 'folder', fromTrustedPicker: true });
    // Home reads this to tell the finished sample from a game the user is making.
    expect(body.project.metadata?.templateId).toBe('phaser3-sample-platformer');
    expect(store.getProject(db, body.project.id)?.name).toBe('game');
    expect(store.getConversation(db, body.conversationId)?.projectId).toBe(body.project.id);
    expect(body.entryFile).toBe('index.html');
    const projectRoot = path.join(await realpath(root), 'game');
    if (body.git.status === 'initialized') {
      const { stdout } = await promisify(execFile)('git', ['log', '-1', '--format=%an <%ae>%n%s'], { cwd: projectRoot, windowsHide: true });
      expect(stdout.trim()).toBe('OpenPixo <openpixo@local.invalid>\nInitial project from phaser3-sample-platformer');
    } else expect(body.git.reasonCode).toBe('GIT_MISSING');
    const assets = ['player.png', 'ground.png', 'coin.png', 'background.png', 'jump.wav', 'coin.wav'];
    const sampleRoot = fileURLToPath(new URL('../../../../game-templates/phaser3-sample-platformer/', import.meta.url));
    expect((await readdir(path.join(projectRoot, 'public/assets'))).sort()).toEqual([...assets].sort());
    for (const asset of assets) {
      expect(await readFile(path.join(projectRoot, 'public/assets', asset)))
        .toEqual(await readFile(path.join(sampleRoot, 'files/public/assets', asset)));
    }
    expect(await readdir(projectRoot)).not.toContain('template.json');
    expect(await readdir(projectRoot)).not.toContain('generate-assets.ts');
    expect((await post('/api/projects/game-from-template', { ...input, name: 'replay' }, auth)).status).toBe(403);
    const rejected = await post('/api/projects/game-from-template', { ...input, parentDir: data, name: 'blocked' }, token(data));
    expect(rejected.status).toBe(400);
    expect((await rejected.json() as ApiErrorResponse).error.message).toBe('cannot import the data directory');
    expect(fs.existsSync(path.join(data, 'blocked'))).toBe(false);
    const imported = await post('/api/import/folder', { baseDir: path.join(root, 'game') }, token(path.join(root, 'game')));
    expect(imported.status).toBe(200);
    expect((await imported.json() as ImportFolderResponse).project.metadata?.baseDir).toBe(body.project.metadata?.baseDir);
    const parentDir = path.join(root, 'new', 'games');
    const newInput = { templateId: 'godot4-2d', parentDir, name: 'new-game', createParent: true };
    const parentToken = token(parentDir);
    expect(await check(newInput, parentToken)).toMatchObject({ status: 'available' });
    expect(fs.existsSync(parentDir)).toBe(false);
    // Named after the user's own sentence, while the folder keeps its plain name and the setup says nothing of a title.
    const newGame = await post('/api/projects/game-from-template', { ...newInput, projectName: ' 小猫在夜市里接小鱼干 ' }, parentToken);
    expect(newGame.status).toBe(200);
    const named = (await newGame.json() as CreateGameFromTemplateResponse).project;
    expect(named.name).toBe('小猫在夜市里接小鱼干');
    expect(named.metadata?.gameSetup?.title).toBeUndefined();
    expect(fs.existsSync(path.join(parentDir, 'new-game', 'project.godot'))).toBe(true);
    const blockedParent = path.join(data, 'missing', 'games');
    const deniedParent = await post('/api/projects/game-from-template', { ...newInput, parentDir: blockedParent }, token(blockedParent));
    expect(deniedParent.status).toBe(400);
    expect((await deniedParent.json() as ApiErrorResponse).error.details).toMatchObject({ reasonCode: 'TARGET_REJECTED' });
    expect(fs.existsSync(path.join(data, 'missing'))).toBe(false);
    const templates = (await (await fetch(base + '/api/game-templates')).json() as GameTemplatesResponse).templates;
    expect(templates).toContainEqual(expect.objectContaining({
      id: 'phaser3-survivors', engine: 'phaser', genres: ['survivors'], perspectives: ['top-down-2d'],
      architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' },
    }));
    expect(templates).toContainEqual(expect.objectContaining({
      id: 'phaser3-sample-platformer', name: 'Sample: pixel platformer', nameZhCN: '示例：像素平台跳跃',
      descriptionZhCN: expect.stringContaining('无需配置生成密钥'),
    }));
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('says what this machine can run, and a failed check leaves the template list intact', async ({ onTestFinished }) => {
  const shipped = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));
  const listen = async (engineOptions: () => Promise<GameEngineOption[]>) => {
    const app = express();
    registerGameTemplateRoutes(app, {
      http: { sendApiError } as Parameters<typeof registerGameTemplateRoutes>[1]['http'],
      folderImporter: {} as Parameters<typeof registerGameTemplateRoutes>[1]['folderImporter'],
      templatesRoot: shipped, engineOptions,
    });
    const server = app.listen(0);
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const body = await (await fetch(`http://127.0.0.1:${address.port}/api/game-templates`)).json() as GameTemplatesResponse;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    return body;
  };
  const godot: GameEngineOption = { engine: 'godot', name: 'Godot', templates: [], available: false, missingTools: ['godot'] };
  const parentLookup = vi.spyOn(templateCatalog, 'defaultGameParentDir');
  onTestFinished(() => { parentLookup.mockRestore(); });
  const detect = vi.fn(async () => [godot]);
  const available = await listen(detect);
  expect(parentLookup).toHaveBeenCalledBefore(detect);
  expect(available.engines).toEqual([godot]);
  expect(available.templates).toEqual(await templateCatalog.listGameTemplates(shipped));
  const failed = await listen(async () => { throw new Error('tool lookup failed'); });
  expect(failed.engines).toBeUndefined();
  expect(failed.templates).toEqual(available.templates);
});

it('serves a listed template cover and 404s for unknown, invalid or cover-less ids', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpixo-template-cover-'));
  let server: Server | undefined;
  try {
    await mkdir(path.join(root, 'plain', 'files'), { recursive: true });
    await writeFile(path.join(root, 'plain', 'template.json'), JSON.stringify({ id: 'plain', name: 'Plain', engine: 'phaser', description: 'No cover' }));
    const shipped = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));
    const app = express();
    const deps = (templatesRoot: string) => ({
      http: { sendApiError } as Parameters<typeof registerGameTemplateRoutes>[1]['http'],
      folderImporter: {} as Parameters<typeof registerGameTemplateRoutes>[1]['folderImporter'], templatesRoot,
    });
    const shippedApp = express();
    registerGameTemplateRoutes(shippedApp, deps(shipped));
    registerGameTemplateRoutes(app, deps(root));
    app.use('/shipped', shippedApp);
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const base = `http://127.0.0.1:${address.port}`;
    const listed = (await (await fetch(`${base}/shipped/api/game-templates`)).json() as GameTemplatesResponse).templates;
    const platformer = listed.find(template => template.id === 'phaser3-sample-platformer');
    expect(platformer?.coverUrl).toBe('/api/game-templates/phaser3-sample-platformer/cover');
    const cover = await fetch(`${base}/shipped${platformer!.coverUrl}`);
    expect(cover.status).toBe(200);
    expect(cover.headers.get('content-type')).toMatch(/^image\/(webp|png)/);
    expect(cover.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(Buffer.from(await cover.arrayBuffer()))
      .toEqual(await readFile(path.join(shipped, 'phaser3-sample-platformer', cover.headers.get('content-type')!.includes('webp') ? 'cover.webp' : 'cover.png')));
    for (const id of ['plain', 'missing', 'Bad_Id', '%2e%2e%2fplain', '.plain']) {
      const response = await fetch(`${base}/api/game-templates/${id}/cover`);
      expect(response.status, id).toBe(404);
      expect((await response.json() as ApiErrorResponse).error.code, id).toBe('NOT_FOUND');
    }
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

// A packaged test build and a worktree both keep their files under a dot-folder.
it('serves a template cover when the templates root sits under a dot-directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpixo-template-dotdir-'));
  let server: Server | undefined;
  try {
    const templatesRoot = path.join(root, '.tmp', 'templates');
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    await mkdir(path.join(templatesRoot, 'plain', 'files'), { recursive: true });
    await writeFile(path.join(templatesRoot, 'plain', 'template.json'), JSON.stringify({ id: 'plain', name: 'Plain', engine: 'phaser', description: 'Has a cover' }));
    await writeFile(path.join(templatesRoot, 'plain', 'cover.png'), png);
    // An unrelated malformed manifest must not block another template's cover.
    await mkdir(path.join(templatesRoot, 'broken', 'files'), { recursive: true });
    await writeFile(path.join(templatesRoot, 'broken', 'template.json'), JSON.stringify({
      id: 'wrong-id', name: 'Broken', engine: 'phaser', description: 'Mismatched id',
    }));
    await writeFile(path.join(templatesRoot, 'broken', 'cover.png'), png);
    const app = express();
    registerGameTemplateRoutes(app, {
      http: { sendApiError } as Parameters<typeof registerGameTemplateRoutes>[1]['http'],
      folderImporter: {} as Parameters<typeof registerGameTemplateRoutes>[1]['folderImporter'], templatesRoot,
    });
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const cover = await fetch(`http://127.0.0.1:${address.port}/api/game-templates/plain/cover`);
    expect(cover.status).toBe(200);
    expect(cover.headers.get('content-type')).toMatch(/^image\/png/);
    expect(Buffer.from(await cover.arrayBuffer())).toEqual(png);
    const broken = await fetch(`http://127.0.0.1:${address.port}/api/game-templates/broken/cover`);
    expect(broken.status).toBe(500);
    expect((await broken.json() as ApiErrorResponse).error.code).toBe('INTERNAL_ERROR');
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

it('mounts template listing and creation on the daemon', async ({ onTestFinished }) => {
  const { startServer } = await import('../../src/server.js');
  const parent = await mkdtemp(path.join(tmpdir(), 'openpixo-template-bootstrap-'));
  let server: Server | undefined;
  try {
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server };
    server = started.server;
    const scan = vi.spyOn(templateCatalog, 'listGameTemplates');
    onTestFinished(() => { scan.mockRestore(); });
    const listed = await fetch(started.url + '/api/game-templates');
    expect(listed.status).toBe(200);
    expect(scan).toHaveBeenCalledTimes(1);
    const shipped = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));
    const original = await listed.json() as GameTemplatesResponse;
    expect(original.templates).toEqual(await templateCatalog.listGameTemplates(shipped));
    expect(original).not.toHaveProperty('excluded');
    const preview = await fetch(started.url + '/api/game-templates?genre=survivors&perspective=isometric-2d&world=rooms&combat=active&progression=loot');
    expect(preview.status).toBe(200);
    const matches = await preview.json() as GameTemplatesResponse;
    expect(matches.templates.map(template => template.id)).toEqual(['godot4-2d', 'phaser3-vite']);
    expect(matches.templates.map(template => template.includedModules)).toEqual([[], ['map', 'combat', 'equipment']]);
    expect(matches.artPlan?.assets.join(' ')).toMatch(/diamond/i);
    expect(matches.playtestChecks?.join(' ')).toMatch(/equip/i);
    expect(matches.engines?.flatMap(engine => engine.templates).map(template => template.id).sort())
      .toEqual(['godot4-2d', 'phaser3-vite']);
    expect(matches.excluded?.find(item => item.id === 'phaser3-survivors')?.conflicts).toEqual([
      { field: 'perspective', requested: 'isometric-2d', supported: ['top-down-2d'] },
      { field: 'world', requested: 'rooms', supported: ['arena'] },
      { field: 'combat', requested: 'active', supported: ['auto'] },
      { field: 'progression', requested: 'loot', supported: ['run-upgrades'] },
    ]);
    expect(matches.excluded?.some(item => item.id.endsWith('-story'))).toBe(false);
    const helpers = await (await fetch(started.url + '/api/game-templates?modules=loot,crafting')).json() as GameTemplatesResponse;
    expect(helpers.templates[0]?.includedModules).toEqual(['inventory', 'equipment', 'loot', 'crafting']);
    expect(helpers.templates.find(item => item.id === 'godot4-2d')?.includedModules).toEqual([]);
    for (const query of ['combat=maybe', 'world=rooms&world=board', 'perspective=unknown',
      'modules=unknown', 'modules=inventory&modules=crafting', 'modules=loot,,quests', 'modules=action-rpg']) {
      expect((await fetch(started.url + '/api/game-templates?' + query)).status).toBe(400);
    }
    const three = await (await fetch(started.url + '/api/game-templates?genre=action-rpg&perspective=isometric-3d')).json() as GameTemplatesResponse;
    expect(three.templates.map(item => item.id)).toEqual(['godot4-3d', 'threejs-vite']);
    const race = await (await fetch(started.url + '/api/game-templates?genre=racing')).json() as GameTemplatesResponse;
    expect(race.templates[0]).toMatchObject({ id: 'threejs-vite', includedModules: ['racing'] });
    const farm = await (await fetch(started.url + '/api/game-templates?genre=farming&world=board')).json() as GameTemplatesResponse;
    expect(farm.templates[0]).toMatchObject({ id: 'phaser3-vite', includedModules: ['map', 'farming'] });
    expect(farm.playtestChecks?.join(' ')).toMatch(/plant.*sleep.*harvest.*sell.*reload/);
    const survivors = await (await fetch(started.url + '/api/game-templates?genre=survivors')).json() as GameTemplatesResponse;
    expect(survivors.templates[0]?.id).toBe('phaser3-survivors');
    expect(await readdir(parent)).toEqual([]);
    const response = await fetch(started.url + '/api/projects/game-from-template', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: started.url },
      body: JSON.stringify({ templateId: 'godot4-2d', parentDir: parent, name: 'game' }),
    });
    const body = await response.json() as ImportFolderResponse;
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body.project.metadata?.baseDir).toBe(path.join(await realpath(parent), 'game'));
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await rm(parent, { recursive: true, force: true });
  }
});

// An unzipped Godot is not on PATH; the user sets its path in Settings, which is app config in the
// daemon data root. The setup dialog read the media config instead and called Godot missing.
it('offers an engine whose path is set in Settings to the setup dialog', async () => {
  const { startServer } = await import('../../src/server.js');
  const tools = await mkdtemp(path.join(tmpdir(), 'openpixo-engine-path-'));
  const godot = path.join(tools, process.platform === 'win32' ? 'Godot_v4.7.1-stable_win64.exe' : 'godot-unzipped');
  await writeFile(godot, '', { mode: 0o755 });
  const previousPath = process.env.PATH;
  let server: Server | undefined;
  try {
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server };
    server = started.server;
    const saved = await fetch(started.url + '/api/app-config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: started.url },
      body: JSON.stringify({ gameEnginePaths: { godot } }),
    });
    expect(saved.status).toBe(200);
    process.env.PATH = tools;
    const listed = await (await fetch(started.url + '/api/game-templates')).json() as GameTemplatesResponse;
    expect(listed.engines?.find(option => option.engine === 'godot')).toMatchObject({ available: true, missingTools: [] });
  } finally {
    process.env.PATH = previousPath;
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await rm(tools, { recursive: true, force: true });
  }
});

// Phaser centres its canvas with a margin that collapses through unstyled parents, so
// the page overflows its frame and shows both scrollbars. A game page never scrolls.
it.each(['phaser3-sample-platformer', 'phaser3-story', 'phaser3-survivors', 'phaser3-vite', 'threejs-vite'])('%s fills its page without overflowing', async (id) => {
  const html = await readFile(fileURLToPath(new URL(`../../../../game-templates/${id}/files/index.html`, import.meta.url)), 'utf8');
  expect(html).toMatch(/html, body \{[^}]*overflow: hidden/);
  if (id !== 'threejs-vite') expect(html).toMatch(/#game \{[^}]*height: 100%[^}]*overflow: hidden/);
});
