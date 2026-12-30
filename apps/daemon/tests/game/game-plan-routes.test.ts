import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { ApiErrorResponse, ApproveGamePlanResponse, EditGamePlanResponse, GamePlanResponse, GamePlanViewResponse, GetProjectCheckpointResponse, RestoreProjectCheckpointResponse, StartNextStageConversationResponse } from '@openpixo/contracts';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertProject, upsertMessage } from '../../src/db.js';
import { godotNeedsImport } from '../../src/game/godot-import.js';
import * as templates from '../../src/game/templates.js';
import * as verification from '../../src/game/verify-store.js';
import { sendApiError } from '../../src/http/api-errors.js';
import type { UserConfirmation } from '../../src/http/confirm-native-action.js';
import { checkpointStore } from '../../src/projects/checkpoint-store.js';
import { markCheckpointRunActive, ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { clearRunFileWrites, daemonFileWritesForRun } from '../../src/projects/run-file-writes.js';
import { registerGamePlanRoutes } from '../../src/routes/game-plan.js';
import { registerProjectCheckpointRoutes } from '../../src/routes/project-checkpoints.js';
import { registerConversationRewindRoutes } from '../../src/routes/project/conversation-rewind.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { signedHeaders } from '../http/signed-request.js';
import { openPlanGame, recordReplay, type PlanGame, type PlanGameOptions } from './plan-game-fixture.js';
import { proposalContent } from './proposal-fixture.js';

const repository = path.resolve(import.meta.dirname, '../../../..');

let game: PlanGame;
let server: Server | undefined;
let base = '';
/** A run in some other game, which leaves this one idle. */
let runElsewhere = false;
const confirmed = vi.fn<UserConfirmation>();

/** The plan routes with a real keeper, over a game in a real folder and database. */
async function open(options?: PlanGameOptions): Promise<void> {
  game = await openPlanGame(options);
  game.conversation('chat');
  runElsewhere = false;
  confirmed.mockReset().mockResolvedValue(true);
  const app = express();
  app.use(express.json());
  const shared = {
    db: game.db,
    http: {
      sendApiError, requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
      isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, anyAgentRunActive: () => runElsewhere || game.active.size > 0, confirmUserAction: confirmed,
    } as never,
    paths: { PROJECTS_DIR: game.projectsRoot, RUNTIME_DATA_DIR: game.root, ARTIFACTS_DIR: game.artifactsRoot } as never,
    authorizeProjectRequest: (async () => true) as never,
    authorizeProjectToolRequest: (async () => true) as never,
    isProjectBusy: (projectId: string) => projectId === game.id && game.active.size > 0,
  };
  registerGamePlanRoutes(app, {
    ...shared, templatesRoot: path.join(repository, 'game-templates'), sdkRoot: path.join(repository, 'game-sdk'), planKeeper: game.keeper,
  });
  const plan = { planRestored: game.keeper.restored.bind(game.keeper), planKept: game.keeper.keeps.bind(game.keeper) };
  registerProjectCheckpointRoutes(app, { ...shared, ...plan });
  registerConversationRewindRoutes(app, { ...shared, ...plan });
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server!.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  clearRunFileWrites();
  await new Promise(resolve => server ? server.close(resolve) : resolve(null));
  server = undefined;
  await game?.close();
});

