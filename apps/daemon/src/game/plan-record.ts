/**
 * The daemon's record of an approved plan, and every way it moves on. Pure: a function takes
 * the record and returns the next one. `plan-keeper.ts` reads and writes the file and the
 * database around it. The rules for users are in docs/game-planning.md.
 */
import {
  ART_REQUEST_TAG, compareGamePlans, finishedGameStage, firstGameStageLabel, GAME_STAGE_MAX, gamePlanChangeNeedsApproval, gamePlanDocument, gamePlanInForce, gameStageIsNoted, gameStagePictures, gameStageScreenLacks, gameStageText,
  gameStageTitleKey, kickoffStage, moreGamePictures, parseGameStageLabel, sameGamePlanText, withoutHostMarkers,
  type GamePlanChange, type GamePlanChangeRequest, type GamePlanChangeView, type GamePlanDifference, type GamePlanDocument, type GamePlanFileProblem,
  type GameOpening, type GamePlanFileState, type GamePlanStage, type GamePlanView, type GameScreenView, type GameStageLabel, type GameStageMissing, type GameStageView,
} from '@openpixo/contracts';

export interface GameStageMark {
  state: 'doing' | 'ready' | 'done';
  /** The run that made the mark; null when the user did, or when it was read from old chats. */
  runId: string | null;
  missing?: GameStageMissing[];
  /**
   * A turn that was stopped changed the game since, so every check has to run again. Without
   * `missing` the stage was ready, and that turn may have been building the next one already.
   */
  unproven?: true;
  /** A yes to more for a built stage opened it again: the change, and the mark to go back to when the user takes that back. */
  reopened?: { changeId: string; from: GameStageMark };
  /** The user opened it again, by hand or with such a yes: it comes before the stage they are trying. */
  again?: true;
}

/** A run that has the plan and has not been settled yet. */
export interface OpenPlanRun {
  runId: string;
  conversationId: string | null;
  assistantMessageId: string | null;
  /** A turn that may finish a stage: it builds, and no other turn was building when it began. */
  holds: boolean;
  /** The file was edited outside a turn, so nothing in it but `Built:` notes is this run's. */
  editedOutside: boolean;
  /** A Plan mode turn: only `GamePlanKeeper.edit` changes the file for it. */
  readOnly?: true;
  /** It works by the lean rules (`lean-prompt.ts`), where no picture has to be matched before a stage is done. */
  lean?: true;
  /** The hash of the file as `GamePlanKeeper.edit` last left it for this run. */
  planEdit?: string;
  /** `toldChanges` when it began. */
  told: string[];
}

/** A stage as it left the plan, so taking the drop back brings all of it back. Its mark and note go once a turn has changed the game: the stage may be out of it. */
export interface DroppedPlanStage {
  stage: GamePlanStage;
  mark?: GameStageMark;
  /** The stages that came before it. */
  after: string[];
  /** The open changes that ended with it, as they stood. */
  changes: Array<Pick<GamePlanChange, 'id' | 'state'>>;
}

export interface GamePlanRecord {
  /** The plan as the file says it, waiting changes included. */
  document: GamePlanDocument;
  marks: Record<string, GameStageMark>;
  /** Oldest first. */
  changes: GamePlanChange[];
  /** The next ids. They only grow, so an id never names two things. */
  nextStage: number;
  nextChange: number;
  /** The last file the app wrote, or took in, and where. */
  file: { hash: string; folder: string } | null;
  /** That file could not be replaced since: what it says is older than this record. */
  fileBehind?: true;
  runs: OpenPlanRun[];
  interrupted?: boolean;
  fromChats?: boolean;
  /** An agent's edit that cannot be read, waiting for it to be repaired, and the message it came from. */
  unreadable?: { problem: GamePlanFileProblem | null; hash: string; request?: GamePlanChangeRequest | null };
  /** What the user had asked for in such an edit when they undid it, and the run that is told. */
  undoneEdit?: { text: string; runId?: string };
  /** By stage id. */
  dropped?: Record<string, DroppedPlanStage>;
  /** Ids of the changes a turn that changed the game made or was told about. Other agreed ones are still to be built. */
  worked?: string[];
  /** Ids of the changes a turn that was stopped had to build: the game may have some of them. */
  half?: string[];
  /** Ids of the changes that left the plan after a turn had worked on them: the game may still have them. */
  leftOver?: string[];
  /**
   * What the plan said a screen still lacks, by its picture, when a turn changed the game without putting the two
   * beside each other again. For as long as the plan says the same, nobody knows whether it is still so.
   */
  oldLacks?: Record<string, string>;
  /** Ids of the changes the user took back. Undoing another turn does not bring them back. */
  takenBack?: string[];
  /** By stage id: whether a fresh agent has looked at the stage since it was built. Nothing for a stage built before the app did that. */
  looks?: Record<string, 'due' | 'done'>;
}

export function newPlanRecord(approvedPlan: string | null | undefined): GamePlanRecord | null {
  const document = gamePlanDocument(approvedPlan);
  return document && { document, marks: {}, changes: [], nextStage: document.stages.length + 1, nextChange: 1, file: null, runs: [] };
}

/**
 * How far a game approved before the app kept progress has come, from the stage labels of its
 * replies, oldest first. A later stage means the user went on from the earlier ones. A reply with
 * the label alone does not open a finished stage again: nobody can say what that turn changed.
 */
