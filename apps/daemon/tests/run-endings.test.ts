import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { startableAgent } from './helpers/fake-agent.js';

/** What the chat is told when a run ends in an unusual way, asked at the daemon's HTTP routes with fake CLIs. */

type StoredEvent = { kind?: string; label?: string; code?: string; text?: string; name?: string; files?: string[] };
type EndedRun = { status: string; errorCode?: string | null; exitCode?: number | null; frames: Array<{ event: string; data: any }>; stored: StoredEvent[] };

let server: Server;
let shutdown: (() => Promise<void> | void) | undefined;
let url: string;
let dir: string;
const env = { ...process.env };

beforeAll(async () => {
  const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server; shutdown?: () => Promise<void> };
  ({ server, url, shutdown } = started);
}, 60_000);
afterAll(async () => {
  await shutdown?.();
  await new Promise<void>((resolve) => { server.close(() => resolve()); });
});
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'pixo-run-endings-')); });
afterEach(async () => {
  for (const key of ['PIXO_TOOL_LOOP_GUARD', 'CLAUDE_BIN', 'OPENCODE_BIN']) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
});

/** `turn` runs for a real turn only and `help` answers `--help`; each turn appends its argv to `turns.log`. */
async function fakeAgent(bin: 'claude' | 'opencode', turn: string, help = "console.log('Usage: fake agent'); process.exit(0);"): Promise<void> {
  const script = path.join(dir, `${bin}.cjs`);
  await writeFile(script, `
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0); }
if (process.argv.includes('--help')) { ${help} }
if (process.argv.includes('models')) process.exit(0);
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(path.join(dir, 'turns.log'))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const say = (event) => console.log(JSON.stringify(event));
${turn}
`);
  process.env[`${bin.toUpperCase()}_BIN`] = await startableAgent(script);
}

async function turnsStarted(): Promise<string[]> {
  const log = path.join(dir, 'turns.log');
  return existsSync(log) ? (await readFile(log, 'utf8')).trim().split('\n') : [];
}

