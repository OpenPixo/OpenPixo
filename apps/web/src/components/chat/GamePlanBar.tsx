/**
 * The user's approval of a new game's plan. It sits with the composer so it is
 * in reach whenever the agent finishes a turn, and it belongs to the host, not
 * the model: the agent can ask for approval but cannot grant it, and incomplete or failed turns cannot be approved.
 *
 * Plan approval is strictly separate from art credit confirmation: approving
 * the plan only unlocks building and never spends or modifies art credits.
 * Art budgets live independently on `ArtBudgetLine`, and per-batch credit
 * approvals happen on `ArtRequestCard`.
 *
 * Lives in `ChatPane`'s `composerNode`, like `RunStatusLine`: that slot is
 * already on the pane's ResizeObserver list, so opening and closing here keeps
 * the chat following. Always mounted so the collapse animates.
 *
 * A reply that reads as a written plan but fails a check opens the bar too, with
 * the reasons, the buttons disabled and one that has the agent fix it, instead of
 * leaving the user waiting on a bar that never opens (合兵守堤 run, 2026-12-21).
 *
 * Only the latest reply can be approved: after a question the app cannot tell an answer
 * from an agreed change. So once the chat has gone on after a plan the bar stays, says so
 * and asks for the plan again. A reply that asks something has to be answered first.
 */
import { useId, useState } from 'react';
import { Button, Tag } from '@openpixo/components';
import { gamePlanIsPending, type gamePlanProposalCheck, type GamePlanProposalProblem, type GamePlanState } from '@openpixo/contracts';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { planApproval, type EarlierPlan } from '../../runtime/chat/review-turn';
import { approveGamePlan } from '../../state/game-plan';
import type { Project } from '../../types';
import { planApprovalFailureKey } from '../game-plan/plan-text';
import styles from './GamePlanBar.module.css';