export function marksFromReplies(document: GamePlanDocument, replies: readonly string[]): Record<string, GameStageMark> {
  const marks: Record<string, GameStageMark> = {};
  for (const reply of replies) {
    const finished = finishedGameStage(reply);
    const label = finished ?? parseGameStageLabel(reply);
    // Fewer stages than the plan has are the steps of a side job. More are from after one was added in chat.
    if (!label || label.total < document.stages.length) continue;
    document.stages.forEach((stage, i) => {
      if (i + 1 < label.stage) marks[stage.id] = { state: 'done', runId: null };
      else if (i + 1 === label.stage && marks[stage.id]?.state !== 'done' && (finished || !marks[stage.id])) marks[stage.id] = { state: finished ? 'ready' : 'doing', runId: null };
    });
  }
  return marks;
}

const waitingFor = (changes: readonly GamePlanChange[], stageId: string | null, kinds: ReadonlyArray<GamePlanChange['kind']> = ['add', 'drop', 'edit']) =>
  changes.find(change => change.state === 'waiting' && change.stageId === stageId && kinds.includes(change.kind));

function lastIndex<T>(items: readonly T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) if (test(items[i]!)) return i;
  return -1;
}

/** The stages the user said yes to, in order. Their place here is the number everyone calls them by. */
export function approvedStages(record: Pick<GamePlanRecord, 'document' | 'changes'>): GamePlanStage[] {
  return gamePlanInForce(record.document, record.changes).stages;
}

export function currentStageId(record: GamePlanRecord): string | null {
  const stages = approvedStages(record);
  const begun = stages.filter(stage => { const state = record.marks[stage.id]?.state; return state === 'doing' || state === 'ready'; });
  return (begun.find(stage => record.marks[stage.id]!.again) ?? begun.at(-1) ?? stages.find(stage => !record.marks[stage.id]))?.id ?? null;
}

function inserted(stages: readonly GamePlanStage[], stage: GamePlanStage, place: string | null | undefined, after?: readonly string[]): GamePlanStage[] {
  let index = stages.findIndex(item => item.id === place) + 1;
  // No place means the start. One that is gone means behind the last of the stages that came before, or the end when those are not known.
  if (place && !index) index = after ? lastIndex(stages, item => after.includes(item.id)) + 1 : stages.length;
  return [...stages.slice(0, index), stage, ...stages.slice(index)];
}

/** The approved stages up to the last one begun stay first and in order: a number the user has heard does not move to another stage. */
function keepNumbers(record: GamePlanRecord, document: GamePlanDocument): GamePlanDocument {
  const approved = approvedStages(record);
  const heard = approved.slice(0, lastIndex(approved, stage => Boolean(record.marks[stage.id])) + 1).map(stage => stage.id);
  return { ...document, stages: [
    ...heard.flatMap(id => document.stages.filter(stage => stage.id === id)), ...document.stages.filter(stage => !heard.includes(stage.id)),
  ] };
}

/** The stages in front of one, for `inserted`. */
const stagesBefore = ({ stages }: GamePlanDocument, id: string | null) => stages.slice(0, stages.findIndex(stage => stage.id === id)).map(stage => stage.id);

/** What the file says that the record does not, once a stage that waits to be dropped is put back. `from` is the plan it was compared with. */
export function planEdit(record: GamePlanRecord, read: GamePlanDocument): { from: GamePlanDocument; document: GamePlanDocument; differences: GamePlanDifference[] } {
  // A stage begun while a new one waited in front of it: moving that one behind it is no change of the file's.
  const from = keepNumbers(record, record.document);
  let document = read;
  from.stages.forEach((stage, i) => {
    if (waitingFor(record.changes, stage.id, ['drop']) && !document.stages.some(item => item.id === stage.id)) {
      document = { ...document, stages: inserted(document.stages, stage, from.stages[i - 1]?.id ?? null, stagesBefore(from, stage.id)) };
    }
  });
  document = keepNumbers(record, document);
  return { from, document, differences: compareGamePlans(from, document) };
}

/** Whether the stage says how it came out, going by the screens the user said yes to. */
function isNoted(record: GamePlanRecord, stage: GamePlanStage): boolean {
  return gameStageIsNoted({ body: approvedStages(record).find(item => item.id === stage.id)?.body ?? stage.body, ...(stage.built ? { built: stage.built } : {}) });
}

/** The plan with how its stages came out. A note the file leaves out stays, and one that was missing is not missing any more. */
export function withNotes(record: GamePlanRecord, notes: ReadonlyMap<string, string | undefined>): GamePlanRecord {
  const marks = { ...record.marks };
  const stages = record.document.stages.map(stage => {
    const built = notes.get(stage.id) ?? stage.built, mark = marks[stage.id];
    if (built && mark?.missing && isNoted(record, { ...stage, built })) marks[stage.id] = { ...mark, missing: mark.missing.filter(item => item !== 'built-note') };
    return built ? { ...stage, built } : stage;
  });
  return { ...record, marks, document: { ...record.document, stages } };
}

const notesOf = (document: GamePlanDocument) => new Map(document.stages.map(stage => [stage.id, stage.built]));

/** A change that took more than one message shows them all. */
function bothRequests(first: GamePlanChangeRequest | null | undefined, second: GamePlanChangeRequest | null): GamePlanChangeRequest | null {
  if (!first || !second || first.text === second.text || (first.messageId !== null && first.messageId === second.messageId)) return first ?? second;
  return { ...first, text: `${first.text}\n${second.text}` };
}

interface EditSource {
  at: number;
  runId: string | null;
  request: GamePlanChangeRequest | null;
  /** The user accepted this edit, so nothing it adds, drops or raises waits. */
  accepted?: boolean;
}

