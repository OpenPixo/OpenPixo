/**
 * Stop also stops the pictures the turn is still having made, by Codex or with the user's own key.
 * They ran on for minutes after it, used up the user's plan or money, and dropped files into a game the
 * user had stopped. Deleting the chat or the game stops them too: a late one put the deleted game's
 * folder back. The stop does not wait for the agent, which takes about two seconds to end on Windows: in
 * that time a busy service was sent a second paid request.
 *
 * Layer: a real `startServer` and chat run. The agent is a fake OpenCode that asks for one picture, waits
 * for it and, once it ended, asks for another; Codex is the fake from tests/fixtures, the user's own
 * image service a local server.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, promises as fsp } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { startServer } from '../../src/server.js';
import { startableAgent } from '../helpers/fake-agent.js';
import { signedHeaders } from '../http/signed-request.js';

const codex = vi.hoisted(() => ({ executable: '', env: {} as Record<string, string> }));
vi.mock('../../src/media/codex-image-runtime.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/media/codex-image-runtime.js')>(),
  codexImageProviderStatus: async () => ({ available: true, keyless: true }),
  resolveCodexImageRuntime: async () => ({ status: { available: true, keyless: true },
    executable: codex.executable, env: { ...process.env, NODE_OPTIONS: '', ...codex.env } }),
}));

/** Holds a picture request at the last wait before it gets its task. */
const gate = vi.hoisted(() => ({ opened: null as Promise<void> | null, reached: false }));
vi.mock('../../src/connectionTest.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/connectionTest.js')>();
  return { ...real, proxyDispatcherRequestInit: async (...args: Parameters<typeof real.proxyDispatcherRequestInit>) => {
    if (gate.opened) { gate.reached = true; await gate.opened; }
    return real.proxyDispatcherRequestInit(...args);
  } };
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** `wanted` is the file that names the picture model to ask for. */
const agentScript = (wanted: string) => `
if (process.argv.includes('--version')) { console.log('1.18.35'); process.exit(0); }
if (process.argv[2] === 'models') { console.log('default'); process.exit(0); }
if (process.argv[2] !== 'run') process.exit(0);
process.stdin.resume();
const model = require('node:fs').readFileSync(${JSON.stringify(wanted)}, 'utf8');
const post = (route, body) => fetch(process.env.PIXO_DAEMON_URL + route, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.PIXO_TOOL_TOKEN },
  body: JSON.stringify(body),
}).then(answer => answer.json());
const draw = output => post('/api/tools/media/generate', { surface: 'image', model, prompt: 'a sword', output });
(async () => {
  const task = await draw('sword.png');
  console.log(JSON.stringify({ type: 'text', part: { text: JSON.stringify(task) } }));
  setInterval(() => {}, 60_000);
  let seen = task;
  while (seen.status === 'queued' || seen.status === 'running') seen = await post('/api/media/tasks/' + task.taskId + '/wait', { timeoutMs: 4000 });
  await draw('again.png');
})();
`;

let root = '';
let base = '';
let server: http.Server;
let service: http.Server;
/** The last request to the user's own image service. It is answered only by `draw`. */
let asked: http.ServerResponse | null = null;
/** How often that service was asked in this test, and whether it is too busy to draw. */
let requests = 0;
let busy = false;
let oldPath: string | undefined;

