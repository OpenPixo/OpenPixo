// What the plan says in plain words, for every surface that shows it: the Plan view and the
// strip above the composer. Pure, so both say the same thing about the same plan.
import {
  approvedGameStages,
  freshLookStage,
  GAME_STAGE_MAX,
  type ApiErrorCode,
  type GamePlanChangeState,
  type GamePlanDifference,
  type GamePlanFileState,
  type GamePlanPictures,
  type GamePlanRefusal,
  type GamePlanView,
  type GameScreenView,
  type GameStageMissing,
  type GameStageState,
} from '@openpixo/contracts';
import type { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { appAsk } from '../../runtime/chat/app-ask';
import { currentGameStage, firstLacks, hasAgreedWork, type currentStageGaps } from '../../runtime/chat/next-stage';
import { planFileNeedsUser } from '../../runtime/chat/plan-question';
import { GamePlanRequestError } from '../../state/game-plan';

type T = ReturnType<typeof useT>;

/** Who asked for a change: the user's own words, or what the AI was doing when the app had written the message. */
export function planChangeWords(t: T, text: string | undefined): string | null {
  const said = text?.trim();
  if (!said) return null;
  const look = freshLookStage(said), ask = look ? null : appAsk(said, t);
  if (look) return t('gamePlan.duringWork', { work: t('gamePlan.lookAtStage', { stage: look.stage }) });
  if (ask && !ask.note) return t('gamePlan.duringWork', { work: ask.title });
  return t('gamePlan.youSaid', { text: ask?.note ?? said });
}

export const STAGE_STATE_KEYS: Record<GameStageState, keyof Dict> = {
  todo: 'gamePlan.state.todo', doing: 'gamePlan.state.doing', ready: 'gamePlan.state.ready', done: 'gamePlan.state.done',
};
export const STAGE_MISSING_KEYS: Record<GameStageMissing, keyof Dict> = {
  'built-note': 'gamePlan.missing.builtNote', playtest: 'gamePlan.missing.playtest', comparison: 'gamePlan.missing.comparison',
};
/** How a screen stood beside its picture when the AI last compared them. */
export function planScreenText(t: T, { check, faults }: GameScreenView): string {
  switch (check) {
    case 'none': return t('gamePlan.screen.none');
    case 'no-picture': return t('gamePlan.screen.noPicture');
    case 'compared': return t('gamePlan.screen.compared');
    case 'faults': return faults === 1 ? t('gamePlan.screen.fault') : t('gamePlan.screen.faults', { n: faults });
  }
}
export const CHANGE_STATE_KEYS: Record<GamePlanChangeState, keyof Dict> = {
  waiting: 'gamePlan.change.waiting', applied: 'gamePlan.change.applied', built: 'gamePlan.change.built',
  'taken-back': 'gamePlan.change.takenBack', undone: 'gamePlan.change.undone',
};

export function waitingChangeCount(view: GamePlanView): number {
  return view.changes.filter((change) => change.state === 'waiting').length;
}

/** Every stage is built and the user has said yes to the last one. Nothing new is agreed, waiting or in work. */
export function planIsFinished(view: GamePlanView, running: boolean): boolean {
  if (running || planFileNeedsUser(view, running) || waitingChangeCount(view)) return false;
  const stages = approvedGameStages(view);
  return stages.length > 0 && stages.every((stage) => stage.state === 'done') && !view.changes.some((change) => change.work);
}

/** "2 of 4 stages finished". A stage that waits for a yes is not one of them yet. */
export function planProgressText(t: T, view: GamePlanView): string {
  const stages = approvedGameStages(view);
  return t('gamePlan.progress', { done: stages.filter((stage) => stage.state === 'done').length, total: stages.length });
}

/**
 * Where the current stage stands. Null once all are finished: the progress line says it.
 * A turn is counted when it ends, so while one runs nothing here may say what is not started.
 */
export function currentStageText(t: T, view: GamePlanView, running: boolean): string | null {
  const stage = currentGameStage(view);
  if (!stage?.number || (running && stage.state !== 'doing')) return null;
  const named = { n: stage.number, title: stage.title };
  switch (stage.state) {
    case 'todo': return t('gamePlan.now.todo', named);
    case 'doing': return t(running ? 'gamePlan.now.doing' : 'gamePlan.now.paused', named);
    case 'ready': return t('gamePlan.now.ready', named);
    case 'done': return t('gamePlan.now.done', named);
  }
}

/** The one thing for the user to do next. */
export function planNextStep(t: T, view: GamePlanView, running: boolean): string {
  if (running) return t('gamePlan.next.running');
  if (planFileNeedsUser(view, running)) return t(view.file.byAgent ? 'gamePlan.next.repair' : 'gamePlan.next.file');
  const waiting = waitingChangeCount(view);
  if (waiting) return waiting === 1 ? t('gamePlan.next.decideOne') : t('gamePlan.next.decideMany', { n: waiting });
  const stage = currentGameStage(view);
  if (!stage || stage.state === 'done') return t('gamePlan.next.more');
  if (stage.state === 'todo') return t('gamePlan.next.start');
  if (stage.state === 'doing') return t(stage.missing.length ? 'gamePlan.next.missing' : 'gamePlan.next.resume');
  if (hasAgreedWork(view)) return t('gamePlan.next.agreed');
  // Going on to the next stage finishes this one. After the last there is none, so the user says it here.
  if (!approvedGameStages(view).some((item) => item.id !== stage.id && item.state === 'todo')) {
    return t(view.checkedByUser ? 'gamePlan.next.tryLastInEngine' : 'gamePlan.next.tryLast');
  }
  return t(view.checkedByUser ? 'gamePlan.next.tryInEngine' : 'gamePlan.next.try');
}

/** Whether the next step is the one word "go on": the game waits for the AI, not for the user to try or decide something. */
export function planCanGoOn(view: GamePlanView, running: boolean): boolean {
  if (running || planFileNeedsUser(view, running) || waitingChangeCount(view)) return false;
  const stage = currentGameStage(view);
  if (!stage || stage.state === 'done') return false;
  return stage.state !== 'ready' || hasAgreedWork(view);
}

/** What to do after a yes. The stage is named unless it is the one just changed: the next step is often about another. `button`: one beside these words goes on. */
export function planAfterYesText(t: T, view: GamePlanView, changedStageId: string | null, button = false): string {
  const next = button ? t('chat.planQuestion.orSay') : planNextStep(t, view, false);
  const now = view.currentStageId === changedStageId ? null : currentStageText(t, view, false);
  return now ? t('gamePlan.nowAndNext', { now, next }) : next;
}

/** How many moments a line names. Our own message to the agent has them all. */
const NAMED_MOMENTS = 3;

/** What a finished stage still lacks beside its pictures, the biggest gap first, and what the plan promises that no play test has seen. */
export function stageLacksText(t: T, gaps: ReturnType<typeof currentStageGaps>, unseen: readonly string[]): string {
  const biggest = gaps[0], first = biggest ? firstLacks(biggest.lacks) : null, others = gaps.length - 1, rest = unseen.length - NAMED_MOMENTS;
  const lacking = first ? t(first.more ? 'chat.nextStage.lacksMore' : 'chat.nextStage.lacks', { screen: biggest!.name, list: first.list })
    + (others > 1 ? t('chat.nextStage.lacksOthers', { n: others }) : others ? t('chat.nextStage.lacksOther') : '') : '';
  const unplayed = unseen.length ? t(rest > 0 ? 'chat.nextStage.unseenMore' : 'chat.nextStage.unseen', { list: unseen.slice(0, NAMED_MOMENTS).join(t('gameVerify.listSeparator')), n: rest }) : '';
  return `${lacking}${lacking && unplayed && !lacking.endsWith('。') ? ' ' : ''}${unplayed}`;
}

/** What a bigger stage asks for. An amount that is not a plain number is quoted as the plan has it. */
export function planPicturesText(t: T, asked: 'chat.planQuestion' | 'gamePlan.edit', { before, after, said }: GamePlanPictures, title = ''): string {
  const words = { title, before: before ?? 0, after: after ?? 0, said: said ?? '' };
  if (after === null) return t(before === null ? `${asked}.firstPicturesSaid` : `${asked}.picturesSaid`, words);
  return t(before === null ? `${asked}.firstPictures` : `${asked}.pictures`, words);
}

export function planChangeText(t: T, change: Pick<GamePlanDifference, 'kind' | 'title'>): string {
  switch (change.kind) {
    case 'add': return t('gamePlan.kind.add', { title: change.title });
    case 'drop': return t('gamePlan.kind.drop', { title: change.title });
    case 'edit': return t('gamePlan.kind.edit', { title: change.title });
    case 'about': return t('gamePlan.kind.about');
    case 'rest': return t('gamePlan.kind.rest');
    case 'order': return t('gamePlan.kind.order');
  }
}

/** Why the file cannot be read, and who puts it right. */
export function planFileProblemText(t: T, { problem, byAgent }: Pick<GamePlanFileState, 'problem' | 'byAgent'>): string {
  const why = problem === 'too-long' ? t('gamePlan.file.tooLong')
    : problem === 'too-many-stages' ? t('gamePlan.file.tooManyStages', { max: GAME_STAGE_MAX })
      : problem === 'merge-conflict' ? t('gamePlan.file.mixed')
        : problem === null ? t('gamePlan.file.notAFile') : t('gamePlan.file.noStages');
  return t(byAgent ? 'gamePlan.file.repairHint' : 'gamePlan.file.undoHint', { problem: why });
}

const REFUSAL_KEYS: Partial<Record<string, keyof Dict>> = {
  RUN_ACTIVE: 'gamePlan.failed.running',
  GAME_PLAN_FULL: 'gamePlan.failed.full',
  GAME_PLAN_NEEDS_STAGE: 'gamePlan.failed.needsStage',
  GAME_PLAN_NO_BUILT_NOTE: 'gamePlan.failed.noBuiltNote',
} satisfies Record<GamePlanRefusal | 'RUN_ACTIVE', keyof Dict>;

const APPROVAL_REFUSAL_KEYS: Partial<Record<string, keyof Dict>> = {
  RUN_ACTIVE: 'gamePlan.failed.running',
  GAME_PLAN_PROPOSAL_OUTDATED: 'chat.gamePlan.failedOutdated',
} satisfies Record<'RUN_ACTIVE' | Extract<ApiErrorCode, 'GAME_PLAN_PROPOSAL_OUTDATED'>, keyof Dict>;

/** Why the plan itself could not be approved. */
export function planApprovalFailureKey(error: unknown): keyof Dict {
  return (error instanceof GamePlanRequestError && APPROVAL_REFUSAL_KEYS[error.code ?? '']) || 'chat.gamePlan.failed';
}

/** Why the daemon did not take what the user pressed. */
export function planFailureKey(error: unknown, moved: keyof Dict = 'gamePlan.failed.moved'): keyof Dict {
  if (error instanceof GamePlanRequestError) {
    const refused = REFUSAL_KEYS[error.code ?? ''];
    if (refused) return refused;
    // The plan is read again after these, so what is on screen is already the new one.
    if (error.status === 404 || error.status === 409) return moved;
  }
  return 'gamePlan.failed.other';
}