/** Makes an edit of the file part of the record. What needs a yes stays marked as waiting. */
export function applyPlanEdit(record: GamePlanRecord, read: GamePlanDocument, source: EditSource): GamePlanRecord {
  const edit = planEdit(record, read);
  const next: GamePlanRecord = { ...record, document: edit.document, changes: record.changes.map(change => ({ ...change })), marks: { ...record.marks },
    nextStage: Math.max(record.nextStage, ...edit.document.stages.map(stage => Number(stage.id.slice(1)) + 1)) };
  const list = (difference: GamePlanDifference) => {
    const waits = !source.accepted && gamePlanChangeNeedsApproval(difference);
    next.changes.push({ ...difference, id: `c${next.nextChange}`, state: waits ? 'waiting' : 'applied', at: source.at, runId: source.runId, request: source.request });
    next.nextChange += 1;
  };
  for (const difference of edit.differences) {
    if (difference.kind === 'drop') {
      const added = waitingFor(next.changes, difference.stageId, ['add']);
      if (added) { added.state = 'taken-back'; continue; }
      list(difference);
      const stage = record.document.stages.find(item => item.id === difference.stageId)!;
      next.document = { ...next.document, stages: inserted(next.document.stages, stage, difference.place, stagesBefore(edit.from, stage.id)) };
      continue;
    }
    const waiting = difference.kind === 'edit' ? waitingFor(next.changes, difference.stageId, ['add', 'edit']) : undefined;
    if (waiting) {
      // More of the same change: it still asks for one yes, or for none once it is small enough.
      waiting.after = difference.after;
      waiting.title = difference.title;
      waiting.request = bothRequests(waiting.request, source.request);
      if (waiting.kind === 'edit') {
        const pictures = moreGamePictures(waiting.before?.text ?? '', waiting.after?.text ?? '');
        delete waiting.pictures;
        if (pictures) waiting.pictures = pictures;
        if (sameGamePlanText(waiting.before, waiting.after)) waiting.state = 'taken-back';
        else if (!waiting.pictures) waiting.state = 'applied';
      }
      // The user was shown this edit, not what already waited: only a number it raises itself has their yes.
      if (source.accepted && waiting.kind === 'edit' && waiting.state === 'waiting' && difference.pictures) waiting.state = 'applied';
      continue;
    }
    list(difference);
  }
  // Every dropped stage is still in its place here. It leaves with the user's yes, which accepting the file is.
  const dropped = source.accepted ? next.changes.slice(record.changes.length).filter(change => change.kind === 'drop') : [];
  const notes = notesOf(record.document);
  for (const [id, built] of notesOf(read)) if (built) notes.set(id, built);
  return withNotes(dropped.reduce(withoutStage, next), notes);
}

const withIds = (ids: readonly string[] | undefined, more: readonly string[]) => [...new Set([...(ids ?? []), ...more])];

/** Whether there is something of the game it can change already: a stage still to come is simply built from the plan. */
const isBegun = (record: GamePlanRecord, change: GamePlanChange) =>
  change.kind === 'about' || change.kind === 'rest' ? Object.keys(record.marks).length > 0 : change.kind === 'edit' && Boolean(record.marks[change.stageId!]);

/** What a turn that begins now is told is in the plan and not in the game. */
export const toldChanges = (record: GamePlanRecord) => record.changes.filter(change => change.state === 'applied' && change.kind !== 'drop' && change.kind !== 'order').map(change => change.id);

/** What the next turn that builds still has to do about a change. See `GamePlanChangeView`. */
export function changeWork(record: GamePlanRecord, change: GamePlanChange): GamePlanChangeView['work'] {
  if (record.leftOver?.includes(change.id)) return 'remove';
  return change.state === 'applied' && isBegun(record, change) && !record.worked?.includes(change.id) ? 'build' : undefined;
}

/**
 * A change to a stage is in the game once that stage is built, or once a finished one was worked on
 * again. One to the text around the stages can belong to any of them, so it waits for the last.
 * `covers`: what that work can have built.
 */
function changesBuilt(record: GamePlanRecord, covers: (change: GamePlanChange) => boolean): GamePlanRecord {
  const built = (id: string) => ['ready', 'done'].includes(record.marks[id]?.state ?? '');
  const whole = approvedStages(record).every(stage => built(stage.id));
  const inGame = (change: GamePlanChange) => change.kind === 'about' || change.kind === 'rest' ? whole : (change.kind === 'add' || change.kind === 'edit') && built(change.stageId!);
  const covered = record.changes.filter(change => change.state === 'applied' && covers(change));
  const worked = covered.filter(change => !inGame(change) && isBegun(record, change)).map(change => change.id);
  return { ...record, changes: record.changes.map(change => covered.includes(change) && inGame(change) ? { ...change, state: 'built' } : change),
    ...(record.half ? { half: record.half.filter(id => !covered.some(change => change.id === id)) } : {}),
    ...(worked.length ? { worked: withIds(record.worked, worked) } : {}) };
}

export interface PlanRunEnd {
  runId: string;
  succeeded: boolean;
  at: number;
  /** The file as the run left it. */
  file: { document: GamePlanDocument; problem: null } | { document: null; problem: GamePlanFileProblem | 'missing' | null; hash?: string };
  reply: string;
  request: GamePlanChangeRequest | null;
  /** The run wrote something in the project besides the plan. */
  wrote: boolean;
  /** Some of that can be part of the running game: more than notes and style samples. */
  changedGame: boolean;
  /** What the app's own checks of this run did not find. */
  unchecked: Array<'playtest' | 'comparison'>;
  /** The pictures this run put a screen beside. */
  compared: readonly string[];
}

/** What the plan says each screen still lacks, by its picture. */
const lacksByPicture = (document: GamePlanDocument) =>
  new Map(document.stages.flatMap(stage => gameStageScreenLacks(stage)).flatMap(({ target, lacks }) => lacks ? [[target, lacks] as const] : []));

