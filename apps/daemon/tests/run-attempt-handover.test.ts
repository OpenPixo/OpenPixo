import type { ChildProcess } from 'node:child_process';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';

// An automatic retry reuses the run and its id. These two tests cover the hand-over
// between the attempts: what the old one may still touch, and what must be released
// when the run ends before the retry got far enough to release it itself.

const control = vi.hoisted(() => ({
  /** Replaces the agent process of the listed attempts, in order. */
  children: null as null | Array<() => unknown>,
  /** Attempts allowed to finish starting; the next one fails while it is prepared. */
  startsLeft: Number.POSITIVE_INFINITY,
}));
vi.mock('../src/runtimes/agent-process.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/runtimes/agent-process.js')>();
  return {
    ...real,
    spawnAgentProcess: (request: Parameters<typeof real.spawnAgentProcess>[0]) => {
      const next = control.children?.shift();
      return next
        ? { child: next(), promptDeliveredAtSpawn: false, processGroupId: null }
        : real.spawnAgentProcess(request);
    },
  };
});
vi.mock('../src/run-tool-bundle.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/run-tool-bundle.js')>();
  return {
    ...real,
    resolveExternalMcpServersForRun: (input: Parameters<typeof real.resolveExternalMcpServersForRun>[0]) => {
      if (control.startsLeft <= 0) throw new Error('the retry could not be prepared');
      control.startsLeft -= 1;
      return real.resolveExternalMcpServersForRun(input);
    },
  };
});

import { __forTestChatRunHandles, startServer } from '../src/server.js';
import { toolTokenRegistry } from '../src/tool-tokens.js';
import { ANON, fakeSupabase, USER } from './account/fixtures.js';
import { startableAgent } from './helpers/fake-agent.js';

type Started = { url: string; server: Server; shutdown?: () => Promise<void> | void };
let started: Started | undefined;
let cloud: Awaited<ReturnType<typeof fakeSupabase>> | undefined;
let fixture: string | undefined;
const previous = { url: process.env.PIXO_CLOUD_URL, anon: process.env.PIXO_CLOUD_ANON_KEY };

