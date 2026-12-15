import fs from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getProject, insertConversation, insertProject, openDatabase, setTabs, updateProject } from '../src/db.js';
import { registerImportRoutes } from '../src/import-export-routes.js';
import { checkpointStore } from '../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../src/projects/checkpoints.js';
import { runProjectGit } from '../src/projects/git.js';

/**
 * Changing a project's folder drops a pending plan when the new folder holds a game,
 * and moves the project's artifacts off the old folder. Only the user may do that, and
 * not while a run is still working in the old folder.
 */
describe('POST /api/projects/:id/working-dir guards', () => {
  let root = '';
  let server: Server | undefined;
  let base = '';
  let db: ReturnType<typeof openDatabase>;
  const busy = new Set<string>();

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'pixo-working-dir-')));
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    db = openDatabase(dataDir, { dataDir });
    const app = express();
    app.use(express.json());
    registerImportRoutes(app, {
      db,
      http: {
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
      } as never,
      uploads: { importUpload: {} } as never,
      node: { fs, path } as never,
      ids: { randomId: () => 'id' } as never,
      paths: { PROJECTS_DIR: path.join(dataDir, 'projects'), RUNTIME_DATA_DIR_CANONICAL: dataDir } as never,
      imports: { projectDir: (projectsDir: string, id: string) => path.join(projectsDir, id), detectEntryFile: async () => null } as never,
      auth: {
        consumedImportNonces: new Map(),
        desktopAuthSecret: () => null,
        isDesktopAuthGateActive: () => false,
        pruneExpiredImportNonces: () => {},
        verifyDesktopImportToken: () => ({ ok: false, reason: 'unused' }),
      } as never,
      projectStore: { getProject, insertProject, updateProject } as never,
      conversations: { insertConversation } as never,
      projectFiles: { setTabs } as never,
      validation: { validateProjectSkillId: () => null } as never,
      isProjectBusy: (projectId: string) => busy.has(projectId),
    });
    await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
    const address = server!.address() as { port: number };
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    db?.close();
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function planningProject(id: string) {
    const oldDir = path.join(root, `${id}-old`);
    fs.mkdirSync(oldDir, { recursive: true });
    const now = Date.now();
    insertProject(db, { id, name: id, createdAt: now, updatedAt: now, metadata: { kind: 'other', baseDir: oldDir, gamePlan: { status: 'planning', startedAt: 1 } } });
    const gameDir = path.join(root, `${id}-game`);
    fs.mkdirSync(gameDir, { recursive: true });
    await writeFile(path.join(gameDir, 'package.json'), JSON.stringify({ name: 'g', dependencies: { phaser: '3.80.1' } }));
    return { oldDir, gameDir };
  }

  const move = (id: string, baseDir: string, headers: Record<string, string> = {}) => fetch(`${base}/api/projects/${id}/working-dir`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ baseDir }),
  });

  it('binds legacy shadow history to its original folder across moves and a return', async () => {
    const id = 'history-move';
    const { oldDir, gameDir } = await planningProject(id);
    const store = checkpointStore(path.join(root, 'data'), id);
    await writeFile(path.join(oldDir, 'original.js'), 'original');
    const snapshot = (await new ProjectCheckpoints(oldDir, undefined, store).snapshot({ summary: 'Original' }))!;
    // Earlier versions kept unqualified main refs with no workspace key.
    await runProjectGit(oldDir, ['config', '--local', '--unset', 'openpixo.originalWorkspace'], { gitDir: store.dir });
    expect((await move(id, gameDir)).status).toBe(200);
    const replacement = new ProjectCheckpoints(gameDir, undefined, store);
    expect((await replacement.list()).checkpoints).toEqual([]);
    await expect(replacement.restore(snapshot.id)).rejects.toMatchObject({ code: 'CHECKPOINT_NOT_FOUND' });
    expect((await move(id, oldDir)).status).toBe(200);
    const returned = await new ProjectCheckpoints(oldDir, undefined, store).list();
    expect(returned.checkpoints.map(item => item.id)).toEqual([snapshot.id]);
  });

  it('refuses an agent token, so an agent cannot end planning by moving its project', async () => {
    const { oldDir, gameDir } = await planningProject('agent-move');
    const refused = await move('agent-move', gameDir, { Authorization: 'Bearer pixott_agent-token' });
    expect(refused.status).toBe(403);
    expect((await refused.json() as { error: { code: string } }).error.code).toBe('FORBIDDEN');
    const metadata = getProject(db, 'agent-move')?.metadata;
    expect(metadata?.baseDir).toBe(oldDir);
    expect(metadata?.gamePlan?.status).toBe('planning');
  });

  it('answers RUN_ACTIVE while a run is still working in the old folder, then moves once it ends', async () => {
    const { oldDir, gameDir } = await planningProject('busy-move');
    busy.add('busy-move');
    const during = await move('busy-move', gameDir);
    expect(during.status).toBe(409);
    expect((await during.json() as { error: { code: string } }).error.code).toBe('RUN_ACTIVE');
    expect(getProject(db, 'busy-move')?.metadata?.baseDir).toBe(oldDir);
    busy.delete('busy-move');
    const after = await move('busy-move', gameDir);
    expect(after.status, await after.clone().text()).toBe(200);
    expect(getProject(db, 'busy-move')?.metadata?.baseDir).toBe(gameDir);
  });
});