/** A line that a run left word for word while it changed the game says how the screen was, not how it is. */
function withOldLacks(before: GamePlanDocument, record: GamePlanRecord, end: PlanRunEnd): GamePlanRecord {
  if (!end.changedGame && !end.compared.length) return record;
  const said = lacksByPicture(before), { oldLacks = {}, ...rest } = record;
  const old = Object.fromEntries([...lacksByPicture(record.document)].filter(([target, lacks]) =>
    !end.compared.includes(target) && (oldLacks[target] === lacks || (end.changedGame && said.get(target) === lacks))));
  return Object.keys(old).length ? { ...rest, oldLacks: old } : rest;
}

/**
 * The stage a reply names in its label. The title goes first, because the run's own edit may have
 * moved the numbers: it counts them as they stood when the run began (`before`), or as it left them.
 */
function labelledStage(before: readonly GamePlanStage[], record: GamePlanRecord, end: PlanRunEnd, label: GameStageLabel): string | undefined {
  const line = withoutHostMarkers(end.reply).split(/\r?\n/u).find(item => parseGameStageLabel(item)) ?? '';
  const title = gameStageTitleKey(line.slice(line.search(/[:：]/u) + 1));
  const now = approvedStages(record);
  const titled = title ? [...now, ...record.document.stages, ...before].filter(stage => gameStageTitleKey(stage.title) === title).map(stage => stage.id) : [];
  const named = titled.filter(id => now.some(stage => stage.id === id));
  // The title of a stage that waits for a yes. The number beside it is another stage's.
  if (titled.length && !named.length) return undefined;
  const totals = [before.length, now.length, record.document.stages.length];
  // A turn that also dropped a stage may count the ones it left in the file.
  const inFile = end.file.document?.stages ?? [];
  const numbered = totals.includes(label.total) ? before[label.stage - 1]?.id : inFile.length === label.total ? inFile[label.stage - 1]!.id : undefined;
  if (named.length) return numbered && named.includes(numbered) ? numbered : named[0];
  return now.find(stage => stage.id === numbered)?.id;
}

/**
 * The stage a turn worked on, or undefined when it worked on none or does not say which. An answer
 * can name a stage as well, so an unfinished reply counts only when the turn made something or asks for pictures.
 */
function workedStage(before: readonly GamePlanStage[], record: GamePlanRecord, end: PlanRunEnd, finished: GameStageLabel | null): string | undefined {
  if (!finished && !end.wrote && !end.reply.includes(`<${ART_REQUEST_TAG}`)) return undefined;
  const opening = finished ?? parseGameStageLabel(end.reply);
  if (opening) return labelledStage(before, record, end, opening);
  // Below notes on the work the label can also be part of what the reply tells, so it counts only for the stage they are on or the next.
  const tried = currentStageId(record), next = approvedStages(record).find(stage => stage.id !== tried && !record.marks[stage.id])?.id;
  const label = firstGameStageLabel(end.reply), named = label ? labelledStage(before, record, end, label) : undefined;
  if (named && (named === tried || named === next)) return named;
  // Without one, a new conversation still opens with the stage it is for.
  const asked = end.wrote ? kickoffStage(end.request?.text, before.length) : null, id = asked ? before[asked - 1]!.id : undefined;
  return id && !record.marks[id] ? id : undefined;
}

/** Nothing is missing any more of a stage called complete. */
const isComplete = (mark: GameStageMark) => mark.missing?.length === 0 && !mark.unproven;

/**
 * A turn that played the game without errors proves it for a stage called complete earlier, also when its reply does not
 * say so again. After a turn that was stopped it has to have worked on the game: in an engine the app cannot play,
 * nothing is unchecked after an answer either.
 */
function checkedAgain(mark: GameStageMark, end: PlanRunEnd): GameStageMark {
  if (!mark.missing?.some(item => item !== 'built-note') && !(mark.unproven && end.changedGame)) return mark;
  if (mark.unproven && end.unchecked.length) return mark;
  const { unproven: _unproven, ...checked } = mark;
  return { ...checked, missing: (mark.missing ?? []).filter(item => item === 'built-note' || end.unchecked.includes(item)) };
}

/** The user can go on from it: they were trying it, or did when a turn that was stopped changed the game. */
const wasTried = (mark: GameStageMark | undefined) => mark?.state === 'ready' || Boolean(mark?.unproven && !mark.missing?.length);

/** The stages that were complete but for the note, once the user has written it. */
export function readyWithNote(record: GamePlanRecord): GamePlanRecord {
  return { ...record, marks: Object.fromEntries(Object.entries(record.marks).map(([id, mark]) => [id, isComplete(mark) ? { state: 'ready', runId: mark.runId } : mark])) };
}

/** A stage that was ready, after a run that changed the game and did not play it. Null when it did. */
const unplayed = (end: PlanRunEnd): GameStageMark | null =>
  end.succeeded && !end.unchecked.length ? null : { state: 'doing', runId: end.runId, ...(end.succeeded ? { missing: end.unchecked } : {}) };

/** This run changed the game, so what earlier turns checked holds only as far as this one checked it too. */
function withoutProof(marks: GamePlanRecord['marks'], end: PlanRunEnd): GamePlanRecord['marks'] {
  return Object.fromEntries(Object.entries(marks).map(([id, mark]) => {
    const from = mark.reopened?.from.state === 'ready' ? unplayed(end) : null;
    if (from) return [id, { ...mark, reopened: { ...mark.reopened!, from } }];
    if (mark.state !== 'doing' || !mark.missing) return [id, mark];
    return [id, end.succeeded ? { ...mark, missing: [...new Set([...mark.missing, ...end.unchecked])] } : { ...mark, unproven: true as const }];
  }));
}

/** The end of a run: its edit of the plan, then the stage it built. */
export function settlePlanRun(record: GamePlanRecord, end: PlanRunEnd): GamePlanRecord {
  const open = record.runs.find(run => run.runId === end.runId);
  return open ? withOldLacks(record.document, settleOpenRun(record, open, end), end) : record;
}

