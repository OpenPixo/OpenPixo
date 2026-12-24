import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OPENPIXO_AGENT_AUTO_MODEL, OPENPIXO_AGENT_AUTO_PLAN_MODEL, OPENPIXO_AGENT_DEFAULT_MODEL } from '@openpixo/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../../src/server.js';
import { ANON, fakeSupabase, USER } from '../account/fixtures.js';

// 2026-12-24: the vendor refused Claude for a user on Auto. The turn after the engine step, which writes
// the plan, failed with "hosted model unavailable" every time, while Flash worked. The real daemon runs a
// stand-in for the bundled OpenCode here that asks the gateway once; the "cloud" is local and refuses only
// the plan model, so no provider or account is involved.
type Started = { url: string; server: Server; shutdown?: () => Promise<void> | void };

describe.skipIf(process.platform !== 'win32')('a plan turn whose model the cloud refuses', () => {
  let started: Started;
  let folder: string;
  let cloud: Awaited<ReturnType<typeof fakeSupabase>>;
  const previous = { url: process.env.PIXO_CLOUD_URL, anon: process.env.PIXO_CLOUD_ANON_KEY };
  const send = (route: string, body: unknown, method = 'POST') => fetch(`${started.url}${route}`,
    { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const model = (id: string) => ({ id, label: id, priceVersion: 1, contextTokens: 500_000, maxOutputTokens: 32_000,
    creditsPerMillionTokens: { inputCacheMiss: 45, inputCacheHit: 0.9, output: 180 }, inputModalities: ['text'] });

  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'openpixo-plan-refused-'));
    const runner = path.join(folder, 'opencode-fixture.cjs');
    await writeFile(runner, `
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('1.18.35'); process.exit(0); }
if (args.includes('--help')) { console.log('opencode run [message..] --format --dir -m --auto'); process.exit(0); }
if (args[0] !== 'run') process.exit(0);
(async () => {
  for await (const chunk of process.stdin) void chunk;
  const provider = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).provider.openpixo;
  const response = await fetch(provider.options.baseURL + '/chat/completions', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.PIXO_OPENPIXO_AGENT_TOKEN },
    body: JSON.stringify({ model: Object.keys(provider.models)[0], stream: true, messages: [{ role: 'user', content: 'Write the plan.' }] }) });
  await response.text();
  if (!response.ok) { process.stderr.write('Error: refused\\n'); process.exit(1); }
  const part = (type, extra) => JSON.stringify({ type: type.replace('-', '_'), timestamp: Date.now(), sessionID: 'ses_fixture',
    part: { id: 'prt_' + type, messageID: 'msg_fixture', sessionID: 'ses_fixture', type, ...extra } }) + '\\n';
  process.stdout.write(part('step-start', {}) + part('text', { text: 'The plan is written.', time: { start: 1, end: 2 } })
    + part('step-finish', { reason: 'stop', tokens: { total: 2, input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0 }),
  () => process.exit(0));
})().catch((error) => { process.stderr.write(String(error) + '\\n'); process.exit(1); });
`, 'utf8');
    const executable = path.join(folder, 'opencode-fixture.cmd');
    await writeFile(executable, `@echo off\r\n"${process.execPath}" "${runner}" %*\r\n`);
    cloud = await fakeSupabase();
    cloud.handlers.set('GET /functions/v1/agent-chat/models', () => ({ body: {
      models: [model(OPENPIXO_AGENT_DEFAULT_MODEL), model(OPENPIXO_AGENT_AUTO_PLAN_MODEL)],
      limits: { maxConcurrent: 4, requestsPerMinute: 60, maxRequestBytes: 4_000_000 }, agentPaused: false } }));
    cloud.handlers.set('POST /functions/v1/agent-chat/chat/completions', (request) => request.body.model === OPENPIXO_AGENT_AUTO_PLAN_MODEL
      ? { status: 503, body: { error: { code: 'AGENT_PAUSED', message: 'The OpenPixo agent is temporarily unavailable.' } } }
      : { raw: 'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        headers: { 'Content-Type': 'text/event-stream' } });
    process.env.PIXO_CLOUD_URL = cloud.url;
    process.env.PIXO_CLOUD_ANON_KEY = ANON;
    started = await startServer({ port: 0, returnServer: true }) as Started;
    expect((await send('/api/app-config', { agentId: 'openpixo-agent', agentCliEnv: { opencode: { OPENCODE_BIN: executable } },
      telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
    expect((await send('/api/openpixo/account/email/verify', { email: USER.email, code: '123456' })).status).toBe(200);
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

  it('finishes on Flash, and the next plan turn goes straight to Flash', async () => {
    const projectId = `plan_${randomUUID()}`;
    const created = await (await send('/api/projects', { id: projectId, name: 'Plan', metadata: { kind: 'other' } }))
      .json() as { conversationId: string; project: { metadata?: { gamePlan?: { status: string } } } };
    expect(created.project.metadata?.gamePlan?.status).toBe('planning');
    const messages = `/api/projects/${projectId}/conversations/${created.conversationId}/messages`;
    expect((await send(`${messages}/${randomUUID()}`, { role: 'assistant', content: '第 3 步 / 共 5 步：引擎与技术\n用 Phaser，可以吗？' }, 'PUT')).status).toBe(200);

    const turn = async (message: string) => {
      const before = cloud.requests.length;
      const response = await send('/api/runs', { projectId, conversationId: created.conversationId, agentId: 'openpixo-agent',
        model: OPENPIXO_AGENT_AUTO_MODEL, message, currentPrompt: message, assistantMessageId: randomUUID(), clientRequestId: randomUUID() });
      expect(response.status).toBe(202);
      const { runId } = await response.json() as { runId: string };
      let state: Record<string, any> = {};
      await expect.poll(async () => {
        state = await (await fetch(`${started.url}/api/runs/${runId}`)).json() as Record<string, any>;
        return ['succeeded', 'failed', 'canceled'].includes(state.status);
      }, { timeout: 30_000 }).toBe(true);
      return { state, asked: cloud.requests.slice(before).filter((request) => request.url.pathname.endsWith('/chat/completions')).map((request) => request.body.model) };
    };

    const first = await turn('可以');
    expect(first.asked).toEqual([OPENPIXO_AGENT_AUTO_PLAN_MODEL, OPENPIXO_AGENT_DEFAULT_MODEL]);
    expect(first.state.status).toBe('succeeded');

    const second = await turn('把第一关改短一点');
    expect(second.asked).toEqual([OPENPIXO_AGENT_DEFAULT_MODEL]);
    expect(second.state.status).toBe('succeeded');
  }, 90_000);
});
