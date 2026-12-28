import { readdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { FontLibraryAddResponse, FontLibrarySearchResponse } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, updateProject } from '../../src/db.js';
import { runFontCli } from '../../src/font-library/cli.js';
import { registerFontLibraryRoutes, type RegisterFontLibraryRoutesDeps } from '../../src/font-library/routes.js';
import { FontLibraryService } from '../../src/font-library/service.js';
import { clearRunFileWrites, daemonFileWritesForRun } from '../../src/projects/run-file-writes.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { BRUSH, cloudCatalog, LICENSE, website } from './fixture.js';

/**
 * 堕天 (2026-12-29, D16): two minutes into its art the build stopped on a card with a raw download
 * command, because the game needed a Chinese font and OpenPixo had none. Here the agent's own command
 * runs against the real route: the font and its licence arrive, and nobody is asked for anything.
 */

let root: string;
let server: Server;
let base: string;
let signedIn: boolean;
let userAuthority: ReturnType<typeof vi.fn>;
let output: string[];
let errors: string[];
let db: ReturnType<typeof openDatabase>;
const originalExitCode = process.exitCode;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-font-agent-'));
  db = openDatabase(root, { dataDir: root });
  db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('game', 'Game', 1, 1);
  updateProject(db, 'game', { metadata: { kind: 'other', engineProfile: { engine: 'godot', assetRoots: ['.'] } as never } });
  signedIn = true;
  userAuthority = vi.fn(async () => true);
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  registerFontLibraryRoutes(app, {
    db,
    fontLibrary: new FontLibraryService({ dir: path.join(root, 'font-library'), fetch: website,
      account: { hasSession: async () => signedIn, fontLibrary: async () => cloudCatalog() } }),
    paths: { PROJECTS_DIR: path.join(root, 'projects') } as RegisterFontLibraryRoutesDeps['paths'],
    http: { requireLocalDaemonRequest: (_req, _res, next) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res, status, code, message) => res.status(status).json({ error: { code, message } }) } as RegisterFontLibraryRoutesDeps['http'],
    authorizeProjectRequest: userAuthority as unknown as RegisterFontLibraryRoutesDeps['authorizeProjectRequest'],
    authorizeProjectToolRequest: async (_res, projectId) => ({ projectId }),
  });
  server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  output = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation(line => { output.push(String(line)); });
  vi.spyOn(console, 'error').mockImplementation(line => { errors.push(String(line)); });
  vi.stubEnv('PIXO_PROJECT_ID', 'game');
  vi.stubEnv('PIXO_TOOL_TOKEN', toolTokenRegistry.mint({ runId: 'run-art', projectId: 'game' }).token);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = originalExitCode;
  clearRunFileWrites();
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  closeDatabase();
  await rm(root, { recursive: true, force: true });
});

const run = async (...args: string[]) => { output.length = 0; errors.length = 0; process.exitCode = undefined; await runFontCli([...args, '--daemon-url', base]); };
const inGame = () => readdir(path.join(root, 'projects', 'game', 'ui', 'fonts')).then(files => files.sort(), () => [] as string[]);

it('gives an agent a Chinese title font with its licence in one command, asking the user for nothing', async () => {
  await run('add', 'brush', '--text', '堕天', '--json');
  expect(errors).toEqual([]);
  expect(process.exitCode).toBeUndefined();
  const { added } = JSON.parse(output.join('\n')) as FontLibraryAddResponse;
  expect(added).toMatchObject([{ id: 'ma-shan-zheng', path: 'ui/fonts/ma-shan-zheng.ttf', license: 'ui/fonts/ma-shan-zheng-LICENSE.txt', missing: '' }]);
  const folder = path.join(root, 'projects', 'game');
  expect(new Uint8Array(await readFile(path.join(folder, added[0]!.path)))).toEqual(BRUSH);
  expect(new Uint8Array(await readFile(path.join(folder, added[0]!.license)))).toEqual(LICENSE);
  // The run's own token was enough: the user's authority was never needed, so there is no card to answer.
  expect(userAuthority).not.toHaveBeenCalled();
  expect(daemonFileWritesForRun('run-art').map(file => path.basename(file)).sort()).toEqual(['font-library.json', 'ma-shan-zheng-LICENSE.txt', 'ma-shan-zheng.ttf']);
});