function settleOpenRun(record: GamePlanRecord, open: OpenPlanRun, end: PlanRunEnd): GamePlanRecord {
  let next: GamePlanRecord = { ...record, runs: record.runs.filter(run => run !== open) };
  if (open.editedOutside) {
    // Its other edits are not this run's.
    if (end.file.document) next = withNotes(next, notesOf(end.file.document));
  } else {
    // What a repaired file says was mostly asked for in the turn that broke it.
    const request = bothRequests(record.unreadable?.request, end.request);
    if (end.file.document) next = applyPlanEdit(next, end.file.document, { at: end.at, runId: end.runId, request });
    if (end.file.document || end.file.problem === 'missing') delete next.unreadable;
    // One that this run left as it was is not what its message asked for.
    else if (end.file.hash !== record.unreadable?.hash) next.unreadable = { problem: end.file.problem, hash: end.file.hash ?? '', request };
  }
  if (next.undoneEdit?.runId === end.runId) {
    // A turn that was stopped may not have come to it.
    if (end.succeeded) delete next.undoneEdit;
    else next.undoneEdit = { text: next.undoneEdit.text };
  }
  if (end.changedGame && next.dropped) {
    next.dropped = Object.fromEntries(Object.entries(next.dropped).map(([id, { mark: _mark, stage: { built: _built, ...stage }, ...left }]) => [id, { ...left, stage }]));
  }
  if (end.wrote && !end.succeeded) {
    next.interrupted = true;
    next.half = withIds(next.half, next.changes.filter(change => change.state === 'applied' && (change.runId === end.runId || (open.holds && open.told.includes(change.id)))).map(change => change.id));
  }
  const tried = currentStageId(next);
  if (!open.holds) {
    if (!end.changedGame) return next;
    const marks = withoutProof(next.marks, end), mark = unplayed(end);
    // While another turn builds, the user may be going on from the stage they tried.
    if (tried && mark && marks[tried]?.state === 'ready' && !next.runs.some(run => run.holds)) marks[tried] = mark;
    next = { ...next, marks };
    return end.succeeded ? changesBuilt(next, change => change.runId === end.runId) : next;
  }

  if (end.changedGame && end.succeeded) delete next.leftOver;

  const finished = end.succeeded ? finishedGameStage(end.reply) : null;
  const stageId = workedStage(approvedStages(record), next, end, finished);
  const marks = end.changedGame ? withoutProof(next.marks, end) : { ...next.marks };
  let completed: string | null = null;
  // The turn that wrote the missing note or passed the missing check does not have to call the stage complete again.
  for (const [id, was] of end.succeeded ? Object.entries(marks) : []) {
    const mark = checkedAgain(was, end);
    marks[id] = isComplete(mark) ? { state: 'ready', runId: end.runId } : mark;
    if (isComplete(mark)) completed = id;
  }
  if (stageId) {
    // Building a later stage, or any for the first time, is how the user goes on from the one they were trying.
    for (const other of marks[stageId] ? stagesBefore(next.document, stageId) : Object.keys(marks)) {
      if (wasTried(marks[other])) marks[other] = { state: 'done', runId: end.runId };
    }
    // They can also leave one they had opened again as it is.
    if (end.wrote) for (const [id, { again, ...mark }] of Object.entries(marks)) if (again && id !== stageId) marks[id] = mark;
    const mark = marks[stageId], again = mark?.again ? { again: true as const } : {};
    if (finished && mark?.state !== 'done') {
      // A check that passed in an earlier turn still holds when this one left the game as it was.
      const stillMissing = end.changedGame || mark?.unproven ? undefined : mark?.state === 'ready' ? [] : mark?.missing;
      const missing: GameStageMissing[] = [...(isNoted(next, next.document.stages.find(item => item.id === stageId)!) ? [] : ['built-note' as const]),
        ...end.unchecked.filter(item => !stillMissing || stillMissing.includes(item))];
      marks[stageId] = missing.length ? { state: 'doing', runId: end.runId, missing, ...again } : { state: 'ready', runId: end.runId };
      if (!missing.length) completed = stageId;
    } else if (!mark || (mark.state !== 'done' && end.changedGame)) {
      marks[stageId] = { state: 'doing', runId: end.runId, ...again };
    }
  }
  // The game they are trying is not the one that was played any more.
  const changed = end.changedGame ? unplayed(end) : null;
  if (changed && tried && tried !== stageId && marks[tried]?.state === 'ready') marks[tried] = end.succeeded ? changed : { ...changed, unproven: true };
  next = { ...next, marks };
  if (completed && record.marks[completed]?.state !== 'ready' && !next.looks?.[completed]) next.looks = { ...next.looks, [completed]: 'due' };
  next.document = keepNumbers(next, next.document);
  if (!end.succeeded) return next;
  delete next.interrupted;
  // Sent to build what was agreed for a stage that was ready, it played the stage and found nothing to change: the game has it.
  const inPlace = completed === stageId && record.marks[stageId ?? '']?.state === 'ready' && !end.unchecked.length;
  return changesBuilt(next, change => {
    const told = open.told.includes(change.id);
    // The turn that only writes the missing note completes what earlier turns built, one that was stopped included.
    if (!end.changedGame) {
      return completed !== null && (change.stageId ?? completed) === completed && (Boolean(next.worked?.includes(change.id)) || (told && (inPlace || Boolean(next.half?.includes(change.id)))));
    }
    // It was to build what was agreed for the stage they tried first. One that built another stage instead left that to do.
    return change.runId === end.runId || (told && !(stageId && change.stageId && change.stageId === tried && tried !== stageId));
  });
}

