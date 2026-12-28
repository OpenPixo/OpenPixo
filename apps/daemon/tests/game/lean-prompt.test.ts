import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderPriorRunContextWarning, type GamePlanResponse } from '@openpixo/contracts';
import { LEAN_PROMPT_ENV_VAR, runUsesLeanPrompt } from '../../src/game/lean-prompt.js';
import { computeStableSectionHashes, diffStableSections } from '../../src/runtimes/stable-prompt-sections.js';
import { startServer } from '../../src/server.js';

describe('the switch', () => {
  it('gives the user\'s own coding agents the lean rules, unless the daemon was started without them', () => {
    for (const agent of ['codex', 'claude', 'antigravity']) {
      for (const value of [undefined, '', '1']) expect(runUsesLeanPrompt(agent, { [LEAN_PROMPT_ENV_VAR]: value }), agent).toBe(true);
      expect(runUsesLeanPrompt(agent, { [LEAN_PROMPT_ENV_VAR]: '0' }), agent).toBe(false);
    }
  });

  it('leaves the hosted agent, OpenCode and an unknown agent on the detailed rules', () => {
    for (const value of [undefined, '1']) {
      expect(['openpixo-agent', 'byok-opencode', 'opencode', 'new-agent', undefined, null].filter(agent => runUsesLeanPrompt(agent, { [LEAN_PROMPT_ENV_VAR]: value }))).toEqual([]);
    }
  });

  it('is named as the cause when it changes the cached instructions', () => {
    const before = computeStableSectionHashes({ agentId: 'codex' });
    expect(diffStableSections(before, computeStableSectionHashes({ agentId: 'codex', lean: true }))).toEqual(['runtime']);
  });
});

type StartedServer = { url: string; server: Server; shutdown?: () => Promise<void> | void };
let started: StartedServer | null = null;
let fixtureDir: string | null = null;
const previous = { transport: process.env.PIXO_CODEX_TRANSPORT, lean: process.env[LEAN_PROMPT_ENV_VAR] };
const restore = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };

afterEach(async () => {
  if (started?.server.listening) {
    const listener = started.server;
    const closed = new Promise<void>((resolve) => listener.close(() => resolve()));
    listener.closeAllConnections();
    await closed;
  }
  await started?.shutdown?.();
  started = null;
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
  fixtureDir = null;
  restore('PIXO_CODEX_TRANSPORT', previous.transport);
  restore(LEAN_PROMPT_ENV_VAR, previous.lean);
});

const PLAN = `Step 4 of 5: Plan
A lighthouse keeper jumps between rocks before the tide comes in.
### Stage 1: Jump
One rock field, one tide.
Pictures: 4
### Stage 2: Tide
The water rises and falls.
Ready for approval.`;

it('gives a building turn the lean rules and spares it the note to stay compact, unless the daemon turned them off', async () => {
  process.env.PIXO_CODEX_TRANSPORT = 'app-server';
  process.env[LEAN_PROMPT_ENV_VAR] = '0';
  fixtureDir = await mkdtemp(path.join(os.tmpdir(), 'openpixo-lean-'));
  const receipts = path.join(fixtureDir, 'receipts.jsonl');
  const runner = path.join(fixtureDir, 'fake-codex.cjs');
  await writeFile(runner, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('codex-cli 0.160.0'); process.exit(0); }
if (args.includes('--help')) { console.log('Usage: codex app-server --json --sandbox --add-dir --model'); process.exit(0); }
if (args[0] !== 'app-server') process.exit(0);
const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line);
  if (frame.method === 'initialize') send({ id: frame.id, result: { userAgent: 'codex/0.160.0' } });
  else if (frame.method === 'thread/start' || frame.method === 'thread/resume') send({ id: frame.id, result: { thread: { id: 'thread-1', historyMode: 'paginated' } } });
  else if (frame.method === 'thread/archive') send({ id: frame.id, result: {} });
  else if (frame.method === 'turn/start') {
    const prompt = frame.params.input[0].text;
    fs.appendFileSync(${JSON.stringify(receipts)}, JSON.stringify({ prompt }) + '\\n');
    send({ id: frame.id, result: { turn: { id: 'turn-1' } } });
    send({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'message-1', text: prompt.includes('Please plan it') ? ${JSON.stringify(PLAN)} : 'Not finished yet.' } } });
    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed', items: [] } } });
  }
}).on('close', () => process.exit(0));
`, 'utf8');
  let executable = runner;
  if (process.platform === 'win32') {
    executable = path.join(fixtureDir, 'codex-lean.cmd');
    await writeFile(executable, `@echo off\r\n"${process.execPath}" "${runner}" %*\r\n`);
  } else await chmod(runner, 0o755);

  started = await startServer({ port: 0, returnServer: true }) as StartedServer;
  const { url } = started;
  const post = (route: string, body: unknown, method = 'POST') => fetch(`${url}${route}`, {
    method, headers: { 'content-type': 'application/json', Origin: url }, body: JSON.stringify(body),
  });
  expect((await post('/api/app-config', {
    agentId: 'codex', agentCliEnv: { codex: { CODEX_BIN: executable, CODEX_HOME: fixtureDir } },
    telemetry: { metrics: false }, privacyDecisionAt: Date.now(),
  }, 'PUT')).status).toBe(200);

  /** Plans and approves a game, then sends the first building message as the web app does after a long planning chat. */
  async function firstBuildPrompt(): Promise<string> {
    const projectId = `lean_${randomUUID()}`, project = `/api/projects/${projectId}`;
    const { conversationId } = await (await post('/api/projects', { id: projectId, name: 'Tide', metadata: { kind: 'other' } })).json() as { conversationId: string };
    const turn = async (text: string, message = text) => {
      await post(`${project}/conversations/${conversationId}/messages/${randomUUID()}`, { role: 'user', content: text, createdAt: Date.now() }, 'PUT');
      const response = await post('/api/runs', { projectId, conversationId, agentId: 'codex', message, currentPrompt: text, assistantMessageId: randomUUID(), clientRequestId: randomUUID() });
      expect(response.status).toBe(202);
      const { runId } = await response.json() as { runId: string };
      await expect.poll(async () => ((await (await fetch(`${url}/api/runs/${runId}`)).json()) as { status: string }).status, { timeout: 20_000 }).toBe('succeeded');
      return (JSON.parse((await readFile(receipts, 'utf8')).trim().split('\n').at(-1)!) as { prompt: string }).prompt;
    };
    await turn('A game about a lighthouse. Please plan it.');
    const { proposal } = await (await fetch(`${url}${project}/game-plan`)).json() as GamePlanResponse;
    expect((await post(`${project}/game-plan/approve`, { proposal })).status).toBe(200);
    return turn('Build stage 1.', `${renderPriorRunContextWarning(['a previous run reported 924126 input tokens'])}\n\n## user\nBuild stage 1.`);
  }

  const normal = await firstBuildPrompt();
  delete process.env[LEAN_PROMPT_ENV_VAR];
  const lean = await firstBuildPrompt();

  for (const prompt of [normal, lean]) {
    expect(prompt).toContain('Stage 1: Jump');
    expect(prompt).toContain('## user\nBuild stage 1.');
    expect(prompt).toContain('Before generating any art, list what you will make');
  }
  expect(normal).toContain('make the smallest complete change');
  expect(normal).toContain('Keep this turn compact');
  expect(normal).toContain('triggers: ');
  expect(lean).toContain('make it as good as you can within the plan');
  expect(lean).not.toContain('smallest complete change');
  expect(lean).not.toContain('Keep this turn compact');
  expect(lean).not.toContain('triggers: ');
}, 90_000);
