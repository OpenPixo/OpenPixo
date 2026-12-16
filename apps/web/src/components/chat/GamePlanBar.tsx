/**
 * The user's approval of a new game's plan. It sits with the composer so it is
 * in reach whenever the agent finishes a turn, and it belongs to the host, not
 * the model: the agent can ask for approval but cannot grant it, and incomplete or failed turns cannot be approved.
 * A complete proposal the daemon cannot record (too long) opens the bar with the
 * reason and a way to ask for a shorter one, instead of leaving it closed.
 *
 * Plan approval is strictly separate from art credit confirmation: approving
 * the plan only unlocks building and never spends or modifies art credits.
 * Art budgets live independently on `ArtBudgetLine`, and per-batch credit
 * approvals happen on `ArtRequestCard`.
 *
 * Lives in `ChatPane`'s `composerNode`, like `RunStatusLine`: that slot is
 * already on the pane's ResizeObserver list, so opening and closing here keeps
 * the chat following. Always mounted so the collapse animates.
 */
import { useId, useState } from 'react';
import { Button, Tag } from '@openpixo/components';
import { gamePlanIsPending, gamePlanProposal, gamePlanProposalProblem, type GamePlanState } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { approveGamePlan } from '../../state/game-plan';
import type { Project } from '../../types';
import styles from './GamePlanBar.module.css';

export function GamePlanBar({
  projectId,
  plan,
  latestTurn,
  streaming,
  viewerOnly,
  onApproved,
  onApprovedInNewConversation,
  onAskForShorterPlan,
}: {
  projectId: string | null | undefined;
  plan: GamePlanState | null | undefined;
  latestTurn: Parameters<typeof gamePlanProposal>[0];
  streaming: boolean;
  viewerOnly?: boolean | undefined;
  onApproved: (project: Project) => void;
  /** Approve and build stage 1 in a fresh conversation, leaving planning's long transcript behind. */
  onApprovedInNewConversation?: ((project: Project) => void | Promise<void>) | undefined;
  /** Sends the user's request for a shorter plan when the proposal is too long to approve. */
  onAskForShorterPlan?: ((message: string) => void) | undefined;
}) {
  const { locale, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const reviewable = !streaming && !viewerOnly && !!projectId && gamePlanIsPending({ gamePlan: plan ?? undefined });
  const proposal = reviewable ? gamePlanProposal(latestTurn) : null;
  const problem = reviewable && !proposal ? gamePlanProposalProblem(latestTurn) : null;
  const open = !!proposal || !!problem;
  const hintId = useId();
  const counts = problem ? { length: new Intl.NumberFormat(locale).format(problem.length), max: new Intl.NumberFormat(locale).format(problem.max) } : null;

  async function approve(inNewConversation = false) {
    if (!projectId || !proposal || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const project = await approveGamePlan(projectId, { messageId: proposal.messageId, content: proposal.content });
      if (inNewConversation && onApprovedInNewConversation) await onApprovedInNewConversation(project);
      else onApproved(project);
    } catch (error) {
      console.warn('Failed to approve the game plan', error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`${styles.collapsible} accordion-collapsible${open ? ' open' : ''}`}
      aria-hidden={!open}
      data-testid="game-plan-bar"
    >
      <div className="accordion-collapsible-inner">
        <section className={styles.bar} aria-label={t('chat.gamePlan.title')}>
          <div className={styles.head}>
            <span className={styles.title}>{t('chat.gamePlan.title')}</span>
            <Tag className={styles.tag}>{t('chat.gamePlan.tag')}</Tag>
          </div>
          <p className={styles.notice}>{counts ? <span role="alert">{t('chat.gamePlan.tooLong', counts)}</span>
            : failed ? <span role="alert">{t('chat.gamePlan.failed')}</span> : t('chat.gamePlan.notice')}</p>
          {proposal?.visualTarget && <p className={styles.hint}>{t('chat.gamePlan.target')} <bdi>{proposal.visualTarget}</bdi></p>}
          {counts ? (
            <div className={styles.foot}>
              {onAskForShorterPlan ? (
                <Button
                  size="sm"
                  variant="primary"
                  data-testid="game-plan-ask-shorter"
                  onClick={() => onAskForShorterPlan(t('chat.gamePlan.shortenRequest', counts))}
                >
                  {t('chat.gamePlan.askShorter')}
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              {onApprovedInNewConversation ? <p className={styles.hint} id={hintId}>{t('chat.nextStage.approveHint')}</p> : null}
              <div className={styles.foot}>
                {onApprovedInNewConversation ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !open}
                    tabIndex={open ? 0 : -1}
                    aria-describedby={hintId}
                    data-testid="game-plan-approve-new-conversation"
                    onClick={() => { void approve(true); }}
                  >
                    {t('chat.nextStage.approve')}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy || !open}
                  tabIndex={open ? 0 : -1}
                  data-testid="game-plan-approve"
                  onClick={() => { void approve(); }}
                >
                  {t('chat.gamePlan.approve')}
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