beforeAll(async () => {
  root = await fsp.mkdtemp(path.join(tmpdir(), 'pixo-stopped-turn-'));
  const bin = path.join(root, 'bin');
  await fsp.mkdir(bin);
  const agent = path.join(bin, 'opencode');
  await fsp.writeFile(agent, `#!/usr/bin/env node\n${agentScript(path.join(root, 'wanted'))}`);
  await startableAgent(agent);
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath ?? ''}`;
  const script = path.join(root, 'codex');
  await fsp.writeFile(script, `#!/usr/bin/env node\nimport(${JSON.stringify(new URL('../fixtures/codex-image-cli.ts', import.meta.url).href)});\n`);
  codex.executable = await startableAgent(script);
  service = http.createServer((request, response) => {
    request.resume();
    requests += 1;
    if (busy) response.writeHead(429, { 'retry-after': '1' }).end('busy');
    else asked = response;
  });
  await new Promise<void>(done => service.listen(0, '127.0.0.1', done));
  await fsp.writeFile(path.join(root, 'media-config.json'), JSON.stringify({ providers: { 'custom-image': {
    apiKey: 'test-key-not-real', baseUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`, model: 'my-image-model' } } }));
  vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', root);
  const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: http.Server };
  base = started.url;
  server = started.server;
}, 60_000);

afterAll(async () => {
  process.env.PATH = oldPath;
  vi.unstubAllEnvs();
  if (server) await new Promise<void>(done => server.close(() => done()));
  service?.closeAllConnections();
  service?.close();
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const json = async (url: string, body?: unknown) => {
  const answer = await fetch(`${base}${url}`, body === undefined ? undefined
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(answer.ok, url).toBe(true);
  return await answer.json() as any;
};
async function until<T>(read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise(done => setTimeout(done, 50))) {
    const value = await read();
    if (value) return value;
  }
  throw new Error('timed out');
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

type Model = 'codex-image' | 'custom-image';
/** Lets the picture be drawn. Also runs after a failed test, so that no fake Codex waits forever. */
let draw = async () => {};
afterEach(() => draw());

/** A game with one chat. `drawing` says whether Codex or the image service is at work on its picture. */
async function game(model: Model, name: string) {
  const record = path.join(root, `${name}.json`);
  codex.env = { T6_CODEX_MODE: 'gated', T6_CODEX_RECORD: record, CODEX_HOME: path.join(root, name) };
  asked = null;
  requests = 0;
  draw = async () => {
    await fsp.writeFile(`${record}.go`, '');
    asked?.end(JSON.stringify({ data: [{ b64_json: PNG }] }));
  };
  const drawing = async () => {
    if (model === 'custom-image') return asked !== null && !asked.destroyed;
    const { pid } = JSON.parse(await fsp.readFile(record, 'utf8').catch(() => '') || '{}');
    return pid !== undefined && alive(pid);
  };
  await fsp.writeFile(path.join(root, 'wanted'), model);
  const projectId = `proj-${randomUUID()}`;
  await json('/api/projects', { id: projectId, name });
  const { conversations } = await json(`/api/projects/${projectId}/conversations`);
  const tasks = async () => (await json(`/api/projects/${projectId}/media/tasks?includeDone=1`)).tasks;
  const ended = () => until(async () => {
    const [task] = await tasks();
    return task?.endedAt ? task : null;
  });
  return { projectId, conversationId: conversations[0].id as string, drawing, tasks, ended };
}
/** A turn that asks for one picture. */
async function turn(model: Model, name: string) {
  const made = await game(model, name);
  const { projectId, conversationId } = made;
  const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: 'opencode', projectId, conversationId, assistantMessageId: `assistant-${randomUUID()}`, message: 'Draw a sword' }) })
    .then(answer => answer.text(), () => '');
  const { id: runId } = await until(async () => (await json(`/api/runs?projectId=${projectId}`)).runs[0]);
  return { ...made, runId: runId as string, chat };
}
async function turnWithPicture(model: Model, name: string) {
  const running = await turn(model, name);
  await until(running.drawing);
  return running;
}
/** Only the desktop app, which signs it, can delete a game while an agent works. */
async function deleteGame(projectId: string) {
  const deleted = await fetch(`${base}/api/projects/${projectId}`, { method: 'DELETE', headers: signedHeaders('project-delete', projectId) });
  expect(deleted.ok, await deleted.text()).toBe(true);
}

it.each<[Model, string]>([['codex-image', 'CODEX_IMAGE_CANCELLED'], ['custom-image', 'MEDIA_CANCELLED']])(
  'ends the %s picture of a turn the user stops, and does not call it failed', async (model, code) => {
    const { runId, ended, drawing, tasks, projectId, chat } = await turnWithPicture(model, `stopped-${model}`);
    const stopping = json(`/api/runs/${runId}/cancel`, {});
    // The picture is ready a moment after Stop, while the agent is still being shut down.
    await new Promise(done => setTimeout(done, 300));
    await draw();
    await stopping;
    expect(await ended()).toMatchObject({ status: 'failed', error: { code } });
    await until(async () => !await drawing());
    const run = await json(`/api/runs/${runId}`);
    expect(run.status).toBe('canceled');
    expect(run.mediaTaskFailures ?? []).toEqual([]);
    expect((await json(`/api/projects/${projectId}/files`)).files).toEqual([]);
    // Its agent saw the picture end and asked for another before it was gone. That got no task.
    expect(await tasks()).toHaveLength(1);
    await chat;
  }, 60_000);

it('does not ask a busy image service again after Stop', async () => {
  busy = true;
  try {
    const { runId, ended, tasks, chat } = await turn('custom-image', 'busy');
    await until(async () => requests);
    await json(`/api/runs/${runId}/cancel`, {});
    expect(await ended()).toMatchObject({ status: 'failed', error: { code: 'MEDIA_CANCELLED' } });
    expect(requests).toBe(1);
    expect(await tasks()).toHaveLength(1);
    await chat;
  } finally { busy = false; }
}, 60_000);

it.each<[Model, string]>([['codex-image', 'CODEX_IMAGE_CANCELLED'], ['custom-image', 'MEDIA_CANCELLED']])(
  'does not start a %s picture whose turn was stopped while the request was being prepared', async (model, code) => {
    let open = () => {};
    gate.reached = false;
    gate.opened = new Promise(done => { open = done; });
    try {
      const { runId, ended, drawing, chat } = await turn(model, `late-${model}`);
      await until(async () => gate.reached);
      await json(`/api/runs/${runId}/cancel`, {});
      expect((await json(`/api/runs/${runId}`)).status).toBe('canceled');
      open();
      expect(await ended()).toMatchObject({ status: 'failed', error: { code } });
      expect(await drawing()).toBe(false);
      await chat;
    } finally { open(); gate.opened = null; }
  }, 60_000);

it.each<Model>(['codex-image', 'custom-image'])('lets a %s picture finish when the turn only makes way for the next message', async model => {
  const name = `queued-${model}`;
  const { runId, ended, chat } = await turnWithPicture(model, name);
  await json(`/api/runs/${runId}/cancel`, { origin: 'queued_send' });
  expect((await json(`/api/runs/${runId}`)).status).toBe('canceled');
  await draw();
  expect(await ended()).toMatchObject({ status: 'done', file: { name: 'sword.png' } });
  // The game has the picture; Codex's own copy of it is gone.
  if (model === 'codex-image') expect(await fsp.readdir(path.join(root, name, 'generated_images'))).toEqual([]);
  await chat;
}, 60_000);

it.each<[Model, string]>([['codex-image', 'CODEX_IMAGE_CANCELLED'], ['custom-image', 'MEDIA_CANCELLED']])(
  'ends the %s picture of a chat the user deletes', async (model, code) => {
    const { projectId, conversationId, ended, drawing, chat } = await turnWithPicture(model, `chat-${model}`);
    expect((await fetch(`${base}/api/projects/${projectId}/conversations/${conversationId}`, { method: 'DELETE' })).ok).toBe(true);
    expect(await ended()).toMatchObject({ status: 'failed', error: { code } });
    await until(async () => !await drawing());
    await chat;
  }, 60_000);

/** How the picture of a game about to be deleted came to be under way. */
const started = {
  'a running turn': (model: Model, name: string) => turnWithPicture(model, name),
  'a turn that ended before': async (model: Model, name: string) => {
    const running = await turnWithPicture(model, name);
    await json(`/api/runs/${running.runId}/cancel`, { origin: 'queued_send' });
    await running.chat;
    return running;
  },
  'the user': async (model: Model, name: string) => {
    const made = await game(model, name);
    const answer = await fetch(`${base}/api/projects/${made.projectId}/media/generate`, { method: 'POST',
      headers: { 'content-type': 'application/json', ...signedHeaders('media-generate', made.projectId) },
      body: JSON.stringify({ surface: 'image', model, prompt: 'a sword', output: 'sword.png' }) });
    expect(answer.status, await answer.text()).toBe(202);
    await until(made.drawing);
    return made;
  },
};
it.each((['codex-image', 'custom-image'] as const).flatMap(model => (Object.keys(started) as Array<keyof typeof started>).map(by => [model, by] as const)))(
  'ends the %s picture %s asked for when its game is deleted, and leaves no folder of it', async (model, by) => {
    const { projectId, drawing } = await started[by](model, `game-${model}-${by.replaceAll(' ', '-')}`);
    expect(await drawing()).toBe(true);
    await deleteGame(projectId);
    await until(async () => !await drawing());
    await draw();
    expect(existsSync(path.join(process.env.PIXO_DATA_DIR!, 'projects', projectId))).toBe(false);
  }, 60_000);