/** Only while the plan still says what the change made it say. */
export function canTakeBack(record: GamePlanRecord, change: GamePlanChange): boolean {
  if (change.state === 'waiting') return true;
  if (change.state !== 'applied') return false;
  const stage = record.document.stages.find(item => item.id === change.stageId);
  switch (change.kind) {
    case 'add': return Boolean(stage) && !record.marks[change.stageId!] && sameGamePlanText(gameStageText(stage!), change.after);
    case 'drop': return !stage && Boolean(record.dropped?.[change.stageId!]) && record.document.stages.length < GAME_STAGE_MAX;
    case 'edit': return Boolean(stage) && sameGamePlanText(gameStageText(stage!), change.after);
    case 'about': case 'rest': return sameGamePlanText({ text: record.document[change.kind] }, change.after);
    case 'order': {
      const moved = change.after!.text.split(' '), now = record.document.stages.map(item => item.id);
      if (now.filter(id => moved.includes(id)).join() !== moved.filter(id => now.includes(id)).join()) return false;
      // A stage begun since keeps the number it was begun under.
      const back = withChange(record, change, 'before').document;
      return keepNumbers(record, back).stages.every((item, i) => item.id === back.stages[i]!.id);
    }
  }
}

/** A stage leaves the plan. Open changes to it have nothing left to change. */
function withoutStage(record: GamePlanRecord, change: GamePlanChange): GamePlanRecord {
  const id = change.stageId!, { document } = record;
  const at = document.stages.findIndex(stage => stage.id === id);
  if (at < 0) return record;
  const { [id]: mark, ...marks } = record.marks;
  const ended = record.changes.filter(item => item.stageId === id && item.id !== change.id && (item.state === 'waiting' || item.state === 'applied'));
  const left: DroppedPlanStage = { stage: document.stages[at]!, after: document.stages.slice(0, at).map(stage => stage.id),
    changes: ended.map(item => ({ id: item.id, state: item.state })), ...(mark ? { mark } : {}) };
  return { ...record, marks, document: { ...document, stages: document.stages.filter(stage => stage.id !== id) },
    changes: record.changes.map(item => ended.includes(item) ? { ...item, state: 'taken-back' } : item),
    ...(change.kind === 'drop' ? { dropped: { ...record.dropped, [id]: left }, ...(mark ? { leftOver: withIds(record.leftOver, [change.id]) } : {}) } : {}) };
}

/** A drop taken back: the stage returns with its note, its mark and the changes that ended with it. */
function withDroppedStage(record: GamePlanRecord, change: GamePlanChange): GamePlanRecord {
  const { [change.stageId!]: left, ...dropped } = record.dropped ?? {};
  if (!left) return record;
  const states = new Map(left.changes.map(item => [item.id, item.state]));
  return { ...record, dropped, ...(record.leftOver ? { leftOver: record.leftOver.filter(id => id !== change.id) } : {}), marks: left.mark ? { ...record.marks, [left.stage.id]: left.mark } : record.marks,
    changes: record.changes.map(item => ({ ...item, state: states.get(item.id) ?? item.state })),
    document: keepNumbers(record, { ...record.document, stages: inserted(record.document.stages, left.stage, change.place, left.after) }) };
}

/** The app's copy takes the place of an edit that cannot be read. What was asked for in it is in no list, so the next turn is told. */
export function withoutUnreadable(record: GamePlanRecord): GamePlanRecord {
  const { unreadable, ...next } = record;
  return unreadable?.request ? { ...next, undoneEdit: { text: unreadable.request.text } } : next;
}

/** Puts one side of a change into the plan: `after` makes it, `before` takes it back. */
function withChange(record: GamePlanRecord, change: GamePlanChange, side: 'before' | 'after'): GamePlanRecord {
  const text = change[side], id = change.stageId;
  const { document } = record;
  if (change.kind === 'about' || change.kind === 'rest') return { ...record, document: { ...document, [change.kind]: text?.text ?? '' } };
  if (change.kind === 'order') {
    const ids = (text?.text ?? '').split(' '), ordered = ids.flatMap(item => document.stages.filter(stage => stage.id === item));
    // A stage the change does not name keeps its place.
    return { ...record, document: { ...document, stages: document.stages.map(stage => ids.includes(stage.id) ? ordered.shift()! : stage) } };
  }
  if (change.kind === 'drop') return side === 'after' ? withoutStage(record, change) : withDroppedStage(record, change);
  if (!text) return withoutStage(record, change);
  if (change.kind === 'edit') {
    return { ...record, document: { ...document, stages: document.stages.map(stage => stage.id === id ? { ...stage, title: text.title ?? stage.title, body: text.text } : stage) } };
  }
  return { ...record, document: { ...document, stages: inserted(document.stages, { id: id!, title: text.title ?? '', body: text.text }, change.place) } };
}

const withState = (record: GamePlanRecord, id: string, state: GamePlanChange['state']): GamePlanRecord =>
  ({ ...record, changes: record.changes.map(change => change.id === id ? { ...change, state } : change) });

/** The user's yes to a waiting change. Null when it does not wait any more. */
export function approvePlanChange(record: GamePlanRecord, changeId: string): GamePlanRecord | null {
  const change = record.changes.find(item => item.id === changeId);
  if (change?.state !== 'waiting') return null;
  const next = withState(record, changeId, 'applied');
  if (change.kind === 'drop') return withChange(next, change, 'after');
  if (change.kind === 'add') return { ...next, document: keepNumbers(record, next.document) };
  // More for a stage that was already built: it is being built again.
  const mark = next.marks[change.stageId!];
  if (mark) return { ...next, marks: { ...next.marks, [change.stageId!]: { state: 'doing', runId: null, reopened: { changeId, from: mark }, again: true } } };
  return next;
}

