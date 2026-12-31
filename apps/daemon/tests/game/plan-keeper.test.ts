import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GAME_PLAN_FILE, renderFreshLookKickoff, renderNextStageKickoff, type GamePlanView } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordConversationCompaction } from '../../src/conversation-compaction.js';
import { appendMessageAgentEvents, deleteProject, insertProject, upsertMessage } from '../../src/db.js';
import { saveGameFrame } from '../../src/game/frame-store.js';
import { gameVerifyArtifactDir, registerGameVerifyResult } from '../../src/game/verify-store.js';
import { LIGHTHOUSE_PLAN, openPlanGame, recordReplay, TEAHOUSE_PLAN, type PlanGame, type PlanGameOptions } from './plan-game-fixture.js';

/** Another program holds the plan file. Not one of the errors that are tried again, so no test waits. */
const held = vi.hoisted(() => ({ reading: false, writing: false }));
vi.mock('node:fs/promises', async load => {
  const fs = await load<typeof import('node:fs/promises')>();
  const guard = (on: 'reading' | 'writing', file: unknown) => {
    if (held[on] && /[\\/]openpixo-plan\.md$/u.test(String(file))) throw Object.assign(new Error('The plan file is held'), { code: 'EIO' });
  };
  return { ...fs,
    readFile: async (...args: Parameters<typeof fs.readFile>) => { guard('reading', args[0]); return fs.readFile(...args); },
    rename: async (from: string, to: string) => { guard('writing', to); return fs.rename(from, to); } };
});

let game: PlanGame;
const open = async (options?: PlanGameOptions) => { game = await openPlanGame(options); return game; };
afterEach(async () => { Object.assign(held, { reading: false, writing: false }); vi.restoreAllMocks(); await game?.close(); });

const states = (view: GamePlanView) => view.stages.map(stage => [stage.number, stage.title, stage.state]);
const titles = (view: GamePlanView) => view.stages.map(stage => stage.title);
/** Puts text at the end of a stage, before the next heading. */
const inStage = (id: string, text: string) => (plan: string) =>
  plan.replace(new RegExp(`(<!-- ${id} -->\\n[\\s\\S]*?)(?=\\n\\n## |\\n\\n---|\\n\\n<!-- openpixo:changes|\\n*$)`, 'u'), `$1\n\n${text}`);
