import { describe, expect, it } from 'vitest';
import { GAME_PLAN_FILE, type GamePlanDocument, type GamePlanPictures } from '../src/api/game-plan-file.js';
import { parseGameStageLabel } from '../src/api/game-stage.js';
import { renderGamePlanEditRules, renderGamePlanFileRules, renderGamePlanProgressNote, type GamePlanProgressInput } from '../src/prompts/game-plan-progress.js';
import { ferry, orchard, planChange, planView, type PlanViewFacts } from './game-plan-view-fixture.js';

const note = (facts: PlanViewFacts = {}, input: Partial<GamePlanProgressInput> & { document?: GamePlanDocument } = {}) => {
  const document = input.document ?? orchard();
  return renderGamePlanProgressNote({ view: planView(document, facts), snapshot: null, ...input, document });
};
/** The orchard with a note on how these stages came out. */
const built = (...ids: string[]) => {
  const document = orchard();
  for (const stage of document.stages) if (ids.includes(stage.id)) stage.built = 'As the plan says.';
  return document;
};
/** The labels a note tells the AI to open its reply with. */
const labels = (text: string) => [...text.matchAll(/`((?:Stage|阶段) [^`]+)`/gu)].map(match => match[1]!);

describe('where the plan stands, as a turn is told', () => {
  it('names the first stage and its label before anything is built', () => {
    const text = note();
    expect(text.split('\n')).toHaveLength(2);
    expect(text).toContain('Stage 1 of 3, "Pick one tree", is next and not started.');
    expect(text).not.toContain('takes no stage label');
    expect(labels(text)).toEqual(['Stage 1 of 3: Pick one tree']);
    const chinese = note({}, { document: ferry() });
    expect(labels(chinese)).toEqual(['阶段 1 / 共 2：先开进一次港']);
    expect(parseGameStageLabel(labels(chinese)[0])).toEqual({ stage: 1, total: 2, locale: 'zh-CN' });
  });

  // 弹弓小巫师 run, 2026-12-26: eight of twelve screens were never put beside their picture, and nothing said so.
  it('names the screens that were not compared with their picture, or came out different', () => {
    const document = built('s1');
    document.stages[1]!.body += '\n\nScreen target: Map = concept/map.png\nScreen target: Shop = concept/shop.png\nScreen target: Bag = concept/bag.png';
    document.stages[2]!.body += '\n\nScreen target: Ending = concept/ending.png';
    const facts: PlanViewFacts = { states: { s1: 'done', s2: 'doing' }, screens: { 'concept/shop.png': { check: 'faults', faults: 3 }, 'concept/bag.png': { check: 'compared', faults: 0 } } };
    const text = note(facts, { document });
    expect(text).toContain('Screens to match with their picture: "Map" of stage 2 (`concept/map.png`): not compared yet; "Shop" of stage 2 (`concept/shop.png`): 3 problems in the last comparison. Before');
    expect(text).not.toMatch(/match with their picture: [^\n]*"Bag"|"Ending"/u);
    // The turn that goes on builds the next stage.
    expect(note({ ...facts, states: { s1: 'done', s2: 'ready' } }, { document })).toContain('"Ending" of stage 3 (`concept/ending.png`): not compared yet');
    for (const quiet of [note(facts, { document, readOnly: 'none' }), note(facts, { document, anotherChatBuilds: true }), note({ ...facts, checkedByUser: true }, { document })]) {
      expect(quiet).not.toContain('Screens to match');
    }
  });

  // 堕天, 2026-12-29: the rule was read hours before the stage closed.
  it('names the screens a stage has to say something about before it closes', () => {
    const document = built('s1');
    document.stages[1]!.body += '\n\nScreen target: Map = concept/map.png\nScreen target: Shop = concept/shop.png';
    const doing: PlanViewFacts = { states: { s1: 'done', s2: 'doing' } };
    expect(note(doing, { document })).toContain('a `Still missing:` line each, the biggest gap first: stage 2: "Map", "Shop".');
    document.stages[1]!.built = 'Both open.\nStill missing: Map = the lighthouse';
    expect(note(doing, { document })).toContain('a `Still missing:` line each, the biggest gap first: stage 2: "Shop".');
    // First-time user, 2026-12-30: that line went from turn to turn word for word, long after the game had the lighthouse.
    for (const states of [doing, { states: { s1: 'done', s2: 'ready' } } as PlanViewFacts]) expect(note(states, { document })).toMatch(/still lacks this beside its pictures: "Map": the lighthouse\. When this turn changes the game, compare these screens again.*take off what is there now/u);
    expect(note(doing, { document, readOnly: 'none' })).not.toContain('still lacks this');
    const text = note({ ...doing, missing: { s2: ['built-note'] } }, { document });
    expect(text).toContain(`\`${GAME_PLAN_FILE}\` does not say what these screens still lack beside their picture (a \`Still missing:\` line each): "Shop"`);
    expect(text).toContain('write those lines, with each picture open beside its screen, and the completion line again');
    expect(text).not.toMatch(/how it came out|When you finish the stage/u);
    document.stages[1]!.built += '\nStill missing: Shop = nothing';
    for (const quiet of [note(doing, { document }), note(doing, { document, readOnly: 'none' })]) expect(quiet).not.toContain('still lacks beside');
    // Asked for what is missing, it brings the lines up to date.
    expect(note({ states: { s1: 'done', s2: 'ready' } }, { document })).toContain('bring its `Built:` and `Still missing:` lines up to date');
  });

  // 堕天, 2026-12-29: stage 3 built the shop's sorting, try-on and buy-back, and the plan went on telling the user that the shop lacked them.
  it('names the earlier screens whose line the stage may have made untrue', () => {
    const document = built('s1');
    document.stages[0]!.body += '\n\nScreen target: Shop = concept/shop.png\nScreen target: Orchard = concept/orchard.png\nScreen target: Title = concept/title.png';
    document.stages[0]!.built = 'It opens.\nStill missing: Shop = sorting, buy-back\nStill missing: Orchard = nothing';
    document.stages[1]!.body += '\n\nScreen target: Map = concept/map.png';
    const facts: PlanViewFacts = { states: { s1: 'done', s2: 'doing' } };
    expect(note(facts, { document })).toContain('Once the stage is built, take off the `Still missing:` lines of earlier screens what it has brought: "Shop" of stage 1.');
    for (const quiet of [note(facts, { document, readOnly: 'none' }), note(facts, { document, anotherChatBuilds: true })]) expect(quiet).not.toContain('earlier screens');
    // A stage without a picture of its own can still build what an earlier screen lacked.
    document.stages[1]!.body = document.stages[1]!.body.replace(/\n\nScreen target:.*/u, '');
    expect(note(facts, { document })).toContain('of earlier screens what it has brought: "Shop" of stage 1.');
    document.stages[0]!.built = 'It opens.\nStill missing: Shop = nothing';
    expect(note(facts, { document })).not.toContain('earlier screens');
  });

  // The redo of that game's level select, 2026-12-27: its plan was older than the lines, so nothing was compared.
  it('names pictures that may show a screen while no stage names one', () => {
    const facts: PlanViewFacts = { states: { s1: 'done', s2: 'doing' } }, loosePictures = ['concept/refs/ref-03.jpg', 'concept/refs/ref-06.jpg'];
    expect(note(facts, { document: built('s1'), loosePictures })).toMatch(/No stage names the picture of a screen.*`concept\/refs\/ref-03\.jpg`; `concept\/refs\/ref-06\.jpg`.*`Screen target:` line.*--compare <picture>/u);
    // A fix after the last stage gets it too.
    expect(note({ states: { s1: 'done', s2: 'done', s3: 'done' } }, { document: built('s1', 's2', 's3'), loosePictures })).toContain('No stage names the picture');
    for (const quiet of [note(facts, { document: built('s1') }), note(facts, { document: built('s1'), loosePictures, readOnly: 'none' }), note({ ...facts, checkedByUser: true }, { document: built('s1'), loosePictures })]) {
      expect(quiet).not.toContain('No stage names the picture');
    }
  });

  it('stays on a stage that is being built, also when the user says to go on', () => {
    const text = note({ states: { s1: 'done', s2: 'doing' } }, { document: built('s1') });
    expect(text).toContain('Stage 2 of 3, "The owls wake", is being built.');
    expect(labels(text)).toEqual(['Stage 2 of 3: The owls wake']);
    expect(text).toMatch(/If the user says to go on, check and finish this stage first, under this label, and only then offer the next one/u);
    expect(text).not.toMatch(/does not count it yet|may be from before/u);
  });

  it('has a stage that is built again bring its `Built:` line up to date', () => {
    const old = /Its `Built:` line may be from before: .*bring it up to date before the completion line/u;
    expect(note({ states: { s1: 'doing' } }, { document: built('s1') })).toMatch(old);
    // The user is trying it, or the next one is being built: the line is of today.
    expect(note({ states: { s1: 'ready' } }, { document: built('s1') })).not.toMatch(old);
    expect(note({ states: { s1: 'done', s2: 'doing' } }, { document: built('s1') })).not.toMatch(old);
    expect(note({ states: { s1: 'doing' }, missing: { s1: ['playtest'] } }, { document: built('s1') }))
      .toContain('replay its loop with real input, bring its `Built:` line up to date and write the completion line again');
  });

  it('gives both labels while the user tries a stage: stay on it, or go on', () => {
    const text = note({ states: { s1: 'ready' } });
    expect(text).toContain('is built and the user is trying it');
    expect(labels(text)).toEqual(['Stage 1 of 3: Pick one tree', 'Stage 2 of 3: The owls wake']);
    expect(text).toMatch(/If they say to go on, build the next stage/u);
  });

  it('says that a changed stage has to be finished again, and how', () => {
    const text = note({ states: { s1: 'ready' } });
    expect(text).toMatch(/If they ask for a change to it, start your reply with .* and finish the stage again in the same turn \(replay its loop with real input, bring its `Built:` line up to date, write the completion line\)\. Otherwise the app no longer counts it as built\./u);
    expect(note({ states: { s1: 'ready' }, checkedByUser: true })).toMatch(/finish the stage again in the same turn \(bring its `Built:` line up to date, write the completion line\)/u);
  });

  it('builds what was agreed for the stage being tried before the next one', () => {
    const changes = [
      planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, 'Bigger   fruit,\nplease'),
      planChange({ kind: 'edit', state: 'applied', stageId: 's3', title: 'Finish the game' }, 'A longer ending'),
      planChange({ kind: 'edit', state: 'built', stageId: 's1', title: 'Pick one tree' }, 'A second owl'),
    ];
    const facts = { states: { s1: 'ready' as const }, changes };
    const text = note(facts);
    expect(text).toMatch(/Agreed for it and not built yet: "Bigger fruit, please"\. Build that first: start your reply with `Stage 1 of 3: Pick one tree` and finish the stage again in the same turn \(replay/u);
    expect(text).toContain('Only then comes the next stage, `Stage 2 of 3: The owls wake`.');
    expect(text).not.toMatch(/say to go on, build the next|A longer ending|A second owl|Agreed earlier/u);
    // Accepted from an edit outside, so there are no words of the user's.
    expect(note({ states: { s1: 'ready' }, changes: [planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' })] }))
      .toContain('A change agreed for it is not built yet: its text in the plan has it.');
    expect(note(facts, { readOnly: 'tool' })).toContain('is built and the user is trying it. Agreed for it and not built yet: "Bigger fruit, please".');
    expect(note(facts, { readOnly: 'tool' })).not.toMatch(/Build that first|start your reply/u);
    expect(note(facts, { anotherChatBuilds: true })).not.toContain('not built yet');
  });

  it('gives no work on a finished stage the user asked to drop', () => {
    const change = planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, 'Bigger fruit');
    const facts = { states: { s1: 'done' as const, s2: 'ready' as const } };
    expect(note({ ...facts, changes: [change] })).toContain('Agreed earlier and not built yet: the change to stage "Pick one tree"');
    const text = note({ ...facts, changes: [planChange({ kind: 'drop', state: 'waiting', stageId: 's1', title: 'Pick one tree' }, 'No trees'), change] });
    expect(text).toContain('Dropping stage "Pick one tree" waits');
    expect(text).not.toContain('Agreed earlier');
  });

  it('skips stages the user finished by hand when it names the next one', () => {
    expect(labels(note({ states: { s1: 'ready', s2: 'done' } }))).toEqual(['Stage 1 of 3: Pick one tree', 'Stage 3 of 3: Finish the game']);
  });

  it('says so when the stage being tried is the last', () => {
    const text = note({ states: { s1: 'done', s2: 'done', s3: 'ready' } });
    expect(text).toContain('It is the last stage.');
    expect(labels(text)).toEqual(['Stage 3 of 3: Finish the game']);
    // Built again after the others: the rules for the last stage are not about it.
    const again = note({ states: { s1: 'ready', s2: 'done', s3: 'done' } });
    expect(again).toContain('All other stages are finished.');
    expect(again).not.toContain('the last stage');
    // One that was left out comes next, as the app offers it.
    expect(labels(note({ states: { s2: 'ready', s3: 'done' } }))).toEqual(['Stage 2 of 3: The owls wake', 'Stage 1 of 3: Pick one tree']);
  });

  it('tells the user where they finish the last stage, and leaves that to them', () => {
    for (const states of [{ s1: 'done', s2: 'done', s3: 'ready' }, { s1: 'ready', s2: 'done', s3: 'done' }] as const) {
      expect(note({ states })).toMatch(/When the user says they are happy with it, tell them they can mark it as finished on the Plan page .*You cannot mark it yourself\./u);
    }
    // While another stage comes next, going on finishes this one.
    expect(note({ states: { s1: 'ready' } })).not.toContain('Plan page');
    // First comes what was agreed for it.
    const changes = [planChange({ kind: 'edit', state: 'applied', stageId: 's3', title: 'Finish the game' }, 'A longer ending')];
    const agreed = note({ states: { s1: 'done', s2: 'done', s3: 'ready' }, changes });
    expect(agreed).toContain('It is the last stage.');
    expect(agreed).not.toContain('Plan page');
  });

  it('asks only for the note when that is all a stage lacks', () => {
    const facts = { states: { s1: 'doing' as const }, missing: { s1: ['built-note' as const] } };
    expect(note(facts)).toContain('Put that right in this turn: write its `Built:` line and the completion line again. The game does not have to be played again unless you change it.');
    expect(note(facts)).not.toMatch(/replay its loop/u);
    // Played again all the same: a stopped turn changed the game since, or there is more to build.
    expect(note({ ...facts, stopped: ['s1'] })).toContain('replay its loop with real input, write its `Built:` line');
    expect(note({ ...facts, changes: [planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, 'Bigger fruit')] })).toContain('replay its loop with real input');
    expect(note({ ...facts, missing: { s1: ['built-note', 'playtest'] } })).toContain('replay its loop with real input');
  });

  it('lets a stopped turn have been building the next stage already', () => {
    const facts = { states: { s1: 'doing' as const }, stopped: ['s1'] };
    const text = note(facts, { interrupted: true });
    expect(text).toContain('Stage 1 of 3, "Pick one tree", was built and being tried when a turn that changed the game was stopped.');
    expect(text).toMatch(/If that turn was already building the next stage, go on with that one and start your reply with `Stage 2 of 3: The owls wake`\. Otherwise start with `Stage 1 of 3: Pick one tree`, .*check and finish this stage first/u);
    expect(note(facts, { readOnly: 'tool' })).not.toMatch(/start your reply|go on with/u);
    // Nothing comes after it, so the stopped turn can only have worked on it.
    const last = note({ states: { s1: 'done', s2: 'done', s3: 'doing' }, stopped: ['s3'] });
    expect(labels(last)).toEqual(['Stage 3 of 3: Finish the game']);
    expect(last).not.toContain('the next stage, go on');
  });

  it('has what was agreed for an unfinished stage built before it is finished', () => {
    const change = planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, 'Bigger fruit');
    const facts = { states: { s1: 'doing' as const }, missing: { s1: ['built-note' as const] }, changes: [change] };
    expect(note(facts)).toContain('Agreed for it and not built yet: "Bigger fruit". Build that too before you finish it.');
    expect(note(facts, { readOnly: 'none' })).toMatch(/Agreed for it and not built yet: "Bigger fruit"\.\n/u);
    expect(note({ ...facts, changes: [{ ...change, state: 'built' }] })).not.toContain('Agreed');
    const many = ['One', 'Two', 'Three', 'Four', 'Five'].map(text => planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, text));
    expect(note({ ...facts, changes: many })).toContain('"One"; "Two"; "Three"; and 2 more.');
  });

  it('asks for no next stage once all are finished: small fixes now, more as a new stage', () => {
    const text = note({ states: { s1: 'done', s2: 'done', s3: 'done' } });
    expect(text).toContain('All 3 stages are finished');
    expect(text).toContain('A small fix is simply made. Anything bigger becomes a new stage');
    expect(labels(text)).toEqual([]);
  });

  it('says what is missing when the app does not count a stage the AI called complete', () => {
    const text = note({ states: { s1: 'doing' }, missing: { s1: ['built-note', 'playtest', 'comparison'] } });
    expect(text).toContain(`the app does not count it yet: \`${GAME_PLAN_FILE}\` does not say how it came out (the \`Built:\` line)`);
    expect(text).toContain('no passing playtest with input was recorded');
    expect(text).toContain('no current comparison with its target picture');
  });

  it('asks how a finished stage came out when nobody wrote it down', () => {
    const facts = { states: { s1: 'done', s2: 'done', s3: 'done' } as const };
    const ask = /Finished without a `Built:` line: (.*)\. Look at the game and add it to the plan, a line on how it came out\./u;
    expect(ask.exec(note(facts))?.[1]).toBe('stage 2, "The owls wake"; stage 3, "Finish the game"');
    expect(ask.exec(note(facts, { document: built('s2') }))?.[1]).toBe('stage 1, "Pick one tree"; stage 3, "Finish the game"');
    expect(ask.exec(note({ states: { s1: 'done' } }))?.[1]).toBe('stage 1, "Pick one tree"');
    expect(note({ states: { s1: 'done' } }, { document: built('s1') })).not.toMatch(ask);
    // An older game says once that no stage has the line. A turn that cannot write, or works beside another, is not asked.
    expect(note({ ...facts, fromChats: true })).not.toMatch(ask);
    for (const input of [{ readOnly: 'tool' }, { readOnly: 'none' }, { anotherChatBuilds: true }] as const) expect(note(facts, input)).not.toMatch(ask);
  });

  it('gives a fix to a finished stage no label', () => {
    expect(note({ states: { s1: 'done' } }, { document: built('s1') })).toContain('A fix to a finished stage takes no stage label.');
    expect(note({ states: { s1: 'done', s2: 'done', s3: 'done' } })).toContain('so this reply needs no stage label and no completion line');
    // The label of the stage being tried would open that one again.
    expect(note({ states: { s1: 'done', s2: 'ready' } })).toContain('A fix to a finished stage takes no stage label, and the game still has to be played after it.');
    expect(note({ states: { s1: 'done', s2: 'ready' }, checkedByUser: true })).toContain('A fix to a finished stage takes no stage label.');
    expect(note({ states: { s1: 'ready' } })).not.toContain('takes no stage label');
  });

  it('names a stage left behind, with what it still needs', () => {
    const text = note({ states: { s1: 'doing', s2: 'doing' }, missing: { s1: ['playtest'] } });
    expect(labels(text)).toEqual(['Stage 2 of 3: The owls wake']);
    expect(text).toMatch(/Begun earlier and not finished: stage 1, "Pick one tree" \(no passing playtest/u);
  });

  it('carries what the daemon knows about this turn', () => {
    expect(note({}, { interrupted: true })).toContain('The last building turn stopped before it ended.');
    expect(note({ fromChats: true })).toMatch(/approved before the app kept its progress.*look at the game itself/u);
    expect(note({ checkedByUser: true })).toMatch(/no `game playtest`, so the user's own try is the check.*tell the user exactly what to try/u);
    // With every stage finished there is no completion line left to write.
    const over = note({ states: { s1: 'done', s2: 'done', s3: 'done' }, checkedByUser: true });
    expect(over).toContain('the user\'s own try is the check');
    expect(over).not.toContain('write the completion line');
    const other = note({}, { anotherChatBuilds: true });
    expect(other).toMatch(/Another chat is building this game right now\..*do not finish a stage in this turn: no stage label, no completion line, no offer of the next stage/u);
    const outside = note({}, { editedOutside: true });
    expect(outside).toMatch(/edited outside a turn and the user has not accepted that yet.*do not build from the edit/u);
    expect(outside).toContain('except a stage\'s `Built:` line');
    for (const readOnly of ['tool', 'none'] as const) {
      const looks = note({}, { editedOutside: true, readOnly });
      expect(looks).toContain('say that they first have to accept or undo that edit in the app');
      expect(looks).not.toMatch(/change nothing in the file|planEdit|in the next turn that builds/u);
    }
    for (const text of [note(), note({ states: { s1: 'ready' } })]) {
      expect(text).not.toMatch(/stopped before|Another chat|edited outside|unreadable|cannot change files|own try/u);
    }
  });

  it.each([
    ['no-stages', 'no stage headings are left in it'],
    ['too-many-stages', 'it has more than 12 stages'],
    ['too-long', 'it is too long'],
    ['merge-conflict', 'it holds merge conflict marks'],
  ] as const)('asks for a repair when the last edit broke the file (%s)', (problem, reason) => {
    expect(note({}, { unreadable: problem })).toContain(`Your last edit left \`${GAME_PLAN_FILE}\` unreadable: ${reason}. Repair it first.`);
  });

  it('leaves the repair to a turn that can make it', () => {
    const broken = { unreadable: 'merge-conflict' } as const;
    expect(note({}, { ...broken, readOnly: 'tool' })).toContain('it holds merge conflict marks. Repair it first, with a single `planEdit`.');
    expect(note({}, { ...broken, readOnly: 'none' })).toContain('it holds merge conflict marks. The next turn that builds repairs it.');
    expect(note({}, { ...broken, anotherChatBuilds: true })).toContain('it holds merge conflict marks. The chat that builds repairs it.');
  });

  it('names an edit the user undid because nobody could read it', () => {
    const text = note({}, { undoneEdit: `Twenty more\nrooms ${'and doors '.repeat(60)}` });
    const line = text.split('\n').find(item => item.includes('could not be read'))!;
    expect(line).toMatch(/^- The last edit of `openpixo-plan\.md` could not be read and the user undid it\. They had asked: "Twenty more rooms and doors .*…"\. Make that change again only if they ask\.$/u);
    expect(/"(.*)"/u.exec(line)![1]!.length).toBeLessThanOrEqual(301);
    expect(note({}, { undoneEdit: null })).toBe(note());
  });

  // A turn that must not build was told to put a stage right in this turn, and then that it cannot change files.
  it.each([[{ readOnly: 'tool' }], [{ readOnly: 'none' }], [{ anotherChatBuilds: true }]] as const)('gives a turn that must not build no work (%o)', input => {
    const document = built('s1');
    const changes = [planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }, 'Bigger fruit')];
    for (const facts of [
      {}, { states: { s1: 'ready' } }, { states: { s1: 'done', s2: 'done', s3: 'done' } }, { states: { s1: 'doing' } }, { states: { s1: 'doing' }, checkedByUser: true },
      { states: { s1: 'done', s2: 'doing' }, missing: { s2: ['built-note', 'playtest'] }, changes },
    ] satisfies PlanViewFacts[]) {
      const text = note(facts, { document, interrupted: true, ...input });
      expect(text).toMatch(/(?:Stage \d of 3, "[^"]+", is|All 3 stages are finished)/u);
      expect(labels(text)).toEqual([]);
      expect(text).not.toMatch(/start your reply|in this turn: replay|write the completion line|Build th|build the next|Check what is in place|small fix/iu);
    }
    const text = note({ states: { s1: 'doing' }, missing: { s1: ['built-note'] } }, input);
    expect(text).toContain('the app does not count it yet: `openpixo-plan.md` does not say how it came out (the `Built:` line).');
  });

  it('tells a turn that cannot write files how a change gets into the plan', () => {
    const tool = note({}, { readOnly: 'tool' });
    expect(tool).toMatch(/This turn cannot change files\..*`pixo_plan` action `planEdit` \(`find`: a passage that occurs once/u);
    const none = note({}, { readOnly: 'none' });
    expect(none).toMatch(/This turn cannot change files\..*goes into `openpixo-plan\.md` in the next turn that builds/u);
    expect(none).not.toContain('planEdit');
  });
});