/** The user takes a change back. Null when it is built, or the plan moved on since. */
export function takeBackPlanChange(record: GamePlanRecord, changeId: string): GamePlanRecord | null {
  const change = record.changes.find(item => item.id === changeId);
  if (!change || !canTakeBack(record, change)) return null;
  const next: GamePlanRecord = { ...withState(record, changeId, 'taken-back'), takenBack: [...new Set([...(record.takenBack ?? []), changeId])] };
  const mark = record.marks[change.stageId ?? ''];
  if (mark?.reopened?.changeId === changeId) next.marks = { ...next.marks, [change.stageId!]: mark.reopened.from };
  // A turn that was stopped may have built some of it too.
  if (isBegun(record, change) && change.state === 'applied' && (record.worked?.includes(changeId) || record.half?.includes(changeId))) next.leftOver = withIds(next.leftOver, [changeId]);
  // The plan still holds a stage that only waits to be dropped.
  return change.kind === 'drop' && change.state === 'waiting' ? next : withChange(next, change, 'before');
}

/**
 * The user finishes a stage, or opens a finished one again. Null when there is no such approved
 * stage. The same `record` when the stage cannot be finished yet: its agent called it complete and
 * has not written down how it came out.
 */
export function markPlanStage(record: GamePlanRecord, stageId: string, finished: boolean): GamePlanRecord | null {
  if (!approvedStages(record).some(stage => stage.id === stageId)) return null;
  if (finished && record.marks[stageId]?.missing?.includes('built-note')) return record;
  const next: GamePlanRecord = { ...record, marks: { ...record.marks, [stageId]: { state: finished ? 'done' : 'doing', runId: null, ...(finished ? {} : { again: true as const }) } } };
  delete next.fromChats;
  // What no turn has worked on yet is still to do.
  return finished ? changesBuilt(next, change => (change.stageId ?? stageId) === stageId && Boolean(record.worked?.includes(change.id))) : next;
}

/** Whether the plan still says what the change was made to. */
function stillFits({ document }: GamePlanRecord, change: GamePlanChange): boolean {
  if (change.kind === 'about' || change.kind === 'rest') return sameGamePlanText({ text: document[change.kind] }, change.before);
  if (change.kind === 'order') {
    const moved = (change.before?.text ?? '').split(' ');
    return document.stages.map(stage => stage.id).filter(id => moved.includes(id)).join(' ') === change.before?.text;
  }
  const stage = document.stages.find(item => item.id === change.stageId);
  return change.kind === 'add' ? !stage : Boolean(stage) && sameGamePlanText(gameStageText(stage!), change.before);
}

/** For `restorePlanRecord`: a change since then, made again. Null when it was already, or does not fit. */
function decidedAgain(record: GamePlanRecord, change: GamePlanChange, how: 'kept' | 'own' | 'yes'): GamePlanRecord | null {
  let next: GamePlanRecord | null = null;
  if (how === 'yes') next = approvePlanChange(record, change.id);
  else if (record.changes.find(item => item.id === change.id)?.state === 'undone') {
    const fits = how === 'own' ? stillFits(record, change) : change.stageId === null || change.kind === 'add' || record.document.stages.some(stage => stage.id === change.stageId);
    const made = withState(record, change.id, how === 'own' ? 'applied' : change.state);
    if (fits) next = change.kind === 'drop' && change.state === 'waiting' ? made : withChange(made, change, 'after');
  }
  return next && isPossible(next) ? next : null;
}

/**
 * The plan after the game went back to `earlier`. What was asked for since then stays in the
 * list as not done, except what the runs in `keep` changed: the game kept their files. What the
 * user decided in the app since then stays decided where it still fits.
 */
