import {
  approvedGameStages,
  finishedGameStage,
  firstGameStageLabel,
  gameStageGaps,
  nextGameStage,
  offersNextStage,
  type GamePlanState,
  type GamePlanView,
  type GameStageReview,
  type GameStageView,
  type NextGameStage,
  type QuestionForm,
} from '@openpixo/contracts';
import type { ChatMessage } from '../../types';
import { planQuestion } from './plan-question';

/**
 * What the latest turn said, when the user can go on from there: it finished, or the user stopped it. The look beside the
 * pictures says "you can stop it at any time", and whoever did so found no way to the next stage (2026-12-31, two of three).
 * The plan's record knows whether the stage is still ready. Null for a turn that runs or failed, which comes first.
 */
export function turnToGoOnFrom(turn: Pick<ChatMessage, 'role' | 'content' | 'runStatus'> | undefined): string | null {
  return turn?.role === 'assistant' && (turn.runStatus === 'succeeded' || turn.runStatus === 'canceled') ? turn.content : null;
}

export function currentGameStage(view: GamePlanView): GameStageView | null {
  return view.stages.find((stage) => stage.id === view.currentStageId) ?? null;
}

/**
 * Whether to offer the next build stage in a fresh conversation, and which one.
 * Only for a game whose plan is approved, after a turn that has ended (`turnToGoOnFrom`); the
 * approve bar covers the start of stage 1.
 *
 * `view` is the daemon's record of the plan and picks the same stage as the daemon does on
 * the click (`GamePlanKeeper.next`). A plan without numbered stages has none: there the
 * reply has to open with a stage label (`阶段 2 / 共 4：…`) that is not the last stage.
 */
export function nextStageOffer(plan: GamePlanState | null | undefined, latestReply: string | null | undefined, view: GamePlanView | null = null): NextGameStage | null {
  if (plan?.status !== 'approved') return null;
  if (view) {
    const next = latestReply == null ? null : nextPlanStage(view);
    // The reply is about that stage already: this is its conversation, and what it asks comes first. The first-time user of
    // 2026-12-30 had "go on with stage 2 in a new conversation" under stage 2's own question.
    return next && firstGameStageLabel(latestReply)?.stage === next.stage ? null : next;
  }
  const label = finishedGameStage(latestReply);
  return label && (!plan.stageCount || label.total === plan.stageCount) ? nextGameStage(label, label.locale) : null;
}

/**
 * The reply that finished the last stage, or the only one: nothing follows it to go on to, but the user
 * hears what is missing here too. Only under that reply, so a game that is done keeps no line above the box.
 */
export function endsLastStage(plan: GamePlanState | null | undefined, latestReply: string | null | undefined, view: GamePlanView | null): boolean {
  if (plan?.status !== 'approved' || !view || !finishedGameStage(latestReply) || planQuestion(view, false) || hasAgreedWork(view)) return false;
  const current = currentGameStage(view);
  return current?.state === 'ready' && !approvedGameStages(view).some((stage) => stage.state === 'todo');
}

/**
 * Whether the open question under the latest reply is where the user goes on from this stage: it has the choice
 * that goes on to `offer`, or nothing follows the stage (`ends`). The question is then the one place that asks.
 */
export function questionGoesOn(form: Pick<QuestionForm, 'questions'> | null, offer: NextGameStage | null, ends: boolean): boolean {
  return form !== null && (offer ? offersNextStage(form, offer) : ends);
}

/** What the stage the user is trying lacks beside its pictures. Not what a later turn may have put in since. */
export function currentStageGaps(view: GamePlanView | null | undefined) {
  const stage = view ? currentGameStage(view) : null;
  return stage?.state === 'ready' ? gameStageGaps(stage).filter((screen) => !screen.lacksOld) : [];
}

/** Something agreed for the stage the user is trying is not in the game yet: “go on” builds that first. */
export function hasAgreedWork(view: GamePlanView): boolean {
  return currentGameStage(view)?.state === 'ready' && view.changes.some((change) => change.work === 'build' && change.stageId === view.currentStageId);
}

/** The user marked the stage before finished, and nobody has begun the current one. */
export function startsNextStage(view: GamePlanView): boolean {
  return currentGameStage(view)?.state === 'todo' && approvedGameStages(view).some((stage) => stage.state === 'done');
}

/** The first things a screen lacks, as many whole ones as a short line holds. `more`: some are left out. */
export function firstLacks(lacks: string): { list: string; more: boolean } {
  const text = lacks.trim().replace(/[.。]$/u, '');
  const max = /[\u3400-\u9fff]/u.test(text) ? 30 : 64;
  if (text.length <= max) return { list: text, more: false };
  const end = [...text.slice(0, max + 1).matchAll(/[、，；。]|[,;.](?=\s)/gu)].at(-1)?.index;
  return end ? { list: text.slice(0, end), more: true } : { list: `${text.slice(0, max).trimEnd()}…`, more: false };
}

function nextPlanStage(view: GamePlanView): NextGameStage | null {
  // What the plan asks the user comes first: the answer can change which stage is next.
  if (planQuestion(view, false)) return null;
  const stages = approvedGameStages(view), current = currentGameStage(view);
  if (hasAgreedWork(view)) return null;
  // `missing`: the AI called it complete. The offer is made and says what is still to do.
  const next = current?.state === 'ready' || current?.missing.length
    ? stages.find((stage) => stage.id !== current.id && stage.state === 'todo')
    : startsNextStage(view) ? current : null;
  return next?.number ? { stage: next.number, total: stages.length, locale: view.locale } : null;
}

/** Whether the user can go on from the stage they are at, as the daemon would answer the click. */
export function planStageReview(view: GamePlanView): GameStageReview {
  switch (currentGameStage(view)?.missing[0]) {
    case 'built-note': return 'needs-record';
    case 'playtest': return 'needs-replay';
    case 'comparison': return 'needs-comparison';
    default: return 'ready';
  }
}
