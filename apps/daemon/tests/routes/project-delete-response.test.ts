import type { Express, Request, RequestHandler, Response } from 'express';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isoWorkDir } from '../../src/assets/ops/iso/store.js';
import { checkpointStoreDir } from '../../src/projects/checkpoint-store.js';
import { stageProjectDirsForDelete } from '../../src/projects.js';
import { registerProjectRoutes } from '../../src/routes/project/index.js';
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
function proxy(overrides: Record<string, unknown> = {}) {
  return new Proxy(overrides, { get: (target, key) => key in target ? target[key as string] : vi.fn() });
}
function fixture(options: { deleteFails?: boolean; stageFails?: boolean | string; order?: string[]; dataRoot?: string } = {}) {
  let handler!: RequestHandler;
  const app = proxy({ delete: (route: string | RegExp, callback: RequestHandler) => {
    if (route === '/api/projects/:id') handler = callback;
  } }) as unknown as Express;
  const entered = deferred();
  const finished = deferred();
  const cleanup = vi.fn(async () => { entered.resolve(); await finished.promise; });
  const rollback = vi.fn(async () => {});
  const stage = vi.fn(async (root: string, ids: string[], batch: string) => {
    if (root !== 'managed-projects') return stageProjectDirsForDelete(root, ids, batch);
    options.order?.push('stage');
    if (typeof options.stageFails === 'string') throw Object.assign(new Error('held'), { code: options.stageFails });
    if (options.stageFails) throw new Error('folder is locked');
    options.order?.push('detached');
    return { commit: cleanup, rollback };
  });
  const sendApiError = vi.fn((res: Response, status: number) => res.status(status).json({ ok: false }));
  const deleteRow = vi.fn(() => { options.order?.push('delete row'); if (options.deleteFails) throw new Error('database is unavailable'); });
  const stopProjectMedia = vi.fn(() => { options.order?.push('stop pictures'); });
  registerProjectRoutes(app, {
    db: {}, design: { runs: { list: () => [] } },
    http: { sendApiError },
    stopProjectMedia,
    projectHolds: { release: async () => { options.order?.push('release holds'); } },
    paths: { PROJECTS_DIR: 'managed-projects', SKILLS_DIR: '', RUNTIME_DATA_DIR: options.dataRoot },
    projectStore: proxy({ getProject: () => ({ id: 'project-a', metadata: { baseDir: 'external-user-folder' } }),
      dbDeleteProject: deleteRow, stageProjectDirsForDelete: stage, removeProjectDir: cleanup }),
    projectFiles: proxy(), conversations: proxy(), templates: proxy(), status: proxy(), events: proxy(),
    ids: { randomId: () => 'delete-batch' }, appConfig: proxy(), agents: {}, validation: proxy(),
    authorizeProjectRequest: async () => true,
  } as unknown as Parameters<typeof registerProjectRoutes>[1]);
  const json = vi.fn(); const status = vi.fn(); const response = { json, status };
  status.mockReturnValue(response);
  const invoke = () => Promise.resolve(handler({ params: { id: 'project-a' } } as unknown as Request,
    response as unknown as Response, vi.fn()));
  return { invoke, json, status, entered, finished, cleanup, rollback, stage, deleteRow, stopProjectMedia, sendApiError };
}
describe('DELETE project response', () => {
  it.each([false, true])('detaches only this project’s guides and checkpoint store and restores them on rollback (deleteFails=%s)', async (deleteFails) => {
    const dataRoot = mkdtempSync(path.join(tmpdir(), 'pixo-delete-guides-'));
    const work = isoWorkDir(dataRoot, 'project-a');
    const other = isoWorkDir(dataRoot, 'project-b');
    const store = checkpointStoreDir(dataRoot, 'project-a');
    const otherStore = checkpointStoreDir(dataRoot, 'project-b');
    const f = fixture({ dataRoot, deleteFails });
    try {
      mkdirSync(work, { recursive: true });
      mkdirSync(other, { recursive: true });
      mkdirSync(store, { recursive: true });
      mkdirSync(otherStore, { recursive: true });
      writeFileSync(path.join(store, 'HEAD'), 'original');
      writeFileSync(path.join(work, 'guide.png'), 'original');
      await f.invoke();
      expect(existsSync(path.join(work, 'guide.png'))).toBe(deleteFails);
      expect(existsSync(other)).toBe(true);
      expect(existsSync(path.join(store, 'HEAD'))).toBe(deleteFails);
      expect(existsSync(otherStore)).toBe(true);
      if (!deleteFails) {
        mkdirSync(work);
        mkdirSync(store);
        f.finished.resolve();
        await vi.waitFor(() => expect(existsSync(path.join(path.dirname(work), '.delete-staging', 'delete-batch'))).toBe(false));
        await vi.waitFor(() => expect(existsSync(path.join(path.dirname(store), '.delete-staging', 'delete-batch'))).toBe(false));
        expect(existsSync(work)).toBe(true);
        expect(existsSync(store)).toBe(true);
      }
    } finally {
      f.finished.resolve();
      rmSync(dataRoot, { recursive: true, force: true });
    }
  });
  it('answers while recursive cleanup is still pending', async () => {
    const f = fixture(); const request = f.invoke();
    try {
      await f.entered.promise;
      expect(f.json).toHaveBeenCalledWith({ ok: true });
      expect(f.deleteRow).toHaveBeenCalledOnce();
      // Imported user folders are never passed to managed-directory cleanup.
      expect(f.stage).toHaveBeenCalledWith('managed-projects', ['project-a'], 'delete-batch', expect.anything());
    } finally { f.finished.resolve(); await request; }
  });
  it('restores detached files if deleting the database row fails', async () => {
    const f = fixture({ deleteFails: true }); await f.invoke();
    expect(f.rollback).toHaveBeenCalledOnce();
    expect(f.cleanup).not.toHaveBeenCalled();
    expect(f.status).toHaveBeenCalledWith(400);
  });
  it('keeps the database row if its directory cannot be detached', async () => {
    const f = fixture({ stageFails: true }); f.finished.resolve(); await f.invoke();
    expect(f.deleteRow).not.toHaveBeenCalled();
    expect(f.status).toHaveBeenCalledWith(400);
  });
  it('answers with its own error when another program holds the folder', async () => {
    const f = fixture({ stageFails: 'PROJECT_FILES_IN_USE' }); f.finished.resolve(); await f.invoke();
    expect(f.deleteRow).not.toHaveBeenCalled();
    expect(f.sendApiError).toHaveBeenCalledWith(expect.anything(), 409, 'PROJECT_FILES_IN_USE', expect.any(String));
  });
  it('stops what the project runs before detaching its folder', async () => {
    const order: string[] = [];
    const f = fixture({ order }); const request = f.invoke();
    try {
      await f.entered.promise;
      expect(order.slice(0, 2)).toEqual(['release holds', 'stage']);
    } finally { f.finished.resolve(); await request; }
  });
  it('stops the pictures of the game once nothing can refuse the delete any more', async () => {
    const order: string[] = [];
    const f = fixture({ order }); const request = f.invoke();
    try {
      await f.entered.promise;
      expect(order.slice(2)).toEqual(['detached', 'delete row', 'stop pictures']);
      expect(f.stopProjectMedia).toHaveBeenCalledExactlyOnceWith('project-a');
    } finally { f.finished.resolve(); await request; }
  });
  it.each([{ stageFails: 'PROJECT_FILES_IN_USE' }, { stageFails: true }, { deleteFails: true }])('lets the pictures of a game it could not delete finish: %o', async (failure) => {
    const f = fixture(failure); f.finished.resolve(); await f.invoke();
    expect(f.json).toHaveBeenCalledWith({ ok: false });
    expect(f.stopProjectMedia).not.toHaveBeenCalled();
  });
});