const post = (route: string, body: unknown = {}, headers: Record<string, string> = {}, projectId = game.id) =>
  fetch(`${base}/${projectId}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const read = async (from?: string) => await (await fetch(`${base}/${game.id}/game-plan${from ? `?fromConversationId=${from}` : ''}`)).json() as GamePlanResponse;
/** The user's answer to the edit the page shows now. */
const resolveFile = async (resolution: 'accept' | 'restore') => post('game-plan/file', { resolution, hash: (await read()).view!.file.hash });
const goOn = (from = 'chat', locale?: string) => post('game-plan/next-stage-conversation', { fromConversationId: from, ...(locale ? { locale } : {}) });
const refusal = async (response: Response) => ({ status: response.status, ...(await response.json() as ApiErrorResponse).error });
const agent = (projectId = game.id, runId = 'run-of-an-agent') => ({ Authorization: `Bearer ${toolTokenRegistry.mint({ runId, projectId }).token}` });
const built = (id: string, note = 'as the plan says.') => (plan: string) => plan.replace(new RegExp(`(<!-- ${id} -->\\n\\n> OpenPixo:[^\\n]*\\n)`, 'u'), `$1\nBuilt: ${note}\n`);
/** The stage it adds, as the plan shows it. */
const HARBOUR = { title: 'Harbour', text: 'The boats come home.' };
const addHarbour = () => game.turn('Please add a harbour', { plan: text => text.replace('the sun comes up.', 'the sun comes up.\n\n## Stage 4: Harbour\n\nThe boats come home.') });

describe('approving the plan', () => {
  const planning = { approve: false, metadata: { gamePlan: { status: 'planning', startedAt: 1 } } } satisfies PlanGameOptions;
  const say = (conversation: string, id: string, content: string, over: Record<string, unknown> = {}) =>
    upsertMessage(game.db, game.conversation(conversation), { id, role: 'assistant', runStatus: 'succeeded', content, createdAt: game.tick(), ...over });
  const approve = (messageId: string, content = proposalContent) => post('game-plan/approve', { proposal: { messageId, content } });

  it('goes by the chat the plan is in, whatever was said later in another one', async () => {
    await open(planning);
    say('chat', 'plan', proposalContent);
    say('other', 'question', 'A tide is the sea going up and down.');
    // The command line and the page see the same plan.
    expect((await read()).proposal?.messageId).toBe('plan');
    expect((await approve('plan')).status).toBe(200);
    expect((await read()).plan?.status).toBe('approved');
  });

  it('refuses a plan with a newer reply in its own chat, with a code of its own', async () => {
    await open(planning);
    say('chat', 'plan', proposalContent);
    say('chat', 'answer', 'Stage 2 adds the storm.');
    say('other', 'later', 'Hello.');
    expect((await read()).proposal).toBeUndefined();
    expect(await refusal(await approve('plan'))).toMatchObject({ status: 409, code: 'GAME_PLAN_PROPOSAL_OUTDATED' });
    expect(await refusal(await approve('answer', 'Stage 2 adds the storm.'))).toMatchObject({ status: 409, code: 'GAME_PLAN_PROPOSAL_OUTDATED' });
  });

  it('takes the newest of two chats that both hold a plan, and says what one is missing when none is complete', async () => {
    await open(planning);
    say('chat', 'first', proposalContent);
    say('other', 'second', proposalContent);
    expect((await read()).proposal?.messageId).toBe('second');
    say('other', 'broken', proposalContent.replace('Stage 2', 'Stage 5'));
    expect((await read()).proposal?.messageId).toBe('first');
    say('chat', 'question', 'Which one do you mean?');
    const { proposal, proposalProblems } = await read();
    expect(proposal).toBeUndefined();
    expect(proposalProblems).toEqual([{ code: 'stage-numbers' }]);
  });

  it('knows nothing of a plan in another game', async () => {
    await open(planning);
    insertProject(game.db, { id: 'elsewhere', name: 'Elsewhere', createdAt: 1, updatedAt: 1, metadata: { kind: 'other', gamePlan: { status: 'planning', startedAt: 1 } } });
    game.conversation('theirs', 'elsewhere');
    say('theirs', 'plan', proposalContent);
    expect(await refusal(await approve('plan'))).toMatchObject({ status: 409, code: 'GAME_PLAN_PROPOSAL_OUTDATED' });
  });
});

describe('the plan with its record', () => {
  it('gives the page the stages, the changes and where the file stands', async () => {
    await open();
    await addHarbour();
    const { plan, view, stageReview } = await read('chat');
    expect(plan).toMatchObject({ status: 'approved', stageCount: 3 });
    expect(view).toMatchObject({ currentStageId: 's1', file: { status: 'same' }, changes: [{ kind: 'add', state: 'waiting', request: { text: 'Please add a harbour' } }] });
    expect(stageReview).toBeUndefined();
  });
});

describe('going on to the next stage', () => {
  const versions = () => game.db.prepare('SELECT COUNT(*) FROM game_plan_versions').pluck().get();

  it('asks for the note first, then for the play test, and then opens the next stage', async () => {
    await open();
    expect(await (await goOn()).json()).toMatchObject({ stage: 1, total: 3, firstMessage: 'Continuing in this new conversation: The plan is approved. Build stage 1 of 3 of the approved plan.' });

    const first = await game.turn('Start building', { wrote: ['src/main.ts'], reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await read('chat')).stageReview).toEqual({ messageId: first.run.assistantMessageId, status: 'needs-record' });
    expect(await refusal(await goOn())).toMatchObject({ status: 409, message: expect.stringContaining('openpixo-plan.md how this stage came out') });

    const second = await game.turn('Write it down', { plan: built('s1'), reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await read('chat')).stageReview).toEqual({ messageId: second.run.assistantMessageId, status: 'needs-replay' });
    expect(await refusal(await goOn())).toMatchObject({ status: 409, message: expect.stringContaining('passing input replay') });

    const third = await game.turn('Play it', { played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await read('chat')).stageReview).toEqual({ messageId: third.run.assistantMessageId, status: 'ready' });
    // It only opens a conversation. Asked again it opens another, and the stage is still the user's to try.
    const before = { view: (await read()).view, file: await game.readPlan(), versions: versions() };
    for (let i = 0; i < 2; i += 1) {
      const next = await (await goOn()).json() as StartNextStageConversationResponse;
      expect(next).toMatchObject({ stage: 2, total: 3, conversation: { projectId: 'game', title: 'Stage 2 of 3' } });
      expect(next.conversation.id).not.toBe('chat');
    }
    expect({ view: (await read()).view, file: await game.readPlan(), versions: versions() }).toEqual(before);
    expect(before.view?.stages.map(stage => stage.state)).toEqual(['ready', 'todo', 'todo']);
  });

  it('opens a chat for a fresh look at a stage with pictures once, when it was just built', async () => {
    const look = () => post('game-plan/next-stage-conversation', { fromConversationId: 'chat', look: true });
    const due = async () => (await read()).view!.stages.map(stage => stage.look ?? null);
    await open();
    await game.turn('Use my picture', { plan: plan => plan.replace(/(<!-- s1 -->\n\n> OpenPixo:[^\n]*\n)/u, '$1\nScreen target: Pier = concept/pier.png\n'), wrote: ['concept/pier.png'], reply: 'It is in the plan.' });
    expect(await refusal(await look())).toMatchObject({ status: 409 });
    await game.turn('Start building', { plan: built('s1', 'as the plan says.\nStill missing: Pier = the lamps'), wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect(await due()).toEqual(['due', null, null]);

    const opened = await (await look()).json() as StartNextStageConversationResponse;
    expect(opened).toMatchObject({ stage: 1, total: 3, conversation: { projectId: 'game', title: 'Stage 1: beside its pictures' }, firstMessage: expect.stringContaining('What did the game lose') });
    expect(await due()).toEqual([null, null, null]);
    expect(await refusal(await look())).toMatchObject({ status: 409 });

    // Its turn leaves the stage ready, and the way to the next one open.
    await game.turn(opened.firstMessage, { wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nThe lamps burn.\nStage complete.' });
    expect(await due()).toEqual([null, null, null]);
    expect(await (await goOn()).json()).toMatchObject({ stage: 2 });
  });

  it('has no fresh look for a stage without pictures, or one that is only changed later', async () => {
    await open();
    await game.turn('Start building', { plan: built('s1'), wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect((await read()).view!.stages[0]).not.toHaveProperty('look');
    expect(await refusal(await post('game-plan/next-stage-conversation', { fromConversationId: 'chat', look: true }))).toMatchObject({ status: 409 });
  });

  it('counts only the turns of the app, not a claim in the chat', async () => {
    await open();
    upsertMessage(game.db, game.conversation('chat'), { id: 'claim', role: 'assistant', runId: 'no-such-run', runStatus: 'succeeded', content: 'Stage 2 of 3: Storm\nStage complete.', createdAt: game.tick() });
    expect((await read('chat')).stageReview).toBeUndefined();
    expect(await (await goOn()).json()).toMatchObject({ stage: 1 });
  });

  it('goes by the plan, whatever was said last in the chat the user came from', async () => {
    await open();
    await game.turn('Start building', { plan: built('s1'), wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    await game.turn('What is a tide?', { reply: 'The sea going up and down.' });
    expect((await read('chat')).stageReview).toBeUndefined();
    expect(await (await goOn('chat', 'zh-CN')).json()).toMatchObject({ stage: 2 });
  });

  it('says when the last stage is built', async () => {
    await open();
    for (const [i, title] of ['Crossing', 'Storm', 'Dawn'].entries()) {
      await game.turn('Go on', { plan: built(`s${i + 1}`), wrote: [`src/stage-${i + 1}.ts`], played: true, reply: `Stage ${i + 1} of 3: ${title}\nStage complete.` });
    }
    expect((await read('chat')).stageReview?.status).toBe('ready');
    expect(await refusal(await goOn())).toMatchObject({ status: 409, code: 'LAST_STAGE_DONE' });
  });

  it('opens a stage the user added after the last one', async () => {
    await open();
    for (const id of ['s1', 's2', 's3']) await post(`game-plan/stages/${id}`, { finished: true });
    await addHarbour();
    expect(await refusal(await goOn())).toMatchObject({ code: 'LAST_STAGE_DONE' });
    const [change] = (await read()).view!.changes;
    await post(`game-plan/changes/${change!.id}`, { decision: 'approve', after: change!.after });
    expect(await (await goOn()).json()).toMatchObject({ stage: 4, total: 4 });
  });

  // A plan without numbered stages has no record, so the chat's last label and its run decide.
  it('without numbered stages still needs a finished label with its own passing replay', async () => {
    await open({ plan: 'A small sandbox about tides.' });
    expect((await read('chat')).view).toBeUndefined();
    await game.turn('Go on', { reply: '**阶段 2 / 共 4：敌人与升级**\n\n做好了。' });
    await game.turn('把灯光改亮一点', { reply: '灯光改亮了，试试看。' });
    // Neither a heading from an earlier turn nor a completion claim with no replay can advance.
    expect((await goOn()).status).toBe(409);
    const claim = await game.turn('Go on', { reply: 'Hello!\nStage 2 of 4: Fight\nStage complete.' });
    expect(await refusal(await goOn())).toMatchObject({ status: 409, message: expect.stringContaining('passing input replay') });
    await recordReplay(game.artifactsRoot, game.id, 'another-run');
    expect((await read('chat')).stageReview).toEqual({ messageId: claim.run.assistantMessageId, status: 'needs-replay' });
    await recordReplay(game.artifactsRoot, game.id, claim.run.id);
    expect((await read('chat')).stageReview).toEqual({ messageId: claim.run.assistantMessageId, status: 'ready' });
    expect(await (await goOn('chat', 'zh-CN')).json()).toMatchObject({ stage: 3, total: 4, conversation: { title: 'Stage 3 of 4' } });
    await game.turn('Go on', { played: true, reply: 'Stage 4 of 4: the boss\n\nStage complete.' });
    expect(await refusal(await goOn())).toMatchObject({ status: 409, code: 'LAST_STAGE_DONE' });
  });
});

describe('the starter of the approved plan', () => {
  const scaffold = (templateId: string) => post('game/scaffold', { templateId });
  const put = async (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(game.folder(), file)), { recursive: true });
      await writeFile(path.join(game.folder(), file), text);
    }
  };
  const text = (file: string) => readFile(path.join(game.folder(), file), 'utf8');
  /** What a build turn that only made style samples leaves in the folder (G4). */
  const notes = { 'AGENTS.md': 'my notes', 'art/style-bible.md': 'soft light', 'concept/style-1.png': 'png' };

  it('is copied beside the notes and samples an earlier turn wrote', async () => {
    await open({ engine: null });
    await put(notes);
    const response = await scaffold('phaser3-vite');
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await text('package.json')).toContain('phaser');
    for (const [file, content] of Object.entries(notes)) expect(await text(file)).toBe(content);
  });

  it('takes the place of the starter the project was made with while nobody has worked on that one (PR2)', async () => {
    const target = 'concept/style-1.png';
    await open({ engine: null, metadata: { gamePlan: { status: 'approved', startedAt: 1, approvedAt: 1, approvedPlan: 'Stage 1: Drive', visualTarget: target } } });
    // The app drafts the first screen into the Phaser starter, which is not anyone's work either.
    expect((await scaffold('phaser3-vite')).status).toBe(200);
    expect(await text('src/visuals.json')).toContain(target);
    await put({ [target]: 'png', 'references/kart.png': 'png', 'node_modules/phaser/index.js': 'x', 'package-lock.json': '{}' });
    const { gamePlan } = game.project().metadata!;
    const first = [{ at: 0 }, { at: expect.any(Number), templateId: 'phaser3-vite', planned: '' }];
    expect(gamePlan).toMatchObject({ approvedPlan: 'Stage 1: Drive', starters: first });

    const response = await scaffold('threejs-vite');
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ templateId: 'threejs-vite', engine: 'threejs' });
    expect(game.project().metadata).toMatchObject({ templateId: 'threejs-vite', engineProfile: { engine: 'threejs' } });
    // The plan's line can still name the old starter, so the plan remembers which one it got.
    expect(game.project().metadata!.gamePlan).toEqual({ ...gamePlan, starters: [...gamePlan!.starters!, { at: expect.any(Number), templateId: 'threejs-vite', planned: '', files: expect.arrayContaining(['package.json', 'VISUALS.md']) }] });
    expect((await scaffold('threejs-vite')).status).toBe(200);
    const starter = path.join(repository, 'game-templates/threejs-vite/files');
    for (const file of ['package.json', 'index.html', 'AGENTS.md', 'README.md']) expect(await text(file)).toBe(await readFile(path.join(starter, file), 'utf8'));
    expect((await readdir(path.join(game.folder(), 'src'))).sort()).toEqual((await readdir(path.join(starter, 'src'))).sort());
    expect(await readdir(game.folder())).not.toContain('VISUALS.md');
    expect(await text(target)).toBe('png');
    expect(await text('references/kart.png')).toBe('png');
    expect(await game.readPlan()).toContain('Stage 1');
  });

  const checkpoints = () => new ProjectCheckpoints(game.folder(), undefined, checkpointStore(game.root, game.id), true);
  /** A run that copies in a starter; answers with its undo point. */
  const begun = async (runId: string, conversationId = 'chat') => (await checkpoints().snapshot({ runId, conversationId, summary: 'Work' }))!.id;
  const swap = async (runId: string, templateId: string) => {
    const before = await begun(runId);
    const response = await scaffold(templateId);
    expect(response.status, await response.clone().text()).toBe(200);
    await checkpoints().finish(before);
    return before;
  };
  const undo = async (id: string, scope?: 'run') => {
    const response = await post(`checkpoints/${id}/restore`, { confirmed: true, ...(scope ? { scope } : {}) });
    expect(response.status, await response.clone().text()).toBe(200);
    return await response.json() as RestoreProjectCheckpointResponse;
  };

  // The project kept the new starter's name after the undo, and a second swap was refused over files nobody made.
  it.each([['phaser3-vite', 'threejs-vite'], ['godot4-2d', 'godot4-3d']])('goes back with an undo from %s and %s can be swapped in again', async (first, planned) => {
    await open({ engine: null });
    await scaffold(first);
    const { metadata } = game.project();
    const before = (await checkpoints().snapshot({ runId: 'swap', conversationId: 'chat', summary: 'Swap the starter' }))!;
    expect((await scaffold(planned)).status).toBe(200);
    // The agent went on with it and wrote a file anew, with the line endings of agents.
    await put({ 'README.md': (await text('README.md')).replaceAll('\r\n', '\n') });
    await checkpoints().finish(before.id);

    const { backupCheckpoint } = await undo(before.id);
    const back = { ...metadata, gamePlan: { ...metadata!.gamePlan, starters: expect.any(Array) }, engineProfile: { ...metadata!.engineProfile, detectedAt: expect.any(Number) } };
    expect(game.project().metadata).toEqual(back);
    // Undoing the undo brings the new starter back, and once more the old one.
    await undo(backupCheckpoint!.id);
    expect(await text('README.md')).toBe(await readFile(path.join(repository, `game-templates/${planned}/files/README.md`), 'utf8').then(readme => readme.replaceAll('\r\n', '\n')));
    expect(game.project().metadata).toMatchObject({ templateId: planned, engineProfile: { engine: planned === 'threejs-vite' ? 'threejs' : 'godot' } });
    await undo(before.id);
    expect(game.project().metadata).toEqual(back);

    const again = await scaffold(planned);
    expect(again.status, await again.clone().text()).toBe(200);
    expect(game.project().metadata).toMatchObject({ templateId: planned, gamePlan: { status: 'approved' } });
  });

  it('goes back over two swaps, in one undo or in two', async () => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    const one = await swap('one', 'threejs-vite'), two = await swap('two', 'godot4-2d');
    const { backupCheckpoint } = await undo(one);
    expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite', engineProfile: { engine: 'phaser' } });
    await undo(backupCheckpoint!.id);
    expect(game.project().metadata).toMatchObject({ templateId: 'godot4-2d', engineProfile: { engine: 'godot' } });
    await undo(two);
    expect(game.project().metadata).toMatchObject({ templateId: 'threejs-vite', engineProfile: { engine: 'threejs' } });
    await undo(one);
    expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite', engineProfile: { engine: 'phaser' } });
    expect((await scaffold('godot4-2d')).status).toBe(200);
  });

  it('keeps the starter the project was made with when an undo takes back a second copy of it', async () => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    // As the starter gallery makes a project: nothing was copied in for the plan yet.
    const { starters: _none, ...gamePlan } = game.project().metadata!.gamePlan!;
    game.patchMetadata({ gamePlan });
    await undo(await swap('again', 'phaser3-vite'));
    expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite', engineProfile: { engine: 'phaser' } });
    expect((await scaffold('threejs-vite')).status).toBe(200);
  });

  it.each<[string, Record<string, string>]>([['wrote nothing', {}], ['wrote a note', { 'notes.md': 'theirs' }]])('goes back also when another chat that %s ran beside the swap', async (_name, files) => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    const other = await begun('beside', 'other'), before = await begun('swap');
    await put(files);
    await checkpoints().finish(other, { reportedWrites: Object.keys(files) });
    await scaffold('threejs-vite');
    expect((await checkpoints().finish(before)).overlap?.runs).toHaveLength(1);
    expect((await undo(before, 'run')).keptFiles?.map(file => file.path)).toEqual(Object.keys(files));
    expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite', engineProfile: { engine: 'phaser' } });
    expect((await scaffold('threejs-vite')).status).toBe(200);
  });

  it('goes back whole when no chat copied the new starter in, whoever its files count as', async () => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    const other = await begun('beside', 'other'), before = await begun('talk');
    await scaffold('godot4-3d');
    await checkpoints().finish(other, { reportedWrites: ['project.godot'] });
    await checkpoints().finish(before);
    expect((await undo(before, 'run')).keptFiles).toEqual([]);
    expect(await text('project.godot')).toBe(await readFile(path.join(repository, 'game-templates/godot4-2d/files/project.godot'), 'utf8'));
    expect(game.project().metadata).toMatchObject({ templateId: 'godot4-2d' });
  });

  describe('with two chats at work', () => {
    const scaffoldIn = (runId: string, templateId: string) => post('game/scaffold', { templateId }, agent(game.id, runId));
    /** A turn at work beside others, with the undo point and the reports of a real one. */
    const atWork = async (runId: string, conversationId: string) => {
      const wrote: string[] = [], reportedWrites = () => [...wrote, ...daemonFileWritesForRun(runId)];
      const release = await markCheckpointRunActive(game.folder(), { runId, reportedWrites });
      const id = await begun(runId, conversationId);
      return {
        id,
        write: async (files: Record<string, string>) => { await put(files); wrote.push(...Object.keys(files)); },
        end: async () => { await checkpoints().finish(id, { reportedWrites: reportedWrites() }); release(); },
      };
    };
    /** One chat swaps the starter. The other, begun before or after that, writes a note. Answers with their undo points. */
    const twoChats = async (first: string, next: string, noteBegins: string) => {
      await open({ engine: null });
      await scaffold(first);
      const early = noteBegins === 'before' ? await atWork('note', 'other') : undefined;
      const swap = await atWork('swap', 'chat');
      expect((await scaffoldIn('swap', next)).status).toBe(200);
      const note = early ?? await atWork('note', 'other');
      await note.write({ 'notes.md': 'theirs' });
      await swap.end();
      await note.end();
      return { swap: swap.id, note: note.id };
    };
    /** The folder holds this starter and nothing of another one, and the project says so. */
    const expectStarter = async (templateId: string | undefined, beside: string[] = []) => {
      const files = async (dir: string) => {
        const entries = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
        return new Map(await Promise.all(entries.map(async file => [path.relative(dir, file).replaceAll('\\', '/'), (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')] as const)));
      };
      const held = await files(game.folder()), starter = templateId ? await files(path.join(repository, `game-templates/${templateId}/files`)) : new Map<string, string>();
      expect([...held.keys()].sort()).toEqual([...starter.keys(), path.basename(game.planFile()), ...beside].sort());
      expect([...starter].filter(([file, content]) => held.get(file) !== content).map(([file]) => file)).toEqual([]);
      expect(game.project().metadata!.templateId).toBe(templateId);
    };

    // Two starters of one engine: the engine cannot tell which of them the files are of.
    it.each([
      ['phaser3-vite', 'phaser3-story', 'before'], ['phaser3-vite', 'phaser3-story', 'after'], ['godot4-2d', 'godot4-3d', 'before'],
    ])('takes %s back when the one that swapped in %s is undone, the other begun %s that', async (first, next, noteBegins) => {
      const { swap } = await twoChats(first, next, noteBegins);
      const { keptFiles, backupCheckpoint } = await undo(swap, 'run');
      expect(keptFiles?.map(file => file.path)).toEqual(['notes.md']);
      await expectStarter(first, ['notes.md']);
      // Undoing the undo, and undoing the swap once more.
      await undo(backupCheckpoint!.id);
      await expectStarter(next, ['notes.md']);
      await undo(swap, 'run');
      await expectStarter(first, ['notes.md']);
    });

    it('stays taken back when the chat that began after the swap is undone too', async () => {
      const { swap, note } = await twoChats('phaser3-vite', 'phaser3-story', 'after');
      await undo(swap, 'run');
      await undo(note, 'run');
      await expectStarter('phaser3-vite');
      expect((await scaffold('phaser3-story')).status).toBe(200);
      await expectStarter('phaser3-story');
    });

    it.each([
      ['phaser3-vite', 'phaser3-story', 'before'], ['godot4-2d', 'godot4-3d', 'before'], ['phaser3-vite', 'threejs-vite', 'after'],
    ])('keeps what replaced %s when the chat beside the one that swapped in %s is undone, begun %s that', async (first, next, noteBegins) => {
      const { note } = await twoChats(first, next, noteBegins);
      await undo(note, 'run');
      await expectStarter(next);
    });

    it('goes back with the whole project to the moment the undone chat began', async () => {
      const { note } = await twoChats('phaser3-vite', 'phaser3-story', 'before');
      const { backupCheckpoint } = await undo(note);
      await expectStarter('phaser3-vite');
      await undo(backupCheckpoint!.id);
      await expectStarter('phaser3-story', ['notes.md']);
    });

    it('goes back with a conversation, or stays when the other one is taken back', async () => {
      const rewind = async (conversation: string, runId: string) => {
        upsertMessage(game.db, game.conversation(conversation), { id: `asked-${runId}`, role: 'user', content: 'Go on', createdAt: game.tick() });
        upsertMessage(game.db, conversation, { id: `answered-${runId}`, role: 'assistant', content: 'Done', runId, runStatus: 'succeeded', createdAt: game.tick() });
        const response = await post(`conversations/${conversation}/rewind`, { fromMessageId: `asked-${runId}`, restoreFiles: true });
        expect(await response.json()).toMatchObject({ files: { restored: true } });
      };
      await twoChats('phaser3-vite', 'phaser3-story', 'before');
      await rewind('other', 'note');
      await expectStarter('phaser3-story');
      await rewind('chat', 'swap');
      await expectStarter('phaser3-vite');
    });

    // Both read the same plan, so both can ask for its starter.
    it.each([
      ['phaser3-vite', 'first', 'phaser3-vite'], ['no starter', 'first', undefined], ['no starter', 'second', 'phaser3-story'],
    ])('goes by the first of two that copy the same starter over %s: the %s one undone leaves %s', async (made, undone, left) => {
      await open({ engine: null });
      if (made !== 'no starter') await scaffold(made);
      const first = await atWork('first', 'chat'), second = await atWork('second', 'other');
      for (const runId of ['first', 'second']) expect((await scaffoldIn(runId, 'phaser3-story')).status).toBe(200);
      await first.write({ 'first.md': '1' });
      await second.write({ 'second.md': '2' });
      await first.end();
      await second.end();
      await undo(undone === 'first' ? first.id : second.id, 'run');
      await expectStarter(left, [undone === 'first' ? 'second.md' : 'first.md']);
    });

    // Half a starter is no game: its files stay or go back together.
    it.each(['godot4-2d', 'no starter'])('keeps the whole starter that replaced %s when the undone chat had edited files of it', async made => {
      await open({ engine: null });
      if (made !== 'no starter') await scaffold(made);
      const note = await atWork('note', 'other'), swap = await atWork('swap', 'chat');
      expect((await scaffoldIn('swap', 'phaser3-vite')).status).toBe(200);
      const edited = { 'package.json': `${await text('package.json')}\n`, 'src/main.ts': '// theirs\n' };
      await note.write({ ...edited, 'notes.md': 'theirs' });
      await swap.end();
      await note.end();
      expect((await undo(note.id, 'run')).keptFiles?.map(file => file.path)).toEqual(expect.arrayContaining(Object.keys(edited)));
      for (const [file, content] of Object.entries(edited)) expect(await text(file)).toBe(content);
      await put(Object.fromEntries(await Promise.all(Object.keys(edited).map(async file => [file, await readFile(path.join(repository, 'game-templates/phaser3-vite/files', file), 'utf8')] as const))));
      await expectStarter('phaser3-vite');
    });

    it('takes the whole first starter back when another one came in a later turn', async () => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      const note = await atWork('note', 'other'), swap = await atWork('swap', 'chat');
      expect((await scaffoldIn('swap', 'threejs-vite')).status).toBe(200);
      await note.write({ 'notes.md': 'theirs' });
      await swap.end();
      await note.end();
      const later = await atWork('later', 'chat');
      expect((await scaffoldIn('later', 'godot4-2d')).status).toBe(200);
      await later.end();
      await undo(note.id, 'run');
      await expectStarter('phaser3-vite');
    });

    it.each(['first', 'second'])('takes the whole starter from before both back when each chat swapped in its own and the %s is undone', async undone => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      const first = await atWork('first', 'chat'), second = await atWork('second', 'other');
      expect((await scaffoldIn('first', 'threejs-vite')).status).toBe(200);
      expect((await scaffoldIn('second', 'godot4-2d')).status).toBe(200);
      await first.end();
      await second.end();
      const { overlapFiles } = await (await fetch(`${base}/${game.id}/checkpoints/${undone === 'first' ? first.id : second.id}?scope=run`)).json() as GetProjectCheckpointResponse;
      // The confirm step says that the other chat's starter goes too.
      expect(overlapFiles).toContainEqual({ path: 'package.json', kind: 'shared', runIds: [undone === 'first' ? 'second' : 'first'] });
      await undo(undone === 'first' ? first.id : second.id, 'run');
      await expectStarter('phaser3-vite');
    });

    it.each(['phaser3-vite', 'no starter'])('counts what the undone chat did to %s before the swap', async made => {
      await open({ engine: null });
      if (made !== 'no starter') await scaffold(made);
      const note = await atWork('note', 'other'), swap = await atWork('swap', 'chat');
      await note.write({ 'AGENTS.md': 'theirs' });
      if (made !== 'no starter') await rm(path.join(game.folder(), 'src/platform-scene.ts'));
      expect((await scaffoldIn('swap', 'threejs-vite')).status).toBe(200);
      await swap.end();
      await note.end();
      await undo(note.id, 'run');
      // Not the instructions of the starter that is gone, nor a file of it.
      expect(await text('AGENTS.md')).toBe('theirs');
      await put({ 'AGENTS.md': await readFile(path.join(repository, 'game-templates/threejs-vite/files/AGENTS.md'), 'utf8') });
      await expectStarter('threejs-vite');
    });

    it.each(['note', 'failed'])('takes the whole starter back when a swap failed half way and a later turn asked again: %s undone', async undone => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      const note = await atWork('note', 'other'), failed = await atWork('failed', 'chat');
      vi.spyOn(templates, 'copyGameTemplateInto').mockImplementationOnce(async (_root, _template, target, _setup, _sdk, options) => {
        for (const file of ['VISUALS.md', 'src/kit-data.ts']) {
          await rm(path.join(target, file));
          options!.changed!.add(file);
        }
        throw new Error('Another program holds the next file');
      });
      expect((await scaffoldIn('failed', 'threejs-vite')).status).toBe(400);
      await note.write({ 'notes.md': 'theirs' });
      if (undone === 'note') await note.end();
      await failed.end();
      const again = await atWork('again', 'chat');
      expect((await scaffoldIn('again', 'threejs-vite')).status).toBe(200);
      await again.end();
      if (undone === 'failed') await note.end();
      await undo(undone === 'note' ? note.id : failed.id, 'run');
      await expectStarter('phaser3-vite', undone === 'note' ? [] : ['notes.md']);
    });

    it('swaps one after the other when both chats ask at the same moment', async () => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      const first = await atWork('first', 'chat'), second = await atWork('second', 'other');
      const answers = await Promise.all([scaffoldIn('first', 'threejs-vite'), scaffoldIn('second', 'godot4-2d')]);
      expect(answers.map(answer => answer.status)).toEqual([200, 200]);
      await expectStarter(game.project().metadata!.templateId);
      await first.end();
      await second.end();
      await undo(first.id, 'run');
      await expectStarter('phaser3-vite');
    });

    it('copies nothing for a chat that was stopped while its swap waited for its turn', async () => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      const swap = await atWork('swap', 'chat');
      let asked!: () => void;
      vi.spyOn(game.keeper, 'planNow').mockImplementationOnce(async () => { asked(); return null; });
      const waiting = new Promise<void>(resolve => { asked = resolve; });
      const ahead = checkpoints().edit(async () => {
        await waiting;
        await new Promise(resolve => setTimeout(resolve, 100));
        // What Stop does at once.
        toolTokenRegistry.revokeRun('swap');
      });
      expect((await scaffoldIn('swap', 'threejs-vite')).status).toBe(403);
      await ahead;
      await swap.end();
      await expectStarter('phaser3-vite');
      expect((await scaffold('threejs-vite')).status).toBe(200);
    });

    it('copies nothing when the plan cannot be read', async () => {
      await open({ engine: null });
      await scaffold('phaser3-vite');
      vi.spyOn(game.keeper, 'planNow').mockRejectedValueOnce(new Error('The disk is gone'));
      expect((await scaffold('threejs-vite')).status).toBe(400);
      await expectStarter('phaser3-vite');
    });

    it('knows the files of a swap that failed half way', async () => {
      await open({ engine: null });
      await scaffold('godot4-2d');
      const note = await atWork('note', 'other'), swap = await atWork('swap', 'chat');
      const copy = templates.copyGameTemplateInto;
      vi.spyOn(templates, 'copyGameTemplateInto').mockImplementationOnce(async (...args) => {
        await copy(...args);
        throw new Error('The disk is full');
      });
      expect((await scaffoldIn('swap', 'phaser3-vite')).status).toBe(400);
      await note.write({ 'notes.md': 'theirs' });
      await swap.end();
      await note.end();
      expect((await undo(note.id, 'run')).keptFiles?.map(file => file.path)).toContain('project.godot');
      await undo(swap.id, 'run');
      await expectStarter('godot4-2d');
    });
  });

  // The user can change the engine and then change it back: the first line is asked for again then.
  it.each(['that changed the plan', 'after it'])('remembers what the plan in force said of the engine, swapped in the turn %s', async when => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    const turn = await game.begin('Make it 3D');
    await game.work(turn, { plan: plan => plan.replace(/\n## Stage 1/u, '\nEngine: Three.js (`threejs-vite`)\n\n## Stage 1') });
    if (when === 'after it') await game.finish(turn);
    await scaffold('threejs-vite');
    expect(game.project().metadata!.gamePlan!.starters!.map(({ planned }) => planned)).toEqual([undefined, '', ' Three.js (`threejs-vite`)']);
  });

  it('takes the place of an old one whose files came back with other line endings', async () => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    const main = await text('src/main.ts');
    await put({ 'src/main.ts': main.includes('\r\n') ? main.replaceAll('\r\n', '\n') : main.replaceAll('\n', '\r\n') });
    const swapped = await scaffold('threejs-vite');
    expect(swapped.status, await swapped.clone().text()).toBe(200);
  });

  it('keeps notes written into the old starter, and picks up a switch that was cut short', async () => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    // One file of the old starter is gone, and one of the new is there already.
    await rm(path.join(game.folder(), 'src/main.ts'));
    await put({ 'AGENTS.md': 'my notes', 'package.json': await readFile(path.join(repository, 'game-templates/threejs-vite/files/package.json'), 'utf8') });
    expect((await scaffold('threejs-vite')).status).toBe(200);
    expect(await text('AGENTS.md')).toBe('my notes');
    expect(await text('package.json')).toContain('three');
  });

  it.each([
    ['a changed file', { 'src/main.ts': 'mine' }],
    ['a new file', { 'src/boss.ts': 'mine' }],
  ])('leaves a starter with %s alone', async (_name, work) => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    await put(work);
    const before = await readdir(game.folder(), { recursive: true });
    expect(await refusal(await scaffold('threejs-vite'))).toMatchObject({ status: 409, code: 'PROJECT_NOT_EMPTY' });
    expect(await readdir(game.folder(), { recursive: true })).toEqual(before);
    expect(await text('package.json')).toContain('phaser');
    expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite', engineProfile: { engine: 'phaser' } });
  });

  it('never replaces a starter in a project that has no plan', async () => {
    await open({ engine: null });
    await scaffold('phaser3-vite');
    game.patchMetadata({ gamePlan: undefined } as never);
    expect(await refusal(await scaffold('threejs-vite'))).toMatchObject({ status: 409, code: 'PROJECT_NOT_EMPTY' });
  });

  /** What Godot 4.7 wrote into the 2D starter when Run was pressed before the plan was approved (2026-12-25). */
  const godotRun = {
    'game/player.gd.uid': 'uid://b1xq2m\n', 'autoload/settings.gd.uid': 'uid://dk3v0\n', '.godot/uid_cache.bin': 'x',
    'concept/style-1.png': 'png', 'concept/style-1.png.import': '[remap]\nimporter="texture"\n',
    // A pack stays as it came.
    'assets/packs/moon/moon.png': 'png', 'assets/packs/moon/moon.png.import': '[remap]\nimporter="texture"\n',
  };
  const everyFile = async () => (await readdir(game.folder(), { recursive: true })).map(file => file.replaceAll('\\', '/'));

  it.each(['phaser3-vite', 'godot4-3d'])('makes way for %s after Godot has run it, and comes back with an undo', async next => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    await put(godotRun);
    const before = await begun('swap');
    const response = await scaffold(next);
    expect(response.status, await response.clone().text()).toBe(200);
    await checkpoints().finish(before);
    const left = await everyFile();
    expect(left.filter(file => file.endsWith('.uid'))).toEqual([]);
    for (const file of ['concept/style-1.png', 'assets/packs/moon/moon.png.import'] as const) expect(await text(file)).toBe(godotRun[file]);
    if (next === 'phaser3-vite') {
      // Only Godot reads these.
      for (const gone of ['.godot', 'concept/style-1.png.import', 'game', 'autoload', 'ui', 'i18n']) expect(left).not.toContain(gone);
    } else {
      // The picture can have import settings the user chose, and Godot brings its cache up to date itself.
      for (const file of ['.godot/uid_cache.bin', 'concept/style-1.png.import'] as const) expect(await text(file)).toBe(godotRun[file]);
    }

    await undo(before);
    const { '.godot/uid_cache.bin': _cache, ...recorded } = godotRun;
    for (const [file, content] of Object.entries(recorded)) expect(await text(file)).toBe(content);
    // Godot makes its cache again before the game starts.
    expect(await godotNeedsImport(game.folder())).toBe(true);
    expect(game.project().metadata).toMatchObject({ templateId: 'godot4-2d' });
    expect((await scaffold(next)).status).toBe(200);
  });

  it('keeps notes named like import settings when it makes way for a web game', async () => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    await put({ ...godotRun, 'art/hero.png': 'png', 'art/hero.png.import': 'draw her again' });
    expect((await scaffold('phaser3-vite')).status).toBe(200);
    expect(await text('art/hero.png.import')).toBe('draw her again');
  });

  it('makes way while Godot still has its cache open', async () => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    await put({ ...godotRun, '.godot/imported/moon.ctex': 'x' });
    // Windows does not delete the folder a program works in.
    const godot = spawn(process.execPath, ['-e', 'process.stdin.resume(); console.log("open")'], { cwd: path.join(game.folder(), '.godot/imported'), windowsHide: true });
    try {
      await once(godot.stdout, 'data');
      const response = await scaffold('phaser3-vite');
      expect(response.status, await response.clone().text()).toBe(200);
      if (process.platform === 'win32') expect(await everyFile()).toContain('.godot/imported');
      expect(await text('package.json')).toContain('phaser');
      expect(game.project().metadata).toMatchObject({ templateId: 'phaser3-vite' });
    } finally {
      godot.stdin.end();
      await once(godot, 'exit');
    }
  });

  it.each(['.godot', '.godot/imported'])('leaves the folder alone that %s is a link to', async link => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    const elsewhere = path.join(game.root, 'elsewhere');
    await mkdir(elsewhere);
    await writeFile(path.join(elsewhere, 'mine.bin'), 'mine');
    await mkdir(path.dirname(path.join(game.folder(), link)), { recursive: true });
    await symlink(elsewhere, path.join(game.folder(), link), process.platform === 'win32' ? 'junction' : 'dir');
    expect((await scaffold('phaser3-vite')).status).toBe(200);
    expect(await readFile(path.join(elsewhere, 'mine.bin'), 'utf8')).toBe('mine');
  });

  it.each<[string, Record<string, string>]>([
    ['a script of the user\'s with its id', { 'game/boss.gd': 'extends Node', 'game/boss.gd.uid': 'uid://boss\n' }],
    ['an id whose script is gone', { 'game/lost.gd.uid': 'uid://lost\n' }],
    ['an id in other letters than its script', { 'game/Game.gd.uid': 'uid://b1xq2m\n' }],
    ['notes where an id would be', { 'game/game.gd.uid': 'uid://b1xq2m\nremember the boss' }],
    ['import settings whose picture is gone', { 'concept/gone.png.import': '[remap]' }],
    ['import settings in other letters than their picture', { 'concept/moon.png': 'png', 'concept/Moon.png.import': '[remap]' }],
    ['import settings beside a folder', { 'concept/set.png/a.png': 'png', 'concept/set.png.import': 'mine' }],
    ['a folder named like import settings', { 'concept/set.png': 'png', 'concept/set.png.import/notes.json': 'mine' }],
    ['a file of the user\'s with import settings', { 'art/hero.glb': 'mine', 'art/hero.glb.import': '[remap]' }],
    ['changed import settings of its own', { 'i18n/strings.csv.import': '[remap]\nimporter="csv_translation"\n' }],
    ['a project the Godot editor saved', { 'project.godot': 'config_version=5\n' }],
  ])('leaves a Godot starter alone that holds %s', async (_name, work) => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    await put({ ...godotRun, ...work });
    const files = async () => {
      const entries = await readdir(game.folder(), { recursive: true, withFileTypes: true });
      return Promise.all(entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name)).sort()
        .map(async file => [path.relative(game.folder(), file), await readFile(file, 'utf8')]));
    };
    const before = await files();
    for (const next of ['phaser3-vite', 'godot4-3d']) expect(await refusal(await scaffold(next))).toMatchObject({ status: 409, code: 'PROJECT_NOT_EMPTY' });
    expect(await files()).toEqual(before);
  });

  it('never reaches through a linked folder', async () => {
    await open({ engine: null });
    await scaffold('godot4-2d');
    await put(godotRun);
    const elsewhere = path.join(game.root, 'elsewhere');
    await rename(path.join(game.folder(), 'game'), elsewhere);
    await symlink(elsewhere, path.join(game.folder(), 'game'), process.platform === 'win32' ? 'junction' : 'dir');
    const before = await readdir(elsewhere);
    expect(await refusal(await scaffold('phaser3-vite'))).toMatchObject({ status: 409, code: 'PROJECT_NOT_EMPTY' });
    expect(await readdir(elsewhere)).toEqual(before);
    expect(before).toContain('player.gd.uid');
  });
});

describe('the first screen against its target picture', () => {
  it('holds the next stage until it is compared and played, and says what made a comparison stale', async () => {
    await open({ approve: false, engine: null, metadata: { gamePlan: { status: 'planning', startedAt: 1 } } });
    const content = 'Step 4 of 5: Plan\nGameplay target: concepts/glass-reef.png\nStage 1: Combat\nStage 2: Map\nStage 3: Win\nReady for approval.';
    upsertMessage(game.db, game.conversation('chat'), { id: 'plan', role: 'assistant', runStatus: 'succeeded', content, createdAt: game.tick() });
    const approved = await (await post('game-plan/approve', { proposal: { messageId: 'plan', content } })).json() as ApproveGamePlanResponse;
    expect(approved.plan.visualTarget).toBe('concepts/glass-reef.png');
    expect(await game.readPlan()).toContain('## Stage 1: Combat <!-- s1 -->');
    // The plan file is the app's own, so the folder still counts as empty.
    const scaffolded = await post('game/scaffold', { templateId: 'phaser3-vite' });
    expect(scaffolded.status, await scaffolded.clone().text()).toBe(200);
    expect(await readFile(path.join(game.folder(), 'src/visuals.json'), 'utf8')).toContain('concepts/glass-reef.png');

    const finishStage = (played: boolean) => game.turn('Build stage 1', { plan: text => text.includes('Built:') ? `${text}\n` : built('s1')(text), wrote: ['src/combat.ts'], played, reply: 'Stage 1 of 3: Combat\nStage complete.' });
    await finishStage(true);
    expect((await read('chat')).stageReview).toMatchObject({ status: 'needs-comparison', firstScreen: { status: 'pending' } });
    expect(await refusal(await goOn())).toMatchObject({ status: 409, message: expect.stringMatching(/^Compare the first playable screen against concepts\/glass-reef\.png/u) });

    // A proof that went stale says which screen and what changed, to the user and in the refusal (H13).
    const screen = vi.spyOn(verification, 'firstScreenReview').mockResolvedValue({ status: 'stale', screen: 'combat', changed: ['inventory'] });
    await finishStage(true);
    expect((await read('chat')).stageReview).toMatchObject({ status: 'needs-comparison', firstScreen: { status: 'stale', screen: 'combat', changed: ['inventory'] } });
    expect((await refusal(await goOn())).message).toContain('The first screen (combat) was compared before its entry in src/visuals.json changed, so that proof no longer counts.');

    screen.mockResolvedValue({ status: 'reviewed', screen: 'combat' });
    const unplayed = await finishStage(false);
    expect((await read('chat')).stageReview).toEqual({ messageId: unplayed.run.assistantMessageId, status: 'needs-replay' });
    expect((await refusal(await goOn())).message).toContain('passing input replay');
    const ready = await finishStage(true);
    expect((await read('chat')).stageReview).toEqual({ messageId: ready.run.assistantMessageId, status: 'ready' });
    expect(await (await goOn()).json()).toMatchObject({ stage: 2, total: 3 });
  });
});

describe('what only the user decides', () => {
  const steps = [
    ['a yes to a change', 'game-plan/changes/c1', { decision: 'approve', after: HARBOUR }],
    ['a finished stage', 'game-plan/stages/s1', { finished: true }],
    ['an edit from outside', 'game-plan/file', { resolution: 'restore' }],
  ] as const;

  it('takes the three decisions and answers with the new plan', async () => {
    await open();
    await addHarbour();
    const approved = await (await post('game-plan/changes/c1', { decision: 'approve', after: HARBOUR })).json() as GamePlanViewResponse;
    expect(approved.view.changes[0]).toMatchObject({ state: 'applied' });
    const back = await (await post('game-plan/changes/c1', { decision: 'take-back' })).json() as GamePlanViewResponse;
    expect(back.view.stages).toHaveLength(3);
    const finished = await (await post('game-plan/stages/s1', { finished: true })).json() as GamePlanViewResponse;
    expect(finished.view.stages[0]!.state).toBe('done');
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    expect((await read()).view?.file).toMatchObject({ status: 'changed', changes: [{ kind: 'edit', title: 'Storm' }] });
    const accepted = await (await resolveFile('accept')).json() as GamePlanViewResponse;
    expect(accepted.view).toMatchObject({ file: { status: 'same' }, changes: [{ kind: 'edit', request: null }, { state: 'taken-back' }] });
    await game.editPlan(text => text.replace('No wind at all.', 'Hail.'));
    const restored = await (await resolveFile('restore')).json() as GamePlanViewResponse;
    expect(restored.view.stages[1]!.text).toContain('No wind at all.');
  });

  it.each(steps)('refuses an agent for %s', async (_name, route, body) => {
    await open();
    await addHarbour();
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    const before = await read();
    for (const headers of [agent(), { Authorization: 'Bearer pixott_gone' }, { ...agent(), ...signedHeaders('game-plan-change', game.id) }]) {
      expect(await refusal(await post(route, body, headers))).toMatchObject({ status: 403, code: 'FORBIDDEN', message: 'Only the user can decide about the plan' });
    }
    expect(await read()).toEqual(before);
  });

  it.each(steps)('waits for runs before %s', async (_name, route, body) => {
    await open();
    await addHarbour();
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    // An agent of another game could send an unsigned request too. The desktop app signs the user's.
    runElsewhere = true;
    expect(await refusal(await post(route, body))).toMatchObject({ status: 409, code: 'RUN_ACTIVE' });
    // A signature is for one action, and this game's own run writes the plan when it ends.
    expect(await refusal(await post(route, body, signedHeaders('game-plan-approve', game.id)))).toMatchObject({ status: 403 });
    game.active.add('run-of-this-game');
    expect(await refusal(await post(route, body, signedHeaders('game-plan-change', game.id)))).toMatchObject({ status: 409, code: 'RUN_ACTIVE', message: expect.stringContaining('when the current run has ended') });
    game.active.clear();
    expect((await post(route, body, signedHeaders('game-plan-change', game.id))).status).toBe(200);
  });

  it('asks a user outside the desktop app about exactly this decision', async () => {
    await open();
    await addHarbour();
    for (const [, route, body] of steps) await post(route, body);
    expect(confirmed.mock.calls.map(([scope, , body]) => [scope.action, scope.target, body])).toEqual([
      ['game-plan-change', 'c1', { decision: 'approve', after: HARBOUR }], ['game-plan-change', 's1', { finished: true }], ['game-plan-change', undefined, { resolution: 'restore' }]]);
  });

  it('answers what it does not know', async () => {
    await open();
    expect(await refusal(await post('game-plan/changes/c9', { decision: 'approve', after: null }))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await refusal(await post('game-plan/stages/s9', { finished: true }))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await refusal(await post('game-plan/stages/s1', { finished: true }, {}, 'no-such-game'))).toMatchObject({ status: 404, code: 'PROJECT_NOT_FOUND' });
    for (const [route, body] of [['changes/c1', {}], ['changes/c1', { decision: 'yes', after: null }], ['changes/c1', { decision: 'approve' }], ['changes/c1', { decision: 'approve', after: 'Harbour' }], ['stages/s1', { finished: 'true' }], ['file', { resolution: 'merge' }], ['file', {}],
      // A yes to an edit says which one it is to.
      ['file', { resolution: 'accept' }], ['file', { resolution: 'accept', hash: '' }], ['file', { resolution: 'accept', hash: 4 }], ['file', { resolution: 'restore', hash: 4 }]] as const) {
      expect(await refusal(await post(`game-plan/${route}`, body))).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    }
  });

  it('has nothing to decide before the plan is approved, or without stages', async () => {
    await open({ approve: false, metadata: { gamePlan: { status: 'planning', startedAt: 1 } } });
    for (const [, route, body] of steps) expect(await refusal(await post(route, body))).toMatchObject({ status: 409, code: 'GAME_PLAN_NOT_APPROVED' });
    game.patchMetadata({ gamePlan: { status: 'approved', startedAt: 1, approvedPlan: 'A small sandbox about tides.' } });
    for (const [, route, body] of steps) expect(await refusal(await post(route, body))).toMatchObject({ status: 404 });
  });

  it('cannot accept a file that cannot be read', async () => {
    await open();
    await game.editPlan(text => `<<<<<<< mine\n${text}`);
    expect((await read()).view?.file).toMatchObject({ status: 'unreadable', problem: 'merge-conflict' });
    expect(await refusal(await resolveFile('accept'))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(await game.readPlan()).toContain('<<<<<<<');
  });

  it('decides only about the edit it was shown', async () => {
    await open();
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    const { hash } = (await read()).view!.file;
    await game.editPlan(text => text.replace('One rock field', 'No rocks'));
    for (const resolution of ['accept', 'restore']) {
      expect(await refusal(await post('game-plan/file', { resolution, hash }))).toMatchObject({ status: 409, code: 'CONFLICT', message: expect.stringContaining('edited again') });
    }
    expect((await read()).view?.file.changes.map(change => change.title)).toEqual(['Crossing', 'Storm']);
    expect((await resolveFile('accept')).status).toBe(200);
  });

  it('says with a code of its own why a decision has to wait', async () => {
    await open();
    await game.turn('Start building', { wrote: ['src/main.ts'], played: true, reply: 'Stage 1 of 3: Crossing\nStage complete.' });
    expect(await refusal(await post('game-plan/stages/s1', { finished: true }))).toMatchObject({ status: 409, code: 'GAME_PLAN_NO_BUILT_NOTE' });
  });
});

describe('an agent\'s edit of one passage', () => {
  const edit = (find: string, replace: unknown, headers: Record<string, string> = agent()) => post('game-plan/edit', { find, replace }, headers);

  it('changes the file and says how the plan reads now', async () => {
    await open();
    const turn = await game.begin('More wind please', { readOnly: true, planTool: true });
    const { file } = await (await edit('Wind pushes every jump.', 'Wind pushes twice as hard.', agent(game.id, turn.run.id))).json() as EditGamePlanResponse;
    expect(file).toMatchObject({ status: 'changed', changes: [{ kind: 'edit', title: 'Storm' }] });
    expect((await edit(' and the sun comes up', '', agent(game.id, turn.run.id))).status).toBe(200);
    expect(await game.readPlan()).toContain('The lamp goes out.');
    await game.finish(turn);
    expect((await read()).view?.changes).toMatchObject([{ title: 'Dawn', runId: turn.run.id }, { title: 'Storm', runId: turn.run.id, request: { text: 'More wind please' } }]);
  });

  it('refuses another game\'s token, a dead one and a game still being planned', async () => {
    await open();
    const before = await game.readPlan();
    for (const headers of [agent('another-game'), { Authorization: 'Bearer pixott_gone' }]) {
      expect(await refusal(await edit('Wind', 'Hail', headers))).toMatchObject({ status: 403, message: 'A valid token for this project is required' });
    }
    game.patchMetadata({ gamePlan: { status: 'planning', startedAt: 1 } });
    expect(await refusal(await edit('Wind', 'Hail'))).toMatchObject({ status: 409, code: 'GAME_PLAN_NOT_APPROVED' });
    expect(await refusal(await edit('Wind', 'Hail', {}))).toMatchObject({ status: 409, code: 'GAME_PLAN_NOT_APPROVED' });
    expect(await game.readPlan()).toBe(before);
  });

  it('changes nothing when the passage is missing, occurs twice or leaves no plan to read', async () => {
    await open();
    const before = await game.readPlan();
    expect(await refusal(await edit('Pictures: 12', 'Pictures: 13'))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', message: expect.stringContaining('copy the passage exactly') });
    expect(await refusal(await edit('not started', 'finished'))).toMatchObject({ status: 422, message: expect.stringContaining('Use a longer one') });
    expect(await refusal(await edit(before, 'Nothing'))).toMatchObject({ status: 422, message: expect.stringContaining('nothing was changed') });
    for (const [find, replace] of [['', 'Hail'], ['Wind', undefined], ['Wind', 4]] as const) expect((await edit(find, replace)).status).toBe(400);
    expect(await game.readPlan()).toBe(before);
  });

  it('by the user outside a turn is asked about like any other', async () => {
    await open();
    expect((await edit('Wind pushes every jump.', 'No wind at all.', {})).status).toBe(200);
    expect((await read()).view).toMatchObject({ changes: [], file: { status: 'changed', changes: [{ title: 'Storm' }] } });
  });

  it('answers with the hash of the file it left', async () => {
    await open();
    const { file } = await (await edit('Wind pushes every jump.', 'No wind at all.', {})).json() as EditGamePlanResponse;
    expect(file.hash).toBe((await read()).view!.file.hash);
    expect((await post('game-plan/file', { resolution: 'accept', hash: file.hash })).status).toBe(200);
  });

  it('waits while an edit from outside is undecided', async () => {
    await open();
    await writeFile(game.planFile(), (await game.readPlan()).replace('Wind pushes every jump.', 'My own words.'));
    const turn = await game.begin('More wind please', { readOnly: true, planTool: true });
    expect(await refusal(await edit('My own words.', 'Hail.', agent(game.id, turn.run.id)))).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await game.readPlan()).toContain('My own words.');
  });
});
