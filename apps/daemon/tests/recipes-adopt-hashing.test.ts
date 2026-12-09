import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RecipeExecutor } from '../src/recipes/executor.js';
import { createMediaTaskStore } from '../src/media/task-store.js';
import { migrateMediaTasks } from '../src/media/tasks.js';
import { generateMedia } from '../src/media/index.js';
import { IMAGE_MODELS, type MediaModel } from '../src/media/models.js';
import { listAssetProvenance } from '../src/assets/provenance-store.js';
import { recipeDetail } from './fixtures/recipes.js';

// 2026-12 review: saving a recipe's results read and hashed each whole file with readFileSync inside
// the SQLite write transaction, so a large result stalled every request the daemon was serving.
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

let root: string, project: string, data: string, db: Database.Database;
const model: MediaModel = { id: 'recipe-adopt-hash-stub', provider: 'stub', caps: ['t2i', 'i2i'], label: 'Test stub', hint: '' };
beforeEach(async () => {
  vi.stubEnv('PIXO_MEDIA_ALLOW_STUBS', '1');
  root = await mkdtemp(path.join(tmpdir(), 'recipe-adopt-hash-')); project = path.join(root, 'game'); data = path.join(root, 'data');
  await mkdir(project); await mkdir(data);
  db = new Database(':memory:'); db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p')"); migrateMediaTasks(db);
  IMAGE_MODELS.push(model);
});
afterEach(async () => {
  IMAGE_MODELS.splice(IMAGE_MODELS.indexOf(model), 1); db.close(); vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('hashes saved results without reading them synchronously, and records the hash of the bytes written', async () => {
  const generate: typeof generateMedia = async args => generateMedia({ ...args, output: 'primary.svg' });
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const started = await executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  const candidate = ready.candidates.find(item => !item.error)!;

  const readFileSync = vi.mocked(fs.readFileSync);
  readFileSync.mockClear();
  const adopted = await executor.adopt('p', started.id, [candidate.id], { projectId: 'p', root: project });
  const projectReads = readFileSync.mock.calls.map(([file]) => String(file)).filter(file => path.resolve(file).startsWith(path.resolve(project)));
  expect(projectReads).toEqual([]);

  const paths = adopted.candidates[candidate.index]!.adoptedPaths!;
  expect(paths.some(file => file.endsWith('.json'))).toBe(true);
  for (const rel of paths) {
    const written = createHash('sha256').update(await readFile(path.join(project, rel))).digest('hex');
    // Descriptors are rewritten after the copy: the record must hold the rewritten bytes' hash.
    expect(listAssetProvenance(db, 'p', { relPath: rel })[0]?.contentHash).toBe(written);
  }
});
