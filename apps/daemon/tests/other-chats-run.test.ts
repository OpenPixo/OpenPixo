import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ChatMessage, ChatRunCreateResponse, ChatRunStatusResponse } from '@openpixo/contracts';
import { afterEach, expect, it } from 'vitest';
import { startServer } from '../src/server.js';
import { startableAgent } from './helpers/fake-agent.js';
import { signedHeaders } from './http/signed-request.js';

/**
 * Two chats of one game that are asked for something at the same time. Until 2027-01-02 both agents
 * went to work in the one folder, and neither knew what the other did.
 */
let started: { url: string; server: Server; shutdown?: () => Promise<void> | void } | undefined;
let dir: string | undefined;
afterEach(async () => {
  if (dir) await Promise.all([1, 2, 3].map((one) => writeFile(path.join(dir!, `end-${one}`), '')));
  await started?.shutdown?.();
  if (started?.server.listening) await new Promise<void>((resolve) => { started!.server.close(() => resolve()); started!.server.closeAllConnections(); });
  started = undefined;
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  dir = undefined;
});

/** Keeps its prompt, writes its files unless it only plans, and ends when told to. */
const fakeClaude = (notes: string) => `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const notes = ${JSON.stringify(notes)};
const w = (frame) => fs.writeSync(1, JSON.stringify(frame) + '\\n');
if (process.argv.includes('--version')) { fs.writeSync(1, '2.1.312 (Claude Code)\\n'); process.exit(0); }
if (process.argv.includes('--help')) { fs.writeSync(1, 'Usage: claude -p [--include-partial-messages] [--add-dir DIR]\\n'); process.exit(0); }
const me = [1, 2, 3].find((one) => !fs.existsSync(path.join(notes, 'prompt-' + one)));
const until = async (name) => { while (!fs.existsSync(path.join(notes, name))) await new Promise((done) => setTimeout(done, 50)); };
const say = (id, content) => w({ type: 'assistant', parent_tool_use_id: null, message: { id, role: 'assistant', content } });
let input = '';
process.stdin.on('data', async (chunk) => {
  if (input.includes('\\n')) return;
  input += chunk;
  if (!input.includes('\\n')) return;
  fs.writeFileSync(path.join(notes, 'prompt-' + me), input);
  w({ type: 'system', subtype: 'init', model: 'fake', session_id: 's-' + me });
  for (const [index, file] of (input.includes('only think') ? [] : me === 1 ? ['src/player.ts', 'dash.html'] : ['src/enemy.ts', 'enemies.html']).entries()) {
    const full = path.join(process.cwd(), file), id = 'write-' + me + '-' + index;
    say('m' + index, [{ type: 'tool_use', id, name: 'Write', input: { file_path: full, content: 'by ' + me } }]);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'by ' + me);
    w({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'ok' }] } });
  }
  fs.writeFileSync(path.join(notes, 'wrote-' + me), '');
  await until('end-' + me);
  say('done', [{ type: 'text', text: 'Done.' }]);
  w({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 1 }, total_cost_usd: 0, duration_ms: 1 });
  process.exit(0);
});
`;

async function open() {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pixo-other-chats-'));
  const note = (name: string) => path.join(dir!, name);
  const script = note('claude-beside');
  await writeFile(script, fakeClaude(dir));
  const bin = await startableAgent(script);
  started = await startServer({ port: 0, returnServer: true }) as NonNullable<typeof started>;
  const send = (route: string, body: unknown, method = 'POST', signed = {}) => fetch(`${started!.url}${route}`,
    { method, headers: { 'content-type': 'application/json', ...signed }, body: JSON.stringify(body) });
  const appears = (name: string) => expect.poll(() => existsSync(note(name)), { timeout: 20_000, interval: 50 }).toBe(true);
  expect((await send('/api/app-config', { agentId: 'claude', agentCliEnv: { claude: { CLAUDE_BIN: bin } }, telemetry: { metrics: false }, privacyDecisionAt: Date.now() }, 'PUT')).status).toBe(200);
  const projectId = `beside_${randomUUID()}`;
  await send('/api/projects', { id: projectId, name: 'Beside', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true });
  const chat = async (title: string) => (await (await send(`/api/projects/${projectId}/conversations`, { title })).json() as { conversation: { id: string } }).conversation.id;
  const run = async (conversationId: string, message: string, more = {}) => {
    const accepted = await send('/api/runs', { projectId, conversationId, userMessageId: randomUUID(), assistantMessageId: randomUUID(), clientRequestId: randomUUID(), agentId: 'claude', message, currentPrompt: message, ...more },
      // While an agent works, only the desktop app can start another one.
      'POST', signedHeaders('agent-start', projectId));
    expect(accepted.status, accepted.ok ? '' : await accepted.clone().text()).toBe(202);
    return await accepted.json() as ChatRunCreateResponse;
  };
  const runs = async () => new Map((await (await fetch(`${started!.url}/api/runs?projectId=${projectId}`)).json() as { runs: ChatRunStatusResponse[] }).runs.map(one => [one.id, one]));
  const replies = async (chatId: string) => (await (await fetch(`${started!.url}/api/projects/${projectId}/conversations/${chatId}/messages`)).json() as { messages: ChatMessage[] })
    .messages.filter(({ role }) => role === 'assistant');
  return { chat, run, runs, replies, appears, note, post: send };
}

