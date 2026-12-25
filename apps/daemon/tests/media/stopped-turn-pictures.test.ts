/**
 * Stop also stops the turn's Codex pictures. They ran on for minutes after it, used up the user's
 * Codex plan, and dropped files into a game the user had stopped.
 *
 * Layer: a real `startServer` and chat run. The agent is a fake OpenCode that asks for one picture and
 * waits; Codex is the fake from tests/fixtures.
 */
import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { startServer } from '../../src/server.js';
import { startableAgent } from '../helpers/fake-agent.js';

const codex = vi.hoisted(() => ({ executable: '', env: {} as Record<string, string> }));
vi.mock('../../src/media/codex-image-runtime.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/media/codex-image-runtime.js')>(),
  codexImageProviderStatus: async () => ({ available: true, keyless: true }),
  resolveCodexImageRuntime: async () => ({ status: { available: true, keyless: true },
    executable: codex.executable, env: { ...process.env, NODE_OPTIONS: '', ...codex.env } }),
}));

const AGENT = `
if (process.argv.includes('--version')) { console.log('1.18.35'); process.exit(0); }
if (process.argv[2] === 'models') { console.log('default'); process.exit(0); }
if (process.argv[2] !== 'run') process.exit(0);
process.stdin.resume();
fetch(process.env.PIXO_DAEMON_URL + '/api/tools/media/generate', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.PIXO_TOOL_TOKEN },
  body: JSON.stringify({ surface: 'image', model: 'codex-image', prompt: 'a sword', output: 'sword.png' }),
}).then(answer => answer.text()).then(text => {
  console.log(JSON.stringify({ type: 'text', part: { text } }));
  setInterval(() => {}, 60_000);
});
`;

let root = '';
let base = '';
let server: http.Server;
let oldPath: string | undefined;

beforeAll(async () => {
  root = await fsp.mkdtemp(path.join(tmpdir(), 'pixo-stopped-turn-'));
  const bin = path.join(root, 'bin');
  await fsp.mkdir(bin);
  const agent = path.join(bin, 'opencode');
  await fsp.writeFile(agent, `#!/usr/bin/env node\n${AGENT}`);
  await startableAgent(agent);
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath ?? ''}`;
  const script = path.join(root, 'codex');
  await fsp.writeFile(script, `#!/usr/bin/env node\nimport(${JSON.stringify(new URL('../fixtures/codex-image-cli.ts', import.meta.url).href)});\n`);
  codex.executable = await startableAgent(script);
  const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: http.Server };
  base = started.url;
  server = started.server;
}, 60_000);

afterAll(async () => {
  process.env.PATH = oldPath;
  if (server) await new Promise<void>(done => server.close(() => done()));
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const json = async (url: string, body?: unknown) => {
  const answer = await fetch(`${base}${url}`, body === undefined ? undefined
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(answer.ok, url).toBe(true);
  return await answer.json() as any;
};
async function until<T>(read: () => Promise<T | null | undefined>): Promise<T> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise(done => setTimeout(done, 50))) {
    const value = await read();
    if (value) return value;
  }
  throw new Error('timed out');
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A turn whose one picture is being drawn: Codex is running and has drawn nothing yet. */
async function turnWithPicture(name: string) {
  const record = path.join(root, `${name}.json`);
  codex.env = { T6_CODEX_MODE: 'gated', T6_CODEX_RECORD: record, CODEX_HOME: path.join(root, name) };
  const projectId = `proj-${randomUUID()}`;
  await json('/api/projects', { id: projectId, name });
  const { conversations } = await json(`/api/projects/${projectId}/conversations`);
  const assistantMessageId = `assistant-${randomUUID()}`;
  const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: 'opencode', projectId, conversationId: conversations[0].id, assistantMessageId, message: 'Draw a sword' }) })
    .then(answer => answer.text(), () => '');
  const { pid } = await until(async () => JSON.parse(await fsp.readFile(record, 'utf8').catch(() => 'null') || 'null'));
  const task = async () => (await json(`/api/projects/${projectId}/media/tasks?includeDone=1`)).tasks[0];
  const { runId } = await task();
  return { pid: pid as number, runId: runId as string, task, chat, draw: () => fsp.writeFile(`${record}.go`, '') };
}

it('ends the pictures of a turn the user stops, and does not call them failed', async () => {
  const turn = await turnWithPicture('stopped');
  await json(`/api/runs/${turn.runId}/cancel`, {});
  const ended = await until(async () => { const task = await turn.task(); return task.endedAt ? task : null; });
  expect(ended).toMatchObject({ status: 'failed', error: { code: 'CODEX_IMAGE_CANCELLED' } });
  expect(alive(turn.pid)).toBe(false);
  const run = await json(`/api/runs/${turn.runId}`);
  expect(run.status).toBe('canceled');
  expect(run.mediaTaskFailures ?? []).toEqual([]);
  await turn.chat;
}, 60_000);

it('lets them finish when the turn only makes way for the next message', async () => {
  const turn = await turnWithPicture('queued');
  await json(`/api/runs/${turn.runId}/cancel`, { origin: 'queued_send' });
  expect((await json(`/api/runs/${turn.runId}`)).status).toBe('canceled');
  await turn.draw();
  expect(await until(async () => { const task = await turn.task(); return task.endedAt ? task : null; }))
    .toMatchObject({ status: 'done', file: { name: 'sword.png' } });
  // The game has the picture; Codex's own copy of it is gone.
  expect(await fsp.readdir(path.join(root, 'queued', 'generated_images'))).toEqual([]);
  await turn.chat;
}, 60_000);
