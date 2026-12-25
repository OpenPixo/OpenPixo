/**
 * Two generations must never race to write one file.
 *
 * 2026-12-11 hosted planning run: the agent started `concept/style-1.png`, could not wait for
 * it, and started the same path again. The second finished first and the user picked it as
 * the style; the first landed in the next turn and silently replaced the picked picture with
 * a different one. A second request for a path a running task is still writing is refused,
 * naming that task, so the caller waits for it or picks another name. It is not cancelled
 * (a hosted charge it already made is not given back) and not renamed behind the caller's
 * back (both the agent and the user refer to the path).
 *
 * Layer: the daemon HTTP boundary, a real `startServer`, and a local OpenAI-compatible image
 * endpoint that holds the first picture until the test lets it go.
 */
import type http from 'node:http';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { ensureProject } from '../../src/projects.js';
import { startServer } from '../../src/server.js';

const ONE_BY_ONE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let baseUrl = '';
let server: http.Server;
let provider: http.Server;
const held: Array<() => void> = [];
const startedTasks: string[] = [];
const tempDirs: string[] = [];
let projectId = '';

beforeAll(async () => {
  // Prompts that start with `hold` wait until the test releases them; others answer at once.
  provider = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const answer = () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ b64_json: ONE_BY_ONE_PNG_B64 }] }));
      };
      let prompt = '';
      try { prompt = String(JSON.parse(body)?.prompt ?? ''); } catch { /* not JSON */ }
      if (prompt.startsWith('hold')) held.push(answer);
      else answer();
    });
  });
  await new Promise<void>((done) => provider.listen(0, '127.0.0.1', () => done()));
  const address = provider.address();
  if (!address || typeof address === 'string') throw new Error('provider has no port');

  const configDir = await fsp.mkdtemp(path.join(tmpdir(), 'pixo-media-output-config-'));
  tempDirs.push(configDir);
  vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', configDir);

  const dataDir = process.env.PIXO_DATA_DIR;
  if (!dataDir) throw new Error('PIXO_DATA_DIR is required by the daemon test harness');
  const db = openDatabase(process.cwd(), { dataDir });
  projectId = `project_${randomUUID()}`;
  const now = Date.now();
  insertProject(db, { id: projectId, name: 'Same output project', createdAt: now, updatedAt: now });
  await ensureProject(path.join(dataDir, 'projects'), projectId);

  const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: http.Server };
  baseUrl = started.url;
  server = started.server;
  const configured = await fetch(`${baseUrl}/api/media/config`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ providers: { 'custom-image': {
      apiKey: 'same-output-test-key', baseUrl: `http://127.0.0.1:${address.port}/v1`, model: 'held-image-model',
    } } }),
  });
  expect(configured.ok, 'the custom-image provider must be configured').toBe(true);
}, 60_000);

afterAll(async () => {
  for (const release of held.splice(0)) release();
  // Let every task finish writing before the database closes.
  for (const taskId of startedTasks) await waitFor(taskId).catch(() => null);
  if (server) await new Promise<void>((done) => server.close(() => done()));
  if (provider) await new Promise<void>((done) => provider.close(() => done()));
  closeDatabase();
  for (const dir of tempDirs.splice(0)) await fsp.rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function generate(prompt: string, output: string): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/media/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ surface: 'image', model: 'custom-image', prompt, output }),
  });
  const body = await response.json() as any;
  if (response.status === 202) startedTasks.push(body.taskId);
  return { status: response.status, body };
}

async function waitFor(taskId: string): Promise<any> {
  const response = await fetch(`${baseUrl}/api/media/tasks/${encodeURIComponent(taskId)}/wait`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ since: 0, timeoutMs: 10_000 }),
  });
  return response.json();
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 20));
  }
}

describe('a second generation to a file a running task is writing', () => {
  it('is refused, naming the running task, and the path is free again once it ends', async () => {
    const first = await generate('hold: chibi forge hero', 'concept/style-1.png');
    expect(first.status).toBe(202);
    await until(() => held.length === 1);

    // The same file however the path is spelled (Windows and macOS ignore case).
    for (const output of ['concept/style-1.png', 'concept\\style-1.png', 'Concept/Style-1.PNG']) {
      const second = await generate('pixel forge hero', output);
      expect(second.status, output).toBe(409);
      expect(second.body.error).toMatchObject({ code: 'OUTPUT_IN_PROGRESS', taskId: first.body.taskId });
      expect(second.body.error.message).toContain(first.body.taskId);
      expect(second.body.error.message).toContain('media wait');
    }

    // Another file is not held up.
    const other = await generate('pixel forge hero', 'concept/style-1b.png');
    expect(other.status).toBe(202);
    expect((await waitFor(other.body.taskId)).status).toBe('done');

    held.shift()!();
    expect((await waitFor(first.body.taskId)).status).toBe('done');

    const again = await generate('pixel forge hero', 'concept/style-1.png');
    expect(again.status).toBe(202);
    expect((await waitFor(again.body.taskId)).status).toBe('done');
  }, 60_000);
});
