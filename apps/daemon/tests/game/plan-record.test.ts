import { describe, expect, it } from 'vitest';
import { gamePlanFileNotes, readGamePlanFile, renderGamePlanFile, renderNextStageKickoff, type GamePlanChange, type GamePlanChangeState } from '@openpixo/contracts';
import {
  applyPlanEdit, approvedStages, approvePlanChange, marksFromReplies, markPlanStage, newPlanRecord, planEdit, planView, restorePlanRecord, settlePlanRun,
  takeBackPlanChange, toldChanges, withoutUnreadable, type GamePlanRecord, type PlanRunEnd,
} from '../../src/game/plan-record.js';

const MOTH = `Step 4 of 5: Plan

# Moth Courier

A moth carries letters by lamplight.

Stage 1: First flight

One street and one letter.

Pictures: 5

Stage 2: Rain

Drops knock the moth down.

Pictures: 4

Stage 3: Night market

Stalls that buy found stamps.

Pictures: 8

Stage 4: Sunrise

Title, pause and the ending.

---

Music: one quiet loop.

Ready for approval.`;

const CLOCK = `第 4 步 / 共 5 步：计划

**《修钟人》**：天亮前修好镇上所有的钟。

阶段 1：第一口钟

一间屋子，一口钟。

图片：4

阶段 2：钟楼

爬上去，别掉下来。

图片：6

---

没有配乐。

等待批准。`;

const TWELVE = `Step 4 of 5: Plan\n\nTwelve small islands.\n\n${Array.from({ length: 12 }, (_, i) => `Stage ${i + 1}: Island ${i + 1}\n\nIsland number ${i + 1}.`).join('\n\n')}\n\nReady for approval.`;