const built = (id: string, note = 'as the plan says.') => inStage(id, `Built: ${note}`);
const HARBOUR = inStage('s3', '## Stage 4: Harbour\n\nThe boats come home.');
const STAGE_1_DONE = 'Stage 1 of 3: Crossing\nThe rocks are in.\nStage complete.';
/** Stage 1 built with everything the app asks for. */
const buildFirst = () => game.turn('Start building', { plan: built('s1'), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
const mergeConflict = (plan: string) => `<<<<<<< mine\n${plan}`;
/** The user's yes to the edit the page shows now. */
const accept = async () => game.keeper.resolveFile('game', 'accept', (await game.view()).file.hash);
const HASH = expect.stringMatching(/^[0-9a-f]{64}$/u);
const log = async (dir: string) => { const ref = randomUUID(); await writeFile(path.join(dir, `${ref}.log`), 'ran'); return ref; };

describe('approving a plan', () => {
  it.each([
    ['English', LIGHTHOUSE_PLAN, '## Stage 1: Crossing <!-- s1 -->', '> OpenPixo: not started', ['Crossing', 'Storm', 'Dawn']],
    ['Chinese', TEAHOUSE_PLAN, '## 阶段 1：第一位客人 <!-- s1 -->', '> OpenPixo: 还没开始', ['第一位客人', '雨夜']],
  ])('writes the plan into the game\'s folder in %s', async (_name, plan, heading, status, stages) => {
    await open({ plan });
    const text = await game.readPlan();
    expect(text).toContain(`${heading}\n\n${status}`);
    const view = await game.view();
    expect(titles(view)).toEqual(stages);
    expect(view).toMatchObject({ currentStageId: 's1', fromChats: false, changes: [], file: { status: 'same' } });
    expect(game.project().metadata?.gamePlan?.stageCount).toBe(stages.length);
    expect(game.events).toEqual([{ type: 'game-plan-changed', projectId: 'game', at: expect.any(Number) }]);
  });

  it('leaves a plan without numbered stages as it was before there was a file', async () => {
    await open({ plan: 'A small sandbox about tides.\nNo stages, we build as we go.' });
    expect(await game.keeper.view('game')).toBeNull();
    expect(await game.keeper.next('game')).toBeNull();
    const { facts } = await game.turn('Start', { wrote: ['src/main.ts'], reply: STAGE_1_DONE });
    expect(facts).toBeNull();
    await expect(game.readPlan()).rejects.toThrow('ENOENT');
    await expect(game.keeper.mark('game', 's1', true)).rejects.toMatchObject({ status: 404 });
    await expect(game.keeper.edit('game', null, { find: 'tides', replace: 'storms' })).rejects.toMatchObject({ status: 404 });
    await game.keeper.restored('game', game.now());
    expect(game.project().metadata?.gamePlan?.stageCount).toBeUndefined();
    expect(game.events).toEqual([]);
  });
});

describe('the screens of a stage', () => {
  it('lists the ones that have a picture, and whether that picture is there', async () => {
    await open();
    await game.turn('Use my pictures', { plan: inStage('s2', 'Screen target: Storm = concept/storm.png\nScreen target: Bag = concept/bag.png'), wrote: ['concept/storm.png'], reply: 'Both screens are in the plan.' });
    const view = await game.view();
    expect(view.stages.map(stage => stage.screens)).toEqual([[], [
      { name: 'Storm', target: 'concept/storm.png', check: 'none', faults: 0 }, { name: 'Bag', target: 'concept/bag.png', check: 'no-picture', faults: 0 },
    ], []]);
  });

  // The note said "not compared yet" whatever the comparison had found.
  it('tells the next turn how each screen stood beside its picture', async () => {
    await open();
    await game.turn('Use my picture', { plan: inStage('s1', 'Screen target: Tide = concept/tide.png'), reply: 'It is in the plan.' });
    const picture = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#406080' } }).png().toBuffer();
    await mkdir(path.join(game.folder(), 'concept'), { recursive: true });
    await writeFile(path.join(game.folder(), 'concept', 'tide.png'), picture);
    expect((await game.turn('Go on', { reply: 'Not yet.' })).facts!.note).toContain('"Tide" of stage 1 (`concept/tide.png`): not compared yet');
    const dir = gameVerifyArtifactDir(game.artifactsRoot, 'game');
    await mkdir(dir, { recursive: true });
    const image = async () => saveGameFrame(dir, picture);
    await registerGameVerifyResult(dir, { engine: 'phaser', status: 'failed', steps: [{ name: 'run', argv: ['node'], exitCode: 0, status: 'failed', durationMs: 1, timedOut: false, logRef: await log(dir) }], screenshots: [await image()], missingTools: [],
      drawing: [{ kind: 'too-sharp', name: 'castle', share: 0.7 }], comparison: { target: 'concept/tide.png', image: await image() } });
    expect((await game.begin('Go on')).facts!.note).toContain('"Tide" of stage 1 (`concept/tide.png`): 1 problem in the last comparison');
  });

  // First-time user, 2026-12-30: "still missing: the lamp" stood in the app for hours after a later turn had put the lamp in.
  it('stops saying what a screen lacks once the game changed and nobody looked again', async () => {
    await open();
    const lacks = async () => (await game.view()).stages[0]!.screens.map(screen => [screen.lacks, screen.lacksOld]);
    const compare = async (runId: string) => {
      const dir = gameVerifyArtifactDir(game.artifactsRoot, 'game'), picture = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#406080' } }).png().toBuffer();
      await mkdir(dir, { recursive: true });
      await registerGameVerifyResult(dir, { engine: 'phaser', status: 'passed', steps: [{ name: 'run', argv: ['node'], exitCode: 0, status: 'passed', durationMs: 1, timedOut: false, logRef: await log(dir) }], screenshots: [await saveGameFrame(dir, picture)], missingTools: [],
        comparison: { target: 'concept/tide.png', image: await saveGameFrame(dir, picture) } }, runId);
    };
    await game.turn('Use my picture', { plan: inStage('s1', 'Screen target: Tide = concept/tide.png'), reply: 'It is in the plan.' });
    const first = await game.begin('Start building');
    await compare(first.run.id);
    await game.finish(first, { plan: built('s1', 'the rocks are in.\nStill missing: Tide = the lamp'), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    expect(await lacks()).toEqual([['the lamp', undefined]]);
    await game.turn('Light the lamp', { wrote: ['src/main.ts'], reply: 'It shines.' });
    expect(await lacks()).toEqual([['the lamp', true]]);
    // The next turn hears the line and looks: what it leaves standing is still so.
    const again = await game.begin('Brighter');
    expect(again.facts!.note).toContain('still lacks this beside its pictures: "Tide": the lamp');
    await compare(again.run.id);
    await game.finish(again, { wrote: ['src/main.ts'], reply: 'Brighter.' });
    expect(await lacks()).toEqual([['the lamp', undefined]]);
  });

  it('names the screen-sized pictures of a plan that has no line for any', async () => {
    await open();
    await mkdir(path.join(game.folder(), 'concept', 'refs'), { recursive: true });
    const save = async (name: string, width: number, height: number) => writeFile(path.join(game.folder(), 'concept', name), await sharp({ create: { width, height, channels: 3, background: '#406080' } }).png().toBuffer());
    await save('refs/ref-02.png', 1600, 900); await save('refs/ref-10.png', 1600, 900); await save('icon.png', 256, 256); await save('sheet.png', 1024, 1024);
    await writeFile(path.join(game.folder(), 'concept', 'broken.png'), 'no picture');
    expect((await game.begin('Go on')).facts!.note).toContain('may show one: `concept/refs/ref-02.png`; `concept/refs/ref-10.png`. Look at them.');
  });
});

describe('a stage whose first screen was not compared with its picture', () => {
  const withTarget = async () => {
    await open();
    game.patchMetadata({ templateId: 'phaser3-vite', gamePlan: { ...game.project().metadata!.gamePlan!, visualTarget: 'concept/tide.png' } });
  };
  const stage = async () => { const { state, missing } = (await game.view()).stages[0]!; return { state, missing }; };

  it('stays open by the normal rules', async () => {
    await withTarget();
    await buildFirst();
    expect(await stage()).toEqual({ state: 'doing', missing: ['comparison'] });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ missing: 'comparison' });
  });

  it('is ready to try by the lean rules, once it was played and its note is written', async () => {
    await withTarget();
    await game.turn('Start building', { wrote: ['src/main.ts'], reply: STAGE_1_DONE }, { lean: true });
    expect(await stage()).toEqual({ state: 'doing', missing: ['built-note', 'playtest'] });
    await game.turn('Go on', { plan: built('s1'), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE }, { lean: true });
    expect(await stage()).toEqual({ state: 'ready', missing: [] });
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
  });

  it('is read by the same rules after a restart, when the run itself is gone', async () => {
    await withTarget();
    const turn = await game.begin('Start building', { lean: true });
    await game.work(turn, { plan: built('s1'), wrote: ['src/main.ts'], played: true });
    game.stop(turn, { reply: STAGE_1_DONE });
    game.restart();
    expect(await stage()).toEqual({ state: 'ready', missing: [] });
  });

  it('is told to the turn as a picture to look at, not one to copy', async () => {
    await open();
    await game.turn('Use my picture', { plan: inStage('s1', 'Screen target: Tide = concept/tide.png'), wrote: ['concept/tide.png'], reply: 'It is in the plan.' });
    const note = async (lean: boolean) => { const turn = await game.begin('Go on', { lean }); await game.finish(turn, { reply: 'Not yet.' }); return turn.facts!.note; };
    expect(await note(false)).toContain('put right what it reports');
    const lean = await note(true);
    expect(lean).toContain('The layout can differ where the game plays better for it.');
    expect(lean).not.toContain('put right what it reports');
  });
});

describe('a turn that changes the plan', () => {
  it('marks an added stage as waiting for the user\'s yes, with the message that asked for it', async () => {
    await open();
    const { run, messageId } = await game.turn('Please add a harbour at the end', { plan: HARBOUR, reply: 'I added the harbour. It waits for your yes.' });
    const waiting = await game.view();
    expect(states(waiting)).toEqual([[1, 'Crossing', 'todo'], [2, 'Storm', 'todo'], [3, 'Dawn', 'todo'], [null, 'Harbour', 'todo']]);
    expect(waiting.changes).toMatchObject([{ kind: 'add', state: 'waiting', runId: run.id, canTakeBack: true,
      request: { messageId, conversationId: 'chat', text: 'Please add a harbour at the end' } }]);
    expect(waiting.file).toEqual({ status: 'same', problem: null, changes: [], hash: HASH });
    expect(game.project().metadata?.gamePlan?.stageCount).toBe(3);
    expect(await game.readPlan()).toContain('## New stage: Harbour <!-- s4 -->\n\n> OpenPixo: waits for the user\'s yes to add it. Do not build it before');

    game.events.length = 0;
    const approved = await game.keeper.decide('game', waiting.changes[0]!.id, 'approve');
    expect(states(approved).at(-1)).toEqual([4, 'Harbour', 'todo']);
    expect(approved.changes).toMatchObject([{ state: 'applied' }]);
    expect(game.project().metadata?.gamePlan?.stageCount).toBe(4);
    expect(await game.readPlan()).toContain('## Stage 4: Harbour <!-- s4 -->');
    expect(game.events).toHaveLength(1);
  });

  // 2026-12-31: a change made during the look beside the pictures stood in the plan as "You said: Continuing in
  // this new conversation: Stage 2 of 2 is built…", words of the app that fill the quote before the user's own.
  it('keeps the user\'s own words of a turn that a button of the app started', async () => {
    await open();
    const look = renderFreshLookKickoff({ stage: 1, total: 3, locale: 'en' });
    const harder = (from: string, to: string) => (text: string) => text.replace(from, to);
    await game.turn(`${look}\n\nAnd make the wind louder.`, { plan: harder('Wind pushes every jump.', 'Loud wind pushes every jump.') });
    await game.turn(`${renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })}\n\nThe wind pushes the lamp too.`, { plan: harder('Loud wind pushes every jump.', 'Loud wind pushes every jump and the lamp.') });
    await game.turn(look, { plan: harder('and the lamp.', 'and the old lamp.') });
    const { changes } = await game.view();
    expect(changes.map(change => change.request?.text).slice(1)).toEqual(['The wind pushes the lamp too.', 'And make the wind louder.']);
    // Nobody typed a word in the last one: the app's own start stays, and the window says what it was.
    expect(changes[0]!.request?.text).toMatch(/^Continuing in this new conversation: Stage 1 of 3 is built/u);
  });

  it('keeps a dropped stage in a Chinese plan until the user says yes', async () => {
    await open({ plan: TEAHOUSE_PLAN });
    await game.turn('雨夜这个阶段不要了', { plan: text => text.replace(/## 阶段 2：雨夜[\s\S]*$/u, '') });
    const waiting = await game.view();
    expect(waiting.stages[1]).toMatchObject({ number: 2, title: '雨夜', waiting: { kind: 'drop' } });
    expect(waiting.changes[0]).toMatchObject({ kind: 'drop', state: 'waiting', request: { text: '雨夜这个阶段不要了' } });
    expect(await game.readPlan()).toContain('## 阶段 2：雨夜 <!-- s2 -->');
    const approved = await game.keeper.decide('game', waiting.changes[0]!.id, 'approve');
    expect(titles(approved)).toEqual(['第一位客人']);
    expect(game.project().metadata?.gamePlan?.stageCount).toBe(1);
    expect(await game.readPlan()).not.toContain('## 阶段 2');
  });

  it('makes a change of wording at once, and asks when a stage now needs more pictures', async () => {
    await open();
    await game.turn('The wind should also push the lamp', { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes every jump and the lamp.') });
    await game.turn('Paint more storm clouds', { plan: text => text.replace('Pictures: 3', 'Pictures: 9') });
    const view = await game.view();
    expect(view.changes).toMatchObject([
      { kind: 'edit', state: 'waiting', pictures: { before: 3, after: 9 }, request: { text: 'Paint more storm clouds' } },
      { kind: 'edit', state: 'applied', request: { text: 'The wind should also push the lamp' } },
    ]);
    // Until the yes, the stage is what was approved, and that is what a new chat is given.
    expect(view.stages[1]).toMatchObject({ text: 'Wind pushes every jump and the lamp.\nPictures: 3', pictures: 3 });
    const { facts } = await game.begin('Go on', { conversation: 'other' });
    expect(facts!.approvedPlan).toContain('Pictures: 3');
    expect(facts!.approvedPlan).not.toContain('Pictures: 9');
    expect(facts!.note).toContain('do not build it: the change to stage "Storm"');
  });

  it('takes a change back until it is built', async () => {
    await open();
    await game.turn('Make it windier', { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.') });
    const [change] = (await game.view()).changes;
    const back = await game.keeper.decide('game', change!.id, 'take-back');
    expect(back.changes[0]).toMatchObject({ state: 'taken-back', canTakeBack: false });
    expect(await game.readPlan()).toContain('Wind pushes every jump.');
    await expect(game.keeper.decide('game', change!.id, 'take-back')).rejects.toMatchObject({ status: 409 });
    await expect(game.keeper.decide('game', change!.id, 'approve')).rejects.toMatchObject({ status: 409 });
    await expect(game.keeper.decide('game', 'c99', 'approve')).rejects.toMatchObject({ status: 404 });
  });

  it('can swap a stage of a full plan, once the user has decided about both', async () => {
    const stages = Array.from({ length: 12 }, (_, i) => `### Stage ${i + 1}: Night ${i + 1}\nOne more night.`);
    await open({ plan: `Step 4 of 5: Plan\nTwelve nights.\n${stages.join('\n')}\nReady for approval.` });
    await game.turn('A feast instead of the last night', { plan: text => text.replace(/## Stage 12: Night 12[\s\S]*$/u, '## Stage 12: Feast\n\nEveryone comes.\n') });
    const waiting = await game.view();
    expect(waiting).toMatchObject({ file: { status: 'same', problem: null } });
    const id = (kind: string) => waiting.changes.find(change => change.kind === kind)!.id;
    expect(waiting.changes.map(change => [change.kind, change.title, change.state])).toEqual(expect.arrayContaining([['add', 'Feast', 'waiting'], ['drop', 'Night 12', 'waiting']]));
    await expect(game.keeper.decide('game', id('add'), 'approve')).rejects.toMatchObject({ status: 409, code: 'GAME_PLAN_FULL', message: expect.stringContaining('at most 12') });
    await game.keeper.decide('game', id('drop'), 'approve');
    expect(states(await game.keeper.decide('game', id('add'), 'approve')).at(-1)).toEqual([12, 'Feast', 'todo']);
  });

  it('never leaves a plan without a stage', async () => {
    await open({ plan: 'Step 4 of 5: Plan\n### Stage 1: Tide\nOne tide.\nReady for approval.' });
    await game.turn('Do something else instead', { plan: text => text.replace(/## Stage 1: Tide <!-- s1 -->[\s\S]*$/u, '## Stage 1: Desert\n\nSand.') });
    // The new section took the place of the old one, so nothing was dropped.
    expect(titles(await game.view())).toEqual(['Desert']);
    await game.turn('Add rain, and leave the desert out', { plan: text => text.replace(/## Stage 1: Desert[\s\S]*?(?=\n<!-- openpixo:changes)/u, match => `${match}\n## New stage: Rain\n\nIt pours.\n`) });
    await game.turn('Leave the desert out', { plan: text => text.replace(/## Stage 1: Desert[\s\S]*?(?=## New stage: Rain)/u, '') });
    const drop = (await game.view()).changes.find(change => change.kind === 'drop')!;
    await expect(game.keeper.decide('game', drop.id, 'approve')).rejects.toMatchObject({ status: 409, code: 'GAME_PLAN_NEEDS_STAGE' });
  });

  it('keeps what the user added while the agent worked, and only the start of a long request', async () => {
    await open();
    const turn = await game.begin('[form answers — storm]\n- What next: More wind please [value: wind]');
    game.say('and make the lamp flicker');
    await game.finish(turn, { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes every jump. The lamp flickers.') });
    // Said after the turn, so it is not why the plan changed.
    game.say('Thanks!');
    expect((await game.view()).changes[0]!.request).toEqual({ messageId: turn.messageId, conversationId: 'chat', text: 'More wind please\nand make the lamp flicker' });

    await game.turn(`Please change the dawn. ${'It should be longer. '.repeat(60)}`, { plan: text => text.replace('the sun comes up', 'the sun comes up slowly') });
    const { text } = (await game.view()).changes[0]!.request!;
    expect(text).toMatch(/^Please change the dawn\. It should be longer\./u);
    expect(text.endsWith('…')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(401);
  });

  it('names the original request when a turn the user passed a message into is tried again', async () => {
    const { db } = await open();
    const failed = await game.begin('More wind please');
    upsertMessage(db, 'chat', { id: 'passed-in', role: 'user', content: 'and make the lamp flicker', steeredRunId: failed.run.id, createdAt: game.tick() });
    await game.finish(failed, { status: 'failed' });

    const run = { ...failed.run, id: 'run-again', assistantMessageId: 'reply-again', status: 'running', sideEffectLedger: { writtenFilePaths: new Set<string>() } };
    upsertMessage(db, 'chat', { id: 'reply-again', role: 'assistant', content: '', runId: run.id, runStatus: 'running', startedAt: game.now(), createdAt: game.tick() });
    game.active.add(run.id);
    const retry = { run, messageId: failed.messageId, facts: await game.keeper.startTurn({ projectId: 'game', run, agentId: 'codex', readOnly: false, planTool: false, passive: false }) };
    await game.finish(retry, { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.') });
    expect((await game.view()).changes[0]!.request).toEqual({ messageId: failed.messageId, conversationId: 'chat', text: 'More wind please' });
  });

  it('keeps the edit of a turn that failed and tells the next one that it stopped early', async () => {
    await open();
    await game.turn('Make it windier', { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.'), wrote: ['src/wind.ts'], status: 'failed', reply: 'Stage 1 of 3: Crossing' });
    expect((await game.view()).changes[0]).toMatchObject({ kind: 'edit', state: 'applied', request: { text: 'Make it windier' } });
    const next = await game.begin('Go on');
    expect(next.facts!.note).toContain('The last building turn stopped before it ended');
    await game.finish(next, { reply: STAGE_1_DONE });
    expect((await game.begin('And now?')).facts!.note).not.toContain('stopped before it ended');
  });
});

describe('building a stage', () => {
  it('is ready once it says how it came out and its play test ran, and finished when the user goes on', async () => {
    await open();
    const first = await game.begin('Start building');
    expect(first.facts!.note).toContain('Stage 1 of 3, "Crossing", is next and not started');
    await game.finish(first, { plan: built('s1', 'two tides, because one was over too fast.'), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    const view = await game.view();
    expect(view.stages[0]).toMatchObject({ state: 'ready', missing: [], built: 'two tides, because one was over too fast.' });
    expect(view.changes).toEqual([]);
    expect(await game.readPlan()).toContain('> OpenPixo: built, the user is trying it');

    // Opening a conversation for the next stage changes nothing. The turn that builds it finishes this one.
    game.events.length = 0;
    for (let i = 0; i < 2; i += 1) expect(await game.keeper.next('game')).toEqual({ stage: 2, total: 3, locale: 'en' });
    expect(game.events).toEqual([]);
    expect((await game.view()).stages[0]!.state).toBe('ready');
    await game.turn('Go on', { wrote: ['src/storm.ts'], reply: 'Stage 2 of 3: Storm\nHalf way.' }, { conversation: 'fresh' });
    expect(states(await game.view())).toEqual([[1, 'Crossing', 'done'], [2, 'Storm', 'doing'], [3, 'Dawn', 'todo']]);
    expect(await game.readPlan()).toContain('> OpenPixo: finished');
  });

  it('goes on when the user asks for the next stage in the same chat, in Chinese too', async () => {
    await open({ plan: TEAHOUSE_PLAN });
    await game.turn('开始做', { plan: inStage('s1', '做出来：和计划一样。'), wrote: ['src/main.ts'], played: true, reply: '阶段 1 / 共 2：第一位客人\n做好了。\n阶段完成。' });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', built: '和计划一样。' });
    const next = await game.turn('继续', { wrote: ['src/rain.ts'], reply: '阶段 2 / 共 2：雨夜\n雨先下起来了。' });
    expect(next.facts!.note).toContain('`阶段 2 / 共 2：雨夜`');
    expect(states(await game.view())).toEqual([[1, '第一位客人', 'done'], [2, '雨夜', 'doing']]);
  });

  it('is not ready without a passing play test of the turn that finished it', async () => {
    await open();
    await recordReplay(game.artifactsRoot, 'game', 'an-earlier-run');
    await game.turn('Start building', { plan: built('s1'), wrote: ['src/main.ts'], reply: STAGE_1_DONE });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409, missing: 'playtest', message: expect.stringContaining('passing input replay') });
    const { facts } = await game.begin('What now?');
    expect(facts!.note).toContain('the app does not count it yet: no passing playtest with input was recorded');
  });

  it('is not ready until the plan says how it came out, and the next turn is told what is missing', async () => {
    await open();
    await game.turn('Start building', { wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['built-note'], built: null });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409, missing: 'built-note' });
    // Nor is it by hand.
    await expect(game.keeper.mark('game', 's1', true)).rejects.toMatchObject({ status: 409, code: 'GAME_PLAN_NO_BUILT_NOTE' });
    const repair = await game.begin('Go on');
    expect(repair.facts!.note).toContain('does not say how it came out');
    await game.finish(repair, { plan: built('s1'), played: true, reply: STAGE_1_DONE });
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', missing: [] });
  });

  it('counts the user\'s own try in an engine the AI cannot play', async () => {
    await open({ engine: 'unity' });
    expect((await game.view()).checkedByUser).toBe(true);
    const { facts } = await game.turn('Start building', { plan: built('s1'), wrote: ['Assets/Crossing.cs'], reply: STAGE_1_DONE });
    expect(facts!.note).toContain('the user\'s own try is the check');
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', missing: [] });
  });

  it('does not know the engine before there is a game, also after a turn that only asked or painted', async () => {
    await open({ engine: 'unknown' });
    await game.turn('Start', { reply: 'Stage 1 of 3: Crossing\nThese pictures are needed. May I make them?' });
    await game.turn('Show me two styles', { wrote: ['concept/style-1.png', 'AGENTS.md', 'docs/style.md'], reply: 'Stage 1 of 3: Crossing\nHere they are.' });
    expect((await game.view()).checkedByUser).toBe(false);
    const { facts } = await game.begin('The first one');
    expect(facts!.note).not.toContain('has no `game playtest`');
  });

  it('asks for a play test once the folder holds a web game, whatever was stored while it was empty', async () => {
    await open({ engine: 'unknown' });
    await mkdir(game.folder(), { recursive: true });
    await writeFile(path.join(game.folder(), 'package.json'), JSON.stringify({ scripts: { dev: 'vite' }, dependencies: { phaser: '3.80.1' } }));
    await game.turn('Start building', { plan: built('s1'), wrote: ['src/main.ts'], reply: STAGE_1_DONE });
    const view = await game.view();
    expect(view.stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
    // The page and the agent are told the same: this engine has a play test.
    expect(view.checkedByUser).toBe(false);
    expect((await game.begin('Go on')).facts!.note).not.toContain('This engine has no `game playtest`');
  });

  it('lets only the user finish a stage by hand and open it again', async () => {
    await open();
    expect((await game.keeper.mark('game', 's1', true)).stages[0]!.state).toBe('done');
    expect((await game.keeper.mark('game', 's1', false)).stages[0]!.state).toBe('doing');
    await expect(game.keeper.mark('game', 's9', true)).rejects.toMatchObject({ status: 404 });
    // The file is the agent's to write, so what it says about progress is not read.
    await game.turn('Mark everything as finished', { plan: text => text.replaceAll('> OpenPixo: not started', '> OpenPixo: finished') });
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['doing', 'todo', 'todo']);
    expect(await game.readPlan()).not.toContain('> OpenPixo: finished');
  });

  it('says when the last stage is built, and which one is left out', async () => {
    await open({ plan: TEAHOUSE_PLAN });
    await game.keeper.mark('game', 's2', true);
    expect(await game.keeper.next('game')).toMatchObject({ stage: 1, total: 2 });
    await game.keeper.mark('game', 's1', true);
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409, code: 'LAST_STAGE_DONE' });
  });

  it('calls a change to a finished stage built only after a turn that worked on the game', async () => {
    await open();
    await buildFirst();
    await game.keeper.mark('game', 's1', true);
    await game.turn('The rocks should be slippery', { plan: text => text.replace('One rock field and one tide.', 'One slippery rock field and one tide.'), reply: 'It is in the plan.' });
    expect((await game.view()).changes[0]).toMatchObject({ state: 'applied', canTakeBack: true });
    const next = await game.begin('Do it');
    expect(next.facts!.note).toContain('Agreed earlier and not built yet: the change to stage "Crossing" ("The rocks should be slippery").');
    await game.finish(next, { wrote: ['src/rocks.ts'], reply: 'Slippery now.' });
    expect((await game.view()).changes[0]).toMatchObject({ state: 'built', canTakeBack: false });
  });
});

describe('what is still to be done about a change', () => {
  it('is told when the user says yes to more pictures in an earlier stage, before the next stage', async () => {
    await open();
    await buildFirst();
    await game.turn('Go on', { plan: built('s2'), wrote: ['src/storm.ts'], played: true, reply: 'Stage 2 of 3: Storm\nWind.\nStage complete.' });
    await game.turn('More rocks to look at', { plan: text => text.replace('Pictures: 4', 'Pictures: 9') });
    await game.keeper.decide('game', (await game.view()).changes[0]!.id, 'approve');
    expect(await game.view()).toMatchObject({ currentStageId: 's1', stages: [{ state: 'doing' }, { state: 'ready' }, { state: 'todo' }], changes: [{ work: 'build' }] });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409 });
    const { facts } = await game.begin('Go on', { conversation: 'other' });
    expect(facts!.note).toContain('Start your reply with `Stage 1 of 3: Crossing`. Agreed for it and not built yet: "More rocks to look at". Build that too before you finish it.');
    expect(facts!.note).toContain('Its `Built:` line may be from before');
  });

  it('comes before the next stage for the one being tried, in the app as in the note', async () => {
    await open();
    await buildFirst();
    await game.turn('Seals on the rocks', { plan: text => text.replace('One rock field', 'One rock field with seals') });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('not built yet') });
    await game.turn('Go on', { wrote: ['src/seals.ts'], played: true, reply: STAGE_1_DONE });
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
  });

  it('does not hold up the next stage for ever when only the words of the plan were wrong', async () => {
    await open();
    await buildFirst();
    await game.turn('It has two rock fields, and I like that. Correct the plan', { plan: text => text.replace('One rock field', 'Two rock fields') });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ status: 409 });
    await game.turn('Go on', { played: true, reply: STAGE_1_DONE });
    expect((await game.view()).changes[0]).toMatchObject({ state: 'built' });
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
  });

  it('is told for the text around the stages, and for a dropped stage that was built', async () => {
    await open();
    await buildFirst();
    await game.turn('Go on', { plan: built('s2'), wrote: ['src/storm.ts'], played: true, reply: 'Stage 2 of 3: Storm\nWind.\nStage complete.' });
    await game.turn('A robot keeper, and no storm', { plan: text => text.replace('A lighthouse keeper', 'A robot keeper').replace(/## Stage 2: Storm[\s\S]*?(?=## Stage 3)/u, '') });
    await game.keeper.decide('game', (await game.view()).changes.find(change => change.kind === 'drop')!.id, 'approve');
    const next = await game.begin('Go on', { conversation: 'other' });
    expect(next.facts!.note).toContain('Agreed earlier and not built yet: the change to the text before the stages ("A robot keeper, and no storm"). Build this');
    expect(next.facts!.note).toContain('Out of the plan, but the game may still have it: stage "Storm", which was dropped. Take out');
    await game.finish(next, { wrote: ['src/dawn.ts'], reply: 'Stage 2 of 2: Dawn\nHalf way.' });
    expect((await game.begin('Go on')).facts!.note).not.toMatch(/not built yet|still have it/u);
  });
});

describe('what a turn changed in the game', () => {
  /** A turn on the ready first stage that writes with a shell command, which no tool reports. */
  const shellTurn = async (played: boolean) => {
    await open();
    await buildFirst();
    const turn = await game.begin('Two rock fields please');
    await game.work(turn, { plan: text => text.replace('One rock field', 'Two rock fields'), played });
    await writeFile(path.join(game.folder(), 'src/main.ts'), '// two rock fields');
    game.stop(turn, { reply: STAGE_1_DONE });
    return turn.run;
  };
  const changed = async () => ['src/main.ts', GAME_PLAN_FILE];

  it('counts whatever wrote it, so a stage nobody played again is not ready', async () => {
    const run = await shellTurn(false);
    await game.keeper.endRun(run, changed());
    expect(await game.view()).toMatchObject({ stages: [{ state: 'doing', missing: ['playtest'] }, {}, {}], changes: [{ state: 'applied' }] });
    await expect(game.keeper.next('game')).rejects.toMatchObject({ missing: 'playtest' });
  });

  it.each([
    [['README.md']], [['store-text.txt', 'AGENTS.md', GAME_PLAN_FILE]], [['docs/design/notes.md', 'art/kit/README.md']],
    [['concept/cover.png']], [['concepts/look-1.webp', 'art/references/Hero.PNG', 'references/ui/hud.jpg']],
  ])('is nothing of the game when it is only %j', async (paths) => {
    await open();
    await buildFirst();
    const turn = await game.begin('A cover for the shop, please');
    await game.work(turn, { wrote: paths.filter(name => name !== GAME_PLAN_FILE) });
    game.stop(turn, { reply: 'Here it is.' });
    await game.keeper.endRun(turn.run, Promise.resolve(paths));
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', missing: [] });
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
  });

  it.each(['public/story/intro.txt', 'story/en/main.md', 'src/notes.md', 'art/cover.png', 'public/concept/tree.png', 'cover.png', 'concept/try.html', 'CMakeLists.txt', 'requirements.txt'])('can be in the game when it is %s', async (name) => {
    await open();
    await buildFirst();
    const turn = await game.begin('A new one, please');
    await game.work(turn, { wrote: [name] });
    game.stop(turn, { reply: 'Here it is.' });
    await game.keeper.endRun(turn.run, Promise.resolve([name]));
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
    // Playing that version is enough.
    const played = await game.begin('Then play it once');
    await game.work(played, { played: true });
    game.stop(played, { reply: 'It ran without errors.' });
    await game.keeper.endRun(played.run, Promise.resolve([]));
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', missing: [] });
  });

  it('begins a stage with the samples painted for it', async () => {
    await open();
    await buildFirst();
    const turn = await game.begin('Go on');
    await game.work(turn, { wrote: ['concept/storm-1.png'] });
    game.stop(turn, { reply: '<pixo-done key="687cc6f07b22742e"/>Stage 2 of 3: Storm\n\nWhich look do you like?' });
    await game.keeper.endRun(turn.run, Promise.resolve(['concept/storm-1.png']));
    expect((await game.view()).stages.map(stage => stage.state)).toEqual(['done', 'doing', 'todo']);
  });

  it('belongs to the stage a new conversation was opened for, also when the turn was stopped before it wrote a word', async () => {
    await open();
    await buildFirst();
    const turn = await game.begin(renderNextStageKickoff((await game.keeper.next('game'))!), { conversation: 'fresh' });
    await game.work(turn, { wrote: ['src/storm.ts'] });
    game.stop(turn, { reply: '', status: 'canceled' });
    await game.keeper.endRun(turn.run, Promise.resolve(['src/storm.ts']));
    expect((await game.view()).stages.map(stage => stage.state)).toEqual(['done', 'doing', 'todo']);
  });

  it('makes a change built when that version was played', async () => {
    const run = await shellTurn(true);
    await game.keeper.endRun(run, changed());
    expect(await game.view()).toMatchObject({ stages: [{ state: 'ready' }, {}, {}], changes: [{ state: 'built', canTakeBack: false }] });
  });

  it('is nothing when only the plan reads differently, whatever a tool reported', async () => {
    await open();
    await buildFirst();
    await game.keeper.mark('game', 's1', true);
    const turn = await game.begin('The rocks should be slippery');
    await game.work(turn, { plan: text => text.replace('One rock field', 'One slippery rock field'), wrote: ['src/scratch.ts'] });
    game.stop(turn);
    await game.keeper.endRun(turn.run, Promise.resolve([GAME_PLAN_FILE]));
    expect((await game.view()).changes[0]).toMatchObject({ state: 'applied', canTakeBack: true });
  });

  it.each([
    ['nobody compared the folder', async () => null], ['comparing it failed', async () => { throw new Error('git is gone'); }], ['comparing it never ends', () => new Promise<null>(() => {})],
  ])('is what the tools reported when %s', async (_name, compare) => {
    await open();
    await buildFirst();
    const turn = await game.begin('Two rock fields please');
    await game.work(turn, { wrote: ['src/main.ts'] });
    game.stop(turn, { reply: STAGE_1_DONE });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const ending = game.keeper.endRun(turn.run, compare());
      await vi.advanceTimersByTimeAsync(10_000);
      await ending;
    } finally { vi.useRealTimers(); }
    expect((await game.view()).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
  });

  it('is the same for whoever asks first, and for a run started again meanwhile', async () => {
    const run = await shellTurn(false);
    let compared!: (paths: string[]) => void;
    const ending = game.keeper.endRun(run, new Promise(resolve => { compared = resolve; }));
    const asked = game.view();
    // The user resumes it: the same run, now going again.
    Object.assign(run, { status: 'queued', terminalAt: null });
    game.active.add(run.id);
    const again = game.keeper.startTurn({ projectId: 'game', run, agentId: 'codex', readOnly: false, planTool: false, passive: false });
    compared(await changed());
    await ending;
    expect((await asked).stages[0]).toMatchObject({ state: 'doing', missing: ['playtest'] });
    expect((await again)!.note).toContain('no passing playtest with input was recorded');
    expect((await game.view()).changes).toHaveLength(1);
  });
});

describe('a game in a linked folder', () => {
  it('knows its files by the path the agent\'s tools report', async () => {
    await open({ approve: false });
    const real = path.join(game.root, 'disk', 'game'), link = path.join(game.root, 'linked');
    await mkdir(real, { recursive: true });
    await symlink(real, link, 'junction');
    game.patchMetadata({ baseDir: link });
    await game.keeper.approved('game');
    await game.keeper.mark('game', 's1', true);
    await game.turn('The rocks should be slippery', { plan: text => text.replace('One rock field and one tide.', 'One slippery rock field and one tide.') });
    const turn = await game.begin('Do it');
    turn.run.sideEffectLedger.writtenFilePaths.add(path.join(await realpath(real), 'src', 'rocks.ts'));
    await game.finish(turn);
    expect((await game.view()).changes[0]).toMatchObject({ state: 'built' });
  });
});

describe('an edit made outside a turn', () => {
  it('is shown and not built from, and becomes part of the plan when the user accepts it', async () => {
    await open();
    await game.editPlan(HARBOUR);
    expect((await game.view()).file).toMatchObject({ status: 'changed', changes: [{ kind: 'add', title: 'Harbour' }] });
    expect((await game.view()).changes).toEqual([]);
    const turn = await game.begin('Start building');
    expect(turn.facts!.note).toContain('was edited outside a turn and the user has not accepted that yet');
    expect(turn.facts!.approvedPlan).not.toContain('Harbour');
    await game.finish(turn, { plan: built('s1'), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    // The turn's own note counts. The edit still waits, and nobody's message is given as its reason.
    const view = await game.view();
    expect(view.stages[0]).toMatchObject({ state: 'ready', built: 'as the plan says.' });
    expect(view.changes).toEqual([]);
    expect(view.file).toMatchObject({ status: 'changed', changes: [{ kind: 'add', title: 'Harbour' }] });

    const accepted = await accept();
    expect(accepted.changes).toMatchObject([{ kind: 'add', state: 'applied', request: null, runId: null }]);
    expect(accepted.stages.at(-1)).toMatchObject({ number: 4, title: 'Harbour' });
    expect(accepted.file.status).toBe('same');
    expect(game.project().metadata?.gamePlan?.stageCount).toBe(4);
  });

  it('goes when the user takes the app\'s copy back', async () => {
    await open();
    const before = await game.readPlan();
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    expect((await game.keeper.resolveFile('game', 'restore')).file.status).toBe('same');
    expect(await game.readPlan()).toBe(before);
    expect((await game.view()).changes).toEqual([]);
  });

  it('that cannot be read as a plan says why, and only taking the copy back helps', async () => {
    await open();
    await game.editPlan(mergeConflict);
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: 'merge-conflict', changes: [], hash: HASH });
    expect((await game.begin('Go on')).facts!.note).toContain('was edited outside a turn');
    game.restart();
    await expect(accept()).rejects.toMatchObject({ status: 422 });
    expect(await game.readPlan()).toContain('<<<<<<<');
    expect((await game.keeper.resolveFile('game', 'restore')).file.status).toBe('same');
  });

  it('cannot take the last stage the user said yes to', async () => {
    await open({ plan: TEAHOUSE_PLAN });
    await game.turn('不要雨夜，加一个集市', { plan: text => text.replace(/## 阶段 2：雨夜[\s\S]*$/u, '## 新阶段：集市\n\n摊位。\n') });
    await game.keeper.decide('game', (await game.view()).changes.find(change => change.kind === 'drop')!.id, 'approve');
    await game.editPlan(text => text.replace(/## 阶段 1：第一位客人[\s\S]*?(?=## )/u, ''));
    await expect(accept()).rejects.toMatchObject({ status: 409, code: 'GAME_PLAN_NEEDS_STAGE' });
    expect(titles(await game.view())).toEqual(['第一位客人', '集市']);
  });

  it('cannot make the plan longer than twelve stages while a drop still waits', async () => {
    await open({ plan: `Step 4 of 5: Plan\n\nTwelve bays.\n\n${Array.from({ length: 12 }, (_, i) => `Stage ${i + 1}: Bay ${i + 1}\n\nWater ${i + 1}.`).join('\n\n')}\n\nReady for approval.` });
    const third = /## Stage 3: Bay 3[\s\S]*?(?=## )/u;
    await game.turn('Without the third', { plan: text => text.replace(third, '') });
    await game.editPlan(text => text.replace(third, '## New stage: Harbour\n\nBoats.\n\n'));
    await expect(accept()).rejects.toMatchObject({ status: 409, code: 'GAME_PLAN_FULL' });
    await game.keeper.decide('game', (await game.view()).changes[0]!.id, 'approve');
    expect((await accept()).stages.filter(stage => stage.number !== null)).toHaveLength(12);
  });

  it('is taken in with the user\'s next step when it only says how a stage came out', async () => {
    await open();
    await game.turn('Start', { wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    await expect(game.keeper.mark('game', 's1', true)).rejects.toMatchObject({ code: 'GAME_PLAN_NO_BUILT_NOTE' });
    await game.editPlan(built('s1', 'red rocks, and slippery on purpose.'));
    // The page and the next stage go by it before anything is written: the note was all that was missing.
    expect((await game.view()).stages[0]).toMatchObject({ state: 'ready', built: 'red rocks, and slippery on purpose.', missing: [] });
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
    await game.keeper.mark('game', 's1', true);
    expect((await game.view()).stages[0]).toMatchObject({ state: 'done', built: 'red rocks, and slippery on purpose.' });
    expect(await game.readPlan()).toContain('red rocks, and slippery on purpose.');
    // Undoing a turn takes no turn's word but its own.
    const before = game.tick();
    await game.turn('A blue title', { wrote: ['src/title.ts'] });
    await game.editPlan(text => text.replace('red rocks', 'dark red rocks'));
    await game.keeper.restored('game', before);
    expect(await game.readPlan()).toContain('dark red rocks, and slippery on purpose.');
  });

  it('is not written over by the user\'s other decisions', async () => {
    await open();
    await buildFirst();
    await game.turn('Please add a harbour', { plan: HARBOUR });
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'My own words about wind.'));
    await game.keeper.decide('game', (await game.view()).changes[0]!.id, 'approve');
    expect(await game.readPlan()).toContain('My own words about wind.');
    await game.keeper.mark('game', 's3', true);
    expect(await game.readPlan()).toContain('My own words about wind.');
    expect(await game.keeper.next('game')).toMatchObject({ stage: 2 });
    expect(await game.readPlan()).toContain('My own words about wind.');
    expect((await game.view()).file.changes).toContainEqual(expect.objectContaining({ kind: 'edit', title: 'Storm' }));
  });

  it('is accepted only as the user saw it, and put back only then too', async () => {
    await open();
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    const seen = (await game.view()).file.hash;
    await game.editPlan(text => text.slice(0, text.indexOf('## Stage 3')));
    for (const resolution of ['accept', 'restore'] as const) {
      await expect(game.keeper.resolveFile('game', resolution, seen)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    }
    expect(titles(await game.view())).toEqual(['Crossing', 'Storm', 'Dawn']);
    expect(await game.readPlan()).toContain('No wind at all.');
    expect(titles(await accept())).toEqual(['Crossing', 'Storm']);
    await rm(game.planFile());
    await expect(accept()).rejects.toMatchObject({ status: 409 });
  });

  it('is kept when it is far too long, a folder or a link, until the user takes the app\'s copy back', async () => {
    await open();
    await writeFile(game.planFile(), 'My notes. '.repeat(30_000));
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: 'too-long', changes: [], hash: HASH });
    const turn = await game.begin('Go on');
    expect(turn.facts!.note).toContain('was edited outside a turn');
    await game.finish(turn, { wrote: ['src/main.ts'] });
    await game.keeper.mark('game', 's1', true);
    expect(await game.readPlan()).toMatch(/^My notes\./u);
    await expect(accept()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('cannot be read') });
    expect((await game.keeper.resolveFile('game', 'restore')).file.status).toBe('same');

    await rm(game.planFile());
    await mkdir(game.planFile());
    await writeFile(path.join(game.planFile(), 'notes.txt'), 'mine');
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: null, changes: [], hash: HASH });
    await game.turn('Go on');
    await expect(accept()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('cannot be read') });
    await expect(game.keeper.edit('game', null, { find: 'Wind', replace: 'Hail' })).rejects.toMatchObject({ status: 409 });
    expect((await game.keeper.resolveFile('game', 'restore')).file.status).toBe('same');
    expect(await readFile(path.join(game.folder(), 'openpixo-plan.old.md', 'notes.txt'), 'utf8')).toBe('mine');
  });

  it('is asked about even when only the last lines of a deleted file are gone', async () => {
    await open();
    await game.editPlan(text => text.slice(0, text.indexOf('## Stage 3')));
    expect((await game.view()).file.changes).toMatchObject([{ kind: 'drop', title: 'Dawn' }]);
    expect(titles(await game.view())).toEqual(['Crossing', 'Storm', 'Dawn']);
  });
});

describe('an edit of the agent\'s that cannot be read', () => {
  it('is reported to the next turn, and what the repaired file says is listed under both messages', async () => {
    await open();
    await game.turn('Tidy the plan', { plan: mergeConflict });
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: 'merge-conflict', changes: [], hash: HASH, byAgent: true });
    const repair = await game.begin('Repair it and add a harbour');
    expect(repair.facts!.note).toContain('Your last edit left `openpixo-plan.md` unreadable: it holds merge conflict marks');
    await game.finish(repair, { plan: text => HARBOUR(text.replace('<<<<<<< mine\n', '')) });
    expect(await game.view()).toMatchObject({ file: { status: 'same' }, changes: [{ kind: 'add', request: { text: 'Tidy the plan\nRepair it and add a harbour' } }] });
  });

  it('is the user\'s to decide about once they edited it too', async () => {
    await open();
    await game.turn('Tidy the plan', { plan: mergeConflict });
    await game.editPlan(text => `${text}\nMy own words.`);
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: 'merge-conflict', changes: [], hash: HASH });
  });

  it('tells the next turn once what the user had asked for when they take the app\'s copy back', async () => {
    await open();
    await game.turn('Many more rooms please', { plan: mergeConflict });
    await game.keeper.resolveFile('game', 'restore');
    const told = 'the user undid it. They had asked: "Many more rooms please". Make that change again only if they ask.';
    expect((await game.turn('/compact', {}, { passive: true })).facts!.note).not.toContain('Many more rooms');
    const next = await game.begin('What is a tide?', { readOnly: true, planTool: true });
    expect(next.facts!.note).toContain(told);
    // The same turn started again hears it again, another chat does not.
    expect(await game.keeper.startTurn({ projectId: 'game', run: next.run, agentId: 'codex', readOnly: true, planTool: true, passive: false })).toEqual(next.facts);
    const other = await game.begin('Go on', { conversation: 'second' });
    expect(other.facts!.note).not.toContain('Many more rooms');
    await game.finish(other);
    await game.finish(next);
    expect((await game.begin('Go on')).facts!.note).not.toContain('Many more rooms');
  });

  it('is told too when the turn that made it is undone', async () => {
    await open();
    const checkpoint = game.tick();
    await game.turn('Many more rooms please', { plan: mergeConflict });
    await game.keeper.restored('game', checkpoint);
    expect((await game.begin('Go on')).facts!.note).toContain('They had asked: "Many more rooms please"');
  });

  it('is not written over when it is far too long', async () => {
    await open();
    await game.turn('Write everything down', { plan: () => 'So many rooms. '.repeat(20_000) });
    expect((await game.view()).file).toEqual({ status: 'unreadable', problem: 'too-long', changes: [], hash: HASH, byAgent: true });
    expect((await game.begin('Go on')).facts!.note).toContain('Your last edit left `openpixo-plan.md` unreadable');
    expect(await game.readPlan()).toMatch(/^So many rooms\./u);
  });

  it('is told again when the turn that was told is stopped', async () => {
    await open();
    await game.turn('Add fog', { plan: mergeConflict });
    await game.keeper.resolveFile('game', 'restore', (await game.view()).file.hash);
    await game.turn('Go on', { status: 'canceled', reply: '' });
    const second = await game.begin('Go on, but slower');
    expect(second.facts!.note).toContain('They had asked: "Add fog"');
    await game.finish(second);
    expect((await game.begin('And now')).facts!.note).not.toContain('Add fog');
  });

  it('is forgotten once the user put the file right by hand', async () => {
    await open();
    const before = await game.readPlan();
    await game.turn('Tidy the plan', { plan: mergeConflict });
    await writeFile(game.planFile(), before);
    expect((await game.view()).file.status).toBe('same');
    expect((await game.begin('Go on')).facts!.note).not.toContain('unreadable');
  });
});

describe('the file itself', () => {
  it('lists the newest 40 changes, and the page all of them', async () => {
    await open();
    for (let i = 1; i <= 42; i += 1) await game.turn(`Call it wind ${i}`, { plan: text => text.replace(/Wind(?: \d+)? pushes/u, `Wind ${i} pushes`), wrote: ['src/main.ts'] });
    expect((await game.view()).changes).toHaveLength(42);
    const text = await game.readPlan();
    expect(text.match(/^- Changed stage/gmu)).toHaveLength(40);
    expect(text).toContain('"Call it wind 42"');
    expect(text).not.toContain('"Call it wind 2"');
  });

  it('is written again when it is gone', async () => {
    await open();
    const before = await game.readPlan();
    await rm(game.planFile());
    expect((await game.view()).file.status).toBe('missing');
    const turn = await game.begin('Go on');
    expect(turn.facts!.note).not.toContain('edited outside');
    expect(await game.readPlan()).toBe(before);
    // Deleted during a turn: the plan stays, and the end of the turn writes it again.
    await rm(game.planFile());
    await game.finish(turn);
    expect(titles(await game.view())).toEqual(['Crossing', 'Storm', 'Dawn']);
    expect(await game.readPlan()).toBe(before);
  });

  it('keeps an older plan it finds when the user approves a new one', async () => {
    await open({ approve: false });
    await mkdir(game.folder(), { recursive: true });
    await writeFile(game.planFile(), 'Three evenings of ideas.');
    await game.keeper.approved('game');
    expect(await game.readPlan()).toContain('## Stage 1: Crossing <!-- s1 -->');
    expect(await readFile(path.join(game.folder(), 'openpixo-plan.old.md'), 'utf8')).toBe('Three evenings of ideas.');
    // The app's own file is replaced in its place from then on.
    await game.keeper.mark('game', 's1', true);
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'No wind at all.'));
    await accept();
    await game.editPlan(text => text.replace('No wind at all.', 'Hail.'));
    await game.keeper.resolveFile('game', 'restore');
    expect((await readdir(game.folder())).sort()).toEqual([GAME_PLAN_FILE, 'openpixo-plan.old.md']);
  });

  it('of another folder is kept too when the user prefers the app\'s copy, and taken over when they accept it', async () => {
    await open();
    const theirs = '# Their plan\n\n## Stage 1: Racing <!-- s1 -->\n\nCars.\n';
    for (const resolution of ['restore', 'accept'] as const) {
      const other = path.join(game.root, `other-${resolution}`);
      await mkdir(other);
      await writeFile(path.join(other, GAME_PLAN_FILE), theirs);
      game.patchMetadata({ baseDir: other });
      await game.keeper.resolveFile('game', resolution, (await game.view()).file.hash);
      expect((await readdir(other)).sort()).toEqual(resolution === 'restore' ? [GAME_PLAN_FILE, 'openpixo-plan.old.md'] : [GAME_PLAN_FILE]);
    }
    expect(titles(await game.view())).toEqual(['Racing']);
  });

  it('follows the game into an empty folder and never goes into another game\'s', async () => {
    await open();
    const other = path.join(game.root, 'other-game'), empty = path.join(game.root, 'empty');
    await mkdir(other);
    await writeFile(path.join(other, 'main.js'), 'their game');
    await mkdir(empty);
    game.patchMetadata({ baseDir: other });
    await game.turn('Go on');
    await game.keeper.mark('game', 's1', true);
    await expect(readFile(path.join(other, GAME_PLAN_FILE))).rejects.toThrow('ENOENT');
    expect((await game.view()).file.status).toBe('missing');
    game.patchMetadata({ baseDir: empty });
    await game.turn('Go on');
    await expect(readFile(path.join(empty, GAME_PLAN_FILE), 'utf8')).resolves.toContain('## Stage 1: Crossing');
  });

  it('of another game is asked about, not replaced', async () => {
    await open();
    const other = path.join(game.root, 'other-game'), theirs = '# Their plan\n\n## Stage 1: Racing <!-- s1 -->\n\nCars.\n';
    await mkdir(other);
    await writeFile(path.join(other, 'main.js'), 'their game');
    await writeFile(path.join(other, GAME_PLAN_FILE), theirs);
    game.patchMetadata({ baseDir: other });
    await game.turn('Go on');
    await game.keeper.next('game');
    expect((await game.view()).file.status).toBe('changed');
    await expect(readFile(path.join(other, GAME_PLAN_FILE), 'utf8')).resolves.toBe(theirs);
  });

  it('that cannot be written costs no progress, and is written when it can be', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await open({ approve: false });
    const folder = path.join(game.root, 'unplugged');
    game.patchMetadata({ baseDir: folder });
    await game.keeper.approved('game');
    expect((await game.keeper.mark('game', 's1', true)).stages[0]!.state).toBe('done');
    const turn = await game.begin('Go on');
    expect(turn.facts!.note).toContain('Stage 2 of 3, "Storm", is next');
    await mkdir(folder);
    await game.finish(turn);
    expect(await game.readPlan()).toContain('> OpenPixo: finished');
    expect((await game.view()).file.status).toBe('same');
  });
});

describe('a plan file another program holds', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  const noWind = () => game.turn('No wind at all please', { plan: text => text.replace('Wind pushes every jump.', 'No wind at all.') });

  it('does not bring back what the user took back meanwhile', async () => {
    await open();
    await noWind();
    held.writing = true;
    const back = await game.keeper.decide('game', 'c1', 'take-back');
    expect(back).toMatchObject({ changes: [{ state: 'taken-back' }], file: { status: 'same' } });
    expect(await game.readPlan()).toContain('No wind at all.');
    held.writing = false;
    const { facts } = await game.begin('Go on');
    expect(facts!.approvedPlan).toContain('Wind pushes every jump.');
    expect(facts!.note).not.toContain('edited outside');
    expect((await game.view()).changes).toMatchObject([{ id: 'c1', state: 'taken-back' }]);
    expect(await game.readPlan()).toContain('Wind pushes every jump.');
  });

  it('does not bring back an undone turn or a dropped stage', async () => {
    await open();
    const checkpoint = game.tick();
    await noWind();
    held.writing = true;
    await game.keeper.restored('game', checkpoint);
    held.writing = false;
    await game.turn('Go on');
    expect((await game.view()).changes).toMatchObject([{ state: 'undone' }]);

    await game.turn('Drop the dawn', { plan: text => text.replace(/## Stage 3: Dawn[\s\S]*?(?=\n<!-- openpixo:changes)/u, '') });
    const [drop] = (await game.view()).changes;
    held.writing = true;
    await game.keeper.decide('game', drop!.id, 'approve');
    held.writing = false;
    await game.turn('Go on');
    expect(titles(await game.view())).toEqual(['Crossing', 'Storm']);
    expect(await game.readPlan()).not.toContain('Dawn <!--');
  });

  it('does not keep the plan from going back with the game when it cannot even be read', async () => {
    await open();
    const checkpoint = game.tick();
    await noWind();
    held.reading = true;
    await game.keeper.restored('game', checkpoint);
    held.reading = false;
    const { facts } = await game.begin('Go on');
    expect(facts!.approvedPlan).toContain('Wind pushes every jump.');
    expect((await game.view()).changes).toMatchObject([{ state: 'undone' }]);
    expect(await game.readPlan()).toContain('Wind pushes every jump.');
  });

  it('is asked about when it stays held and a turn edits the old text', async () => {
    await open();
    await noWind();
    held.writing = true;
    await game.keeper.decide('game', 'c1', 'take-back');
    const turn = await game.begin('Please add a harbour');
    await game.work(turn, { plan: HARBOUR });
    held.writing = false;
    await game.finish(turn);
    const view = await game.view();
    expect(view.changes).toMatchObject([{ id: 'c1', state: 'taken-back' }]);
    expect(view.file).toMatchObject({ status: 'changed' });
  });

  it('is asked about too when that turn could not even read the old text', async () => {
    await open();
    await noWind();
    held.writing = true;
    await game.keeper.decide('game', 'c1', 'take-back');
    Object.assign(held, { reading: true, writing: false });
    const turn = await game.begin('Please add a harbour');
    held.reading = false;
    await game.finish(turn, { plan: HARBOUR });
    expect(await game.view()).toMatchObject({ file: { status: 'changed' }, changes: [{ id: 'c1', state: 'taken-back' }] });
  });

  it('is read at the end of the turn when it could not be read at its start', async () => {
    await open();
    await noWind();
    held.reading = true;
    const turn = await game.begin('Start building');
    held.reading = false;
    expect(turn.facts!.approvedPlan).toContain('No wind at all.');
    expect(turn.facts!.note).toContain('Stage 1 of 3, "Crossing", is next');
    await game.finish(turn, { plan: text => built('s1')(HARBOUR(text)), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    const view = await game.view();
    expect(view.stages[0]!.state).toBe('ready');
    expect(view.changes).toMatchObject([{ kind: 'add', runId: turn.run.id, request: { text: 'Start building' } }, { id: 'c1' }]);
  });

  it('costs a turn neither its edit nor what it reported when it could not be read at its end', async () => {
    await open();
    await buildFirst();
    await game.keeper.mark('game', 's1', true);
    const turn = await game.begin('The rocks should be slippery');
    await game.work(turn, { plan: text => text.replace('One rock field and one tide.', 'One slippery rock field and one tide.') });
    held.reading = true;
    game.stop(turn, { reply: 'It is in the plan.' });
    await expect(game.keeper.endRun(turn.run)).rejects.toThrow('held');
    // The next turn starts all the same, and no other chat is building.
    const next = await game.begin('Start the storm');
    held.reading = false;
    expect(next.facts!.note).not.toContain('Another chat is building');
    // It reported that it wrote only the plan, so its change is still to be built.
    expect((await game.view()).changes).toMatchObject([{ title: 'Crossing', state: 'applied', runId: turn.run.id, request: { text: 'The rocks should be slippery' } }]);
    await game.finish(next, { plan: built('s2'), wrote: ['src/storm.ts'], played: true, reply: 'Stage 2 of 3: Storm\nStage complete.' });
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['done', 'ready', 'todo']);
  });
});

describe('several turns of one game', () => {
  it('lets one of two chats finish a stage and tells the other', async () => {
    await open();
    const first = await game.begin('Start building');
    const second = await game.begin('Fix the title', { conversation: 'second' });
    expect(first.facts!.note).not.toContain('Another chat is building');
    expect(second.facts!.note).toContain('Another chat is building this game right now');
    await game.finish(second, { plan: built('s1'), wrote: ['src/title.ts'], played: true, reply: STAGE_1_DONE });
    expect((await game.view()).stages[0]!.state).toBe('todo');
    await game.finish(first, { wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    expect((await game.view()).stages[0]!.state).toBe('ready');
  });

  it('lists a change under the message of the chat that made it, whichever ends first', async () => {
    await open();
    const planner = await game.begin('Please add a harbour');
    const asker = await game.begin('How do I jump?', { conversation: 'second' });
    await game.work(planner, { plan: HARBOUR });
    await game.finish(asker, { reply: 'With the space bar.' });
    await game.finish(planner, { reply: 'It waits for your yes.' });
    expect((await game.view()).changes).toMatchObject([{ kind: 'add', title: 'Harbour', runId: planner.run.id, request: { text: 'Please add a harbour', conversationId: 'chat' } }]);
    expect((await game.view()).file.status).toBe('same');
  });

  it('takes an edit back that the other chat takes back, although the file then reads as before', async () => {
    await open();
    const first = await game.begin('No wind please'), second = await game.begin('Keep the wind', { conversation: 'second' });
    const before = await game.readPlan();
    await game.finish(first, { plan: text => text.replace('Wind pushes every jump.', 'No wind at all.') });
    await game.finish(second, { plan: () => before });
    expect((await game.view()).stages[1]!.text).toContain('Wind pushes every jump.');
  });

  it('opens nothing for a run the user stopped while it was being prepared', async () => {
    await open();
    const run = { id: 'stopped', projectId: 'game', conversationId: game.conversation('chat'), assistantMessageId: null, status: 'canceled', terminalAt: game.now() };
    await game.keeper.endRun(run);
    const facts = await game.keeper.startTurn({ projectId: 'game', run, agentId: 'codex', readOnly: false, planTool: false, passive: false });
    expect(facts!.approvedPlan).toContain('Stage 1: Crossing');
    expect((await game.begin('Go on')).facts!.note).not.toContain('stopped before it ended');
  });

  it('counts a run once when its start is prepared again', async () => {
    await open();
    const turn = await game.begin('Start building');
    const again = await game.keeper.startTurn({ projectId: 'game', run: turn.run, agentId: 'codex', readOnly: false, planTool: false, passive: false });
    expect(again).toEqual(turn.facts);
    await game.finish(turn, { plan: text => built('s1')(HARBOUR(text)), wrote: ['src/main.ts'], played: true, reply: STAGE_1_DONE });
    const view = await game.view();
    expect(view.changes).toHaveLength(1);
    expect(view.stages[0]!.state).toBe('ready');
    await game.keeper.endRun(turn.run);
    expect((await game.view()).changes).toHaveLength(1);
  });

  it('leaves nothing open after a summary of the chat or a turn without tools', async () => {
    await open();
    const { facts } = await game.begin('/compact', { passive: true });
    expect(facts!.note).toContain('This turn cannot change files');
    // Nothing waits for that turn: an edit made now is an edit from outside.
    await game.editPlan(HARBOUR);
    expect((await game.begin('Go on', { conversation: 'second' })).facts!.note).toContain('was edited outside a turn');
  });
});

describe('a run the daemon lost', () => {
  const lose = async () => {
    const turn = await game.begin('Please add a harbour');
    await game.work(turn, { plan: HARBOUR });
    game.stop(turn, { reply: 'It waits for your yes.' });
    game.restart();
    return turn;
  };

  it('is settled when the page asks for the plan', async () => {
    await open();
    const { run } = await lose();
    expect(await game.view()).toMatchObject({ file: { status: 'same' }, changes: [{ kind: 'add', state: 'waiting', runId: run.id, request: { text: 'Please add a harbour' } }] });
  });

  it('is settled before the next turn, whose message is not its reason', async () => {
    await open();
    await lose();
    const { facts } = await game.begin('Make the title bigger');
    expect(facts!.note).toContain('the new stage "Harbour"');
    expect(facts!.note).not.toContain('edited outside');
    expect((await game.view()).changes).toMatchObject([{ kind: 'add', request: { text: 'Please add a harbour' } }]);
  });

  it('counts from its own end, so undoing a later turn keeps it', async () => {
    await open();
    await lose();
    const checkpoint = game.tick();
    const later = await game.turn('Make it windier', { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.') });
    expect(later.facts).not.toBeNull();
    await game.keeper.restored('game', checkpoint);
    const view = await game.view();
    expect(titles(view)).toContain('Harbour');
    expect(view.changes.map(change => [change.kind, change.state])).toEqual([['edit', 'undone'], ['add', 'waiting']]);
  });

  it('is read from what it had streamed when the daemon stopped', async () => {
    await open();
    await buildFirst();
    const turn = await game.begin('Go on to the storm');
    appendMessageAgentEvents(game.db, turn.run.assistantMessageId!, [{ kind: 'text', text: 'Stage 2 of 3: Storm\nThe wind is in' }]);
    game.db.prepare(`UPDATE messages SET run_status = 'failed', ended_at = ? WHERE id = ?`).run(game.tick(), turn.run.assistantMessageId);
    game.restart();
    expect(states(await game.view())).toEqual([[1, 'Crossing', 'done'], [2, 'Storm', 'doing'], [3, 'Dawn', 'todo']]);
    expect((await game.begin('Go on')).facts!.note).toContain('stopped before it ended');
  });

  it('has the user look again when it ends between the page and their click', async () => {
    await open();
    await game.turn('More rocks', { plan: text => text.replace('Pictures: 4', 'Pictures: 8') });
    const [shown] = (await game.view()).changes;
    const turn = await game.begin('Even more');
    await game.work(turn, { plan: text => text.replace('Pictures: 8', 'Pictures: 40') });
    game.stop(turn);
    // Nobody has read the plan since that turn ended.
    await expect(game.keeper.decide('game', shown!.id, 'approve')).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect((await game.view()).changes[0]).toMatchObject({ state: 'waiting', pictures: { after: 40 } });
    expect((await game.keeper.decide('game', shown!.id, 'approve')).changes[0]).toMatchObject({ state: 'applied' });
  });

  it('takes a yes only for the change as it was shown', async () => {
    await open();
    await game.turn('More rocks', { plan: text => text.replace('Pictures: 4', 'Pictures: 8') });
    const [shown] = (await game.view()).changes;
    await game.turn('Even more', { plan: text => text.replace('Pictures: 8', 'Pictures: 40') });
    await expect(game.keeper.decide('game', shown!.id, 'approve', shown!.after)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    const [now] = (await game.view()).changes;
    expect(now).toMatchObject({ id: shown!.id, state: 'waiting', pictures: { after: 40 } });
    expect((await game.keeper.decide('game', now!.id, 'approve', now!.after)).changes[0]).toMatchObject({ state: 'applied' });
  });

  it('is not what a run is while its end is still being written down', async () => {
    await open();
    await buildFirst();
    await game.keeper.mark('game', 's1', true);
    const turn = await game.begin('The rocks should be slippery');
    await game.work(turn, { plan: text => text.replace('One rock field and one tide.', 'One slippery rock field and one tide.') });
    // The page asks just as the run ends, and is first in the queue.
    const asked = game.keeper.view('game');
    game.stop(turn, { reply: 'It is in the plan.' });
    await game.keeper.endRun(turn.run);
    // The run reported that it wrote only the plan, so the change is not in the game.
    expect((await asked)!.changes[0]).toMatchObject({ state: 'applied', canTakeBack: true });
    expect((await game.view()).changes[0]).toMatchObject({ state: 'applied', canTakeBack: true });
  });
});

describe('what a conversation is told', () => {
  it('keeps the plan it started with and names what changed since', async () => {
    await open();
    const first = await game.turn('Please add a harbour', { plan: HARBOUR });
    game.resume();
    await game.keeper.decide('game', (await game.view()).changes[0]!.id, 'approve');
    const next = await game.turn('Go on');
    expect(next.facts!.approvedPlan).toBe(first.facts!.approvedPlan);
    expect(next.facts!.approvedPlan).not.toContain('Harbour');
    expect(next.facts!.note).toContain('Changed since your instructions: stage 4, "Harbour" was added:\n"""\nThe boats come home.\n"""');

    const fresh = await game.begin('Go on', { conversation: 'second' });
    expect(fresh.facts!.approvedPlan).toContain('Stage 4: Harbour');
    expect(fresh.facts!.approvedPlan).not.toMatch(/<!--|> OpenPixo/u);
    expect(fresh.facts!.note).not.toContain('Changed since');
  });

  it('starts from the current plan when another agent, or a new session, takes over the chat', async () => {
    await open();
    await game.turn('Please add a harbour', { plan: HARBOUR });
    game.resume();
    await game.keeper.decide('game', (await game.view()).changes[0]!.id, 'approve');
    const other = await game.begin('Go on', { agent: 'claude' });
    expect(other.facts!.approvedPlan).toContain('Harbour');
    expect(other.facts!.note).not.toContain('Changed since');
  });
});

describe('a Plan mode turn', () => {
  const plan = { readOnly: true, planTool: true };

  it('changes the plan through the planning tool, under the user\'s message', async () => {
    await open();
    const turn = await game.begin('Please add a harbour', plan);
    expect(turn.facts!.note).toContain('`pixo_plan` action `planEdit`');
    const file = await game.keeper.edit('game', turn.run.id, { find: 'The lamp goes out and the sun comes up.', replace: 'The lamp goes out and the sun comes up.\n\n## Stage 4: Harbour\n\nThe boats come home.' });
    expect(file).toMatchObject({ status: 'changed', changes: [{ kind: 'add', title: 'Harbour' }] });
    await game.finish(turn, { reply: 'It waits for your yes.' });
    expect((await game.view()).changes).toMatchObject([{ kind: 'add', state: 'waiting', runId: turn.run.id, request: { text: 'Please add a harbour' } }]);
  });

  it('never finishes a stage or claims a change is built', async () => {
    await open();
    await buildFirst();
    await game.keeper.mark('game', 's1', true);
    const turn = await game.begin('The rocks should be slippery', plan);
    await game.keeper.edit('game', turn.run.id, { find: 'One rock field', replace: 'One slippery rock field' });
    await game.finish(turn, { played: true, reply: 'Stage 2 of 3: Storm\nStage complete.' });
    const view = await game.view();
    expect(states(view).map(stage => stage[2])).toEqual(['done', 'todo', 'todo']);
    expect(view.changes[0]).toMatchObject({ kind: 'edit', state: 'applied' });
  });

  it('keeps its message beside another chat that ends first', async () => {
    await open();
    const turn = await game.begin('Please add a harbour', plan);
    const builder = await game.begin('Start building', { conversation: 'second' });
    // Reading together with a turn that changes nothing does not stop the other from building.
    expect(builder.facts!.note).not.toContain('Another chat is building');
    await game.keeper.edit('game', turn.run.id, { find: 'the sun comes up.', replace: 'the sun comes up.\n\n## Stage 4: Harbour\n\nThe boats come home.' });
    await game.finish(builder, { wrote: ['src/main.ts'], reply: 'Half way.' });
    await game.finish(turn);
    expect((await game.view()).changes).toMatchObject([{ kind: 'add', runId: turn.run.id, request: { text: 'Please add a harbour' } }]);
  });

  it('refuses a passage that is not there, occurs twice or leaves no plan, and changes nothing', async () => {
    await open();
    const before = await game.readPlan();
    const { run } = await game.begin('Change the plan', plan);
    const edit = (find: string, replace: string) => game.keeper.edit('game', run.id, { find, replace });
    await expect(edit('Pictures: 12', 'Pictures: 13')).rejects.toMatchObject({ status: 422, message: expect.stringContaining('is not in openpixo-plan.md') });
    await expect(edit('not started', 'finished')).rejects.toMatchObject({ status: 422, message: expect.stringContaining('more than once') });
    await expect(edit(before, 'Nothing')).rejects.toMatchObject({ status: 422, message: expect.stringContaining('no-stages') });
    expect(await game.readPlan()).toBe(before);
  });

  it('finds a passage whatever line ends the file or the passage has', async () => {
    await open();
    await writeFile(game.planFile(), (await game.readPlan()).replaceAll('\n', '\r\n'));
    const { run, facts } = await game.begin('Change the plan', plan);
    expect(facts!.note).not.toContain('edited outside');
    await game.keeper.edit('game', run.id, { find: 'Wind pushes every jump.\nPictures: 3', replace: 'Wind pushes twice as hard.\r\nPictures: 3' });
    await game.keeper.edit('game', run.id, { find: 'One rock field and one tide.\r\nPictures: 4', replace: 'One tide.\nPictures: 4' });
    expect(await game.readPlan()).not.toContain('\r');
    expect(await game.readPlan()).toContain('Wind pushes twice as hard.\nPictures: 3');
  });

  it('is not why a file it could not write reads differently', async () => {
    await open();
    const asked = await game.begin('What is a tide?', plan);
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'My own words.'));
    await game.finish(asked, { reply: 'The sea going up and down.' });
    expect(await game.view()).toMatchObject({ changes: [], file: { status: 'changed', changes: [{ title: 'Storm' }] } });
    await game.keeper.resolveFile('game', 'restore');

    // Nor when it did change the plan and someone went on from there.
    const turn = await game.begin('More wind please', plan);
    await game.keeper.edit('game', turn.run.id, { find: 'Wind pushes every jump.', replace: 'Wind pushes twice as hard.' });
    await game.editPlan(text => text.replace('One rock field', 'My own rock field'));
    await game.finish(turn);
    expect((await game.view()).changes).toEqual([]);
    expect((await game.view()).file.changes.map(change => change.title)).toEqual(['Crossing', 'Storm']);
  });

  it('keeps its change after a restart, and the file is written again when nothing changed', async () => {
    await open();
    const turn = await game.begin('More wind please', plan);
    await game.keeper.edit('game', turn.run.id, { find: 'Wind pushes every jump.', replace: 'Wind pushes twice as hard.' });
    game.stop(turn);
    game.restart();
    expect(await game.view()).toMatchObject({ file: { status: 'same' }, changes: [{ title: 'Storm', runId: turn.run.id, request: { text: 'More wind please' } }] });
    const asked = await game.begin('What is a tide?', plan);
    await rm(game.planFile());
    await game.finish(asked);
    expect((await game.view()).file.status).toBe('same');
  });

  it('waits for the user when the file was edited outside', async () => {
    await open();
    await game.editPlan(HARBOUR);
    const { run } = await game.begin('Change the plan', plan);
    await expect(game.keeper.edit('game', run.id, { find: 'Wind', replace: 'Hail' })).rejects.toMatchObject({ status: 409 });
  });

  it('writes a missing file before it edits it', async () => {
    await open();
    const { run } = await game.begin('Change the plan', plan);
    await rename(game.planFile(), `${game.planFile()}.bak`);
    await game.keeper.edit('game', run.id, { find: 'Wind pushes', replace: 'Hail pushes' });
    expect(await game.readPlan()).toContain('Hail pushes every jump.');
  });
});

describe('a game approved before the app kept its progress', () => {
  const reply = (id: string, content: string, runStatus = 'succeeded') =>
    upsertMessage(game.db, game.conversation('chat'), { id, role: 'assistant', content, runId: `run-${id}`, runStatus, createdAt: game.tick() });

  it('takes it from the chats, and the first turn writes the file', async () => {
    await open({ approve: false });
    reply('m1', LIGHTHOUSE_PLAN);
    reply('m2', STAGE_1_DONE);
    reply('m3', 'Stage 2 of 3: Storm\nHalf way.');
    reply('m4', 'Stage 3 of 3: Dawn\nStage complete.', 'failed');
    reply('m5', 'Stage 3 of 3: Dawn\nStage complete.\n');
    // A summary of the chat repeats old labels and proves nothing.
    expect(recordConversationCompaction(game.db, { conversationId: 'chat', assistantMessageId: 'm5', status: 'succeeded' })).toBe(true);
    const view = await game.view();
    expect(states(view)).toEqual([[1, 'Crossing', 'done'], [2, 'Storm', 'doing'], [3, 'Dawn', 'todo']]);
    expect(view).toMatchObject({ fromChats: true, file: { status: 'missing' } });
    await expect(game.readPlan()).rejects.toThrow('ENOENT');

    const { facts } = await game.turn('Go on', { plan: built('s2'), wrote: ['src/storm.ts'], played: true, reply: 'Stage 2 of 3: Storm\nStage complete.' });
    expect(facts!.note).toContain('Finished stages were worked out from the chats');
    expect(states(await game.view())).toEqual([[1, 'Crossing', 'done'], [2, 'Storm', 'ready'], [3, 'Dawn', 'todo']]);
    expect(await game.readPlan()).toContain('## Stage 2: Storm <!-- s2 -->\n\n> OpenPixo: built, the user is trying it');
  });

  /** Two stages built before the update; `between` is a moment before the second. */
  const older = async () => {
    await open({ approve: false });
    const end = (id: string) => game.db.prepare('UPDATE messages SET ended_at = ? WHERE id = ?').run(game.tick(), id);
    reply('m1', STAGE_1_DONE); end('m1');
    const between = game.tick();
    reply('m2', 'Stage 2 of 3: Storm\nStage complete.'); end('m2');
    return between;
  };

  it.each([['before the app kept a record', false], ['after a first turn with one', true]])('goes back with a turn from before the update, %s, and forth again', async (_name, turned) => {
    const between = await older();
    if (turned) await game.turn('What is a tide?', { reply: 'The sea going up and down.' });
    const backup = game.tick();
    game.tick();
    await game.keeper.restored('game', between);
    const view = await game.view();
    expect(states(view).map(stage => stage[2])).toEqual(['ready', 'todo', 'todo']);
    expect(view.fromChats).toBe(true);
    game.tick();
    await game.keeper.restored('game', backup);
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['done', 'ready', 'todo']);
  });

  it('goes back too when the user\'s own mark is the first thing the app keeps of it', async () => {
    await open({ approve: false });
    await game.turn('Start', { wrote: ['src/main.ts'], reply: STAGE_1_DONE }, { passive: true });
    const between = game.tick();
    await game.turn('Go on', { wrote: ['src/storm.ts'], reply: 'Stage 2 of 3: Storm\nWind.\nStage complete.' }, { passive: true });
    game.db.prepare('DELETE FROM game_plan_versions').run();
    game.db.prepare('DELETE FROM game_plan_records').run();
    game.tick();
    await game.keeper.mark('game', 's2', true);
    await game.keeper.restored('game', between);
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['ready', 'todo', 'todo']);
  });

  it('keeps what the user marked since for a moment after that', async () => {
    await older();
    await game.keeper.mark('game', 's2', true);
    const checkpoint = game.tick();
    await game.turn('Go on', { wrote: ['src/dawn.ts'], reply: 'Stage 3 of 3: Dawn\nHalf way.' });
    await game.keeper.restored('game', checkpoint);
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['done', 'done', 'todo']);
  });
});

describe('undo', () => {
  it('takes the plan back with the game and keeps what was asked for as not done', async () => {
    await open();
    await buildFirst();
    const before = await game.readPlan(), checkpoint = game.tick();
    await game.turn('Add a harbour and go on', { plan: HARBOUR, wrote: ['src/storm.ts'], reply: 'Stage 2 of 3: Storm\nHalf way.' });
    expect(states(await game.view()).map(stage => stage[2])).toEqual(['done', 'doing', 'todo', 'todo']);
    await game.keeper.restored('game', checkpoint);
    const view = await game.view();
    expect(states(view)).toEqual([[1, 'Crossing', 'ready'], [2, 'Storm', 'todo'], [3, 'Dawn', 'todo']]);
    expect(view.changes).toMatchObject([{ kind: 'add', title: 'Harbour', state: 'undone', canTakeBack: false, request: { text: 'Add a harbour and go on' } }]);
    expect(view.file.status).toBe('same');
    expect((await game.readPlan()).split('<!-- openpixo:changes -->')[0]!.trim()).toBe(before.trim());
  });

  it('keeps what another chat did at the same time, as the game keeps its files', async () => {
    await open();
    const checkpoint = game.tick();
    const undone = await game.begin('Make it windier');
    const kept = await game.begin('Please add a harbour', { conversation: 'second' });
    await game.finish(undone, { plan: text => text.replace('Wind pushes every jump.', 'Wind pushes twice as hard.') });
    await game.finish(kept, { plan: HARBOUR });
    await game.keeper.restored('game', checkpoint, [kept.run.id]);
    const view = await game.view();
    expect(view.changes.map(change => [change.title, change.state])).toEqual([['Harbour', 'waiting'], ['Storm', 'undone']]);
    expect(view.stages.map(stage => [stage.number, stage.title, stage.text.split('\n')[0]])).toEqual([
      [1, 'Crossing', 'One rock field and one tide.'], [2, 'Storm', 'Wind pushes every jump.'], [3, 'Dawn', 'The lamp goes out and the sun comes up.'], [null, 'Harbour', 'The boats come home.']]);
    expect(view.file.status).toBe('same');
  });

  it('brings a readable file back when the undone turn broke it', async () => {
    await open();
    const before = await game.readPlan(), checkpoint = game.tick();
    await game.turn('Tidy the plan', { plan: mergeConflict });
    await game.keeper.restored('game', checkpoint);
    expect((await game.view()).file.status).toBe('same');
    expect(await game.readPlan()).toBe(before);
  });

  it('leaves the user\'s own edit of the file for them to decide', async () => {
    await open();
    const checkpoint = game.tick();
    await game.turn('Please add a harbour', { plan: HARBOUR });
    await game.editPlan(text => text.replace('Wind pushes every jump.', 'My own words about wind.'));
    await game.keeper.restored('game', checkpoint);
    expect(await game.readPlan()).toContain('My own words about wind.');
    const view = await game.view();
    expect(titles(view)).toEqual(['Crossing', 'Storm', 'Dawn']);
    expect(view.file.status).toBe('changed');
  });

  it('goes back no further than the approved plan', async () => {
    await open();
    await game.turn('Please add a harbour', { plan: HARBOUR });
    await game.keeper.restored('game', 0);
    expect(titles(await game.view())).toEqual(['Crossing', 'Storm', 'Dawn']);
  });
});

describe('a copied game', () => {
  const copy = () => {
    insertProject(game.db, { id: 'copy', name: 'Copy', createdAt: game.now(), updatedAt: game.now(), metadata: game.project().metadata });
    game.conversation('copy-chat', 'copy');
  };

  it('keeps the plan, its progress and its changes, and goes its own way', async () => {
    await open();
    await buildFirst();
    await game.turn('Please add a harbour', { plan: HARBOUR });
    copy();
    await mkdir(game.folder('copy'), { recursive: true });
    await writeFile(path.join(game.folder('copy'), GAME_PLAN_FILE), await game.readPlan());
    game.events.length = 0;
    await game.keeper.copied('game', 'copy');
    expect(game.events).toMatchObject([{ projectId: 'copy' }]);
    const copied = (await game.keeper.view('copy'))!;
    expect(states(copied)).toEqual(states(await game.view()));
    expect(copied).toMatchObject({ file: { status: 'same' }, changes: [{ state: 'waiting', request: { text: 'Please add a harbour' } }] });
    await game.keeper.mark('copy', 's1', true);
    expect((await game.view()).stages[0]!.state).toBe('ready');
  });

  it('keeps the progress of an older game that has no record yet', async () => {
    await open({ approve: false });
    upsertMessage(game.db, game.conversation('chat'), { id: 'm1', role: 'assistant', content: 'Stage 2 of 3: Storm\nStage complete.', runStatus: 'succeeded', createdAt: game.now() });
    copy();
    await game.keeper.copied('game', 'copy');
    expect(states((await game.keeper.view('copy'))!)).toEqual([[1, 'Crossing', 'done'], [2, 'Storm', 'ready'], [3, 'Dawn', 'todo']]);
  });

  it('has what a run that the daemon lost left in the plan, under its message', async () => {
    await open();
    const turn = await game.begin('Please add a harbour');
    await game.work(turn, { plan: HARBOUR });
    game.stop(turn);
    game.restart();
    copy();
    await mkdir(game.folder('copy'), { recursive: true });
    await writeFile(path.join(game.folder('copy'), GAME_PLAN_FILE), await game.readPlan());
    await game.keeper.copied('game', 'copy');
    expect(await game.keeper.view('copy')).toMatchObject({ file: { status: 'same' }, changes: [{ state: 'waiting', request: { text: 'Please add a harbour' } }] });
  });
});

describe('a deleted game', () => {
  it('does not come back as a folder when a run was still ending', async () => {
    await open();
    const turn = await game.begin('Start building');
    game.stop(turn);
    const back = game.keeper.leave('game');
    await rm(game.folder(), { recursive: true });
    await game.keeper.endRun(turn.run);
    await expect(readdir(game.folder())).rejects.toThrow('ENOENT');
    // The delete did not go through after all.
    back();
    await game.turn('Go on');
    expect(await game.readPlan()).toContain('## Stage 1: Crossing');

    const last = await game.begin('Go on'), folder = game.folder();
    await game.work(last, { plan: HARBOUR });
    game.stop(last);
    let compared!: (paths: null) => void;
    const ending = game.keeper.endRun(last.run, new Promise(resolve => { compared = resolve; }));
    await new Promise(resolve => setImmediate(resolve));
    await rm(folder, { recursive: true });
    deleteProject(game.db, 'game');
    compared(null);
    await ending;
    await expect(readdir(folder)).rejects.toThrow('ENOENT');
    expect(await game.keeper.view('game')).toBeNull();
  });

  it('leaves nothing to a new one that takes its id before the run is settled', async () => {
    await open();
    const turn = await game.begin('Start building'), metadata = game.project().metadata!;
    await game.work(turn, { plan: HARBOUR });
    game.stop(turn);
    let compared!: (paths: null) => void;
    const ending = game.keeper.endRun(turn.run, new Promise(resolve => { compared = resolve; }));
    await new Promise(resolve => setImmediate(resolve));
    deleteProject(game.db, 'game');
    insertProject(game.db, { id: 'game', name: 'Another', createdAt: game.tick(), updatedAt: game.now(), metadata: { ...metadata, gamePlan: { status: 'approved', startedAt: 1, approvedPlan: '### Stage 1: Desert\nSand.' } } });
    compared(null);
    await ending;
    expect(titles(await game.view())).toEqual(['Desert']);
  });
});