it('gives an English game an English font for the same style', async () => {
  await run('add', 'pixel', '--text', 'GAME OVER', '--json');
  expect((JSON.parse(output.join('\n')) as FontLibraryAddResponse).added).toMatchObject([{ id: 'press-start-2p', language: 'en', missing: '', pixelSize: 8 }]);
  expect(await inGame()).toContain('press-start-2p-LICENSE.txt');
  expect(userAuthority).not.toHaveBeenCalled();
});

it('says in words what was added, what it lacks and what may be done with it', async () => {
  const strings = path.join(root, 'strings.csv');
  await writeFile(strings, 'keys,zh_CN\nTITLE,堕天\nBOSS,魑魅\n');
  await run('add', 'pixel', '--text-file', strings);
  const said = output.join('\n');
  expect(said).toContain('Added: fusion-pixel-12px → ui/fonts/fusion-pixel-12px.ttf');
  expect(said).toContain('Pixel font: draw it at 12px or a whole multiple.');
  expect(said).toMatch(/It lacks \d+ characters of that text: .*堕.*魑魅/u);
  expect(said).toMatch(/free or sold game as long as its licence file goes with it/u);
  await run('add', 'brush', '--text', '魑');
  expect(output.join('\n')).toContain('It lacks 1 character of that text: 魑\n');
});

it('lists the fonts to choose from', async () => {
  await run('list');
  expect(output.join('\n')).toContain('ma-shan-zheng\tMa Shan Zheng 马善政毛笔楷书\tbrush (Brush)\tChinese and English\tweight 400\ttitles\t');
  await run('search', '像素', '--json');
  expect((JSON.parse(output.join('\n')) as FontLibrarySearchResponse).fonts.map(font => font.id)).toEqual(['fusion-pixel-12px', 'press-start-2p']);
  await run('search', '--language', 'en', '--style', 'pixel', '--json');
  expect((JSON.parse(output.join('\n')) as FontLibrarySearchResponse).fonts.map(font => font.id)).toEqual(['press-start-2p']);
  await run('search', '--language', 'fr');
  expect(errors.join('\n')).toContain('language must be zh or en');
  await run('search', 'gothic');
  expect(output.join('\n')).toContain('Nothing matches.');
  await run('add', 'gothic');
  expect(errors.join('\n')).toContain('It has: ma-shan-zheng (brush), fusion-pixel-12px (pixel), press-start-2p (pixel, English only), creepster (horror, English only).');
  expect(process.exitCode).toBe(1);
});

it('tells a signed-out user how to sign in, without failing or writing', async () => {
  signedIn = false;
  await run('add', 'brush');
  expect(output.join('\n')).toMatch(/Sign in to OpenPixo to use its free fonts/u);
  expect(process.exitCode).toBeUndefined();
  expect(await inGame()).toEqual([]);
});

it('refuses an agent of another game and one whose plan is not approved, while the user still may', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', toolTokenRegistry.mint({ runId: 'run-other', projectId: 'other-game' }).token);
  await run('add', 'brush');
  expect(process.exitCode).toBe(1);
  updateProject(db, 'game', { metadata: { kind: 'other', gamePlan: { status: 'planning' }, engineProfile: { engine: 'godot', assetRoots: ['.'] } } as never });
  vi.stubEnv('PIXO_TOOL_TOKEN', toolTokenRegistry.mint({ runId: 'run-planning', projectId: 'game' }).token);
  await run('add', 'brush');
  expect(errors.join('\n')).toContain('Adding fonts waits until the user approves the plan');
  expect(await inGame()).toEqual([]);
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  await run('add', 'brush');
  expect(userAuthority).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'game', { mode: 'write', capability: 'writeFiles' });
  expect(await inGame()).toContain('ma-shan-zheng.ttf');
});

it.each([
  [{ projectId: 'game', fonts: [] }, 400], [{ projectId: 'game', fonts: ['../x'] }, 400], [{ projectId: 'game', fonts: ['brush'], folder: 7 }, 400],
  [{ projectId: 'game', fonts: ['brush'], text: 'x'.repeat(200_001) }, 400], [{ fonts: ['brush'] }, 400], [{ projectId: 'nope', fonts: ['brush'] }, 404],
])('checks the request before touching the game (%#)', async (body, status) => {
  const response = await fetch(`${base}/api/font-library/add`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect(response.status).toBe(status);
  expect(await inGame()).toEqual([]);
});
