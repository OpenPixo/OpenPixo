import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { GetProjectCheckpointResponse, ProjectCheckpoint, RestoreProjectCheckpointResponse, RewindConversationResponse } from '@openpixo/contracts';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateProject } from '../../src/db.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { createRunCheckpointHook } from '../../src/projects/checkpoint-run.js';
import { checkpointStore } from '../../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { registerProjectCheckpointRoutes, type PlanRestored } from '../../src/routes/project-checkpoints.js';
import { registerConversationRewindRoutes } from '../../src/routes/project/conversation-rewind.js';
import { openPlanGame, type PlanGame, type PlanTurn, type TurnEnd } from '../game/plan-game-fixture.js';

/*
 * The plan file is in the game's folder, but undo treats it as the app's own: the files go back by
 * checkpoint, the plan by its record, which keeps what the undone turn was asked for. Real folders,
 * a real database and real Git here; the agent's part is played by the test.
 */

// Every checkpoint step spawns several Git processes.
vi.setConfig({ testTimeout: 60_000 });

let game: PlanGame;
let server: Server;
let base = '';
const planRestored = vi.fn<PlanRestored>();
const planKept = (projectId: string) => game.keeper.keeps(projectId);

beforeEach(async () => {
  game = await openPlanGame({ realTime: true });
  const config = path.join(game.root, 'gitconfig');
  await writeFile(config, '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', game.root);
  planRestored.mockReset().mockImplementation((...args) => game.keeper.restored(...args));
  const app = express();
  app.use(express.json());
  const deps = {
    db: game.db, paths: { PROJECTS_DIR: game.projectsRoot, RUNTIME_DATA_DIR: game.root },
    http: { sendApiError, requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 } },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    isProjectBusy: () => game.active.size > 0, planRestored, planKept,
  };
  registerProjectCheckpointRoutes(app, deps as never);
  registerConversationRewindRoutes(app, deps as never);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects/${game.id}`;
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await game.close();
});

const checkpoints = () => new ProjectCheckpoints(game.folder(), undefined, checkpointStore(game.root, game.id), planKept(game.id));
const checkpointOf = async (runId: string) => (await checkpoints().list()).checkpoints.find(item => item.runId === runId)!;
const exists = (file: string) => access(path.join(game.folder(), file)).then(() => true, () => false);

/** `shell`: files it writes with a command, which reports nothing. */
type CheckpointedEnd = TurnEnd & { shell?: string[] };

/** A turn the way the daemon runs it: the snapshot first, then the agent, then the end of both. */
async function begin(message: string, conversation = 'chat') {
  const runId = `run-${randomUUID()}`;
  let turn!: PlanTurn, settle!: () => void, started!: () => void, changed!: Promise<readonly string[] | null>;
  const terminal = new Promise<void>(resolve => { settle = resolve; }), running = new Promise<void>(resolve => { started = resolve; });
  const hook = createRunCheckpointHook({
    projectDirectory: () => game.folder(), store: () => checkpointStore(game.root, game.id),
    runs: { wait: () => terminal, isTerminal: () => false }, reportedWrites: () => turn?.run.sideEffectLedger.writtenFilePaths ?? [],
    planKept, onRun: (_run, paths) => { changed = paths; },
  });
  const done = hook({ id: runId, projectId: game.id, conversationId: conversation, status: 'running' }, { body: { message }, requestAnalyticsContext: null }, async () => {
    turn = await game.begin(message, { conversation, runId });
    started();
  });
  await running;
  return { runId, messageId: turn.messageId, async end({ shell = [], ...end }: CheckpointedEnd) {
    await game.work(turn, end);
    for (const file of shell) await writeFile(path.join(game.folder(), file), `// ${runId}`);
    game.stop(turn, end);
    const ending = game.keeper.endRun(turn.run, changed);
    settle();
    await Promise.all([ending, done]);
  } };
}
async function turn(message: string, end: CheckpointedEnd) {
  const running = await begin(message);
  await running.end(end);
  return running;
}