describe('what changed since the instructions of this conversation', () => {
  const since = (edit: (document: GamePlanDocument) => void, facts: PlanViewFacts = {}) => {
    const document = orchard();
    edit(document);
    return note(facts, { document, snapshot: orchard() });
  };

  it('says nothing when nothing changed, or when the instructions carry the plan of today', () => {
    expect(since(() => {})).toBe(note());
    const document = orchard();
    document.stages[0]!.body = 'New words.';
    expect(note({}, { document })).not.toContain('Changed since');
  });

  it('gives the new words of a stage, of the game and of the notes', () => {
    const text = since(document => {
      document.stages[1]!.title = 'The owls hunt';
      document.stages[1]!.body = 'Owls that see light.';
      document.about += '\n\nThe picker is a mole.';
      document.rest = '';
    });
    expect(text).toContain('Changed since your instructions: stage 2, "The owls hunt" now reads:\n"""\nOwls that see light.\n"""');
    expect(text).toContain('the text before the stages now reads:\n"""\n# Night Orchard');
    expect(text).toContain('The picker is a mole.');
    expect(text).toContain('the text after the stages now reads: (no further text)');
  });

  it('names stages that came, went or moved by their numbers of today', () => {
    const text = since(document => {
      document.stages.splice(1, 1);
      document.stages.push({ id: 's4', title: 'A storm', body: 'Wind.' });
    });
    expect(text).toContain('stage 3, "A storm" was added:\n"""\nWind.\n"""');
    expect(text).toContain('stage "The owls wake" was dropped. Do not build it.');
    expect(since(document => { document.stages.reverse(); }))
      .toContain('the order of the stages is now 1. Finish the game; 2. The owls wake; 3. Pick one tree');
  });

  it('points at the file instead of repeating a long passage every turn', () => {
    const text = since(document => { document.stages[0]!.body = 'A very long list. '.repeat(100); });
    expect(text).toContain(`stage 1, "Pick one tree" now reads: (long: read it in \`${GAME_PLAN_FILE}\`)`);
    expect(text.length).toBeLessThan(700);
  });

  it('quotes changed text up to one limit for the whole note', () => {
    const change = (document: GamePlanDocument) => { for (const stage of document.stages) stage.body = 'A long list. '.repeat(60).trim(); };
    const text = since(change);
    expect(text.match(/"""\nA long list/gu)).toHaveLength(1);
    expect(text.match(/now reads: \(long: read it in/gu)).toHaveLength(2);
    // An edit from outside is in the file, so the plan of today has to be here.
    const document = orchard();
    change(document);
    expect(note({}, { document, snapshot: orchard(), editedOutside: true })).not.toContain('read it in');
  });

  it('names what waits for the user as not to be built, and never as changed', () => {
    const document = orchard();
    const before = { title: 'Pick one tree', text: document.stages[0]!.body };
    document.stages[0]!.body = before.text.replace('Pictures: 5', 'Pictures: 12');
    document.stages.push({ id: 's4', title: 'A storm', body: 'Wind.' });
    const facts: PlanViewFacts = { states: { s1: 'doing' }, changes: [
      planChange({ kind: 'add', state: 'waiting', stageId: 's4', title: 'A storm' }),
      planChange({ kind: 'drop', state: 'waiting', stageId: 's3', title: 'Finish the game' }),
      planChange({ kind: 'edit', state: 'waiting', stageId: 's1', title: 'Pick one tree', before, pictures: { before: 5, after: 12 } }),
    ] };
    const text = note(facts, { document, snapshot: orchard() });
    expect(text).not.toContain('Changed since');
    const waiting = text.slice(text.indexOf('Waiting for the user\'s yes'));
    expect(waiting).toContain('above the message box, so do not build it: the new stage "A storm"; the change to stage "Pick one tree", which asks for 12 pictures instead of 5');
    // The AI needs the words it may build, which the file no longer shows.
    expect(waiting).toContain(` (build its earlier version:\n"""\n${before.text}\n""")`);
    // "Do not build it" is wrong for a stage that is still in the plan.
    expect(waiting).toContain('- Dropping stage "Finish the game" waits for the user\'s yes above the message box. Until then it stays in the plan and keeps its number.');
    const looks = note(facts, { document, snapshot: orchard(), readOnly: 'tool' });
    expect(looks).toContain('Waiting for the user\'s yes above the message box: the new stage "A storm"; the change to stage "Pick one tree", which asks for 12 pictures instead of 5.');
    expect(looks).not.toContain('earlier version');
    // Until then the stage has no number and the game no fourth stage.
    expect(labels(text)).toEqual(['Stage 1 of 3: Pick one tree']);
  });

  // A conversation that built the whole game had one line for every stage it finished.
  it('names the stages whose outcome was written since in one line', () => {
    const document = built('s1', 's2');
    const text = note({ states: { s1: 'done', s2: 'done' } }, { document, snapshot: orchard() });
    expect(text).toContain(`- Built since your instructions: "Pick one tree"; "The owls wake". Their \`Built:\` lines in \`${GAME_PLAN_FILE}\` say how they came out.`);
    expect(text).not.toContain('Changed since');
    expect(note({ states: { s1: 'done', s2: 'done' } }, { document, snapshot: document })).not.toContain('Built since');
  });

  it('names a waiting amount of pictures the way the plan does', () => {
    const waits = (pictures: GamePlanPictures) => note({ changes: [planChange({ kind: 'edit', state: 'waiting', stageId: 's2', title: 'The owls wake', before: { title: 'The owls wake', text: 'Owls.' }, pictures })] });
    expect(waits({ before: 4, after: null, said: 'about 10' })).toContain('the change to stage "The owls wake", which asks for "about 10" pictures instead of 4 (build');
    expect(waits({ before: null, after: 9 })).toContain('which asks for 9 pictures (build');
    expect(waits({ before: null, after: null })).toContain('which asks for more pictures (build');
  });

  it('quotes the earlier version of a waiting change in full, once', () => {
    const document = orchard(), text = `${'Owls that hear every step. '.repeat(80).trim()}\n\nPictures: 4`;
    document.stages[1]!.body = text.replace('4', '9');
    const snapshot = orchard();
    const told = note({ changes: [planChange({ kind: 'edit', state: 'waiting', stageId: 's2', title: 'The owls wake', before: { title: 'The owls wake', text }, pictures: { before: 4, after: 9 } })] }, { document, snapshot });
    // The file has only the new text, so pointing there would give the AI what still waits.
    expect(told).toContain(`(build its earlier version:\n"""\n${text}\n""")`);
    expect(told).not.toMatch(/Changed since|read it in/u);
  });

  // "Skip the storm", then "go on": the note said to build it next, and not to build it.
  it('has the user decide first about a stage they asked to drop', () => {
    const drops = (stageId: string, facts: PlanViewFacts) => note({ ...facts, changes: [planChange({ kind: 'drop', state: 'waiting', stageId, title: 'The owls wake' }, 'No owls')] });
    const next = drops('s2', { states: { s1: 'ready' } });
    expect(next).toContain('The user asked to drop the next stage, "The owls wake", so ask them to decide above the message box before you work on it.');
    expect(labels(next)).toEqual(['Stage 1 of 3: Pick one tree']);
    for (const state of [undefined, 'doing'] as const) {
      const current = drops('s2', { states: { s1: 'done', ...(state ? { s2: state } : {}) }, missing: state ? { s2: ['playtest'] } : {} });
      expect(current).toMatch(/Stage 2 of 3, "The owls wake", is .*\. The user asked to drop it, so ask them to decide above the message box before you work on it\./u);
      expect(labels(current)).toEqual([]);
      expect(current).not.toContain('Put that right');
    }
    const tried = drops('s1', { states: { s1: 'ready' } });
    expect(tried).toContain('is built and the user is trying it. The user asked to drop it, so ask them to decide above the message box before you work on it. If they say to go on, build the next stage');
    for (const text of [next, tried]) expect(text).not.toMatch(/do not build it/u);
  });

  it('names what was taken back or undone, with the words that asked for it', () => {
    const changes = [
      planChange({ kind: 'about', state: 'taken-back' }, 'The keeper is a robot'),
      planChange({ kind: 'edit', state: 'undone', stageId: 's2', title: 'The owls wake' }, 'Add a lantern'),
      planChange({ kind: 'add', state: 'undone', stageId: 's4', title: 'A storm' }),
      planChange({ kind: 'order', state: 'undone' }),
    ];
    const line = (list: typeof changes) => note({ changes: list }).split('\n').find(item => item.startsWith('- Taken back')) ?? '';
    expect(line(changes)).toBe('- Taken back or undone, so not in the plan or the game: the change to the text before the stages ("The keeper is a robot"); the change to stage "The owls wake" ("Add a lantern"); the new stage "A storm"; the new order of the stages. Do none of it unless the user asks again.');
    // Two of one stage undone together are both in the chat still, and a long list says that it goes on.
    const storm = (text: string) => planChange({ kind: 'edit', state: 'undone', stageId: 's2', title: 'The owls wake' }, text);
    expect(line([storm('A longer night'), ...changes])).toMatch(/"A longer night".*"Add a lantern".*order of the stages\. Do none/u);
    expect(line([storm('A longer night'), storm('Two owls'), ...changes])).toContain('; and 1 more. Do none of it');
    // Asked for again since, in the same place. Another text without a stage is another place.
    const again = planChange({ kind: 'edit', state: 'applied', stageId: 's2', title: 'The owls wake' }, 'Add a lantern after all');
    expect(line([again, ...changes])).not.toContain('lantern');
    expect(line([planChange({ kind: 'rest', state: 'applied' }), ...changes])).toContain('robot');
    expect(line([planChange({ kind: 'about', state: 'applied' }), ...changes])).not.toContain('robot');
  });

  it('has what left the plan taken out of a game that may still have it', () => {
    const changes = [
      planChange({ kind: 'drop', state: 'applied', stageId: 's9', title: 'A storm', work: 'remove' }, 'No storm'),
      planChange({ kind: 'edit', state: 'taken-back', stageId: 's1', title: 'Pick one tree', work: 'remove' }, 'Put up a lantern'),
    ];
    const text = note({ states: { s1: 'doing' }, changes });
    expect(text).toContain('- Out of the plan, but the game may still have it: stage "A storm", which was dropped; the change to stage "Pick one tree" ("Put up a lantern"). Take out what is there with this turn\'s work.');
    // "Do none of it" would leave it there.
    expect(text).not.toContain('Taken back or undone');
    expect(note({ states: { s1: 'doing' }, changes }, { readOnly: 'tool' })).toMatch(/may still have it: .*\("Put up a lantern"\)\.\n/u);
    expect(note({ states: { s1: 'doing' }, changes }, { anotherChatBuilds: true })).not.toContain('still have it');
  });

  it('asks for agreed changes to stages begun before and to the text around them, and not for those of a stage still to come', () => {
    const changes = [
      planChange({ kind: 'edit', state: 'applied', stageId: 's1', title: 'Pick one tree' }),
      planChange({ kind: 'edit', state: 'applied', stageId: 's3', title: 'Finish the game' }),
    ];
    const text = note({ states: { s1: 'done', s2: 'doing' }, changes });
    expect(text).toContain('Agreed earlier and not built yet: the change to stage "Pick one tree". Build this with this turn\'s work.');
    const robot = planChange({ kind: 'about', state: 'applied', work: 'build' }, 'The keeper is a robot');
    expect(note({ states: { s1: 'done', s2: 'done', s3: 'done' }, changes: [robot] })).toContain('Agreed earlier and not built yet: the change to the text before the stages ("The keeper is a robot"). Build this');
    // A stage the user left unfinished counts as begun.
    expect(note({ states: { s1: 'doing', s2: 'ready' }, changes })).toContain('Agreed earlier and not built yet: the change to stage "Pick one tree".');
    expect(text).not.toContain('"Finish the game"');
    expect(note({ states: { s1: 'done', s2: 'doing' }, changes }, { anotherChatBuilds: true })).not.toContain('not built yet');
    expect(note({ states: { s1: 'done', s2: 'doing' }, changes }, { readOnly: 'tool' })).toContain('not built yet: the change to stage "Pick one tree".\n');
  });
});

describe('the rules for keeping the plan true', () => {
  const rules = renderGamePlanFileRules().join('\n');

  it('makes the file and the note win over the copy and the chat', () => {
    expect(rules).toContain(`The plan is the file \`${GAME_PLAN_FILE}\` in the project folder.`);
    expect(rules).toMatch(/That note and the file win over this copy and over anything said earlier in chat/u);
  });

  it('keeps every decision with the user', () => {
    expect(rules).toMatch(/When the user asks for something that makes the plan wrong, edit .* first, then build it/u);
    expect(rules).toMatch(/An idea of your own is never a change\. Ask first/u);
    expect(rules).toMatch(/A new stage, a dropped stage, or more pictures than the plan says .* waits for the user's yes in the app/u);
    expect(rules).toMatch(/do not write that a stage is finished or approved/u);
    expect(rules).toMatch(/A small fix to a stage that is already finished: make it.*Anything bigger becomes a new stage/u);
    // The note never says that something is approved: the waiting line just goes.
    expect(rules).toContain('while the note lists it as waiting, build only what was approved');
    expect(rules).not.toMatch(/until the note says/u);
    expect(rules).toMatch(/more pictures than the plan says \(its `Pictures:` or `图片：` line, kept as one plain number\)/u);
  });

  it('gives a planning turn the same limits, without the work', () => {
    const plan = renderGamePlanEditRules(false).join('\n');
    expect(plan).toMatch(/An idea of your own is never a change\. Ask first/u);
    expect(plan).toMatch(/Keep each stage's heading with its `<!-- s2 -->` mark/u);
    expect(plan).toMatch(/A small fix to a stage that is already finished: correct its text in the plan, and the next turn that builds makes it\. Anything bigger becomes a new stage/u);
    expect(plan).toMatch(/at most 12 stages\. A new stage, a dropped stage, or more pictures .* waits for the user's yes in the app/u);
    // A user who answers a question about the same thing thinks that was the yes.
    expect(plan).toMatch(/A yes in chat is not enough, so do not ask there too/u);
    expect(plan).not.toMatch(/build only|then build it|`Built:`|completion line/u);
    // Everything else is word for word what a building turn is told.
    expect(renderGamePlanEditRules(true).filter(line => renderGamePlanEditRules(false).includes(line))).toHaveLength(2);
    for (const line of renderGamePlanEditRules(true)) expect(renderGamePlanFileRules()).toContain(line);
  });

  it('asks how each stage came out before it is called complete, in either language', () => {
    expect(rules).toMatch(/before the completion line in your reply: a line starting `Built:` \(`做出来：` in a Chinese plan\)/u);
    expect(rules).toMatch(/`Still missing: World map = [^`]+`[^\n]+does not count a stage as built without them and the `Built:` line/u);
    // Its lines called another floor, another hero and another item on the card missing.
    expect(rules).toMatch(/`Still missing: World map = [^\n]+nor that another hero, item or moment shows/u);
    // The marks it names are the ones the file reader knows.
    expect(rules).toContain('`<!-- s2 -->`');
  });
});
