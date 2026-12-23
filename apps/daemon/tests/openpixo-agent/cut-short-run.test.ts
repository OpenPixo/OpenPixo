import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../../src/server.js';
import { ANON, fakeSupabase, USER } from '../account/fixtures.js';

// A hosted run that ran out of output or steps used to look finished (2026-12-23): one spent its whole
// reply on thinking and changed nothing, another stopped at its step limit before the first edit. The real
// daemon spawns a stand-in for the bundled OpenCode here. It asks the gateway what the recorded OpenCode
// asked and prints what it printed; the "cloud" is local, so no provider or account is involved.
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'opencode-cli-recordings');
const recording = (name: string) => readFile(path.join(FIXTURES, name), 'utf8');

type Started = { url: string; server: Server; shutdown?: () => Promise<void> | void };
type Finished = { state: Record<string, any>; events: Array<Record<string, any>>; project: string; message: Record<string, any> };

describe.skipIf(process.platform !== 'win32')('a hosted run that was cut short', () => {
  let started: Started;
  let folder: string;
  let cloud: Awaited<ReturnType<typeof fakeSupabase>>;
  const previous = { url: process.env.PIXO_CLOUD_URL, anon: process.env.PIXO_CLOUD_ANON_KEY };
  const post = (route: string, body: unknown, method = 'POST') => fetch(`${started.url}${route}`,
    { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'openpixo-cut-short-'));
    const runner = path.join(folder, 'opencode-fixture.cjs');
    await writeFile(runner, `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('1.18.35'); process.exit(0); }
if (args.includes('--help')) { console.log('opencode run [message..] --format --dir -m --auto'); process.exit(0); }
if (args[0] !== 'run') process.exit(0);
(async () => {
  for await (const chunk of process.stdin) void chunk;
  const plan = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(folder, 'plan.json'))}, 'utf8'));
  const provider = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).provider.openpixo;
  for (const messages of plan.requests) {
    const response = await fetch(provider.options.baseURL + '/chat/completions', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.PIXO_OPENPIXO_AGENT_TOKEN },
      body: JSON.stringify({ model: Object.keys(provider.models)[0], stream: true, messages }) });
    await response.text();
  }
  process.stdout.write(plan.stdout, () => process.exit(0));
})().catch((error) => { process.stderr.write(String(error) + '\\n'); process.exit(1); });
`, 'utf8');
    const executable = path.join(folder, 'opencode-fixture.cmd');
    await writeFile(executable, `@echo off\r\n"${process.execPath}" "${runner}" %*\r\n`);
    cloud = await fakeSupabase();
    cloud.handlers.set('POST /functions/v1/agent-chat/chat/completions', () => ({
      raw: 'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    process.env.PIXO_CLOUD_URL = cloud.url;
    process.env.PIXO_CLOUD_ANON_KEY = ANON;
    started = await startServer({ port: 0, returnServer: true }) as Started;
    expect((await post('/api/app-config', { agentId: 'openpixo-agent', agentCliEnv: { opencode: { OPENCODE_BIN: executable } },
      telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
    expect((await post('/api/openpixo/account/email/verify', { email: USER.email, code: '123456' })).status).toBe(200);
  }, 60_000);

  afterAll(async () => {
    if (started?.server.listening) {
      const closed = new Promise<void>((resolve) => started.server.close(() => resolve()));
      started.server.closeAllConnections();
      await closed;
    }
    await started?.shutdown?.();
    await cloud?.close();
    if (folder) await rm(folder, { recursive: true, force: true });
    for (const [key, value] of [['PIXO_CLOUD_URL', previous.url], ['PIXO_CLOUD_ANON_KEY', previous.anon]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  async function run(stdout: string, requests: unknown[] = [[{ role: 'user', content: 'hi' }]]): Promise<Finished> {
    await writeFile(path.join(folder, 'plan.json'), JSON.stringify({ stdout, requests }));
    const projectId = `cut_${randomUUID()}`;
    const created = await post('/api/projects', { id: projectId, name: 'Cut short', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true });
    const { conversationId } = await created.json() as { conversationId: string };
    const assistantMessageId = randomUUID();
    const response = await post('/api/runs', { projectId, conversationId, agentId: 'openpixo-agent', model: 'openpixo-agent-flash',
      message: 'Add the world map.', currentPrompt: 'Add the world map.', assistantMessageId, clientRequestId: randomUUID() });
    expect(response.status).toBe(202);
    const { runId } = await response.json() as { runId: string };
    let state: Record<string, any> = {};
    await expect.poll(async () => {
      state = await (await fetch(`${started.url}/api/runs/${runId}`)).json() as Record<string, any>;
      return ['succeeded', 'failed', 'canceled'].includes(state.status);
    }, { timeout: 30_000 }).toBe(true);
    const events = (await (await fetch(`${started.url}/api/runs/${runId}/events`)).text()).split('\n')
      .filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)) as Record<string, any>);
    const projects = await (await fetch(`${started.url}/api/projects`)).json() as { projects: Array<Record<string, any>> };
    const messages = await (await fetch(`${started.url}/api/projects/${projectId}/conversations/${conversationId}/messages`)).json() as { messages: Array<Record<string, any>> };
    return { state, events, project: projects.projects.find((project) => project.id === projectId)?.status?.value,
      message: messages.messages.find((message) => message.id === assistantMessageId)! };
  }
  const cutShort = (finished: Finished) => finished.events.filter((event) => event.type === 'turn_cut_short');

  it('says so when the last reply ran out of room after some text', async () => {
    const finished = await run(await recording('opencode-1.18.35-output-limit.jsonl'));
    expect(finished.state).toMatchObject({ status: 'succeeded', endedWithUnfinishedWork: true, cutShort: 'output_limit' });
    expect(cutShort(finished)).toEqual([{ type: 'turn_cut_short', reason: 'output_limit' }]);
    expect(finished.message.events).toContainEqual({ kind: 'turn_cut_short', reason: 'output_limit' });
    expect(finished.project).toBe('incomplete');
  }, 60_000);

  it('takes the same path when the run wrote no text at all, instead of blaming the sign-in', async () => {
    const silent = (await recording('opencode-1.18.35-output-limit.jsonl')).split('\n')
      .filter((line) => !line.includes('"type":"text"') && !line.includes('"type":"tool_use"')).join('\n');
    const finished = await run(silent);
    expect(finished.state).toMatchObject({ status: 'succeeded', endedWithUnfinishedWork: true, cutShort: 'output_limit', errorCode: null });
    expect(JSON.stringify(finished.events)).not.toContain('re-authenticating');
  }, 60_000);

  it('says so when OpenCode reached its step limit, whatever the report claims', async () => {
    const { beforeLimit, atLimit } = JSON.parse(await recording('opencode-1.18.35-step-limit-requests.json')) as Record<string, { messages: unknown[] }>;
    const finished = await run(await recording('opencode-1.18.35-step-limit.jsonl'), [beforeLimit!.messages, atLimit!.messages]);
    expect(finished.state).toMatchObject({ status: 'succeeded', endedWithUnfinishedWork: true, cutShort: 'step_limit' });
    expect(cutShort(finished)).toEqual([{ type: 'turn_cut_short', reason: 'step_limit' }]);
    expect(finished.project).toBe('incomplete');
  }, 60_000);

  it('keeps an ordinary answer that changed no file finished', async () => {
    const { beforeLimit } = JSON.parse(await recording('opencode-1.18.35-step-limit-requests.json')) as Record<string, { messages: unknown[] }>;
    const answer = (await recording('opencode-1.18.35-length-then-continue.jsonl')).split('\n').slice(4).join('\n');
    const finished = await run(answer, [beforeLimit!.messages]);
    expect(finished.state).toMatchObject({ status: 'succeeded', endedWithUnfinishedWork: false, artifactCount: 0 });
    expect(finished.state.cutShort ?? null).toBeNull();
    expect(cutShort(finished)).toEqual([]);
    expect(finished.project).toBe('succeeded');
  }, 60_000);

  it('does not flag a run whose cut step went on to finish', async () => {
    const finished = await run(await recording('opencode-1.18.35-length-then-continue.jsonl'));
    expect(finished.state).toMatchObject({ status: 'succeeded', endedWithUnfinishedWork: false });
    expect(finished.state.cutShort ?? null).toBeNull();
    expect(cutShort(finished)).toEqual([]);
  }, 60_000);
});