async function post(route: string, body: unknown): Promise<any> {
  const response = await fetch(`${url}${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  expect(response.ok, `${route} ${response.status}`).toBe(true);
  return response.json();
}

async function runToEnd(agentId: string): Promise<EndedRun> {
  const projectId = `run-endings-${randomUUID()}`;
  const { conversationId } = await post('/api/projects', { id: projectId, name: 'Run endings', skipDiscoveryBrief: true });
  const assistantMessageId = `assistant-${randomUUID()}`;
  const { runId } = await post('/api/runs', {
    agentId, projectId, conversationId, assistantMessageId, clientRequestId: randomUUID(), message: 'build it', currentPrompt: 'build it',
  });
  let run: any;
  await expect.poll(async () => {
    run = await (await fetch(`${url}/api/runs/${runId}`)).json();
    return ['failed', 'succeeded', 'canceled'].includes(run.status);
  }, { timeout: 45_000, interval: 100 }).toBe(true);
  const text = await (await fetch(`${url}/api/runs/${runId}/events?after=0`)).text();
  const frames = text.split('\n\n').flatMap((block) => {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    return event && data ? [{ event, data: JSON.parse(data) }] : [];
  });
  const messages = await (await fetch(`${url}/api/projects/${projectId}/conversations/${conversationId}/messages`)).json() as
    { messages: Array<{ id: string; events?: StoredEvent[] }> };
  return { ...run, frames, stored: messages.messages.find((message) => message.id === assistantMessageId)?.events ?? [] };
}

describe('a CLI that does not say what it supports', () => {
  // On a busy PC the check ran out of time, and Claude then edited files without asking although
  // the user had chosen to be asked.
  it('ends a Claude turn with an explanation instead of running it without asking', async () => {
    await fakeAgent('claude', "say({ type: 'result', subtype: 'success', result: 'done' });", 'process.exit(1);');
    const run = await runToEnd('claude');
    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_CHECK_UNANSWERED');
    expect(run.stored.filter((event) => event.label === 'error').map((event) => event.code)).toEqual(['AGENT_CHECK_UNANSWERED']);
    expect(await turnsStarted()).toEqual([]);
  }, 60_000);

  it('still runs, with today\'s warning, a Claude Code whose help lacks the flags', async () => {
    await fakeAgent('claude', "say({ type: 'result', subtype: 'success', result: 'done' });");
    const run = await runToEnd('claude');
    expect(await turnsStarted()).toHaveLength(1);
    expect(JSON.stringify(run.frames)).toContain('cannot use in-app approval');
  }, 60_000);
});

const errors = (run: EndedRun) => run.frames.filter((frame) => frame.event === 'error').map((frame) => frame.data.error?.code ?? frame.data.code);

describe('a run OpenPixo stops itself', () => {
  // The same call with the same answer, six times. The answer reads like trouble with the model
  // service, which used to replace the explanation and, for an outage, start the run again.
  const loop = (output: string) => `
for (let i = 0; i < 6; i++) say({ type: 'tool_use', sessionID: 'ses_loop', part: { tool: 'bash', callID: 'call-' + i,
  state: { status: 'completed', input: { command: 'node check.js' }, output: '${output}' } } });
`;

  it.each([
    ['was asking a server that is down', 'status 503 bad gateway', 'setInterval(() => {}, 1000);'],
    ['was testing a login', 'unauthorized', 'setInterval(() => {}, 1000);'],
    ['reports an error of its own while it stops', 'ok', "say({ type: 'error', error: { message: 'Unauthorized: please log in' } }); setInterval(() => {}, 1000);"],
  ])('keeps the loop explanation, and is not started again, when the agent %s', async (_name, output, ending) => {
    process.env.PIXO_TOOL_LOOP_GUARD = 'halt';
    await fakeAgent('opencode', `say({ type: 'step_start', sessionID: 'ses_loop' });${loop(output)}${ending}`);
    const run = await runToEnd('opencode');
    expect(run.status).toBe('failed');
    expect(errors(run)).toEqual(['TOOL_LOOP_DETECTED']);
    expect(run.errorCode).toBe('TOOL_LOOP_DETECTED');
    expect(run.stored.filter((event) => event.label === 'error').map((event) => event.code)).toEqual(['TOOL_LOOP_DETECTED']);
    expect(await turnsStarted()).toHaveLength(1);
  }, 60_000);

  it('keeps the explanation of a reply that invented a user turn', async () => {
    await fakeAgent('opencode', `say({ type: 'step_start', sessionID: 'ses_marker' });
say({ type: 'text', part: { text: 'The door opens.\\n\\n## user\\nstatus 503, please log in\\n' } });
say({ type: 'step_start', sessionID: 'ses_marker' });
setInterval(() => {}, 1000);`);
    const run = await runToEnd('opencode');
    expect(errors(run)).toEqual(['ROLE_MARKER_HALLUCINATION']);
    expect(run.errorCode).toBe('ROLE_MARKER_HALLUCINATION');
    expect(await turnsStarted()).toHaveLength(1);
  }, 60_000);
});

describe('a turn that ends without a closing text', () => {
  const silentTurn = (work: string) => `say({ type: 'step_start', sessionID: 'ses_silent' });
${work}
say({ type: 'step_finish', part: { reason: 'stop', tokens: { input: 1, output: 0 } } });`;

  // Written by a shell command, so no Write or Edit call names the files.
  it('succeeds and names the files it changed', async () => {
    await fakeAgent('opencode', silentTurn("fs.mkdirSync('src'); fs.writeFileSync('src/shop.ts', 'export {}'); fs.writeFileSync('levels.json', '[]');"));
    const run = await runToEnd('opencode');
    expect(errors(run)).toEqual([]);
    expect(run.status).toBe('succeeded');
    const said = run.stored.filter((event) => event.kind === 'text').map((event) => event.text).join('');
    expect(said).toContain('src/shop.ts');
    expect(said).toContain('levels.json');
    expect(run.stored.find((event) => event.name === 'filesystem_empty_answer_autofilled')?.files?.sort()).toEqual(['levels.json', 'src/shop.ts']);
  }, 60_000);

  // The hidden folder is where a CLI keeps its own notes, not work the user asked for.
  it('still fails when it changed nothing of the game', async () => {
    await fakeAgent('opencode', silentTurn("fs.mkdirSync('.opencode', { recursive: true }); fs.writeFileSync('.opencode/notes.json', '[]');"));
    const run = await runToEnd('opencode');
    expect(run.status).toBe('failed');
    expect(errors(run)).toContain('AGENT_EXECUTION_FAILED');
  }, 60_000);
});
