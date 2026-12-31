import { finishedGameStage, gamePlanIsPending, gamePlanProposalCheck, lastLiveArtRequest, parseGameStageLabel, turnAskedUserFor, type GamePlanState, type GamePlanView } from '@openpixo/contracts';
import type { ChatMessage } from '../../types';
import { assistantMessageNeverHadARun } from './host-authored-message';
import { planQuestion } from './plan-question';
import { earlierPlanIn, latestReviewTurn, planApproval } from './review-turn';

/** `unfinished`: the turn was stopped or failed, or never began. `asked`: it waits for an answer or an approval. `plan`: the approved plan asks something. `elsewhere`: another chat works on the stage this one reported. */
export type QueueHold = 'unfinished' | 'asked' | 'plan' | 'elsewhere';

const withoutNotices = (messages: readonly ChatMessage[]) => messages.filter((message) => !assistantMessageNeverHadARun(message));

/**
 * The turn that counts here. A message whose save came through late is stored at the end, below the
 * reply to a newer one, so what the user sent before the latest reply began is left out.
 */
function latestTurn(turns: readonly ChatMessage[]): ChatMessage | undefined {
  const reply = latestReviewTurn(turns.filter((message) => message.role === 'assistant'));
  const began = reply?.startedAt ?? reply?.createdAt ?? -Infinity;
  return latestReviewTurn(turns.filter((message) => message.role === 'assistant' || (message.createdAt ?? Infinity) > began));
}

/** Whether the latest reply reported a stage: what is written under it is about files that another chat may be working on. */
export function reportsStage(messages: readonly ChatMessage[]): boolean {
  const reply = latestReviewTurn(withoutNotices(messages).filter((message) => message.role === 'assistant'));
  return reply !== undefined && parseGameStageLabel(reply.content) !== null;
}

/**
 * Why queued messages wait for the user instead of following the latest turn by themselves.
 * After a turn that was stopped or failed, because the user stopped it for a reason, and what
 * failed one turn (a usage limit, a lost sign-in) fails the next one too. That counts for a message
 * without a reply as well: it could not be sent, also when a reload has lost its mark. After a turn that asks
 * something, because the next message would count as the answer. The question under a finished
 * stage is the exception: it asks for changes, and a queued message is one. In a conversation
 * without a turn the first message is still to come, and what is queued follows it.
 *
 * `plan` is the project's own (`metadata.gamePlan`). A plan in the chat holds the queue while it is
 * there to be approved. The approved one holds it until the next message is out, because the build
 * starts with that message, or in another conversation. `view` is the approved plan as it stands,
 * null while that is not known.
 */
export function queueHold(messages: readonly ChatMessage[], plan: GamePlanState | null | undefined, view: GamePlanView | null = null): QueueHold | null {
  return chatHold(messages, plan) ?? (planAsksUser(view) ? 'plan' : null);
}

/**
 * Whether the plan has something for the user to decide. It also counts while another chat of the
 * game works, although the page asks only after that turn: the question still stands then. A file
 * the AI broke itself is not for the user: the next message is what repairs it.
 */
function planAsksUser(view: GamePlanView | null): boolean {
  const question = planQuestion(view, false);
  return question !== null && !(question.kind === 'file' && question.byAgent);
}

function chatHold(messages: readonly ChatMessage[], plan: GamePlanState | null | undefined): QueueHold | null {
  const turns = withoutNotices(messages);
  const latest = latestTurn(turns);
  if (!latest || latest.role === 'user') return 'unfinished';
  if (latest.runStatus === 'canceled' || latest.runStatus === 'failed') return 'unfinished';
  // On an own API key the reply is there before its run, which waits for the attached files. Closed meanwhile, the page never started it.
  if (!latest.runStatus && !latest.runId && latest.endedAt === undefined) return 'unfinished';
  if (lastLiveArtRequest(latest.content)) return 'asked';
  if (turnAskedUserFor(latest.content)) return finishedGameStage(latest.content) ? null : 'asked';
  if (!gamePlanIsPending({ gamePlan: plan ?? undefined })) return isApprovedPlan(latest, plan) ? 'asked' : null;
  const approval = planApproval(latest, earlierPlanIn(turns, latest));
  return approval && approval.kind !== 'outdated' ? 'asked' : null;
}

/**
 * Whether this reply is the plan the user approved, and not one that repeats it later. It goes by
 * the text the daemon recorded, which leaves out only its markers, and by the time: the daemon's
 * fingerprint (`approvedRevision`) cannot be computed while the page renders.
 */
function isApprovedPlan(reply: ChatMessage, plan: GamePlanState | null | undefined): boolean {
  if (!plan?.approvedPlan || !plan.approvedAt || !gamePlanProposalCheck(reply).proposal) return false;
  return (reply.createdAt ?? Infinity) <= plan.approvedAt
    && plan.approvedPlan.split('\n').every((line) => reply.content.includes(line));
}

/**
 * The reply that a message typed now answers: the latest one, once it shows a question or an art
 * card. It can still be running, and then the message is queued with this id on it.
 */
export function replyBeingAnswered(messages: readonly ChatMessage[]): string | null {
  const latest = latestTurn(withoutNotices(messages));
  return latest?.role === 'assistant' && turnAskedUserFor(latest.content) ? latest.id : null;
}