const post = async <T>(route: string, body: unknown): Promise<T> => {
  const response = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  expect(response.status, JSON.stringify(answer)).toBe(200);
  return answer as T;
};
const undo = (checkpoint: ProjectCheckpoint, scope = 'run') => post<RestoreProjectCheckpointResponse>(`checkpoints/${checkpoint.id}/restore`, { confirmed: true, scope });
const buildFirst = () => turn('Start building', { plan: text => text.replace('Pictures: 4', 'Pictures: 4\n\nBuilt: as the plan says.'), wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
const addHarbour = { plan: (text: string) => text.replace('the sun comes up.', 'the sun comes up.\n\n## Stage 4: Harbour\n\nThe boats come home.'), wrote: ['src/harbour.ts'], reply: 'It waits for your yes.' };
const paths = (changes: readonly { path: string }[] | null | undefined) => changes?.map(change => change.path);

describe.each([
  ['a game without its own repository', false],
  ['a game that commits its plan file', true],
])('undo in %s', (_name, ownRepository) => {
  it('takes the plan back with the files, keeps what was asked for, and can be undone itself', async () => {
    if (ownRepository) {
      for (const args of [['init', '--quiet'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: game.folder(), windowsHide: true });
    }
    await buildFirst();
    const { runId } = await turn('Please add a harbour', addHarbour);
    const checkpoint = await checkpointOf(runId);
    expect(paths(checkpoint.runChanges)).toEqual(['src/harbour.ts']);
    expect(paths((await checkpoints().diff(checkpoint.id)).files)).toEqual(['src/harbour.ts']);
    const shown = await (await fetch(`${base}/checkpoints/${checkpoint.id}?scope=run`)).json() as GetProjectCheckpointResponse;
    expect(paths(shown.currentChanges)).toEqual(['src/harbour.ts']);

    const undone = await undo(checkpoint);
    expect(paths(undone.restoredFiles)).toEqual(['src/harbour.ts']);
    expect(planRestored).toHaveBeenCalledExactlyOnceWith('game', Date.parse(checkpoint.createdAt), []);
    expect(await exists('src/harbour.ts')).toBe(false);
    const view = await game.view();
    expect(view.stages.map(stage => [stage.title, stage.state])).toEqual([['Crossing', 'ready'], ['Storm', 'todo'], ['Dawn', 'todo']]);
    expect(view.changes).toMatchObject([{ title: 'Harbour', state: 'undone', request: { text: 'Please add a harbour' } }]);
    expect(view.file.status).toBe('same');
    expect(await game.readPlan()).not.toContain('## New stage: Harbour');

    await undo(undone.backupCheckpoint, 'project');
    expect(await exists('src/harbour.ts')).toBe(true);
    expect((await game.view()).changes).toMatchObject([{ title: 'Harbour', state: 'waiting' }]);
    expect(await game.readPlan()).toContain('## New stage: Harbour');
  });
});

describe('undo of one of two chats that worked at once', () => {
  it('keeps the plan change of the other, as it keeps its files', async () => {
    const wind = await begin('Make it windier'), harbour = await begin('Please add a harbour', 'second');
    await wind.end({ plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.'), wrote: ['src/wind.ts'] });
    await harbour.end(addHarbour);
    const checkpoint = await checkpointOf(wind.runId);
    expect(paths((await undo(checkpoint)).restoredFiles)).toEqual(['src/wind.ts']);
    expect(planRestored).toHaveBeenCalledExactlyOnceWith('game', Date.parse(checkpoint.createdAt), [harbour.runId]);
    const view = await game.view();
    expect(view.changes.map(change => [change.title, change.state])).toEqual([['Harbour', 'waiting'], ['Storm', 'undone']]);
    expect(await game.readPlan()).toContain('Wind pushes every jump.');
    expect(await game.readPlan()).toContain('## New stage: Harbour');
  });

  it('takes both back when the whole project goes back', async () => {
    const wind = await begin('Make it windier'), harbour = await begin('Please add a harbour', 'second');
    await wind.end({ plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.'), wrote: ['src/wind.ts'] });
    await harbour.end(addHarbour);
    const checkpoint = await checkpointOf(wind.runId);
    await undo(checkpoint, 'project');
    expect(planRestored).toHaveBeenCalledExactlyOnceWith('game', Date.parse(checkpoint.createdAt), []);
    expect((await game.view()).changes.map(change => change.state)).toEqual(['undone', 'undone']);
  });
});

describe('editing a sent message', () => {
  const rewind = (fromMessageId: string, restoreFiles = true) => post<RewindConversationResponse>('conversations/chat/rewind', { fromMessageId, restoreFiles });

  it('takes the plan back with the files, and the change keeps the words of the removed message', async () => {
    await buildFirst();
    const { runId, messageId } = await turn('Please add a harbour', addHarbour);
    const checkpoint = await checkpointOf(runId);
    const { files } = await rewind(messageId);
    expect(files.restored && paths(files.restoredFiles)).toEqual(['src/harbour.ts']);
    expect(planRestored).toHaveBeenCalledExactlyOnceWith('game', Date.parse(checkpoint.createdAt), []);
    const view = await game.view();
    expect(view.stages).toHaveLength(3);
    expect(view.changes).toMatchObject([{ state: 'undone', request: { text: 'Please add a harbour' } }]);
    // The file the app wrote back is not taken for an edit from outside.
    expect((await game.begin('Add a small harbour')).facts!.note).not.toContain('edited outside');
  });

  it('leaves the plan alone when the files stay', async () => {
    const { messageId } = await turn('Please add a harbour', addHarbour);
    expect((await rewind(messageId, false)).files).toEqual({ restored: false, reason: 'not_requested' });
    expect(planRestored).not.toHaveBeenCalled();
    expect((await game.view()).changes).toMatchObject([{ state: 'waiting', request: { text: 'Please add a harbour' } }]);
  });
});

describe('what a turn wrote with a command', () => {
  it('makes a ready stage wait for its play test again', async () => {
    await buildFirst();
    await turn('Two rock fields please', { shell: ['src/main.ts'], reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
  });

  it('is nobody\'s when another chat worked at the same time, and counts for a turn that could have written it', async () => {
    await buildFirst();
    const one = await begin('Two rock fields please'), other = await begin('What is a tide?', 'second');
    await one.end({ shell: ['src/main.ts'], reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
    await other.end({});
  });
});

/** The app keeps no plan here: a folder brought from another computer. */
const imported = () => {
  const { gamePlan: _planned, ...metadata } = game.project().metadata!;
  updateProject(game.db, game.id, { metadata });
};

describe('a plan file the app keeps no record for', () => {
  it.each([['rewrote', 'Rewritten by the AI.'], ['deleted', null]])('goes back like any other file when a turn %s it', async (_name, text) => {
    const before = await game.readPlan();
    imported();
    const { runId } = await turn('Change it', { wrote: ['src/main.ts'] });
    await undo(await checkpointOf(runId));
    const running = await begin('Now the plan too');
    if (text) await writeFile(game.planFile(), text); else await rm(game.planFile());
    await running.end({ wrote: ['src/main.ts'] });
    const checkpoint = await checkpointOf(running.runId);
    expect(paths(checkpoint.runChanges)).toEqual(['openpixo-plan.md', 'src/main.ts']);
    expect(paths((await checkpoints().diff(checkpoint.id)).files)).toEqual(['openpixo-plan.md', 'src/main.ts']);
    expect(paths((await undo(checkpoint)).restoredFiles)).toEqual(['openpixo-plan.md', 'src/main.ts']);
    expect(await game.readPlan()).toBe(before);
  });

  it('is neither shown nor touched by a checkpoint that was made while the app kept its plan', async () => {
    const { runId } = await turn('Change it', { wrote: ['src/main.ts'] });
    // The project is removed and its folder, a repository of its own, is imported again.
    imported();
    await game.editPlan(text => `${text}\nMy own words.`);
    const old = path.join(game.folder(), 'openpixo-plan.old.md');
    await writeFile(old, 'Older still.');
    const mine = await game.readPlan(), checkpoint = await checkpointOf(runId);
    expect(checkpoint).not.toHaveProperty('planLeftOut');
    for (const scope of ['run', 'project']) {
      const shown = await (await fetch(`${base}/checkpoints/${checkpoint.id}?scope=${scope}`)).json() as GetProjectCheckpointResponse;
      expect(paths(shown.currentChanges)).toEqual(['src/main.ts']);
    }
    const undone = await undo(checkpoint);
    expect(paths(undone.restoredFiles)).toEqual(['src/main.ts']);
    expect([await game.readPlan(), await readFile(old, 'utf8')]).toEqual([mine, 'Older still.']);
    // This one has the file, and is asked for it.
    await writeFile(game.planFile(), 'Rewritten.');
    expect(paths((await undo(undone.backupCheckpoint, 'project')).restoredFiles)).toEqual(['openpixo-plan.md', 'src/main.ts']);
    expect(await game.readPlan()).toBe(mine);
  });

  it('stays the app\'s to take back when an older checkpoint has it or lacks it', async () => {
    const gamePlan = game.project().metadata!.gamePlan!;
    imported();
    const older = (await checkpoints().snapshot({ summary: 'From before' }))!;
    await rm(game.planFile());
    const without = (await checkpoints().snapshot({ summary: 'Also from before' }))!;
    game.patchMetadata({ gamePlan });
    await game.turn('No wind', { plan: text => text.replace('Wind pushes every jump.', 'No wind at all.'), wrote: ['src/main.ts'] });
    await writeFile(path.join(game.folder(), 'openpixo-plan.old.md'), 'The plan the app moved aside.');
    for (const checkpoint of [without, older]) {
      await mkdir(path.join(game.folder(), 'src'), { recursive: true });
      await writeFile(path.join(game.folder(), 'src/main.ts'), 'again');
      expect(paths((await checkpoints().restore(checkpoint.id)).restoredFiles)).toEqual(['src/main.ts']);
      expect(await game.readPlan()).toContain('No wind at all.');
      expect(await exists('openpixo-plan.old.md')).toBe(true);
    }
  });
});

it('still undoes the files when the plan cannot follow', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  planRestored.mockRejectedValue(new Error('database is locked'));
  const first = await turn('Please add a harbour', addHarbour);
  await undo(await checkpointOf(first.runId));
  expect(await exists('src/harbour.ts')).toBe(false);
  await mkdir(path.join(game.folder(), 'src'), { recursive: true });
  const second = await turn('Try again', { wrote: ['src/again.ts'] });
  expect((await post<RewindConversationResponse>('conversations/chat/rewind', { fromMessageId: second.messageId, restoreFiles: true })).files.restored).toBe(true);
  expect(await exists('src/again.ts')).toBe(false);
  expect(warn).toHaveBeenCalledTimes(2);
});
