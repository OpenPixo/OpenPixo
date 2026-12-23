// What a careless daemon test does: it starts runs and connection tests without
// saying which program should answer. tests/agent-isolation.test.ts runs this file
// on a machine full of stand-in agents and checks that none of them was started.
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../../../src/server.js';

const AGENTS = ['codex', 'claude', 'opencode', 'antigravity'];

let url: string;
let server: Server;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pixo-forgetful-probe-'));
  ({ url, server } = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server });
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

describe('a daemon test that names no agent program', () => {
  it('sees no agent settings and no provider keys', () => {
    const leaked = ['CODEX_BIN', 'CLAUDE_BIN', 'OPENCODE_BIN', 'AGY_BIN', 'FAL_KEY', 'PIXO_FAL_KEY', 'OPENAI_API_KEY']
      .filter(name => process.env[name]);
    expect(leaked).toEqual([]);
  });

  it.each(AGENTS)('cannot start %s through a run', async agentId => {
    const run = await createAndWaitForRun(agentId);
    expect(run.status).toBe('failed');
  });

  it.each(AGENTS)('cannot start %s through a connection test', async agentId => {
    const result = await testConnection(agentId);
    expect(result).toMatchObject({ ok: false, kind: 'agent_not_installed' });
  });

  it('cannot start Codex when a connection test gives up on the configured one', async () => {
    const broken = await agentScript('codex-broken', 'process.exit(1);');
    const result = await testConnection('codex', { codex: { CODEX_BIN: broken } });
    expect(result.ok).toBe(false);
  });

  it('cannot start Claude through the automatic retry of a run whose own agent is gone', async () => {
    await configure({ agentCliEnv: { claude: { CLAUDE_BIN: await vanishingClaude() } } });
    const run = await createAndWaitForRun('claude');
    const events = (await readFile(run.eventsLogPath, 'utf8')).split('\n').filter(Boolean)
      .map(line => (JSON.parse(line) as { event: string }).event);
    expect(events).toContain('run_retry_attempted');
    expect(run.status).toBe('failed');
  });
});

/** Fails the way a busy provider does, and removes itself so the retry has to look elsewhere. */
async function vanishingClaude(): Promise<string> {
  return await agentScript('claude-vanishing', `
const fs = require('node:fs');
if (process.argv.includes('--version')) { console.log('claude-code 1.0.0'); process.exit(0); }
if (process.argv.includes('--help')) { console.log('Usage: claude -p [--include-partial-messages] [--add-dir DIR]'); process.exit(0); }
if (!process.argv.includes('--session-id') && !process.argv.includes('--resume')) process.exit(0);
fs.rmSync(process.env.PROBE_LAUNCHER, { force: true });
process.stderr.write('HTTP 503 Service Unavailable: upstream provider unavailable before first token.\\n');
setTimeout(() => process.exit(1), 20);
`);
}

async function agentScript(name: string, source: string): Promise<string> {
  const script = path.join(dir, `${name}.cjs`);
  const launcher = path.join(dir, process.platform === 'win32' ? `${name}.cmd` : name);
  await writeFile(script, `process.env.PROBE_LAUNCHER = ${JSON.stringify(launcher)};\n${source}`);
  await writeFile(launcher, process.platform === 'win32'
    ? `@"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  await chmod(launcher, 0o755);
  return launcher;
}

async function send<T>(method: string, route: string, body: unknown, status: number): Promise<T> {
  const response = await fetch(`${url}${route}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(status);
  return await response.json() as T;
}

const configure = (patch: unknown) => send('PUT', '/api/app-config', patch, 200);

const testConnection = (agentId: string, agentCliEnv?: unknown) => send<{ ok: boolean; kind: string }>(
  'POST', '/api/test/connection', { mode: 'agent', agentId, ...(agentCliEnv ? { agentCliEnv } : {}) }, 200,
);

async function createAndWaitForRun(agentId: string): Promise<{ status: string; eventsLogPath: string }> {
  const projectId = `forgetful_${randomUUID()}`;
  const { conversationId } = await send<{ conversationId: string }>('POST', '/api/projects', {
    id: projectId, name: 'Forgetful', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true,
  }, 200);
  const { runId } = await send<{ runId: string }>('POST', '/api/runs', {
    projectId,
    conversationId,
    assistantMessageId: randomUUID(),
    clientRequestId: randomUUID(),
    agentId,
    message: 'hello',
    currentPrompt: 'hello',
  }, 202);
  // The event stream ends when the run does.
  await (await fetch(`${url}/api/runs/${runId}/events`)).text();
  return await (await fetch(`${url}/api/runs/${runId}`)).json() as { status: string; eventsLogPath: string };
}
