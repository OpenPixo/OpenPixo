import type { ChatMessage } from '../../types';
import { assistantMessageNeverHadARun } from './host-authored-message';
import { latestReviewTurn } from './review-turn';

/**
 * Whether queued messages wait for the user instead of following the latest turn by themselves.
 * They do after a turn that was stopped or failed: the user stopped it for a reason, and what
 * failed one turn (a usage limit, a lost sign-in) fails the next one too. A turn that ends with
 * a question does not hold them, because most build turns end with one.
 */
export function queueWaitsForUser(messages: readonly ChatMessage[]): boolean {
  const latest = latestReviewTurn(messages.filter((message) => !assistantMessageNeverHadARun(message)));
  if (!latest) return false;
  return latest.role === 'user' ? latest.sendFailed === true : latest.runStatus === 'canceled' || latest.runStatus === 'failed';
}