export function restorePlanRecord(current: GamePlanRecord, earlier: GamePlanRecord, keep: ReadonlySet<string> = new Set()): GamePlanRecord {
  const { file, fileBehind, runs, takenBack, undoneEdit } = withoutUnreadable(current);
  let next: GamePlanRecord = { ...earlier, nextStage: Math.max(current.nextStage, earlier.nextStage), nextChange: Math.max(current.nextChange, earlier.nextChange),
    marks: { ...earlier.marks }, changes: earlier.changes.map(change => ({ ...change })),
    // Where the file and its turns stand is as it was. No version has it.
    file, runs, ...(fileBehind ? { fileBehind } : {}), ...(takenBack ? { takenBack } : {}), ...(undoneEdit ? { undoneEdit } : {}) };
  delete next.interrupted;
  delete next.unreadable;
  const known = new Map(earlier.changes.map(change => [change.id, change]));
  /** What the runs in `keep` changed or the user decided since: it goes back into the plan. */
  const again: Array<{ change: GamePlanChange; how: 'kept' | 'own' | 'yes' }> = [];
  for (const change of current.changes) {
    const was = known.get(change.id), agreed = change.state === 'applied' || change.state === 'built';
    if (was && sameGamePlanText(was.after, change.after)) {
      if (was.state === 'waiting' && agreed) again.push({ change, how: 'yes' });
      continue;
    }
    if (was) {
      const listed = ({ changes }: GamePlanRecord, before: GamePlanChange, after: GamePlanChange) => changes.some(item => item.state === 'undone' && item.stageId === change.stageId
        && sameGamePlanText(item.before, before.after) && sameGamePlanText(item.after, after.after));
      // Undoing the undo, where `earlier` has the words that were put on top, or undoing it once more.
      if (listed(current, change, was) || listed(earlier, was, change)) continue;
      // What was put on top of a change that waited is a wish of its own once only that is undone.
      const { place: _place, pictures: _pictures, request, ...rest } = change, more = request?.text.slice(was.request?.text.length ?? 0).trim();
      next.changes.push({ ...rest, id: `c${next.nextChange}`, kind: 'edit', before: was.after, state: 'undone', request: request && more ? { ...request, messageId: null, text: more } : null });
      next.nextChange += 1;
      continue;
    }
    // That wish is back in the plan when the undo itself is undone.
    if (change.state === 'undone' && change.kind === 'edit' && current.changes.some(item => item.stageId === change.stageId
      && sameGamePlanText(item.after, change.before) && sameGamePlanText(known.get(item.id)?.after ?? null, change.after))) continue;
    if (change.state !== 'taken-back' && change.state !== 'undone' && change.runId !== null && keep.has(change.runId)) again.push({ change, how: 'kept' });
    // An edit of their own that they accepted. No turn made it, so none takes it along.
    if (agreed && change.runId === null) again.push({ change, how: 'own' });
    next.changes.push({ ...change, state: change.state === 'taken-back' ? 'taken-back' : 'undone' });
  }
  const order = [...again.filter(item => item.how !== 'yes'), ...again.filter(item => item.how === 'yes')];
  // Twice, because a full plan has room for a new stage only once another is dropped, and a plan of one stage needs the new one first.
  for (const { change, how } of [...order, ...order]) next = decidedAgain(next, change, how) ?? next;
  for (const { change, how } of order) {
    if (how !== 'kept') continue;
    const { state } = next.changes.find(item => item.id === change.id)!;
    // The other turn's stage does not fit without what was undone, so the user is asked.
    if (state === 'undone' && change.kind === 'add') next = withState(withChange(next, change, 'after'), change.id, 'waiting');
    if (state === 'undone' && change.kind === 'drop' && next.document.stages.some(stage => stage.id === change.stageId)) next = withState(next, change.id, 'waiting');
    if (state !== 'undone' && current.worked?.includes(change.id)) next.worked = withIds(next.worked, [change.id]);
  }
  const built = new Set(current.changes.filter(change => change.state === 'built').map(change => change.id));
  for (const [id, mark] of Object.entries(current.marks)) {
    if (!mark.runId || !keep.has(mark.runId) || !next.document.stages.some(stage => stage.id === id)) continue;
    const note = current.document.stages.find(stage => stage.id === id)?.built;
    next = { ...next, marks: { ...next.marks, [id]: mark },
      document: { ...next.document, stages: next.document.stages.map(stage => stage.id === id && note ? { ...stage, built: note } : stage) },
      changes: next.changes.map(change => change.stageId === id && change.state === 'applied' && built.has(change.id) ? { ...change, state: 'built' } : change) };
  }
  // What the user took back since then stays out of the plan, unless it is in the game again.
  return (current.takenBack ?? []).reduce((plan, id) => takeBackPlanChange(plan, id) ?? plan, next);
}

/** A plan has at least one stage the user said yes to, and at most `GAME_STAGE_MAX`. */
function isPossible(record: GamePlanRecord): boolean {
  const stages = approvedStages(record).length;
  return stages > 0 && stages <= GAME_STAGE_MAX;
}

/** The stage the user is trying was just built, has pictures, and no fresh agent has looked at it. */
export function stageToLookAt(record: GamePlanRecord): string | null {
  const id = currentStageId(record), stage = record.document.stages.find(item => item.id === id);
  return id && stage && record.looks?.[id] === 'due' && record.marks[id]?.state === 'ready' && gameStageScreenLacks({ body: stage.body }).length ? id : null;
}

/** How a screen's picture stands, by the picture's path. */
export type GameScreenState = Pick<GameScreenView, 'check' | 'faults' | 'opensAt'>;

/** Everything the page, the CLI and the turn note show. */
export function planView(record: GamePlanRecord, facts: { file: GamePlanFileState; checkedByUser: boolean; screens?: ReadonlyMap<string, GameScreenState>; openings?: readonly GameOpening[] }): GamePlanView {
  const inForce = new Map(approvedStages(record).map((stage, i) => [stage.id, { stage, number: i + 1 }]));
  return {
    locale: record.document.locale,
    about: record.document.about,
    rest: record.document.rest,
    stages: record.document.stages.map((stage): GameStageView => {
      const approved = inForce.get(stage.id);
      const shown = approved?.stage ?? stage;
      const waiting = waitingFor(record.changes, stage.id);
      const mark = record.marks[stage.id];
      return { id: stage.id, number: approved?.number ?? null, title: shown.title, text: shown.body, pictures: gameStagePictures(shown),
        screens: gameStageScreenLacks({ body: shown.body, ...(stage.built ? { built: stage.built } : {}) }).map(({ lacks, ...screen }) => ({ ...screen, ...(facts.screens?.get(screen.target) ?? { check: 'none' as const, faults: 0 }),
          ...(lacks === null ? {} : { lacks }), ...(lacks && record.oldLacks?.[screen.target] === lacks ? { lacksOld: true as const } : {}) })), built: stage.built ?? null,
        state: mark?.state ?? 'todo', missing: mark?.missing ?? [], ...(mark?.unproven ? { stopped: true as const } : {}),
        ...(!facts.checkedByUser && stageToLookAt(record) === stage.id ? { look: 'due' as const } : {}),
        waiting: waiting ? { changeId: waiting.id, kind: waiting.kind as 'add' | 'drop' | 'edit' } : null };
    }),
    currentStageId: currentStageId(record),
    changes: record.changes.map(change => {
      const work = changeWork(record, change);
      return { ...change, canTakeBack: canTakeBack(record, change), ...(work ? { work } : {}) };
    }).reverse(),
    fromChats: record.fromChats === true,
    checkedByUser: facts.checkedByUser,
    file: facts.file,
    ...(facts.openings?.length ? { openings: facts.openings.map(({ opensAt, image, targets }) => ({ opensAt, ...(image ? { image } : {}), targets })) } : {}),
  };
}
