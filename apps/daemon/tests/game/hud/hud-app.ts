import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import type { GameHudApplyResponse, GameHudPresetsResponse, GameHudUndoResponse, GamePlaytestReport, ProjectMetadata } from '@openpixo/contracts';
import { closeDatabase, deleteProject, insertProject, openDatabase } from '../../../src/db.js';
import { detectEngineProfile } from '../../../src/game/engine-detect.js';
import { sendApiError } from '../../../src/http/api-errors.js';
import { gameVerifyArtifactDir } from '../../../src/game/verify-store.js';
import { createProjectMutations } from '../../../src/projects/mutations.js';
import { resolveProjectDir } from '../../../src/projects.js';
import { registerGameHudRoutes, type RegisterGameHudRoutesDeps } from '../../../src/routes/game-hud.js';

export const PHASER_TS = { 'package.json': JSON.stringify({ dependencies: { phaser: '3.90.0' }, devDependencies: { vite: '6.0.0', typescript: '5.0.0' } }), 'src/main.ts': 'export {};\n' };
export const PHASER_JS = { 'package.json': JSON.stringify({ dependencies: { phaser: '3.90.0' } }), 'index.html': '<script type="module" src="main.js"></script>\n', 'main.js': '\n' };
export const GODOT = { 'project.godot': 'config_version=5\n', 'main.gd': 'extends Node2D\n' };
type Answer<T> = { status: number; body: T & { error?: { code: string; message: string } } };

/** The HUD routes with a real store and real projects, on a copy of the bundled SDK that a test may change. */
export async function hudApp() {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-hud-')), projects = path.join(root, 'projects'), sdkDir = path.join(root, 'sdk'), db = openDatabase(root, { dataDir: path.join(root, 'data') });
  await cp(path.resolve(import.meta.dirname, '../../../../../game-sdk/openpixo-hud'), path.join(sdkDir, 'openpixo-hud'), { recursive: true });
  const app = express().use(express.json()), server = app.listen(0, '127.0.0.1');
  if (!server.listening) await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, metadata = new Map<string, Partial<ProjectMetadata>>();
  const dirOf = (id: string): string => resolveProjectDir(projects, id, metadata.get(id));
  app.get('/api/projects/:id/game/verify/context', (req, res) => { const projectDir = dirOf(req.params.id); res.json({ projectDir, profile: detectEngineProfile(projectDir, { resolveOnPath: () => null }) }); });
  registerGameHudRoutes(app, { db, sdkDir, paths: { PROJECTS_DIR: projects, ARTIFACTS_DIR: path.join(root, 'artifacts') }, publicFileMutations: createProjectMutations(), authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { sendApiError, requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 } } } as unknown as RegisterGameHudRoutesDeps);

  const ask = async <T>(id: string, url: string, body?: unknown, token?: string): Promise<Answer<T>> => {
    const response = await fetch(`${base}/api/projects/${id}/game/hud/${url}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as Answer<T>['body'] };
  };
  return {
    base, root, sdkDir, ask,
    list: (id: string) => ask<GameHudPresetsResponse>(id, 'presets'),
    apply: (id: string, body: unknown, token?: string) => ask<GameHudApplyResponse>(id, 'apply', body, token),
    undo: (id: string, token?: string, body = {}) => ask<GameHudUndoResponse>(id, 'undo', body, token),
    async game(id: string, files: Record<string, string>, more: Partial<ProjectMetadata> = {}): Promise<string> {
      const now = Date.now();
      metadata.set(id, more);
      insertProject(db, { id, name: id, createdAt: now, updatedAt: now, metadata: { kind: 'other', ...more } });
      for (const [file, text] of Object.entries(files)) { const target = path.join(dirOf(id), file); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, text); }
      return dirOf(id);
    },
    /** A playtest as its registration leaves it. */
    async played(id: string, playtest: Partial<GamePlaytestReport>): Promise<void> {
      const dir = gameVerifyArtifactDir(path.join(root, 'artifacts'), id);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'latest-playtest.json'), JSON.stringify({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest }));
    },
    /** Deletes the project, and says what is still kept of its applies. */
    remove(id: string): unknown { deleteProject(db, id); return db.prepare('SELECT * FROM game_hud_receipts WHERE project_id = ?').all(id); },
    /** Another version of the presets, as an update of OpenPixo brings them. */
    async presets(change: (manifest: { version: number; presets: { id: string; style: Record<string, unknown> }[] }) => void): Promise<void> {
      const file = path.join(sdkDir, 'openpixo-hud/presets.json'), manifest = JSON.parse(await readFile(file, 'utf8'));
      change(manifest);
      await writeFile(file, JSON.stringify(manifest));
    },
    async close(): Promise<void> {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
      closeDatabase();
      await rm(root, { recursive: true, force: true });
    },
  };
}
export type HudApp = Awaited<ReturnType<typeof hudApp>>;

/** Every file of a game with what it says. */
export async function everything(dir: string): Promise<Record<string, string>> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(one => one.isFile()).map(one => path.join(one.parentPath, one.name)).sort();
  return Object.fromEntries(await Promise.all(files.map(async file => [path.relative(dir, file).split(path.sep).join('/'), await readFile(file, 'utf8')] as const)));
}