afterEach(async () => {
  control.children = null;
  control.startsLeft = Number.POSITIVE_INFINITY;
  if (started?.server.listening) {
    const closed = new Promise<void>((resolve) => started!.server.close(() => resolve()));
    started.server.closeAllConnections();
    await closed;
  }
  await started?.shutdown?.();
  await cloud?.close();
  started = undefined; cloud = undefined;
  if (fixture) await rm(fixture, { recursive: true, force: true, maxRetries: 5 });
  fixture = undefined;
  for (const [key, value] of [['PIXO_CLOUD_URL', previous.url], ['PIXO_CLOUD_ANON_KEY', previous.anon]] as const) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

const post = (route: string, body: unknown, method = 'POST') => fetch(`${started!.url}${route}`, {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

async function newGame(): Promise<{ projectId: string; conversationId: string }> {
  const projectId = `handover_${randomUUID()}`;
  const created = await post('/api/projects', { id: projectId, name: 'Hand-over', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true });
  expect(created.status).toBe(200);
  const { conversationId } = await created.json() as { conversationId: string };
  return { projectId, conversationId };
}

async function startRun(body: Record<string, unknown>): Promise<string> {
  const response = await post('/api/runs', { message: 'Make the slime jump.', currentPrompt: 'Make the slime jump.',
    assistantMessageId: randomUUID(), clientRequestId: randomUUID(), ...body });
  expect(response.status).toBe(202);
  return (await response.json() as { runId: string }).runId;
}

const runState = async (runId: string) => await (await fetch(`${started!.url}/api/runs/${runId}`)).json() as { status: string };

type FakeChild = ChildProcess & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; exitCode: number | null };
function fakeChild(): FakeChild {
  return Object.assign(new EventEmitter(), {
    pid: 2_000_000_000, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, killed: false, kill: () => true,
  }) as unknown as FakeChild;
}

it('lets a late close of the old agent end only its own tool token', async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), 'openpixo-handover-'));
  const script = path.join(fixture, 'claude.cjs');
  await writeFile(script, `#!/usr/bin/env node
console.log(process.argv.includes('--version') ? '2.1.259 (Claude Code)' : 'Usage: claude -p --include-partial-messages');
`);
  const executable = await startableAgent(script);
  started = await startServer({ port: 0, returnServer: true }) as Started;
  expect((await post('/api/app-config', { agentId: 'claude', agentCliEnv: { claude: { CLAUDE_BIN: executable } },
    telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
  const mint = vi.spyOn(toolTokenRegistry, 'mint');
  const first = fakeChild();
  const retry = fakeChild();
  control.children = [
    () => {
      // The process has ended, but its output pipes stay open, so its close comes later.
      setImmediate(() => { first.exitCode = 1; first.emit('error', new Error('HTTP 503 Service Unavailable before first token')); });
      return first;
    },
    () => retry,
  ];
  const runId = await startRun({ ...await newGame(), agentId: 'claude' });
  await expect.poll(() => control.children?.length, { timeout: 30_000 }).toBe(0);
  await expect.poll(() => __forTestChatRunHandles.has(runId)).toBe(true);
  const [firstToken, retryToken] = mint.mock.results.map((result) => (result.value as { token: string }).token);
  const retryHandle = __forTestChatRunHandles.get(runId);

  first.emit('close', 1, null);
  await new Promise((resolve) => setImmediate(resolve));
  expect(toolTokenRegistry.validate(firstToken).ok).toBe(false);
  expect(toolTokenRegistry.validate(retryToken).ok).toBe(true);
  expect(__forTestChatRunHandles.get(runId)).toBe(retryHandle);
  expect((await runState(runId)).status).toBe('running');

  for (const frame of [
    { type: 'assistant', message: { id: 'message-1', content: [{ type: 'text', text: 'It jumps.' }], stop_reason: 'end_turn' } },
    { type: 'result', subtype: 'success', result: 'It jumps.', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } },
  ]) retry.stdout.write(`${JSON.stringify(frame)}\n`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  retry.exitCode = 0;
  retry.emit('close', 0, null);
  await expect.poll(async () => (await runState(runId)).status, { timeout: 20_000 }).toBe('succeeded');
  expect(toolTokenRegistry.activeRunTokenCount(runId)).toBe(0);
  expect(__forTestChatRunHandles.has(runId)).toBe(false);
}, 90_000);

// The bundled OpenCode is only started this way on Windows, as in openpixo-agent-run.test.ts.
it.skipIf(process.platform !== 'win32')('ends the hosted access of the first attempt when the retry never starts', async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), 'openpixo-handover-'));
  const receipt = path.join(fixture, 'token.txt');
  const script = path.join(fixture, 'opencode.cjs');
  await writeFile(script, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('1.18.35'); process.exit(0); }
if (args.includes('--help')) { console.log('opencode run [message..] --format --dir -m --auto'); process.exit(0); }
if (args[0] !== 'run') process.exit(0);
require('node:fs').writeFileSync(${JSON.stringify(receipt)}, process.env.PIXO_OPENPIXO_AGENT_TOKEN || '');
console.log(JSON.stringify({ type: 'error', error: { data: { message: 'synthetic generic stream frame failure' } } }));
setTimeout(() => process.exit(1), 20);
`);
  const executable = await startableAgent(script);
  cloud = await fakeSupabase();
  let relayed = 0;
  cloud.handlers.set('POST /functions/v1/agent-chat/chat/completions', () => {
    relayed += 1;
    return { raw: 'data: [DONE]\n\n', headers: { 'Content-Type': 'text/event-stream' } };
  });
  process.env.PIXO_CLOUD_URL = cloud.url;
  process.env.PIXO_CLOUD_ANON_KEY = ANON;
  started = await startServer({ port: 0, returnServer: true }) as Started;
  expect((await post('/api/app-config', { agentId: 'openpixo-agent', agentCliEnv: { opencode: { OPENCODE_BIN: executable } },
    telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
  expect((await post('/api/openpixo/account/email/verify', { email: USER.email, code: '123456' })).status).toBe(200);

  control.startsLeft = 1;
  const runId = await startRun({ ...await newGame(), agentId: 'openpixo-agent', model: 'openpixo-agent-flash' });
  await expect.poll(async () => (await runState(runId)).status, { timeout: 40_000 }).toBe('failed');
  const events = await (await fetch(`${started.url}/api/runs/${runId}/events`)).text();
  expect(events).toContain('run_retry_attempted');
  expect(events).toContain('the retry could not be prepared');

  const token = await readFile(receipt, 'utf8');
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  const afterwards = await post('/api/openpixo/agent/v1/chat/completions', {});
  expect(afterwards.status).toBe(401);
  const reused = await fetch(`${started.url}/api/openpixo/agent/v1/chat/completions`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: 'openpixo-agent-flash', stream: true, messages: [{ role: 'user', content: 'hi' }] }) });
  expect(reused.status).toBe(401);
  expect(relayed).toBe(0);
}, 90_000);