it('lets the second chat wait until the first is done, and then tells it what has changed', async () => {
  const { chat, run, runs, replies, appears, note } = await open();
  const moves = await chat('Moves'), enemies = await chat('Enemies'), ideas = await chat('Ideas');
  const first = await run(moves, 'Give the hero a dash.');
  expect(first.waitsFor).toBeUndefined();
  await appears('wrote-1');
  expect(await readFile(note('prompt-1'), 'utf8')).not.toContain('Other chats of this game');

  const second = await run(enemies, 'Add three kinds of enemies.');
  const ahead = { runId: first.runId, conversationId: moves, title: 'Moves' };
  expect(second.waitsFor).toEqual(ahead);
  expect((await runs()).get(second.runId)).toMatchObject({ status: 'queued', waitsFor: ahead });

  // A chat in Plan mode changes nothing, so it goes on beside the first and hears what is going on.
  const third = await run(ideas, 'Please only think about a boss.', { sessionMode: 'plan' });
  expect(third.waitsFor).toBeUndefined();
  await appears('wrote-2');
  expect(await readFile(note('prompt-2'), 'utf8')).toMatch(/Changing it while you answer[^]*Moves[^]*Give the hero a dash\.[^]*src\/player\.ts/u);
  await writeFile(note('end-2'), '');
  await expect.poll(async () => (await runs()).get(third.runId)?.status, { timeout: 20_000 }).toBe('succeeded');
  expect((await runs()).get(second.runId)).toMatchObject({ status: 'queued', waitsFor: ahead });
  expect(existsSync(note('prompt-3'))).toBe(false);

  await writeFile(note('end-1'), '');
  await appears('wrote-3');
  const now = await runs();
  expect(now.get(first.runId)?.status).toBe('succeeded');
  expect(now.get(second.runId)?.status).toBe('running');
  expect(now.get(second.runId)).not.toHaveProperty('waitsFor');
  const prompt = await readFile(note('prompt-3'), 'utf8');
  expect(prompt).toMatch(/Other chats of this game[^]*Moves[^]*Give the hero a dash\.[^]*src\/player\.ts/u);
  expect(prompt).not.toContain('while you answer');
  await writeFile(note('end-3'), '');
  await expect.poll(async () => (await runs()).get(second.runId)?.status, { timeout: 20_000 }).toBe('succeeded');
  // It counts from its turn. The page knows the game from when the message was sent, so the daemon names the files that are its own.
  const ended = (await runs()).get(second.runId)!;
  expect(ended).toMatchObject({ concurrentRun: true, artifactPaths: ['enemies.html'] });
  expect(ended.beganAt).toBeGreaterThanOrEqual(now.get(first.runId)!.updatedAt);
  expect((await replies(enemies)).map(({ runId, startedAt }) => [runId, startedAt])).toEqual([[second.runId, ended.beganAt]]);
  for (const one of [first, third]) expect((await runs()).get(one.runId)).not.toHaveProperty('beganAt');
}, 90_000);

it('never begins a waiting turn that the user stopped', async () => {
  const { chat, run, runs, appears, note, post } = await open();
  const moves = await chat('Moves'), enemies = await chat('Enemies');
  const first = await run(moves, 'Give the hero a dash.');
  await appears('wrote-1');
  const second = await run(enemies, 'Add three kinds of enemies.');
  expect((await post(`/api/runs/${second.runId}/cancel`, { origin: 'user_stop' })).status).toBe(200);
  expect((await runs()).get(second.runId)?.status).toBe('canceled');
  expect((await runs()).get(second.runId)).not.toHaveProperty('waitsFor');
  await writeFile(note('end-1'), '');
  await expect.poll(async () => (await runs()).get(first.runId)?.status, { timeout: 20_000 }).toBe('succeeded');
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(existsSync(note('prompt-2'))).toBe(false);
}, 90_000);