/** A stage's section of the file, from its heading to the next one. */
function section(text: string, title: string): { from: number; to: number } {
  const from = text.search(new RegExp(`^## .*${title} <!--`, 'mu'));
  if (from < 0) throw new Error(`No stage "${title}" in the file`);
  const next = text.slice(from + 3).search(/^(?:## |---$|<!-- openpixo)/mu);
  return { from, to: next < 0 ? text.length : from + 3 + next };
}
const cut = (title: string) => (text: string) => { const { from, to } = section(text, title); return text.slice(0, from) + text.slice(to); };
const addTo = (title: string, line: string) => (text: string) => { const { to } = section(text, title); return `${text.slice(0, to)}${line}\n\n${text.slice(to)}`; };
const put = (stage: string, where: { before?: string; after?: string }) => (text: string) => {
  const at = where.before ? section(text, where.before).from : section(text, where.after!).to;
  return `${text.slice(0, at)}${stage}\n\n${text.slice(at)}`;
};
const move = (title: string, before: string) => (text: string) => {
  const { from, to } = section(text, title), moved = text.slice(from, to), rest = text.slice(0, from) + text.slice(to), at = section(rest, before).from;
  return rest.slice(0, at) + moved + rest.slice(at);
};
const swap = (from: string, to: string) => (text: string) => text.replace(from, to);
const all = (...edits: Array<(text: string) => string>) => (text: string) => edits.reduce((now, edit) => edit(now), text);
const LETTERS = '## New stage: Bottled letters\n\nBottles drift down the canal.\n\nPictures: 2';

interface End {
  /** What the agent does to the plan file. */
  plan?: (text: string) => string;
  reply?: string;
  /** It wrote game files too. */
  built?: boolean;
  /** It wrote files no game loads, such as style samples. */
  painted?: boolean;
  failed?: boolean;
  unchecked?: PlanRunEnd['unchecked'];
  /** The pictures it put a screen beside. */
  compared?: string[];
  /** It deleted the file. */
  deleted?: boolean;
}

/** A plan whose file and record move on as `plan-keeper.ts` moves them, without a folder or a database. */
function openPlan(approved = MOTH) {
  let record = newPlanRecord(approved)!;
  let clock = 1000, count = 0, text = '';
  const messages = new Map<string, string>();
  const view = () => planView(record, { file: { status: 'same', problem: null, changes: [], hash: null }, checkedByUser: false });
  const parse = () => { let next = record.nextStage; return readGamePlanFile(text, record.document, () => `s${next++}`); };

  /** True after every step, whatever the step was. */
  function check(): void {
    const { stages, changes } = view();
    const approvedNow = approvedStages(record);
    expect(stages.filter(stage => stage.number !== null).map(stage => [stage.number, stage.id, stage.title, stage.text])).toEqual(approvedNow.map((stage, i) => [i + 1, stage.id, stage.title, stage.body]));
    expect(new Set(stages.map(stage => stage.id)).size).toBe(stages.length);
    expect(new Set(changes.map(change => change.id)).size).toBe(changes.length);
    for (const change of changes.filter(item => item.state === 'waiting')) {
      const stage = stages.find(item => item.id === change.stageId);
      expect(stage, `"${change.title}" waits in a plan without that stage`).toBeDefined();
      if (change.kind === 'add') expect(stage!.number).toBeNull();
      if (change.kind === 'edit') expect(stage!.text).toBe(change.before!.text);
    }
    for (const id of Object.keys(record.marks)) expect(stages.map(stage => stage.id)).toContain(id);
  }

  /** The app writes the file, and reads its own words back as no change at all. */
  function write(): void {
    text = renderGamePlanFile(record.document, gamePlanFileNotes(view()));
    const read = parse();
    expect(read.document).toEqual(record.document);
    expect(planEdit(record, read.document!).differences).toEqual([]);
  }
  const set = (next: GamePlanRecord | null) => {
    if (!next) throw new Error('refused');
    record = next;
    check();
    if (!record.runs.length && !record.unreadable) write();
  };
  const latest = (title: string, kind?: GamePlanChange['kind']) => {
    const found = view().changes.find(change => change.title === title && (!kind || change.kind === kind));
    if (!found) throw new Error(`No change to "${title}"`);
    return found;
  };
  write();

  const plan = {
    get record() { return record; },
    get text() { return text; },
    view, latest,
    stage: (title: string) => view().stages.find(stage => stage.title === title)!,
    /** `1 First flight: done`, and `- …` for a stage without a number. */
    stages: () => view().stages.map(stage => `${stage.number ?? '-'} ${stage.title}: ${stage.state}`),
    current: () => view().stages.find(stage => stage.id === view().currentStageId)?.title ?? null,
    /** Newest first. */
    changes: () => view().changes.map(change => `${change.kind} ${change.title}: ${change.state}`.replace('  ', ' ')),
    editFile(edit: (text: string) => string) { const after = edit(text); expect(after).not.toBe(text); text = after; },
    begin(message: string, options: { holds?: boolean; editedOutside?: boolean } = {}) {
      const runId = `run-${count += 1}`;
      messages.set(runId, message);
      record = { ...record, runs: [...record.runs, { runId, conversationId: 'chat', assistantMessageId: `reply-${count}`, holds: options.holds ?? true, editedOutside: options.editedOutside ?? false, told: toldChanges(record) }] };
      return runId;
    },
    end(runId: string, { plan: edit, reply = 'Done.', built = false, painted = false, failed = false, unchecked = [], compared = [], deleted = false }: End = {}) {
      if (edit) plan.editFile(edit);
      const read = parse();
      set(settlePlanRun(record, {
        runId, succeeded: !failed, at: clock += 10, reply, wrote: built || painted, changedGame: built, unchecked, compared,
        file: deleted ? { document: null, problem: 'missing' } : read.document ? read : { ...read, hash: 'broken' },
        request: { messageId: `message-${runId}`, conversationId: 'chat', text: messages.get(runId)! },
      }));
      return runId;
    },
    turn: (message: string, end: End = {}, options: { holds?: boolean; editedOutside?: boolean } = {}) => plan.end(plan.begin(message, options), end),
    /** A turn that builds a stage, writes how it came out and passes its checks. */
    build(title: string, message = 'Go on') {
      const stage = plan.stage(title), total = approvedStages(record).length;
      return plan.turn(message, { built: true, reply: `Stage ${stage.number} of ${total}: ${title}\nIt works.\nStage complete.`, ...(stage.built ? {} : { plan: addTo(title, `Built: ${title} as planned.`) }) });
    },
    approve: (title: string, kind?: GamePlanChange['kind']) => set(approvePlanChange(record, latest(title, kind).id)),
    takeBack: (title: string, kind?: GamePlanChange['kind']) => set(takeBackPlanChange(record, latest(title, kind).id)),
    /** What the next turn that builds still has to do. */
    work: () => view().changes.filter(change => change.work).map(change => `${change.work} ${change.kind} ${change.title}`.trim()),
    canTakeBack: (title: string, kind?: GamePlanChange['kind']) => latest(title, kind).canTakeBack,
    mark: (title: string, finished = true) => set(markPlanStage(record, plan.stage(title).id, finished)),
    /** The user's answer to an edit made outside a turn. */
    accept() { set(applyPlanEdit(record, parse().document!, { at: clock += 10, runId: null, request: null, accepted: true })); },
    /** The game goes back to how it was when the record read `earlier`. */
    undoTo: (earlier: GamePlanRecord, keep: string[] = []) => set(restorePlanRecord(record, JSON.parse(JSON.stringify({ ...earlier, runs: [], file: null })) as GamePlanRecord, new Set(keep))),
  };
  return plan;
}

const NOT_BEGUN = ['1 First flight: todo', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo'];

describe('the first record of an approved plan', () => {
  it('has nothing begun and starts at the first stage', () => {
    const plan = openPlan();
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.current()).toBe('First flight');
    expect(plan.view().stages.map(stage => stage.pictures)).toEqual([5, 4, 8, null]);
    expect(openPlan(CLOCK).stages()).toEqual(['1 第一口钟: todo', '2 钟楼: todo']);
  });

  it('is not made for a plan without numbered stages', () => {
    expect(newPlanRecord('We will make a small platformer.')).toBeNull();
    expect(newPlanRecord(undefined)).toBeNull();
  });

  const fromChats = (approved: string, replies: string[]) => {
    const { document } = newPlanRecord(approved)!, marks = marksFromReplies(document, replies);
    return document.stages.map(stage => marks[stage.id]?.state ?? 'todo');
  };

  it('reads how far an older game has come from the replies of all its chats', () => {
    const planning = 'Here is the plan.\n\nStage 4 of 4: Sunrise\nTitle and ending.';
    const first = 'Stage 1 of 4: First flight\nThe street is in.\nStage complete.';
    expect(fromChats(MOTH, [])).toEqual(['todo', 'todo', 'todo', 'todo']);
    expect(fromChats(MOTH, [planning])).toEqual(['todo', 'todo', 'todo', 'todo']);
    expect(fromChats(MOTH, [planning, first])).toEqual(['ready', 'todo', 'todo', 'todo']);
    // Stage 2 went on in another chat, and the first chat was used once more after it.
    expect(fromChats(MOTH, [planning, first, 'Stage 2 of 4: Rain\nHalf way.', 'Stage 1 of 4: First flight\nThe street lamp is fixed.'])).toEqual(['done', 'doing', 'todo', 'todo']);
    expect(fromChats(CLOCK, ['阶段 1 / 共 2：第一口钟\n做好了。\n阶段完成。', '阶段 2 / 共 2：钟楼\n做好了。\n阶段完成。'])).toEqual(['done', 'ready']);
  });

  // The last stage of a real game (2026-12-22) was complete, and a fix after it had the label only.
  it('does not take a small fix after a finished stage for that stage being unfinished', () => {
    const last = 'Stage 4 of 4: Sunrise\nDone.\nStage complete.';
    expect(fromChats(MOTH, [last, 'Stage 4 of 4: Sunrise\nFixed a typo.'])).toEqual(['done', 'done', 'done', 'ready']);
    expect(fromChats(MOTH, ['Stage 4 of 4: Sunrise\nHalf way.', last])).toEqual(['done', 'done', 'done', 'ready']);
  });

  it('takes no stage from a side job with fewer stages of its own', () => {
    const first = 'Stage 1 of 4: First flight\nIt works.\nStage complete.';
    expect(fromChats(MOTH, [first, 'Stage 1 of 2: New icons\nStage complete.', 'Stage 2 of 2: Icons in the game\nHalf way.'])).toEqual(['ready', 'todo', 'todo', 'todo']);
  });

  it('counts a reply from after a stage was added in chat', () => {
    expect(fromChats(MOTH, ['Stage 3 of 5: Night market\nThe stalls are in.\nStage complete.'])).toEqual(['done', 'done', 'ready', 'todo']);
  });
});

describe('building a stage', () => {
  it('is ready once it was played and the plan says how it came out, and finished when the user goes on', () => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nThe moth flies, the letter comes next.' });
    expect(plan.stages()[0]).toBe('1 First flight: doing');
    plan.turn('Go on', { built: true, plan: addTo('First flight', 'Built: the street is shorter.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [], built: 'the street is shorter.' });
    expect(plan.current()).toBe('First flight');
    plan.turn('Lovely, next one', { built: true, reply: 'Stage 2 of 4: Rain\nDrops fall.' });
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Rain: doing', '3 Night market: todo', '4 Sunrise: todo']);
    expect(plan.current()).toBe('Rain');
  });

  it('counts the same way for a Chinese plan', () => {
    const plan = openPlan(CLOCK);
    plan.turn('开始吧', { built: true, reply: '阶段 1 / 共 2：第一口钟\n做好了。\n阶段完成。' });
    expect(plan.stage('第一口钟')).toMatchObject({ state: 'doing', missing: ['built-note'] });
    plan.turn('继续', { plan: addTo('第一口钟', '做出来：屋子小了一点。'), reply: '阶段 1 / 共 2：第一口钟\n写好了。\n阶段完成。' });
    expect(plan.stage('第一口钟')).toMatchObject({ state: 'ready', missing: [], built: '屋子小了一点。' });
  });

  it('is not ready while its note, its play test or its comparison is missing', () => {
    const complete = 'Stage 1 of 4: First flight\nIt works.\nStage complete.';
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: complete, unchecked: ['comparison', 'playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note', 'comparison', 'playtest'] });
    plan.turn('Check it', { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: complete, unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['playtest'] });
    plan.turn('Play it', { reply: complete });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('does not ask for another play test when only the note was missing', () => {
    const plan = openPlan();
    plan.turn('Make the rain red', { plan: swap('One street and one letter.', 'One street and two letters.') });
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight').missing).toEqual(['built-note']);
    // The turn that writes the note plays nothing itself, and the game is as it was played.
    plan.turn('Write it down', { plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nWritten.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
    expect(plan.changes()).toEqual(['edit First flight: built']);
  });

  // 堕天, 2026-12-29: the stage closed with "the town's details are simplified", and its wall, gate and trees were never named.
  it('is not ready before it says what each screen still lacks beside its picture', () => {
    const plan = openPlan();
    const complete = 'Stage 1 of 4: First flight\nIt works.\nStage complete.';
    plan.turn('Use my pictures', { plan: addTo('First flight', 'Screen target: Street = concept/street.png\nScreen target: Letter = concept/letter.png') });
    plan.turn('Start building', { built: true, plan: addTo('First flight', 'Built: simpler than the picture.\nStill missing: Letter = nothing'), reply: complete });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note'], built: 'simpler than the picture.\nStill missing: Letter = nothing' });
    expect(plan.stage('First flight').screens.map(screen => screen.lacks)).toEqual([undefined, '']);
    const changes = plan.changes();
    // Writing it takes no new play test, and is no change of the plan.
    plan.turn('Write it down', { plan: swap('Still missing: Letter = nothing', 'Still missing: Letter = nothing\nStill missing: Street = the lamps, a cat'), reply: 'Written.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
    expect(plan.stage('First flight').screens.map(screen => screen.lacks)).toEqual(['the lamps, a cat', '']);
    expect(plan.changes()).toEqual(['edit First flight: built']);
  });

  // First-time user, 2026-12-30: "still missing: the start button" stood in the app for hours after a later turn had added it.
  it('does not vouch for what a screen lacked before later changes', () => {
    const plan = openPlan(), complete = 'Stage 1 of 4: First flight\nYou can fly.\nStage complete.';
    const lacks = () => plan.stage('First flight').screens.map(screen => `${screen.lacks}${screen.lacksOld ? ' (old)' : ''}`);
    plan.turn('Two pictures', { plan: addTo('First flight', 'Screen target: Street = concept/street.png\nScreen target: Letter = concept/letter.png') });
    plan.turn('Start building', { built: true, plan: addTo('First flight', 'Built: you fly.\nStill missing: Street = a cat\nStill missing: Letter = the stamp'), reply: complete, compared: ['concept/street.png'] });
    expect(lacks()).toEqual(['a cat', 'the stamp']);
    // A question changes nothing, and a picture that was looked at again still lacks what the plan says.
    plan.turn('How do I land?');
    plan.turn('Add a cat', { built: true, compared: ['concept/letter.png'] });
    expect(lacks()).toEqual(['a cat (old)', 'the stamp']);
    // A turn that was stopped changed the game all the same, and the next one does not know better.
    plan.turn('Bigger letters', { built: true, failed: true });
    plan.turn('Is it done?');
    expect(lacks()).toEqual(['a cat (old)', 'the stamp (old)']);
    plan.turn('Look again', { compared: ['concept/street.png'], plan: swap('Letter = the stamp', 'Letter = the red stamp') });
    expect(lacks()).toEqual(['a cat', 'the red stamp']);
    expect(plan.record).not.toHaveProperty('oldLacks');
  });

  it('stays as it was when the user only asks something', () => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    plan.turn('Which key flies?', { reply: 'Stage 1 of 4: First flight\nThe space bar.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note'] });
    plan.build('First flight');
    plan.turn('What did you build?', { reply: 'Stage 1 of 4: First flight\nA street and a letter.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('is open again when the user asks for more while trying it', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Make the moth faster', { built: true, reply: 'Stage 1 of 4: First flight\nTrying a new speed.' });
    expect(plan.stage('First flight').state).toBe('doing');
    plan.turn('Good, finish it', { built: true, reply: 'Stage 1 of 4: First flight\nFaster now.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['playtest'] });
  });

  it('takes no stage from a label that fits no approved stage', () => {
    const plan = openPlan();
    plan.turn('Start', { built: true, reply: 'Stage 1 of 9: Something else\nStage complete.' });
    plan.turn('Add bottled letters and build them', { built: true, plan: put(LETTERS, { after: 'Sunrise' }), reply: 'Stage 5 of 5: Bottled letters\nIt works.\nStage complete.' });
    expect(plan.stages()).toEqual([...NOT_BEGUN, '- Bottled letters: todo']);
  });

  it('is the one the label names when the same turn moved the stages or put a new one between them', () => {
    const done = (title: string) => addTo(title, 'Built: as planned.');
    const moved = openPlan();
    moved.build('First flight');
    moved.turn('Market before the rain, and go on', { built: true, plan: all(move('Night market', 'Rain'), done('Night market')), reply: 'Stage 2 of 4: Night market\nIt works.\nStage complete.' });
    expect(moved.stages()).toEqual(['1 First flight: done', '2 Night market: ready', '3 Rain: todo', '4 Sunrise: todo']);
    // A marker of the app on the same line is not part of the title.
    const marked = openPlan();
    marked.build('First flight');
    marked.turn('Market before the rain, and go on', { built: true, plan: all(move('Night market', 'Rain'), done('Night market')), reply: '<pixo-focus key="a7f3c91ed2b40561" open="index.html"/>Stage 2 of 4: Night market<pixo-done key="a7f3c91ed2b40561"/>\nIt works.\nStage complete.' });
    expect(marked.stages()).toEqual(['1 First flight: done', '2 Night market: ready', '3 Rain: todo', '4 Sunrise: todo']);
    const longer = openPlan();
    longer.build('First flight');
    longer.turn('Letters in bottles next, and build the rain', { built: true, plan: all(put(LETTERS, { before: 'Rain' }), done('Rain')), reply: '**Stage 3 of 5: Rain**\nIt works.\nStage complete.' });
    expect(longer.stages()).toEqual(['1 First flight: done', '2 Rain: ready', '- Bottled letters: todo', '3 Night market: todo', '4 Sunrise: todo']);
    // A stage nobody agreed to is not begun, and neither is the one that has its number.
    const early = openPlan();
    early.build('First flight');
    early.turn('Letters in bottles next', { built: true, plan: put(LETTERS, { before: 'Rain' }), reply: 'Stage 2 of 5: Bottled letters\nBottles drift.' });
    expect(early.stages()).toEqual(['1 First flight: ready', '- Bottled letters: todo', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo']);
  });

  it('is found by its earlier title, and by its number when no stage has the title', () => {
    const plan = openPlan();
    plan.turn('Call it Takeoff', { built: true, plan: swap('First flight', 'Takeoff'), reply: 'Stage 1 of 4: First flight\nThe moth flies.' });
    expect(plan.stage('Takeoff').state).toBe('doing');
    plan.turn('Go on', { built: true, reply: 'Stage 2 of 4: The wet one\nDrops fall.' });
    expect(plan.stage('Rain').state).toBe('doing');
  });

  it('is found by its number in the file when the same turn dropped another stage', () => {
    const plan = openPlan();
    plan.turn('Start, and forget the sunrise', { built: true, plan: all(cut('Sunrise'), addTo('First flight', 'Built: as planned.')), reply: 'Stage 1 of 3: First flight\nIt works.\nStage complete.' });
    expect(plan.stages()).toEqual(['1 First flight: ready', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo']);
  });

  it('is left alone by a second chat that builds at the same time', () => {
    const plan = openPlan();
    const first = plan.begin('Start building');
    const second = plan.begin('Fix the title', { holds: false });
    plan.end(second, { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stages()).toEqual(NOT_BEGUN);
    plan.end(first, { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight').state).toBe('ready');
  });

  it.each([
    ['a turn that names no stage', { reply: 'Faster now.', unchecked: ['playtest'] }, {}, ['built-note', 'playtest']],
    ['a turn that was stopped', { reply: 'Trying a new speed.', failed: true }, {}, ['built-note']],
    ['a second chat', { reply: 'Faster now.', unchecked: ['playtest'] }, { holds: false }, ['built-note', 'playtest']],
    ['a second chat that was stopped', { failed: true }, { holds: false }, ['built-note']],
  ] satisfies Array<[string, End, { holds?: boolean }, string[]]>)('has to be played again after %s changed the game', (_name, end, options, missing) => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    plan.turn('Make the moth faster', { built: true, ...end }, options);
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing });
    const note: End = { plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nWritten.\nStage complete.', unchecked: ['playtest'] };
    plan.turn('Write it down', note);
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['playtest'] });
    plan.turn('Play it', { reply: 'Stage 1 of 4: First flight\nPlayed.\nStage complete.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('is not ready any more once the game was changed under it and not played', () => {
    const tried = () => { const plan = openPlan(); plan.build('First flight'); plan.build('Rain'); return plan; };
    const stopped = tried();
    stopped.turn('A faster moth', { built: true, failed: true, reply: 'Let me look at the speed first.' });
    expect(stopped.stages().slice(0, 2)).toEqual(['1 First flight: done', '2 Rain: doing']);
    const unplayed = tried();
    unplayed.turn('A faster moth', { built: true, reply: 'Faster now.', unchecked: ['playtest'] });
    expect(unplayed.stage('Rain')).toMatchObject({ state: 'doing', missing: ['playtest'] });
    // Also by another chat, but not while the user may be going on from it.
    const beside = tried(), answering = beside.begin('How fast is it?');
    const faster = beside.begin('A faster moth', { holds: false });
    beside.end(answering, { reply: 'Quite fast.' });
    beside.end(faster, { built: true, reply: 'Faster now.', unchecked: ['playtest'] });
    expect(beside.stage('Rain')).toMatchObject({ state: 'doing', missing: ['playtest'] });
    const onward = tried(), building = onward.begin('Go on');
    onward.turn('A blue title', { built: true, reply: 'Blue.', unchecked: ['playtest'] }, { holds: false });
    onward.end(building, { built: true, reply: 'Stage 3 of 4: Night market\nStalls.' });
    expect(onward.stage('Rain').state).toBe('done');
    // Played again, or nothing of the game touched.
    const played = tried();
    played.turn('A faster moth', { built: true, reply: 'Faster now.' });
    played.turn('How fast is it?', { reply: 'Twice as fast.', unchecked: ['playtest'] });
    expect(played.stage('Rain').state).toBe('ready');
  });

  describe('that comes next', () => {
    const tried = () => { const plan = openPlan(); plan.build('First flight'); return plan; };
    const two = (plan: ReturnType<typeof openPlan>) => plan.stages().slice(0, 2);

    it('is begun by a reply that names it below notes on the work', () => {
      const plan = tried();
      plan.turn('Good, go on', { built: true, reply: 'Waiting for `rain.png`.\nStage 2 of 4: Rain\nHalf way.', unchecked: ['playtest'] });
      expect(two(plan)).toEqual(['1 First flight: done', '2 Rain: doing']);
      const stopped = tried();
      stopped.turn('Good, go on', { built: true, failed: true, reply: '<pixo-done key="687cc6f07b22742e"/>Waiting for `rain.png`.\nStage 2 of 4: Rain' });
      expect(two(stopped)).toEqual(['1 First flight: done', '2 Rain: doing']);
      // Neither the list of stages in an answer nor a stage further on.
      const asked = tried();
      asked.turn('What comes next?', { reply: 'These are left:\nStage 2 of 4: Rain\nStage 3 of 4: Night market', unchecked: ['playtest'] });
      expect(two(asked)).toEqual(['1 First flight: ready', '2 Rain: todo']);
      const further = tried();
      further.turn('A faster moth', { built: true, reply: 'Faster now. Still to come:\nStage 4 of 4: Sunrise', unchecked: ['playtest'] });
      expect(further.stages()).toEqual(['1 First flight: doing', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo']);
    });

    it('is begun by the message that opens a new conversation for it, whatever the reply says', () => {
      const kickoff = renderNextStageKickoff({ stage: 2, total: 4, locale: 'en' });
      for (const end of [{ failed: true, reply: '' }, { reply: 'Drops fall.', unchecked: ['playtest'] }] satisfies End[]) {
        const plan = tried();
        plan.turn(kickoff, { built: true, ...end });
        expect(two(plan)).toEqual(['1 First flight: done', '2 Rain: doing']);
        expect(plan.view().stages[0]!.missing).toEqual([]);
      }
      // Stopped before it made anything, or sent once more when the stage was built.
      const early = tried();
      early.turn(kickoff, { failed: true, reply: '' });
      expect(two(early)).toEqual(['1 First flight: ready', '2 Rain: todo']);
      const again = tried();
      again.build('Rain');
      again.turn(kickoff, { built: true, reply: 'Bigger drops, and played.' });
      expect(two(again)).toEqual(['1 First flight: done', '2 Rain: ready']);
    });

    it('may have been begun by a turn that was stopped before it said so', () => {
      const plan = tried();
      plan.turn('Good, go on', { built: true, failed: true, reply: '' });
      expect(two(plan)).toEqual(['1 First flight: doing', '2 Rain: todo']);
      expect(plan.stage('First flight').stopped).toBe(true);
      plan.build('Rain');
      expect(two(plan)).toEqual(['1 First flight: done', '2 Rain: ready']);
      // Half of it is enough.
      const half = tried();
      half.turn('Good, go on', { built: true, failed: true, reply: '' });
      half.turn('Go on', { built: true, reply: 'Stage 2 of 4: Rain\nHalf way.', unchecked: ['playtest'] });
      expect(two(half)).toEqual(['1 First flight: done', '2 Rain: doing']);
      // Or it was the stage they were trying that was changed.
      const same = tried();
      same.turn('A faster moth', { built: true, failed: true, reply: '' });
      same.build('First flight');
      expect(same.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
      expect(same.stage('First flight').stopped).toBeUndefined();
    });

    it('is not begun by an answer about it', () => {
      const plan = tried();
      plan.turn('What is in stage 2?', { reply: 'Stage 2 of 4: Rain\nIt will have drops.', unchecked: ['playtest'] });
      expect(two(plan)).toEqual(['1 First flight: ready', '2 Rain: todo']);
      const stopped = tried();
      stopped.turn('Good, go on', { failed: true, reply: 'Stage 2 of 4: Rain\nI start with the drops.' });
      expect(two(stopped)).toEqual(['1 First flight: ready', '2 Rain: todo']);
      // It asks for pictures first, or has painted samples.
      for (const end of [{ reply: 'Stage 2 of 4: Rain\n<art-request id="a">[]</art-request>' }, { painted: true, reply: 'Stage 2 of 4: Rain\nWhich look do you like?' }] satisfies End[]) {
        const begun = tried();
        begun.turn('Good, go on', { ...end, unchecked: ['playtest'] });
        expect(two(begun)).toEqual(['1 First flight: done', '2 Rain: doing']);
      }
    });
  });

  it('is ready with a play test that was missing, also when that turn does not say again that the stage is complete', () => {
    const complete: End = { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.', unchecked: ['comparison', 'playtest'] };
    const plan = openPlan();
    plan.turn('Start building', complete);
    expect(plan.stage('First flight').missing).toEqual(['comparison', 'playtest']);
    plan.turn('Which key flies?', { reply: 'The space bar.', unchecked: ['comparison', 'playtest'] });
    expect(plan.stage('First flight').missing).toEqual(['comparison', 'playtest']);
    plan.turn('Just play it once', { reply: 'It ran without errors.', unchecked: ['comparison'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['comparison'] });
    plan.turn('And compare it', { reply: 'It looks like the picture.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
    // The note is a line only the agent can add, and a turn that was stopped proves nothing.
    const { plan: _note, ...unwritten } = complete, open = openPlan();
    open.turn('Start building', unwritten);
    open.turn('Play it', { failed: true, reply: 'It ran without errors.' });
    expect(open.stage('First flight').missing).toEqual(['built-note', 'comparison', 'playtest']);
    open.turn('Play it', { reply: 'It ran without errors.' });
    expect(open.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note'] });
  });

  it('has to pass every check again after a stopped turn, with one that is missing as well', () => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.', unchecked: ['playtest'] });
    plan.turn('Faster', { built: true, failed: true });
    plan.turn('Just play it once', { reply: 'It ran.', unchecked: ['comparison'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', stopped: true });
    plan.turn('And compare it', { reply: 'It ran and looks right.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('is ready again when the turn after a stopped one worked on the game and played it, whatever its reply says', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('A red moth', { built: true, failed: true, reply: '' });
    plan.turn('Which key flies?', { reply: 'The space bar.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', stopped: true });
    plan.turn('Leave it as it was', { built: true, reply: 'It is back.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', stopped: true });
    plan.turn('Is that all?', { built: true, reply: 'I removed one more file and played it.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
    expect(plan.stage('First flight').stopped).toBeUndefined();
  });

  it('stays ready when a turn made something beside the game', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('A cover for the shop', { painted: true, reply: 'The cover is in concept/cover.png.', unchecked: ['playtest'] });
    plan.turn('And another', { painted: true, reply: 'Done.', unchecked: ['playtest'] }, { holds: false });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('is what the user goes on from, also to a stage they had left out', () => {
    const plan = openPlan();
    plan.build('Rain', 'Rain first');
    expect(plan.current()).toBe('Rain');
    plan.turn('Now the first one', { built: true, reply: 'Stage 1 of 4: First flight\nThe moth flies.' });
    expect(plan.stages().slice(0, 2)).toEqual(['1 First flight: doing', '2 Rain: done']);
    expect(plan.current()).toBe('First flight');
  });

  it('comes before the stage being tried when the user opens it again', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.mark('First flight', false);
    expect(plan.current()).toBe('First flight');
    // It stays first until it is finished again, however many turns that takes.
    plan.turn('More letters', { built: true, reply: 'Stage 1 of 4: First flight\nHalf of them.' });
    expect(plan.current()).toBe('First flight');
    plan.build('First flight');
    expect(plan.current()).toBe('Rain');
    // The user can also leave it and go on.
    plan.mark('First flight', false);
    plan.turn('Leave it, go on', { built: true, reply: 'Stage 3 of 4: Night market\nStalls.' });
    expect(plan.stages().slice(0, 3)).toEqual(['1 First flight: doing', '2 Rain: done', '3 Night market: doing']);
    expect(plan.current()).toBe('Night market');
    // Painting the first samples for the next stage is going on too.
    plan.mark('Rain', false);
    plan.turn('Leave it, go on', { painted: true, reply: 'Stage 4 of 4: Sunrise\nWhich look do you like?', unchecked: ['playtest'] });
    expect(plan.current()).toBe('Sunrise');
  });

  it('does not have to be played again after a turn that played the new version itself', () => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    plan.turn('Make the moth faster', { built: true, reply: 'Faster now, and played.' });
    plan.turn('Write it down', { plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nWritten.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
  });

  it('cannot be finished by the user before the agent wrote down how it came out', () => {
    const plan = openPlan();
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.stage('First flight').missing).toEqual(['built-note', 'playtest']);
    const { record } = plan;
    // The same record says why, and null that there is no such stage.
    expect(markPlanStage(record, 's1', true)).toBe(record);
    expect(markPlanStage(record, 's9', true)).toBeNull();
    // Written in a turn that did not finish the stage again: only the play test is missing now, and the user played it.
    plan.turn('Write it down', { plan: addTo('First flight', 'Built: as planned.'), reply: 'Written.', unchecked: ['playtest'] });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['playtest'] });
    plan.mark('First flight');
    expect(plan.stage('First flight').state).toBe('done');
  });

  it('is ready with the note that was missing, also when the turn that writes it does not say again that the stage is complete', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    plan.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note'] });
    plan.turn('Write it down', { plan: addTo('First flight', 'Built: as planned.'), reply: 'Written.' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', missing: [] });
    expect(plan.changes()).toEqual(['edit First flight: built']);
    // Still at work on it, by the agent's own words.
    const working = openPlan();
    working.turn('Start building', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    working.turn('Faster', { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nHalf of it.' });
    expect(working.stage('First flight').state).toBe('doing');
  });

  it('keeps how it came out when the agent writes the file anew without it', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('Make the plan shorter', { plan: all(text => text.replace(/^Built: .*\n\n/gmu, ''), swap('Drops knock the moth down.', 'Drops hurt.')) });
    expect(plan.stages().slice(0, 2)).toEqual(['1 First flight: done', '2 Rain: ready']);
    expect([plan.stage('First flight').built, plan.stage('Rain').built]).toEqual(['First flight as planned.', 'Rain as planned.']);
    expect(plan.text).toContain('Built: Rain as planned.');
    plan.turn('That is not how it came out', { plan: swap('Built: Rain as planned.', 'Built: only a drizzle.') });
    expect(plan.stage('Rain').built).toBe('only a drizzle.');
  });

  it('keeps what a stopped turn did to the plan, and says that it stopped', () => {
    const plan = openPlan();
    plan.turn('Make it two letters', { failed: true });
    expect(plan.record.interrupted).toBeUndefined();
    plan.turn('Make it two letters', { failed: true, built: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight').state).toBe('doing');
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    expect(plan.record.interrupted).toBe(true);
    plan.build('First flight');
    expect(plan.record.interrupted).toBeUndefined();
    expect(plan.changes()).toEqual(['edit First flight: built']);
    // Samples it had painted are there as well.
    plan.turn('Go on', { failed: true, painted: true, reply: '' });
    expect(plan.record.interrupted).toBe(true);
  });

  it('works through a plan of twelve stages', () => {
    const plan = openPlan(TWELVE);
    for (let i = 1; i <= 12; i += 1) plan.build(`Island ${i}`);
    expect(plan.stages().slice(-2)).toEqual(['11 Island 11: done', '12 Island 12: ready']);
    plan.mark('Island 12');
    expect(plan.current()).toBeNull();
  });
});

describe('a change the user asked for in chat', () => {
  it('is in the plan with their message, and can be taken back until it is built', () => {
    const plan = openPlan();
    plan.turn('Two letters, please', { plan: swap('one letter', 'two letters') });
    expect(plan.latest('First flight')).toMatchObject({ kind: 'edit', state: 'applied', canTakeBack: true, request: { text: 'Two letters, please' } });
    expect(plan.stage('First flight').text).toContain('two letters');
    plan.takeBack('First flight');
    expect(plan.stage('First flight').text).toContain('one letter');
    expect(plan.changes()).toEqual(['edit First flight: taken-back']);
    plan.turn('No, two after all', { plan: swap('one letter', 'two letters') });
    plan.build('First flight');
    expect(plan.changes()).toEqual(['edit First flight: built', 'edit First flight: taken-back']);
    expect(plan.canTakeBack('First flight')).toBe(false);
  });

  it('is taken back newest first when two are about the same stage', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    plan.turn('And two streets', { plan: swap('One street', 'Two streets') });
    const [newer, older] = plan.view().changes;
    expect([newer!.canTakeBack, older!.canTakeBack]).toEqual([true, false]);
    expect(takeBackPlanChange(plan.record, older!.id)).toBeNull();
    plan.takeBack('First flight');
    expect(plan.stage('First flight').text).toContain('One street and two letters.');
    expect(plan.view().changes.map(change => change.canTakeBack)).toEqual([false, true]);
  });

  it('is built with the turn that fixes a finished stage, and still to do when that turn only wrote it down', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('Two letters on the first street', { built: true, plan: swap('one letter', 'two letters') });
    expect(plan.changes()).toEqual(['edit First flight: built']);
    plan.turn('And make the street longer', { plan: swap('One street', 'One long street') });
    expect(plan.changes()[0]).toBe('edit First flight: applied');
    expect(plan.canTakeBack('First flight')).toBe(true);
    // Finishing another stage builds nothing in this one.
    plan.mark('Rain');
    expect(plan.changes()[0]).toBe('edit First flight: applied');
    plan.turn('Build it', { built: true });
    expect(plan.changes()[0]).toBe('edit First flight: built');
  });

  it('is still to do when the user goes on before it was built', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Two letters would be nicer', { plan: swap('one letter', 'two letters') });
    const tried = plan.record;
    plan.turn('Is it in already?', { reply: 'Stage 1 of 4: First flight\nNot yet.\nStage complete.', unchecked: ['playtest'] });
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    plan.mark('First flight');
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    // The same when they go on in the chat.
    const chat = openPlan();
    chat.undoTo(tried);
    chat.turn('Go on', { built: true, reply: 'Stage 2 of 4: Rain\nDrops fall.' });
    expect(chat.stage('First flight').state).toBe('done');
    expect(chat.changes()).toEqual(['edit First flight: applied']);
    chat.turn('Go on', { built: true, reply: 'Stage 2 of 4: Rain\nDrops fall, and there are two letters.' });
    expect(chat.changes()).toEqual(['edit First flight: built']);
  });

  it('is not built by a turn that only writes how the stage came out', () => {
    const plan = openPlan();
    plan.turn('Start', { built: true, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.stage('First flight').missing).toEqual(['built-note']);
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.turn('Go on', { plan: addTo('First flight', 'Built: one letter.'), reply: 'Stage 1 of 4: First flight\nWritten down.\nStage complete.' });
    expect(plan.stage('First flight').state).toBe('ready');
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    // One that a turn did work on is.
    const worked = openPlan();
    worked.turn('Two letters', { built: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(worked.work()).toEqual([]);
    worked.turn('Go on', { plan: addTo('First flight', 'Built: two letters.') });
    expect(worked.changes()).toEqual(['edit First flight: built']);
  });

  it('counts as built when the turn after a stopped one finds it in the game', () => {
    const plan = openPlan();
    plan.turn('Two letters', { built: true, failed: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nThe second le' });
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.turn('Go on', { plan: addTo('First flight', 'Built: two letters.'), reply: 'Stage 1 of 4: First flight\nBoth are in.\nStage complete.' });
    expect(plan.changes()).toEqual(['edit First flight: built']);
  });

  it('counts as built when the turn sent to build it plays the stage and finds nothing to change', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('It carries two letters. Correct the plan', { plan: swap('one letter', 'two letters') });
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.turn('Go on', { reply: 'Stage 1 of 4: First flight\nBoth are there already.\nStage complete.' });
    expect(plan.changes()).toEqual(['edit First flight: built']);
    expect(plan.stage('First flight').state).toBe('ready');
  });

  it('is not built by a turn after a stopped one that was told not to build it', () => {
    const plan = openPlan();
    plan.turn('More letters', { plan: swap('Pictures: 5', 'Pictures: 12') });
    plan.turn('Start', { built: true, failed: true, reply: 'Stage 1 of 4: First flight\nThe moth' });
    plan.approve('First flight');
    plan.turn('Go on', { plan: addTo('First flight', 'Built: with five pictures.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.work()).toEqual(['build edit First flight']);
  });

  it('is not built by a turn that was told to wait for the yes it no longer needs', () => {
    const plan = openPlan();
    plan.turn('Two letters, and more pictures', { plan: all(swap('one letter', 'two letters'), swap('Pictures: 5', 'Pictures: 9')) });
    const running = plan.begin('Start');
    plan.turn('The old number of pictures', { plan: swap('Pictures: 9', 'Pictures: 5') }, { holds: false });
    plan.end(running, { built: true, plan: addTo('First flight', 'Built: one letter, as approved.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    expect(plan.work()).toEqual(['build edit First flight']);
  });

  it('is still to do when the user leaves an unfinished stage for a later one', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('More letters', { plan: swap('Pictures: 5', 'Pictures: 12') });
    plan.approve('First flight');
    plan.turn('Leave that for later', { built: true, reply: 'Stage 3 of 4: Night market\nStalls.' });
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.mark('First flight');
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    // From here it is named with every turn, whatever stage that builds.
    plan.turn('Go on', { built: true, reply: 'Stage 3 of 4: Night market\nMore stalls.' });
    expect(plan.changes()).toEqual(['edit First flight: built']);
  });

  it('leaves the stage as unfinished as the turns since made it when it is taken back', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('More letters', { plan: swap('Pictures: 5', 'Pictures: 12') });
    plan.approve('First flight');
    const { record } = plan;
    plan.turn('Go on', { built: true, failed: true, reply: 'I start with the letters.' });
    plan.takeBack('First flight');
    expect(plan.stage('First flight').state).toBe('doing');
    // Nothing happened to the game: it is as ready as it was. What they took back stays taken back.
    plan.undoTo(record);
    expect(plan.stage('First flight').state).toBe('ready');
  });

  it('stays to be built when the user finishes a stage no turn worked on since', () => {
    const plan = openPlan();
    plan.turn('Start', { built: true, reply: 'Stage 1 of 4: First flight\nHalf way.' });
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    plan.mark('First flight');
    expect(plan.changes()).toEqual(['edit First flight: applied']);
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.turn('Go on', { built: true });
    expect(plan.changes()).toEqual(['edit First flight: built']);
  });

  it('is not built by a turn that began before it was agreed', () => {
    const plan = openPlan();
    for (const title of ['First flight', 'Rain', 'Night market', 'Sunrise']) plan.build(title);
    const running = plan.begin('A blue title');
    const other = plan.begin('A waltz, not the quiet loop', { holds: false });
    plan.end(other, { plan: swap('Music: one quiet loop.', 'Music: a waltz.') });
    plan.end(running, { built: true, reply: 'Blue now.' });
    expect(plan.changes()).toEqual(['rest : applied']);
    expect(plan.work()).toEqual(['build rest']);
  });

  it('is taken out of the game again when it is taken back after a turn worked on it', () => {
    const plan = openPlan();
    plan.turn('Start, with two letters', { built: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nHalf way.' });
    plan.takeBack('First flight');
    expect(plan.work()).toEqual(['remove edit First flight']);
    plan.turn('Go on', { built: true, failed: true });
    expect(plan.work()).toEqual(['remove edit First flight']);
    plan.turn('Go on', { built: true });
    expect(plan.work()).toEqual([]);
    // Nothing of this one is in the game.
    plan.turn('Longer rain', { plan: swap('Drops knock', 'Many drops knock') });
    plan.takeBack('Rain');
    expect(plan.work()).toEqual([]);
  });

  it('is built once the user says an unfinished stage is good', () => {
    const plan = openPlan();
    plan.turn('Two letters', { built: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nTwo letters.' });
    plan.mark('First flight');
    expect(plan.changes()).toEqual(['edit First flight: built']);
    plan.mark('First flight', false);
    expect(plan.stage('First flight').state).toBe('doing');
  });

  it('can be about the game or the notes after the stages', () => {
    const plan = openPlan();
    plan.turn('A bat, not a moth, and no music', { plan: all(swap('A moth carries', 'A bat carries'), swap('Music: one quiet loop.', 'No music.')) });
    expect(plan.changes()).toEqual(['rest : applied', 'about : applied']);
    for (const change of plan.view().changes) {
      expect(change.canTakeBack).toBe(true);
      plan.undoTo(takeBackPlanChange(plan.record, change.id)!);
    }
    expect(plan.view()).toMatchObject({ about: expect.stringContaining('A moth carries'), rest: 'Music: one quiet loop.' });
  });

  it.each([['about', swap('A moth carries', 'A bat carries')], ['rest', swap('Music: one quiet loop.', 'No music.')]] as const)('is built with the last stage when it is about the whole game (%s)', (kind, edit) => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('That is not right yet', { built: true, plan: edit, reply: 'Stage 2 of 4: Rain\nChanged.' });
    plan.build('Rain');
    plan.build('Night market');
    // Whether it was built yet is not known while a stage is left.
    expect(plan.changes()).toEqual([`${kind} : applied`]);
    expect(plan.canTakeBack('')).toBe(true);
    plan.build('Sunrise');
    expect(plan.changes()).toEqual([`${kind} : built`]);
    expect(plan.canTakeBack('')).toBe(false);
  });

  it('is built with the turn that makes it once every stage is, and not by a question or another chat', () => {
    const plan = openPlan(CLOCK);
    plan.build('第一口钟');
    plan.turn('再快一点', { built: true, plan: swap('天亮前', '午夜前'), reply: '阶段 2 / 共 2：钟楼\n正在做。' });
    plan.mark('钟楼');
    expect(plan.changes()).toEqual(['about : built']);
    plan.turn('镇子叫钟镇', { built: true, plan: swap('镇上', '钟镇上') });
    expect(plan.changes()[0]).toBe('about : built');
    plan.turn('加一点配乐', { plan: swap('没有配乐。', '一首安静的配乐。') });
    plan.turn('加了吗？', { reply: '还没有。' });
    plan.turn('标题改成蓝色', { built: true }, { holds: false });
    expect(plan.changes()[0]).toBe('rest : applied');
    expect(plan.canTakeBack('', 'rest')).toBe(true);
    plan.turn('做吧', { built: true });
    expect(plan.changes()[0]).toBe('rest : built');
  });

  it('is not built by a second chat that did something else', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('Two letters on the first street', { plan: swap('one letter', 'two letters') });
    const first = plan.begin('Build it');
    plan.turn('A blue title, and thunder', { built: true, plan: swap('Drops knock', 'Thunder and drops knock') }, { holds: false });
    expect(plan.changes()).toEqual(['edit Rain: built', 'edit First flight: applied']);
    plan.end(first, { built: true });
    expect(plan.changes()).toEqual(['edit Rain: built', 'edit First flight: built']);
  });

  it('is nothing when only the spacing moved', () => {
    const plan = openPlan();
    plan.turn('Hello', { plan: swap('One street and one letter.', 'One street   and\none letter.  ') });
    expect(plan.changes()).toEqual([]);
  });

  it('can move stages that are not begun, also together with a new one', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Market before the rain, and letters in bottles', { plan: all(move('Night market', 'Rain'), put(LETTERS, { before: 'Rain' })) });
    expect(plan.stages()).toEqual(['1 First flight: ready', '2 Night market: todo', '- Bottled letters: todo', '3 Rain: todo', '4 Sunrise: todo']);
    const order = plan.view().changes.find(change => change.kind === 'order')!;
    expect(order.canTakeBack).toBe(true);
    plan.undoTo(takeBackPlanChange(plan.record, order.id)!);
    expect(plan.stages()).toEqual(['1 First flight: ready', '2 Rain: todo', '- Bottled letters: todo', '3 Night market: todo', '4 Sunrise: todo']);
  });

  it('cannot take an order back once a stage was begun under its new number', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Market before the rain', { plan: move('Night market', 'Rain') });
    plan.build('Night market');
    expect(plan.stages().slice(0, 3)).toEqual(['1 First flight: done', '2 Night market: ready', '3 Rain: todo']);
    expect(plan.view().changes.find(change => change.kind === 'order')!.canTakeBack).toBe(false);
  });
});

describe('a change that waits for the user\'s yes', () => {
  it.each([
    ['before a stage already begun', { before: 'First flight' }, ['1 First flight: doing', '- Bottled letters: todo', '2 Rain: todo'], 2],
    ['between two stages', { before: 'Night market' }, ['1 First flight: doing', '2 Rain: todo', '- Bottled letters: todo'], 3],
    ['at the end', { after: 'Sunrise' }, ['1 First flight: doing', '2 Rain: todo', '3 Night market: todo'], 5],
  ])('adds a stage %s without moving a number the user has heard', (_name, where, begins, number) => {
    const plan = openPlan();
    plan.turn('Start, and add bottled letters', { built: true, reply: 'Stage 1 of 4: First flight\nHalf way.', plan: put(LETTERS, where) });
    expect(plan.stages().slice(0, 3)).toEqual(begins);
    expect(plan.latest('Bottled letters')).toMatchObject({ kind: 'add', state: 'waiting', canTakeBack: true, request: { text: 'Start, and add bottled letters' } });
    expect(plan.stage('Bottled letters').waiting).toEqual({ changeId: plan.latest('Bottled letters').id, kind: 'add' });
    plan.approve('Bottled letters');
    expect(plan.stage('Bottled letters')).toMatchObject({ number, waiting: null });
    expect(plan.stage('First flight').number).toBe(1);
    expect(approvePlanChange(plan.record, plan.latest('Bottled letters').id)).toBeNull();
  });

  it('puts a new stage behind the ones begun while it waited', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Letters in bottles, next', { plan: put(LETTERS, { before: 'Rain' }) });
    plan.build('Rain');
    plan.turn('What comes now?');
    expect(plan.stage('Rain').number).toBe(2);
    plan.approve('Bottled letters');
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Rain: ready', '3 Bottled letters: todo', '4 Night market: todo', '5 Sunrise: todo']);
    expect(plan.changes()).toEqual(['add Bottled letters: applied']);
  });

  it('keeps the numbers when the user finished a later stage by hand', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.mark('Night market');
    plan.turn('Thunder in the rain', { plan: swap('Drops knock', 'Thunder and drops knock') });
    expect(plan.stages()).toEqual(['1 First flight: ready', '2 Rain: todo', '3 Night market: done', '4 Sunrise: todo']);
    expect(plan.changes()).toEqual(['edit Rain: applied']);
  });

  it('stays one new stage with every message it came from while it is changed', () => {
    const plan = openPlan();
    plan.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    plan.turn('Ten pictures for the bottles, and boats', { plan: swap('Pictures: 2', 'Boats pass.\n\nPictures: 10') });
    expect(plan.changes()).toEqual(['add Bottled letters: waiting']);
    expect(plan.latest('Bottled letters')).toMatchObject({ after: { text: expect.stringContaining('Boats pass.') }, request: { text: 'Letters in bottles\nTen pictures for the bottles, and boats' } });
    plan.approve('Bottled letters');
    expect(plan.stage('Bottled letters')).toMatchObject({ number: 3, pictures: 10 });
  });

  it('lets go of a new stage the agent or the user withdraws', () => {
    const plan = openPlan();
    plan.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    plan.turn('Never mind', { plan: cut('Bottled letters') });
    expect(plan.stages()).toEqual(NOT_BEGUN);
    plan.turn('Or do it', { plan: put(LETTERS, { after: 'Rain' }) });
    plan.takeBack('Bottled letters');
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.changes()).toEqual(['add Bottled letters: taken-back', 'add Bottled letters: taken-back']);
    expect(new Set(plan.view().changes.map(change => change.stageId)).size).toBe(2);
  });

  it('keeps a dropped stage in the plan until the yes, and asks again when it is dropped again', () => {
    const plan = openPlan();
    plan.turn('No rain', { plan: cut('Rain') });
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.stage('Rain').waiting?.kind).toBe('drop');
    plan.takeBack('Rain');
    expect(plan.stage('Rain').waiting).toBeNull();
    plan.turn('Really, no rain', { plan: cut('Rain') });
    expect(plan.changes()).toEqual(['drop Rain: waiting', 'drop Rain: taken-back']);
    plan.approve('Rain');
    expect(plan.stages()).toEqual(['1 First flight: todo', '2 Night market: todo', '3 Sunrise: todo']);
    plan.takeBack('Rain');
    expect(plan.stages()).toEqual(NOT_BEGUN);
  });

  it('brings a dropped stage back as it was: its place, its note and that the user finished it', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.mark('Rain');
    plan.turn('Drop the rain and the market', { plan: all(cut('Rain'), cut('Night market')) });
    plan.approve('Rain');
    plan.approve('Night market');
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Sunrise: todo']);
    plan.takeBack('Night market');
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Night market: todo', '3 Sunrise: todo']);
    plan.takeBack('Rain');
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Rain: done', '3 Night market: todo', '4 Sunrise: todo']);
    expect(plan.stage('Rain').built).toBe('Rain as planned.');
  });

  it('brings a built stage back as one to build when the game was changed since it was dropped', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('No rain', { plan: cut('Rain') });
    plan.approve('Rain');
    const agreed = plan.record;
    plan.turn('Take it out', { built: true, reply: 'The rain is gone.' });
    plan.takeBack('Rain');
    expect(plan.stage('Rain')).toMatchObject({ number: 2, state: 'todo', built: null });
    expect(plan.current()).toBe('Rain');
    // The game went back to before that turn, and it still has the rain.
    plan.undoTo(agreed);
    expect(plan.stage('Rain')).toMatchObject({ number: 2, state: 'ready', built: 'Rain as planned.' });
  });

  it.each([
    ['a new stage before it goes in the same edit', ['No bottles, and no rain either'], all(cut('Bottled letters'), cut('Rain')), ['1 First flight: todo', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo'], ['drop Rain: waiting', 'add Bottled letters: taken-back']],
    ['the stage before it is dropped later', ['No rain', 'And no first flight'], all(cut('Bottled letters'), cut('First flight'), cut('Rain')), NOT_BEGUN, ['drop First flight: waiting', 'drop Rain: waiting', 'add Bottled letters: taken-back']],
  ])('keeps a stage that waits to be dropped in its place when %s', (_name, messages, last, stages, changes) => {
    const plan = openPlan();
    plan.turn('Letters in bottles', { plan: put(LETTERS, { before: 'Rain' }) });
    if (messages.length > 1) plan.turn(messages[0]!, { plan: cut('Rain') });
    plan.turn(messages.at(-1)!, { plan: last });
    expect(plan.stages()).toEqual(stages);
    expect(plan.changes()).toEqual(changes);
    plan.takeBack('Rain', 'drop');
    expect(plan.stages()).toEqual(stages);
  });

  it('brings a dropped stage back behind the ones built since', () => {
    const plan = openPlan();
    plan.turn('No rain', { plan: cut('Rain') });
    plan.approve('Rain');
    plan.build('First flight');
    plan.build('Night market');
    plan.takeBack('Rain');
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Night market: ready', '3 Rain: todo', '4 Sunrise: todo']);
  });

  it('shows the approved text while more pictures wait', () => {
    const plan = openPlan();
    plan.turn('Nine pictures of rain', { plan: swap('Pictures: 4', 'Pictures: 9') });
    expect(plan.latest('Rain')).toMatchObject({ state: 'waiting', pictures: { before: 4, after: 9 } });
    expect(plan.stage('Rain')).toMatchObject({ number: 2, pictures: 4 });
    plan.turn('And hail', { plan: swap('Drops knock', 'Hail and drops knock') });
    expect(plan.changes()).toEqual(['edit Rain: waiting']);
    expect(plan.stage('Rain').text).not.toContain('Hail');
    plan.turn('Four pictures are enough', { plan: swap('Pictures: 9', 'Pictures: 4') });
    expect(plan.changes()).toEqual(['edit Rain: applied']);
    expect(plan.stage('Rain')).toMatchObject({ pictures: 4, waiting: null, text: expect.stringContaining('Hail') });
    plan.takeBack('Rain');
    expect(plan.stage('Rain').text).toBe('Drops knock the moth down.\n\nPictures: 4');
  });

  it('waits for an amount that is not one plain number, with the words of the plan', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('A storm on the street', { plan: swap('Pictures: 5', 'Pictures: 5 + 6 for the storm') });
    expect(plan.latest('First flight')).toMatchObject({ state: 'waiting', pictures: { before: 5, after: null, said: '5 + 6 for the storm' } });
    expect(plan.stage('First flight')).toMatchObject({ pictures: 5, state: 'ready' });
    plan.turn('Say it as a number', { plan: swap('Pictures: 5 + 6 for the storm', 'Pictures: 11') });
    expect(plan.latest('First flight').pictures).toEqual({ before: 5, after: 11 });
    // Below the note on how the stage came out it still counts.
    plan.turn('No, more', { plan: all(swap('Pictures: 11\n\n', ''), swap('Built: First flight as planned.', 'Built: First flight as planned.\n\nPictures: 30')) });
    expect(plan.latest('First flight')).toMatchObject({ state: 'waiting', pictures: { before: 5, after: 30 } });
    expect(plan.stage('First flight').built).toBe('First flight as planned.');
  });

  it('is withdrawn when the agent puts the old number of pictures back', () => {
    const plan = openPlan(CLOCK);
    plan.turn('钟楼要十张图', { plan: swap('图片：6', '图片：10') });
    expect(plan.changes()).toEqual(['edit 钟楼: waiting']);
    plan.turn('算了', { plan: swap('图片：10', '图片：6') });
    expect(plan.changes()).toEqual(['edit 钟楼: taken-back']);
    expect(plan.stage('钟楼')).toMatchObject({ pictures: 6, waiting: null });
  });

  it('opens a built stage again when the user says yes to more pictures in it', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.mark('First flight');
    plan.turn('Twelve pictures for the street', { plan: swap('Pictures: 5', 'Pictures: 12') });
    expect(plan.stage('First flight')).toMatchObject({ state: 'done', pictures: 5 });
    plan.approve('First flight');
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', pictures: 12 });
    expect(plan.current()).toBe('First flight');
    plan.takeBack('First flight');
    expect(plan.stage('First flight')).toMatchObject({ state: 'done', pictures: 5 });
    plan.turn('Twelve pictures after all', { plan: swap('Pictures: 5', 'Pictures: 12') });
    plan.approve('First flight');
    plan.build('First flight');
    expect(plan.changes()).toEqual(['edit First flight: built', 'edit First flight: taken-back']);
  });

  it('has the stage with more pictures built before the next one, and in the game only then', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('More letters to paint', { plan: swap('Pictures: 5', 'Pictures: 12') });
    plan.approve('First flight');
    expect(plan.current()).toBe('First flight');
    expect(plan.work()).toEqual(['build edit First flight']);
    // The user's word that it is good does not put the pictures into the game.
    const { record } = plan;
    plan.mark('First flight');
    expect(plan.work()).toEqual(['build edit First flight']);
    plan.undoTo(record);
    plan.build('First flight');
    expect(plan.changes()).toEqual(['edit First flight: built']);
    expect(plan.current()).toBe('Rain');
  });

  it('has a built stage taken out of the game once the user says yes to dropping it', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.build('Rain');
    plan.turn('No rain', { plan: cut('Rain') });
    plan.turn('And no sunrise', { plan: cut('Sunrise') });
    plan.approve('Rain');
    plan.approve('Sunrise');
    // Sunrise was never begun.
    expect(plan.work()).toEqual(['remove drop Rain']);
    const { record } = plan;
    plan.takeBack('Rain');
    expect(plan.work()).toEqual([]);
    plan.undoTo(record);
    plan.turn('Go on', { built: true, reply: 'Stage 2 of 2: Night market\nStalls, and no rain.' });
    expect(plan.work()).toEqual([]);
  });

  it('never takes more pictures for approved because the stage was also going to be dropped', () => {
    const plan = openPlan();
    plan.turn('No rain', { plan: cut('Rain') });
    plan.turn('Or nine pictures of it', { plan: swap('Pictures: 4', 'Pictures: 9') });
    plan.turn('Or ten', { plan: swap('Pictures: 9', 'Pictures: 10') });
    expect(plan.changes()).toEqual(['edit Rain: waiting', 'drop Rain: waiting']);
    expect(plan.stage('Rain').pictures).toBe(4);
    plan.approve('Rain', 'drop');
    expect(plan.changes()).toEqual(['edit Rain: taken-back', 'drop Rain: applied']);
    plan.takeBack('Rain', 'drop');
    expect(plan.stage('Rain')).toMatchObject({ pictures: 4, waiting: { kind: 'edit' } });
    plan.approve('Rain', 'edit');
    expect(plan.stage('Rain').pictures).toBe(10);
  });

  it('is listed once when another turn still works from the file without the dropped stage', () => {
    const plan = openPlan();
    plan.turn('Nine pictures of rain', { plan: swap('Pictures: 4', 'Pictures: 9') });
    const other = plan.begin('Fix the title', { holds: false });
    plan.turn('No rain', { plan: cut('Rain') });
    plan.end(other);
    expect(plan.changes()).toEqual(['drop Rain: waiting', 'edit Rain: waiting']);
  });

  it('leaves nothing to answer about a new stage that was taken back', () => {
    const plan = openPlan();
    plan.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    plan.approve('Bottled letters');
    plan.turn('Do we need the bottles?', { plan: cut('Bottled letters') });
    plan.takeBack('Bottled letters', 'add');
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.changes()).toEqual(['drop Bottled letters: taken-back', 'add Bottled letters: taken-back']);
  });

  it('can add to a finished game, and drop the stage being built', () => {
    const plan = openPlan(CLOCK);
    plan.build('第一口钟');
    plan.build('钟楼');
    plan.mark('钟楼');
    expect(plan.current()).toBeNull();
    plan.turn('再加一个码头', { plan: put('## 新阶段：码头\n\n船上的钟。', { after: '钟楼' }) });
    expect(plan.current()).toBeNull();
    plan.approve('码头');
    expect(plan.stages()).toEqual(['1 第一口钟: done', '2 钟楼: done', '3 码头: todo']);
    expect(plan.current()).toBe('码头');
    plan.turn('继续', { built: true, reply: '阶段 3 / 共 3：码头\n正在做。' });
    plan.turn('不要码头了', { plan: cut('码头') });
    expect(plan.stage('码头')).toMatchObject({ number: 3, state: 'doing' });
    plan.approve('码头', 'drop');
    expect(plan.stages()).toEqual(['1 第一口钟: done', '2 钟楼: done']);
    expect(plan.current()).toBeNull();
  });

  it('can put a new stage in the place of the only one', () => {
    const plan = openPlan('Stage 1: Wind\n\nOne kite over one field.');
    plan.build('Wind');
    plan.turn('Make it about boats instead', { plan: all(put('## New stage: Boats\n\nOne boat on one lake.', { after: 'Wind' }), cut('Wind')) });
    expect(plan.stages()).toEqual(['1 Wind: ready', '- Boats: todo']);
    // Nothing approved would be left, which is why the app asks for the new stage's yes first.
    expect(approvedStages(approvePlanChange(plan.record, plan.latest('Wind').id)!)).toEqual([]);
    plan.approve('Boats');
    plan.approve('Wind');
    expect(plan.stages()).toEqual(['1 Boats: todo']);
    expect(plan.current()).toBe('Boats');
  });

  it('never makes a plan longer than twelve stages by taking a drop back', () => {
    const plan = openPlan(TWELVE);
    plan.turn('Drop island 5', { plan: cut('Island 5') });
    plan.approve('Island 5');
    plan.turn('A volcano instead', { plan: put('## New stage: Volcano\n\nIt smokes.', { after: 'Island 12' }) });
    plan.approve('Volcano');
    expect(plan.stage('Volcano').number).toBe(12);
    expect(plan.canTakeBack('Island 5')).toBe(false);
    plan.takeBack('Volcano');
    expect(plan.canTakeBack('Island 5')).toBe(true);
  });
});

describe('the file', () => {
  it('gives only the notes on built stages while an edit from outside waits for the user', () => {
    const plan = openPlan();
    const run = plan.begin('Start building', { editedOutside: true });
    plan.editFile(all(swap('one letter', 'ten letters'), put(LETTERS, { after: 'Rain' }), swap('Pictures: 8', 'Pictures: 20')));
    plan.end(run, { built: true, plan: addTo('First flight', 'Built: as planned.'), reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.changes()).toEqual([]);
    expect(plan.stage('First flight')).toMatchObject({ state: 'ready', built: 'as planned.', text: expect.stringContaining('one letter') });
  });

  it('takes an edit from outside as it is once the user accepts it', () => {
    const plan = openPlan();
    plan.turn('Nine pictures of rain', { plan: swap('Pictures: 4', 'Pictures: 9') });
    plan.editFile(all(cut('Night market'), cut('Sunrise'), put(LETTERS, { after: 'Rain' }), swap('Drops knock', 'Hail knocks')));
    plan.accept();
    expect(plan.stages()).toEqual(['1 First flight: todo', '2 Rain: todo', '3 Bottled letters: todo']);
    expect([...plan.changes()].sort()).toEqual(['add Bottled letters: applied', 'drop Night market: applied', 'drop Sunrise: applied', 'edit Rain: waiting']);
    expect(plan.latest('Bottled letters').request).toBeNull();
    plan.takeBack('Sunrise');
    plan.takeBack('Night market');
    expect(plan.view().stages.filter(stage => stage.title !== 'Bottled letters').map(stage => stage.title)).toEqual(['First flight', 'Rain', 'Night market', 'Sunrise']);
  });

  it('gives no yes to what already waited when the user accepts an edit of its words', () => {
    const plan = openPlan();
    plan.turn('Letters in bottles, and nine pictures of rain', { plan: all(put(LETTERS, { after: 'Rain' }), swap('Pictures: 4', 'Pictures: 9')) });
    plan.editFile(all(swap('Bottles drift', 'Green bottles drift'), swap('Drops knock', 'Hail knocks')));
    plan.accept();
    expect(plan.stage('Bottled letters')).toMatchObject({ number: null, waiting: { kind: 'add' }, text: expect.stringContaining('Green') });
    expect(plan.stage('Rain')).toMatchObject({ pictures: 4, waiting: { kind: 'edit' }, text: expect.not.stringContaining('Hail') });
    plan.approve('Rain');
    expect(plan.stage('Rain')).toMatchObject({ pictures: 9, text: expect.stringContaining('Hail') });
    // Raising the number is what the notice shows and the user accepts. A new stage still waits as a stage.
    plan.turn('Twenty pictures of the market', { plan: swap('Pictures: 8', 'Pictures: 20') });
    plan.editFile(all(swap('Pictures: 20', 'Pictures: 25'), swap('Pictures: 2\n', 'Pictures: 3\n')));
    plan.accept();
    expect(plan.stage('Night market')).toMatchObject({ pictures: 25, waiting: null });
    expect(plan.stage('Bottled letters')).toMatchObject({ number: null, pictures: 3 });
  });

  it('keeps the plan while the agent has left it unreadable, and lists the edit once it is repaired', () => {
    const plan = openPlan();
    let whole = '';
    plan.turn('Two letters', { built: true, plan: text => { whole = text.replace('one letter', 'two letters'); return whole.replaceAll('## ', ''); }, reply: 'Stage 1 of 4: First flight\nIt works.\nStage complete.' });
    expect(plan.record.unreadable).toMatchObject({ problem: 'no-stages', hash: 'broken' });
    expect(plan.stage('First flight')).toMatchObject({ state: 'doing', missing: ['built-note'], text: expect.stringContaining('one letter') });
    plan.turn('Go on', { plan: () => whole });
    expect(plan.record.unreadable).toBeUndefined();
    expect(plan.latest('First flight')).toMatchObject({ state: 'applied', request: { text: 'Two letters\nGo on' } });
  });

  it('left unreadable stays with the message that broke it when a later turn does not touch it', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: () => 'Notes.' });
    plan.turn('What does a moth eat?');
    expect(plan.record.unreadable?.request?.text).toBe('Two letters');
  });

  it('left unreadable and then given up tells one turn what was asked for in it', () => {
    const plan = openPlan(), before = plan.record;
    plan.turn('Two letters', { plan: () => 'Notes.' });
    expect(withoutUnreadable(plan.record)).toMatchObject({ undoneEdit: { text: 'Two letters' } });
    expect(withoutUnreadable(plan.record)).not.toHaveProperty('unreadable');
    expect(withoutUnreadable(before)).toEqual(before);
    // Undoing the turn gives it up as well, and where the file stands is kept.
    const undone = restorePlanRecord({ ...plan.record, fileBehind: true }, before);
    expect(undone).toMatchObject({ undoneEdit: { text: 'Two letters' }, fileBehind: true });
    const told = (runId: string): GamePlanRecord => ({ ...undone, undoneEdit: { text: 'Two letters', runId: 'told' }, runs: [{ runId, conversationId: null, assistantMessageId: null, holds: false, editedOutside: false, told: [] }] });
    const end = (runId: string) => settlePlanRun(told(runId), { runId, succeeded: true, at: 1, file: { document: null, problem: 'missing' }, reply: '', request: null, wrote: false, changedGame: false, unchecked: [], compared: [] });
    expect(end('told')).not.toHaveProperty('undoneEdit');
    expect(end('another')).toHaveProperty('undoneEdit');
  });

  it('is written again when the agent deleted it', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: () => 'Notes.' });
    plan.turn('Go on', { deleted: true });
    expect(plan.record.unreadable).toBeUndefined();
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.changes()).toEqual([]);
  });
});

describe('undoing a turn', () => {
  it('takes game and plan back and keeps what was asked for as not done', () => {
    const plan = openPlan();
    plan.build('First flight');
    const before = plan.record;
    plan.turn('Two letters and bottles', { built: true, plan: all(swap('one letter', 'two letters'), put(LETTERS, { after: 'Rain' })) });
    plan.approve('Bottled letters');
    const after = plan.record;
    plan.undoTo(before);
    expect(plan.stages()).toEqual(['1 First flight: ready', '2 Rain: todo', '3 Night market: todo', '4 Sunrise: todo']);
    expect(plan.stage('First flight').text).toContain('one letter');
    expect(plan.view().changes.map((change): [GamePlanChangeState, string | undefined, boolean] => [change.state, change.request?.text, change.canTakeBack]))
      .toEqual([['undone', 'Two letters and bottles', false], ['undone', 'Two letters and bottles', false]]);

    // Undoing that undo brings the turn back.
    plan.undoTo(after);
    expect(plan.stage('Bottled letters').number).toBe(3);
    expect([...plan.changes()].sort()).toEqual(['add Bottled letters: applied', 'edit First flight: built']);
  });

  it('never gives an old id to a new stage or change', () => {
    const plan = openPlan();
    const before = plan.record;
    plan.turn('Bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    const { id, stageId } = plan.latest('Bottled letters');
    plan.undoTo(before);
    plan.turn('Bottles after all', { plan: put(LETTERS, { after: 'Rain' }) });
    expect(plan.latest('Bottled letters').id).not.toBe(id);
    expect(plan.latest('Bottled letters').stageId).not.toBe(stageId);
  });

  it('changes nothing when the game goes back to a moment after the last change', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    const { document, changes, marks } = plan.record;
    plan.undoTo(plan.record);
    expect(plan.record).toMatchObject({ document, changes, marks });
  });

  it('does not bring back what the user took back since', () => {
    const plan = openPlan();
    plan.turn('Two letters', { plan: swap('one letter', 'two letters') });
    plan.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    const before = plan.record;
    plan.turn('Blue title', { built: true });
    plan.takeBack('First flight');
    plan.takeBack('Bottled letters');
    const after = plan.record;
    plan.undoTo(before);
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.stage('First flight').text).toContain('one letter');
    expect(plan.changes()).toEqual(['add Bottled letters: taken-back', 'edit First flight: taken-back']);
    plan.undoTo(after);
    expect(plan.changes()).toEqual(['add Bottled letters: taken-back', 'edit First flight: taken-back']);
    // What the agent withdrew comes back with the turn that withdrew it.
    const agent = openPlan();
    agent.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    const asked = agent.record;
    agent.turn('Never mind', { plan: cut('Bottled letters') });
    agent.undoTo(asked);
    expect(agent.changes()).toEqual(['add Bottled letters: waiting']);
  });

  it('keeps what the user decided in the app since', () => {
    const plan = openPlan();
    plan.turn('Bottles after the flight', { plan: put(LETTERS, { before: 'Rain' }) });
    plan.turn('No sunrise', { plan: cut('Sunrise') });
    const before = plan.record;
    plan.turn('A blue title', { built: true, plan: swap('Stalls that buy', 'Blue stalls that buy') });
    plan.approve('Bottled letters');
    plan.approve('Sunrise');
    plan.editFile(swap('Drops knock', 'Heavy drops knock'));
    plan.accept();
    plan.undoTo(before);
    expect(plan.stages()).toEqual(['1 First flight: todo', '2 Bottled letters: todo', '3 Rain: todo', '4 Night market: todo']);
    expect(plan.changes()).toEqual(['edit Rain: applied', 'edit Night market: undone', 'drop Sunrise: applied', 'add Bottled letters: applied']);
    expect(plan.stage('Rain').text).toContain('Heavy drops');
  });

  it('keeps a new order together with a new stage, and a stage in the place of another in a full plan', () => {
    const plan = openPlan();
    const before = plan.record;
    plan.turn('A blue title', { built: true });
    plan.editFile(all(move('Night market', 'Rain'), put(LETTERS, { after: 'Sunrise' })));
    plan.accept();
    plan.undoTo(before);
    expect(plan.stages()).toEqual(['1 First flight: todo', '2 Night market: todo', '3 Rain: todo', '4 Sunrise: todo', '5 Bottled letters: todo']);
    const full = openPlan(TWELVE), whole = full.record;
    full.turn('A blue title', { built: true });
    full.editFile(all(put('## New stage: Harbour\n\nBoats.', { after: 'Island 12' }), cut('Island 3')));
    full.accept();
    full.undoTo(whole);
    expect(approvedStages(full.record)).toHaveLength(12);
    expect(full.changes().sort()).toEqual(['add Harbour: applied', 'drop Island 3: applied']);
  });

  it('lists what the user wrote into a change that waits again', () => {
    const plan = openPlan();
    plan.turn('Bottles after the flight', { plan: put(LETTERS, { before: 'Rain' }) });
    const before = plan.record;
    plan.turn('A blue title', { built: true });
    plan.editFile(swap('down the canal.', 'down the river at dawn.'));
    plan.accept();
    const after = plan.record;
    plan.undoTo(before);
    const { record } = plan;
    plan.undoTo(after);
    expect(plan.changes()).toEqual(['add Bottled letters: waiting']);
    plan.undoTo(record);
    expect(plan.changes()).toEqual(['edit Bottled letters: undone', 'add Bottled letters: waiting']);
    expect(plan.latest('Bottled letters', 'edit')).toMatchObject({ after: { text: expect.stringContaining('the river at dawn') }, request: null });
  });

  it('asks again about what another turn made when the plan has no room for it, or nothing else', () => {
    const full = openPlan(TWELVE), before = full.record;
    full.turn('Without the eighth', { plan: cut('Island 8') });
    full.approve('Island 8');
    const kept = full.turn('A harbour', { plan: put('## New stage: Harbour\n\nBoats.', { after: 'Island 12' }) });
    full.approve('Harbour');
    full.undoTo(before, [kept]);
    expect(approvedStages(full.record)).toHaveLength(12);
    expect(full.changes()).toEqual(['add Harbour: waiting', 'drop Island 8: undone']);
    const single = openPlan('Step 4 of 5: Plan\n\nA kite.\n\nStage 1: Wind\n\nIt blows.\n\nReady for approval.'), first = single.record;
    single.turn('Boats too', { plan: put('## New stage: Boats\n\nThey sail.', { after: 'Wind' }) });
    single.approve('Boats');
    const dropped = single.turn('No wind', { plan: cut('Wind') });
    single.approve('Wind');
    single.undoTo(first, [dropped]);
    expect(single.stages()).toEqual(['1 Wind: todo']);
    expect(single.changes()).toEqual(['drop Wind: waiting', 'add Boats: undone']);
  });

  it('still has what a stopped turn left half done, after the turn since is undone', () => {
    const plan = openPlan();
    plan.turn('Two letters', { built: true, failed: true, plan: swap('one letter', 'two letters'), reply: 'Stage 1 of 4: First flight\nThe second le' });
    const half = plan.record;
    plan.turn('A blue title', { built: true, reply: 'Stage 1 of 4: First flight\nBlue.' });
    plan.takeBack('First flight');
    plan.undoTo(half);
    expect(plan.work()).toEqual(['remove edit First flight']);
  });

  it('gives up an accepted edit that was made to the words of the undone turn', () => {
    const plan = openPlan(), before = plan.record;
    plan.turn('Heavy rain', { plan: swap('Drops knock', 'Heavy drops knock') });
    plan.editFile(swap('Heavy drops knock', 'Heavy cold drops knock'));
    plan.accept();
    plan.undoTo(before);
    expect(plan.changes()).toEqual(['edit Rain: undone', 'edit Rain: undone']);
    expect(plan.stage('Rain').text).toContain('Drops knock');
  });

  it('never makes a plan longer than twelve stages with a yes from before the undo', () => {
    const plan = openPlan(TWELVE);
    plan.turn('A harbour, not the third island', { plan: all(put('## New stage: Harbour\n\nBoats.', { after: 'Island 12' }), cut('Island 3')) });
    const before = plan.record;
    plan.approve('Island 3');
    plan.approve('Harbour');
    plan.undoTo(before);
    expect(approvedStages(plan.record).map(stage => stage.title)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => `Island ${n}`).concat('Harbour'));
    // The place was another island's, whose drop is undone.
    const other = openPlan(TWELVE);
    other.turn('A harbour, not the third island', { plan: all(put('## New stage: Harbour\n\nBoats.', { after: 'Island 12' }), cut('Island 3')) });
    const asked = other.record;
    other.takeBack('Island 3');
    other.turn('The fifth goes', { plan: cut('Island 5') });
    other.approve('Island 5');
    other.approve('Harbour');
    other.undoTo(asked);
    expect(approvedStages(other.record)).toHaveLength(12);
    expect(other.latest('Harbour').state).toBe('waiting');
  });

  it('goes back to the approved plan for a moment before everything', () => {
    const plan = openPlan();
    const first = plan.record;
    plan.build('First flight');
    plan.turn('No rain', { plan: cut('Rain') });
    plan.approve('Rain');
    plan.undoTo(first);
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.stage('First flight').built).toBeNull();
    expect(plan.changes()).toEqual(['drop Rain: undone']);
  });

  it('keeps what another turn built and wrote down', () => {
    const plan = openPlan();
    plan.build('First flight');
    plan.turn('Thunder', { plan: swap('Drops knock', 'Thunder and drops knock') });
    const before = plan.record;
    const undone = plan.begin('Bigger market', { holds: false });
    const kept = plan.begin('Build the rain');
    plan.end(kept, { built: true, plan: all(addTo('Rain', 'Built: thunder is only a sound.'), swap('A moth carries', 'A brave moth carries')), reply: 'Stage 2 of 4: Rain\nIt works.\nStage complete.' });
    plan.end(undone, { built: true, plan: swap('Stalls that buy', 'Forty stalls that buy') });
    plan.undoTo(before, [kept]);
    expect(plan.stages()).toEqual(['1 First flight: done', '2 Rain: ready', '3 Night market: todo', '4 Sunrise: todo']);
    expect(plan.stage('Rain').built).toBe('thunder is only a sound.');
    expect(plan.view().about).toContain('A brave moth');
    expect(plan.stage('Night market').text).not.toContain('Forty');
    expect(plan.changes()).toEqual(['edit Night market: undone', 'about : applied', 'edit Rain: built']);
  });

  it('does not bring back a new stage because another turn edited it', () => {
    const plan = openPlan();
    const before = plan.record;
    const undone = plan.begin('Bottles');
    const kept = plan.begin('Fix the title', { holds: false });
    plan.end(undone, { plan: put(LETTERS, { after: 'Rain' }) });
    plan.approve('Bottled letters');
    plan.end(kept, { plan: swap('Bottles drift', 'Old bottles drift') });
    plan.undoTo(before, [kept]);
    expect(plan.stages()).toEqual(NOT_BEGUN);
    expect(plan.changes()).toEqual(['edit Bottled letters: undone', 'add Bottled letters: undone']);
  });

  it('keeps what was asked about a waiting stage in the list too', () => {
    const plan = openPlan();
    plan.turn('Letters in bottles', { plan: put(LETTERS, { after: 'Rain' }) });
    const before = plan.record;
    plan.turn('With boats', { plan: swap('Bottles drift', 'Boats and bottles drift') });
    const after = plan.record;
    plan.undoTo(before);
    expect(plan.changes()).toEqual(['edit Bottled letters: undone', 'add Bottled letters: waiting']);
    expect(plan.view().changes.map(change => change.request?.text)).toEqual(['With boats', 'Letters in bottles']);
    expect(plan.stage('Bottled letters').text).not.toContain('Boats');
    plan.undoTo(after);
    expect(plan.changes()).toEqual(['add Bottled letters: waiting']);
    expect(plan.stage('Bottled letters').text).toContain('Boats');
  });
});
