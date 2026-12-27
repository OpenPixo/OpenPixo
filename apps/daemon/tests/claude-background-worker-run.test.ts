import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { startServer } from '../src/server.js';
import { startableAgent } from './helpers/fake-agent.js';

/**
 * Claude Code 2.1.312 writes a `result` when the main agent has nothing left to do but wait for its
 * worker, and the daemon closes stdin then. The CLI goes on: the worker finishes, and the agent
 * answers once more. The run is over only when the CLI is.
 */
let started: { url: string; server: Server; shutdown?: () => Promise<void> | void } | undefined;
let dir: string | undefined;
afterEach(async () => {
  await started?.shutdown?.();
  if (started?.server.listening) await new Promise<void>((resolve) => { started!.server.close(() => resolve()); started!.server.closeAllConnections(); });
  started = undefined;
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  dir = undefined;
});

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const w = (frame) => fs.writeSync(1, JSON.stringify(frame) + '\\n');
if (process.argv.includes('--version')) { fs.writeSync(1, '2.1.312 (Claude Code)\\n'); process.exit(0); }
if (process.argv.includes('--help')) { fs.writeSync(1, 'Usage: claude -p [--include-partial-messages] [--add-dir DIR]\\n'); process.exit(0); }
const say = (id, content, parent = null) => w({ type: 'assistant', parent_tool_use_id: parent, message: { id, role: 'assistant', content } });
const result = () => w({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 1 }, total_cost_usd: 0, duration_ms: 1 });
w({ type: 'system', subtype: 'init', model: 'fake', session_id: 's-worker' });
say('m0', [{ type: 'tool_use', id: 'agent-1', name: 'Agent', input: { description: 'Check the game', prompt: 'Run pixo game worker checker and follow it.', run_in_background: true } }]);
w({ type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'agent-1', task_type: 'local_agent', is_backgrounded: true });
w({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ tool_use_id: 'agent-1', type: 'tool_result', content: 'Async agent launched successfully.' }] } });
say('m1', [{ type: 'text', text: 'Waiting for the checker.' }]);
result();
process.stdin.resume();
process.stdin.on('end', async () => {
  // The worker asks for its instructions as the real one does, with the run's own token.
  const answer = await fetch(process.env.PIXO_DAEMON_URL + '/api/projects/' + process.env.PIXO_PROJECT_ID + '/game/worker/checker',
    { headers: { authorization: 'Bearer ' + process.env.PIXO_TOOL_TOKEN } }).then(async (r) => r.status + ' ' + ((await r.json()).guide ?? '').split('\\n')[0], (e) => String(e));
  await new Promise((resolve) => setTimeout(resolve, 2500));
  say('w1', [{ type: 'text', text: 'WORKER WORDS' }], 'agent-1');
  w({ type: 'system', subtype: 'task_notification', task_id: 't1', tool_use_id: 'agent-1', status: 'completed', summary: 'worker got ' + answer });
  say('m2', [{ type: 'text', text: 'Fixed what it found.' }]);
  result();
  process.exit(0);
});
`;

it('lets a Claude run go on until its background worker is done', async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pixo-claude-worker-'));
  const script = path.join(dir, 'claude-worker');
  await writeFile(script, FAKE_CLAUDE);
  const bin = await startableAgent(script);
  started = await startServer({ port: 0, returnServer: true }) as NonNullable<typeof started>;
  const send = (route: string, body: unknown, method = 'POST') => fetch(`${started!.url}${route}`,
    { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect((await send('/api/app-config', { agentId: 'claude', agentCliEnv: { claude: { CLAUDE_BIN: bin } }, telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
  const projectId = `worker_${randomUUID()}`;
  const { conversationId } = await (await send('/api/projects', { id: projectId, name: 'Worker', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true })).json() as { conversationId: string };
  const accepted = await send('/api/runs', { projectId, conversationId, assistantMessageId: randomUUID(), clientRequestId: randomUUID(), agentId: 'claude', message: 'Build it.', currentPrompt: 'Build it.' });
  expect(accepted.status).toBe(202);
  const { runId } = await accepted.json() as { runId: string };
  let run: { status: string; eventsLogPath: string } | undefined;
  await expect.poll(async () => {
    run = await (await fetch(`${started!.url}/api/runs/${runId}`)).json() as typeof run;
    return ['succeeded', 'failed', 'canceled'].includes(run!.status);
  }, { timeout: 20_000, interval: 100 }).toBe(true);
  expect(run!.status).toBe('succeeded');

  const events = (await readFile(run!.eventsLogPath, 'utf8')).split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> }).filter((entry) => entry.event === 'agent').map((entry) => entry.data);
  const text = events.filter((event) => event.type === 'text_delta').map((event) => event.delta).join('');
  expect(text).toContain('Waiting for the checker.');
  expect(text).toContain('Fixed what it found.');
  expect(text).not.toContain('WORKER WORDS');
  expect(events.filter((event) => event.type === 'tool_result')).toEqual([
    expect.objectContaining({ toolUseId: 'agent-1', content: 'worker got 200 # Checker', isError: false }),
  ]);
}, 60_000);