export function GamePlanBar({
  projectId,
  plan,
  latestTurn,
  earlierPlan = null,
  streaming,
  viewerOnly,
  onAsk,
  onApproved,
  onApprovedInNewConversation,
}: {
  projectId: string | null | undefined;
  plan: GamePlanState | null | undefined;
  latestTurn: Parameters<typeof gamePlanProposalCheck>[0];
  /** The plan the chat held before its latest turn (`earlierPlanIn`). */
  earlierPlan?: EarlierPlan;
  streaming: boolean;
  viewerOnly?: boolean | undefined;
  /** Sends the agent a message the app wrote, on the user's click. */
  onAsk?: ((message: string) => void | Promise<void>) | undefined;
  onApproved: (project: Project) => void;
  /** Approve and build stage 1 in a fresh conversation, leaving planning's long transcript behind. */
  onApprovedInNewConversation?: ((project: Project) => void | Promise<void>) | undefined;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  /** A refusal is about one plan: the next one starts without it. */
  const [failed, setFailed] = useState<{ messageId: string; reason: keyof Dict } | null>(null);
  const approval = !streaming && !viewerOnly && projectId && gamePlanIsPending({ gamePlan: plan ?? undefined })
    ? planApproval(latestTurn, earlierPlan) : null;
  const proposal = approval?.kind === 'ready' ? approval.proposal : null;
  const problems = approval?.kind === 'blocked' ? approval.problems : [];
  const outdated = approval?.kind === 'outdated';
  const failure = proposal && failed?.messageId === proposal.messageId ? failed.reason : null;
  const hintId = useId();

  async function ask(message: string) {
    if (busy || !onAsk) return;
    setBusy(true);
    try {
      await onAsk(message);
    } finally {
      setBusy(false);
    }
  }

  async function approve(inNewConversation = false) {
    if (!projectId || !proposal || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const project = await approveGamePlan(projectId, { messageId: proposal.messageId, content: proposal.content });
      if (inNewConversation && onApprovedInNewConversation) await onApprovedInNewConversation(project);
      else onApproved(project);
    } catch (error) {
      console.warn('Failed to approve the game plan', error);
      setFailed({ messageId: proposal.messageId, reason: planApprovalFailureKey(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`${styles.collapsible} accordion-collapsible${approval ? ' open' : ''}`}
      aria-hidden={!approval}
      data-testid="game-plan-bar"
    >
      <div className="accordion-collapsible-inner">
        <section className={styles.bar} aria-label={t('chat.gamePlan.title')}>
          <div className={styles.head}>
            <span className={styles.title}>{t('chat.gamePlan.title')}</span>
            <Tag className={styles.tag}>{t('chat.gamePlan.tag')}</Tag>
          </div>
          {problems.length ? (
            <div className={styles.notice} role="status" data-testid="game-plan-problems">
              <p className={styles.problemLead}>{t('chat.gamePlan.blocked')}</p>
              <ul className={styles.problems}>{problems.map((problem, index) => <li key={index}>{problemText(t, problem)}</li>)}</ul>
            </div>
          ) : outdated ? <p className={styles.notice} role="status" data-testid="game-plan-outdated">{t('chat.gamePlan.outdated')}</p>
            : <p className={styles.notice}>{failure ? <span role="alert">{t(failure)}</span> : t('chat.gamePlan.notice')}</p>}
          {proposal?.visualTarget && <p className={styles.hint}>{t('chat.gamePlan.target')} <bdi>{proposal.visualTarget}</bdi></p>}
          {onApprovedInNewConversation && !problems.length && !outdated ? <p className={styles.hint} id={hintId}>{t('chat.nextStage.approveHint')}</p> : null}
          {outdated ? (
            <div className={styles.foot}>
              <Button size="sm" variant="primary" disabled={busy || !onAsk} data-testid="game-plan-ask-again" onClick={() => { void ask(t('chat.gamePlan.askAgainMessage')); }}>
                {t('chat.gamePlan.askAgain')}
              </Button>
            </div>
          ) : (
            <div className={styles.foot}>
              {onApprovedInNewConversation ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || !proposal}
                  tabIndex={proposal ? 0 : -1}
                  data-testid="game-plan-approve"
                  onClick={() => { void approve(); }}
                >
                  {t('chat.nextStage.approveHere')}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={problems.length ? 'secondary' : 'primary'}
                disabled={busy || !proposal}
                tabIndex={proposal ? 0 : -1}
                aria-describedby={onApprovedInNewConversation && !problems.length ? hintId : undefined}
                data-testid={onApprovedInNewConversation ? 'game-plan-approve-new-conversation' : 'game-plan-approve'}
                onClick={() => { void approve(true); }}
              >
                {t('chat.gamePlan.approve')}
              </Button>
              {problems.length ? (
                <Button size="sm" variant="primary" disabled={busy || !onAsk} data-testid="game-plan-fix"
                  onClick={() => { void ask(t('chat.gamePlan.fixMessage', { problems: problems.map((problem) => `- ${problemText(t, problem)}`).join('\n') })); }}>
                  {t('chat.gamePlan.fix')}
                </Button>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** One reason the latest reply cannot be approved, in words that also go to the agent. */
function problemText(t: ReturnType<typeof useT>, problem: GamePlanProposalProblem): string {
  switch (problem.code) {
    case 'too-long': return t('chat.gamePlan.problem.tooLong', { length: problem.length, max: problem.max });
    case 'heading': return t('chat.gamePlan.problem.heading');
    case 'ending': return t('chat.gamePlan.problem.ending');
    case 'stages': return t('chat.gamePlan.problem.stages', { found: problem.found, max: problem.max });
    case 'stage-line': return t('chat.gamePlan.problem.stageLine', { line: problem.line });
    case 'stage-numbers': return t('chat.gamePlan.problem.stageNumbers');
    case 'visual-target': return problem.reason === 'several' ? t('chat.gamePlan.problem.targetSeveral')
      : t('chat.gamePlan.problem.targetPath', { target: problem.target ?? '' });
  }
}
