/**
 * Which message the user is answering, and what the chat offers about the plan with it.
 * Pure, so the approve bar, the next-stage line and the suggestions under a reply agree.
 */
import { CONVERSATION_COMPACT_COMMAND, gamePlanDraft, gamePlanProposalCheck, type GamePlanDraft, turnAskedUserFor, type GamePlanProposalCheck, type GamePlanProposalProblem } from '@openpixo/contracts';
import type { ChatMessage } from '../../types';

type PlanTurn = Parameters<typeof gamePlanProposalCheck>[0];

/** A message passed into a running turn. It stands after that turn's reply but is part of the turn, not an answer to it. */
export function isSteeredMessage(message: { role: string; steeredRunId?: string | undefined }): boolean {
  return message.role === 'user' && Boolean(message.steeredRunId);
}

/** The note about plugin material that earlier versions stored below a reply. No version shows it any more. */
export function isPluginNote(message: ChatMessage): boolean {
  return message.role === 'assistant' && message.runId === undefined && message.events?.[0]?.kind === 'plugin_candidate';
}

/**
 * The latest turn: a message still on its way, or the reply to it. `/compact`, its summary and
 * a plugin note are no turn. The daemon approves a plan by the same rule (`latestReviewTurns`).
 */
export function latestReviewTurn(messages: readonly ChatMessage[]): ChatMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    const compacts = message.compaction || (message.role === 'user' && message.content.trim() === CONVERSATION_COMPACT_COMMAND);
    if (!compacts && !isSteeredMessage(message) && !isPluginNote(message)) return message;
  }
  return undefined;
}

/** The plan a chat held before its latest turn: complete, or only one that could not be approved. */
export type EarlierPlan = 'complete' | 'faulty' | null;

export function earlierPlanIn(messages: readonly ChatMessage[], latest: ChatMessage | undefined): EarlierPlan {
  let faulty = false;
  for (const message of messages) {
    if (message.id === latest?.id) continue;
    const { proposal, problems } = gamePlanProposalCheck(message);
    if (proposal) return 'complete';
    faulty ||= problems.length > 0;
  }
  return faulty ? 'faulty' : null;
}

/** Read once per message: a chat asks again with every word that arrives. */
const drafts = new WeakMap<ChatMessage, GamePlanDraft | null>();

/** The newest plan of a chat, whatever was said after it, for the page beside the chat. */
export function latestPlanDraft(messages: readonly ChatMessage[]): { id: string; draft: GamePlanDraft } | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    let draft = drafts.get(message);
    if (draft === undefined) drafts.set(message, draft = gamePlanDraft(message));
    if (draft) return { id: message.id, draft };
  }
  return null;
}

export type PlanApproval =
  /** The latest reply is a complete plan: only this one can be approved. */
  | { kind: 'ready'; proposal: NonNullable<GamePlanProposalCheck['proposal']> }
  /** It reads as a plan but cannot be approved, and why. */
  | { kind: 'blocked'; problems: readonly GamePlanProposalProblem[] }
  /** The chat went on after a plan, so that one may no longer say what was agreed. */
  | { kind: 'outdated' };

/**
 * What a project that is still being planned offers while no turn runs. Null when there is no
 * plan to talk about yet, and while the latest reply asks something: that has to be answered first.
 */
export function planApproval(latestTurn: PlanTurn, earlier: EarlierPlan): PlanApproval | null {
  const { proposal, problems } = gamePlanProposalCheck(latestTurn);
  if (proposal) return { kind: 'ready', proposal };
  // After a complete plan, an answer about one stage can open like a plan. It just does not end waiting for approval.
  const wentOn = problems.length === 0 || (earlier === 'complete' && problems.some((problem) => problem.code === 'ending'));
  if (!wentOn) return { kind: 'blocked', problems };
  const underWay = latestTurn?.runStatus === 'running' || latestTurn?.runStatus === 'queued';
  const asks = latestTurn?.role === 'assistant' && turnAskedUserFor(latestTurn.content) !== null;
  return earlier && !underWay && !asks ? { kind: 'outdated' } : null;
}
