import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { GAME_PLAN_FILE, type GamePlanResponse, type GamePlanView, type ListProjectCheckpointsResponse } from '@openpixo/contracts';
import { startServer } from '../../src/server.js';
import { signedHeaders } from '../http/signed-request.js';

type StartedServer = { url: string; server: Server; shutdown?: () => Promise<void> | void };
let started: StartedServer | null = null;
let fixtureDir: string | null = null;
const previousTransport = process.env.PIXO_CODEX_TRANSPORT;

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
  if (previousTransport === undefined) delete process.env.PIXO_CODEX_TRANSPORT;
  else process.env.PIXO_CODEX_TRANSPORT = previousTransport;
});

const PLAN = `Step 4 of 5: Plan
A lighthouse keeper jumps between rocks before the tide comes in.
### Stage 1: Jump
One rock field, one tide.
Pictures: 4
### Stage 2: Tide
The water rises and falls.
Pictures: 2
### Stage 3: Night
The lamp goes out.
Ready for approval.`;

/** What the pretend agent does in its next turn: edits in its working folder, then its reply. `shell` it writes without a word, and with `hang` it never ends. */
interface Turn { reply: string; replace?: [string, string]; write?: Record<string, string>; shell?: Record<string, string>; hang?: boolean }

it('keeps the plan file true across real turns: built, changed, approved and undone', async () => {
  process.env.PIXO_CODEX_TRANSPORT = 'app-server';
  fixtureDir = await mkdtemp(path.join(os.tmpdir(), 'openpixo-plan-file-'));
  const receipts = path.join(fixtureDir, 'receipts.jsonl'), script = path.join(fixtureDir, 'turn.json');
  const runner = path.join(fixtureDir, 'fake-codex.cjs');
  await writeFile(runner, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('codex-cli 0.160.0'); process.exit(0); }
if (args.includes('--help')) { console.log('Usage: codex app-server --json --sandbox --add-dir --model'); process.exit(0); }
if (args[0] !== 'app-server') process.exit(0);
const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n');
let cwd = process.cwd();
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line);
  if (frame.method === 'initialize') send({ id: frame.id, result: { userAgent: 'codex/0.160.0' } });
  else if (frame.method === 'thread/start' || frame.method === 'thread/resume') {
    cwd = frame.params.cwd || cwd;
    send({ id: frame.id, result: { thread: { id: 'thread-1', historyMode: 'paginated' } } });
  }
  else if (frame.method === 'thread/archive') send({ id: frame.id, result: {} });
  else if (frame.method === 'turn/start') {
    const turn = JSON.parse(fs.readFileSync(${JSON.stringify(script)}, 'utf8'));
    fs.appendFileSync(${JSON.stringify(receipts)}, JSON.stringify({ prompt: frame.params.input[0].text }) + '\\n');
    send({ id: frame.id, result: { turn: { id: 'turn-1' } } });
    const changes = [];
    const write = (name, text) => {
      const file = path.join(cwd, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      changes.push({ path: file, kind: { type: 'update' }, diff: '' });
    };
    for (const [name, text] of Object.entries(turn.write || {})) write(name, text);
    for (const [name, text] of Object.entries(turn.shell || {})) fs.writeFileSync(path.join(cwd, name), text);
    if (turn.replace) {
      const before = fs.readFileSync(path.join(cwd, ${JSON.stringify(GAME_PLAN_FILE)}), 'utf8');
      if (!before.includes(turn.replace[0])) throw new Error('passage not found');
      write(${JSON.stringify(GAME_PLAN_FILE)}, before.replace(turn.replace[0], turn.replace[1]));
    }
    if (turn.hang) return;
    if (changes.length) send({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'fileChange', id: 'change-1', status: 'completed', changes } } });
    send({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'message-1', text: turn.reply } } });
    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed', items: [] } } });
  }
}).on('close', () => process.exit(0));
`, 'utf8');
  let executable = runner;
  if (process.platform === 'win32') {
    executable = path.join(fixtureDir, 'codex-plan.cmd');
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
  const projectId = `plan_${randomUUID()}`;
  const created = await (await post('/api/projects', { id: projectId, name: 'Tide', metadata: { kind: 'other' } })).json() as { conversationId: string };
  const project = `/api/projects/${projectId}`;
  const plan = async () => await (await fetch(`${url}${project}/game-plan`)).json() as GamePlanResponse;
  const view = async (): Promise<GamePlanView> => (await plan()).view!;
  const planFile = async () => (await fetch(`${url}${project}/files/${GAME_PLAN_FILE}`)).text();

  async function start(message: string, steps: Turn, sessionMode?: 'plan'): Promise<string> {
    await writeFile(script, JSON.stringify(steps));
    const now = Date.now(), userMessageId = randomUUID(), assistantMessageId = randomUUID();
    await post(`${project}/conversations/${created.conversationId}/messages/${userMessageId}`, { role: 'user', content: message, createdAt: now }, 'PUT');
    const response = await post('/api/runs', {
      projectId, conversationId: created.conversationId, agentId: 'codex', sessionMode, message, currentPrompt: message,
      assistantMessageId, clientRequestId: randomUUID(),
    });
    expect(response.status).toBe(202);
    return (await response.json() as { runId: string }).runId;
  }
  async function turn(message: string, steps: Turn, sessionMode?: 'plan'): Promise<{ prompt: string; runId: string }> {
    const runId = await start(message, steps, sessionMode);
    await expect.poll(async () => ((await (await fetch(`${url}/api/runs/${runId}`)).json()) as { status: string }).status, { timeout: 20_000 }).toBe('succeeded');
    return { ...JSON.parse((await readFile(receipts, 'utf8')).trim().split('\n').at(-1)!), runId };
  }

  await turn('A game about a lighthouse', { reply: PLAN });
  expect((await plan()).view).toBeUndefined();
  const { proposal } = await plan();
  expect((await post(`${project}/game-plan/approve`, { proposal })).status).toBe(200);
  expect(await planFile()).toContain('## Stage 1: Jump <!-- s1 -->');
  expect((await view()).stages.map(stage => [stage.number, stage.title, stage.state, stage.pictures])).toEqual([[1, 'Jump', 'todo', 4], [2, 'Tide', 'todo', 2], [3, 'Night', 'todo', null]]);

  // Called complete without a word on how it came out: the app does not count it.
  const first = await turn('The plan is approved. Start building it.', {
    write: { 'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.0.1f1\n', 'Assets/Jump.cs': 'class Jump {}\n', 'Packages/manifest.json': '{}' },
    reply: 'Stage 1 of 3: Jump\nThe rocks are in.\nStage complete.',
  });
  expect(first.prompt).toContain('Stage 1 of 3, "Jump", is next and not started');
  expect(first.prompt).toContain(`The plan is the file \`${GAME_PLAN_FILE}\``);
  expect((await view()).stages[0]).toMatchObject({ state: 'doing', missing: ['built-note'] });
  const second = await turn('Go on', {
    replace: ['One rock field, one tide.\nPictures: 4', 'One rock field, one tide.\nPictures: 4\n\nBuilt: two tides instead of one, because one was over too fast.'],
    write: { 'Assets/Jump.cs': 'class Jump { int tides = 2; }\n' },
    reply: 'Stage 1 of 3: Jump\nWritten down.\nStage complete.',
  });
  expect(second.prompt).toContain('does not say how it came out');
  expect((await view()).stages[0]).toMatchObject({ state: 'ready', built: 'two tides instead of one, because one was over too fast.' });
  expect(await planFile()).toContain('> OpenPixo: built, the user is trying it');

  // The user asks for more. The new stage waits for their yes, with their own words.
  const third = await turn('Please add a storm at the very end', {
    replace: ['The lamp goes out.', 'The lamp goes out.\n\n## New stage: Storm\n\nWind pushes every jump.'],
    reply: 'I added the storm to the plan. It waits for your yes.',
  });
  const waiting = await view();
  expect(waiting.stages.map(stage => [stage.number, stage.title])).toEqual([[1, 'Jump'], [2, 'Tide'], [3, 'Night'], [null, 'Storm']]);
  expect(waiting.changes).toMatchObject([{ kind: 'add', state: 'waiting', runId: third.runId, canTakeBack: true, request: { text: 'Please add a storm at the very end' } }]);
  expect(waiting.file.status).toBe('same');
  expect((await plan()).plan?.stageCount).toBe(3);

  const approved = await post(`${project}/game-plan/changes/${waiting.changes[0]!.id}`, { decision: 'approve', after: waiting.changes[0]!.after });
  expect(approved.status).toBe(200);
  expect((await view()).stages.at(-1)).toMatchObject({ number: 4, title: 'Storm', state: 'todo' });
  expect((await plan()).plan?.stageCount).toBe(4);
  expect(await planFile()).toContain('## Stage 4: Storm');

  // Building stage 2 is how the user goes on from stage 1.
  const fourth = await turn('Go on to the next stage', { write: { 'Assets/Tide.cs': 'class Tide {}\n' }, reply: 'Stage 2 of 4: Tide\nHalf way.' });
  expect(fourth.prompt).toContain('stage 4, "Storm" was added');
  expect((await view()).stages.map(stage => stage.state)).toEqual(['done', 'doing', 'todo', 'todo']);

  // Undo of that turn: the game and the plan go back together. The yes given before it stays.
  const checkpointOf = async (runId: string) => {
    const list = await (await fetch(`${url}${project}/checkpoints?runId=${runId}`)).json() as ListProjectCheckpointsResponse;
    return list.status === 'available' ? list.checkpoints.find(checkpoint => checkpoint.runId === runId && checkpoint.completedAt) : undefined;
  };
  const undo = async (runId: string) => {
    await expect.poll(async () => Boolean(await checkpointOf(runId)), { timeout: 20_000 }).toBe(true);
    const checkpoint = (await checkpointOf(runId))!;
    expect((await post(`${project}/checkpoints/${checkpoint.id}/restore`, { confirmed: true, scope: 'run' })).status).toBe(200);
    return checkpoint.runChanges?.map(change => change.path);
  };
  // The plan file is the app's to take back, so it is never one of the turn's files.
  expect(await undo(fourth.runId)).toEqual(['Assets/Tide.cs']);
  expect((await view()).stages.map(stage => stage.state)).toEqual(['ready', 'todo', 'todo', 'todo']);

  // Undo of the turn that asked for the storm: it stays in the list as not done.
  expect(await undo(third.runId)).toEqual([]);
  const undone = await view();
  expect(undone.stages.map(stage => stage.title)).toEqual(['Jump', 'Tide', 'Night']);
  expect(undone.changes).toMatchObject([{ kind: 'add', state: 'undone', request: { text: 'Please add a storm at the very end' } }]);
  expect(undone.file.status).toBe('same');
  expect((await plan()).plan?.stageCount).toBe(3);
  expect(await planFile()).not.toContain('## Stage 4');

  // What a command wrote is built too, although no tool reported it.
  await turn('Slippery rocks, please', { replace: ['One rock field, one tide.', 'One slippery rock field, one tide.'], shell: { 'Assets/Jump.cs': 'class Jump { bool slippery; }\n' }, reply: 'Stage 1 of 3: Jump\nThey slip.\nStage complete.' });
  expect((await view()).changes[0]).toMatchObject({ title: 'Jump', state: 'built', canTakeBack: false });

  // A game deleted while it is being built is gone, also when the end of its run is read after that.
  const folder = path.join(process.env.PIXO_DATA_DIR!, 'projects', projectId);
  await access(folder);
  await start('Go on', { replace: ['The water rises and falls.', 'The water rises.'], reply: '', hang: true });
  await expect.poll(async () => (await readFile(path.join(folder, GAME_PLAN_FILE), 'utf8')).includes('The water rises.\n'), { timeout: 20_000 }).toBe(true);
  // The desktop app signs what its user does while an agent works.
  const deleted = await fetch(`${url}${project}`, { method: 'DELETE', headers: { Origin: url, ...signedHeaders('project-delete', projectId) } });
  expect(deleted.status, await deleted.text()).toBe(200);
  await new Promise(resolve => setTimeout(resolve, 2_000));
  await expect(access(folder)).rejects.toThrow('ENOENT');
}, 120_000);
