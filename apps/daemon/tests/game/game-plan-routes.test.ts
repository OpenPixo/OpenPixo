import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { ApiErrorResponse, ApproveGamePlanResponse, EditGamePlanResponse, GamePlanResponse, GamePlanViewResponse, StartNextStageConversationResponse } from '@openpixo/contracts';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertProject, upsertMessage } from '../../src/db.js';
import * as verification from '../../src/game/verify-store.js';
import { sendApiError } from '../../src/http/api-errors.js';
import type { UserConfirmation } from '../../src/http/confirm-native-action.js';
import { registerGamePlanRoutes } from '../../src/routes/game-plan.js';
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
  registerGamePlanRoutes(app, {
    db: game.db,
    http: {
      sendApiError, requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
      isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, anyAgentRunActive: () => runElsewhere || game.active.size > 0, confirmUserAction: confirmed,
    } as never,
    paths: { PROJECTS_DIR: game.projectsRoot, RUNTIME_DATA_DIR: game.root, ARTIFACTS_DIR: game.artifactsRoot } as never,
    authorizeProjectRequest: (async () => true) as never,
    authorizeProjectToolRequest: (async () => true) as never,
    templatesRoot: path.join(repository, 'game-templates'), sdkRoot: path.join(repository, 'game-sdk'),
    isProjectBusy: projectId => projectId === game.id && game.active.size > 0,
    planKeeper: game.keeper,
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server!.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects`;
}

afterEach(async () => {
  vi.restoreAllMocks();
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

    const response = await scaffold('threejs-vite');
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ templateId: 'threejs-vite', engine: 'threejs' });
    expect(game.project().metadata).toMatchObject({ templateId: 'threejs-vite', engineProfile: { engine: 'threejs' } });
    const starter = path.join(repository, 'game-templates/threejs-vite/files');
    for (const file of ['package.json', 'index.html', 'AGENTS.md', 'README.md']) expect(await text(file)).toBe(await readFile(path.join(starter, file), 'utf8'));
    expect((await readdir(path.join(game.folder(), 'src'))).sort()).toEqual((await readdir(path.join(starter, 'src'))).sort());
    expect(await readdir(game.folder())).not.toContain('VISUALS.md');
    expect(await text(target)).toBe('png');
    expect(await text('references/kart.png')).toBe('png');
    expect(await game.readPlan()).toContain('Stage 1');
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
