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
 * the reasons and the buttons disabled, so the user can ask the agent to fix it
 * instead of waiting on a bar that never opens (合兵守堤 run, 2026-12-21).
 */
import { useId, useState } from 'react';
import { Button, Tag } from '@openpixo/components';
import { gamePlanIsPending, gamePlanProposalCheck, type GamePlanProposalProblem, type GamePlanState } from '@openpixo/contracts';
import { useT } from '../../i18n';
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
}: {
  projectId: string | null | undefined;
  plan: GamePlanState | null | undefined;
  latestTurn: Parameters<typeof gamePlanProposalCheck>[0];
  streaming: boolean;
  viewerOnly?: boolean | undefined;
  onApproved: (project: Project) => void;
  /** Approve and build stage 1 in a fresh conversation, leaving planning's long transcript behind. */
  onApprovedInNewConversation?: ((project: Project) => void | Promise<void>) | undefined;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const check = !streaming && !viewerOnly && projectId && gamePlanIsPending({ gamePlan: plan ?? undefined })
    ? gamePlanProposalCheck(latestTurn) : null;
  const proposal = check?.proposal ?? null;
  const problems = check?.problems ?? [];
  const open = !!proposal || problems.length > 0;
  const hintId = useId();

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
          {problems.length ? (
            <div className={styles.notice} role="status" data-testid="game-plan-problems">
              <p className={styles.problemLead}>{t('chat.gamePlan.blocked')}</p>
              <ul className={styles.problems}>{problems.map((problem, index) => <li key={index}>{problemText(t, problem)}</li>)}</ul>
            </div>
          ) : <p className={styles.notice}>{failed ? <span role="alert">{t('chat.gamePlan.failed')}</span> : t('chat.gamePlan.notice')}</p>}
          {proposal?.visualTarget && <p className={styles.hint}>{t('chat.gamePlan.target')} <bdi>{proposal.visualTarget}</bdi></p>}
          {onApprovedInNewConversation && !problems.length ? <p className={styles.hint} id={hintId}>{t('chat.nextStage.approveHint')}</p> : null}
          <div className={styles.foot}>
            {onApprovedInNewConversation ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !proposal}
                tabIndex={proposal ? 0 : -1}
                aria-describedby={problems.length ? undefined : hintId}
                data-testid="game-plan-approve-new-conversation"
                onClick={() => { void approve(true); }}
              >
                {t('chat.nextStage.approve')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="primary"
              disabled={busy || !proposal}
              tabIndex={proposal ? 0 : -1}
              data-testid="game-plan-approve"
              onClick={() => { void approve(); }}
            >
              {t('chat.gamePlan.approve')}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}

/** One reason the latest reply cannot be approved, in words the user can pass on to the agent. */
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
