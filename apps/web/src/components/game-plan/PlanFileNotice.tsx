import { useId } from 'react';
import { Button } from '@openpixo/components';
import type { GamePlanView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { PlanDifference } from './PlanDifference';
import { planFileProblemText } from './plan-text';
import type { PlanTextScope } from './PlanText';
import type { GamePlanStore } from './useGamePlan';
import type { PlanAct, PlanLock } from './usePlanActions';
import styles from './GamePlan.module.css';

/** The plan's file was edited outside a turn: the user says whether that is the plan now. One the AI broke it repairs itself, so undoing is the quiet choice. */
export function PlanFileNotice({ view, plan, act, lock, scope, viewerOnly }: {
  view: GamePlanView;
  plan: Pick<GamePlanStore, 'resolveFile'>;
  act: PlanAct;
  lock: PlanLock;
  scope: PlanTextScope;
  viewerOnly: boolean;
}) {
  const t = useT();
  const titleId = useId();
  const readable = view.file.status === 'changed';
  return (
    <div className={`${styles.decision} ${styles.fileNotice}`} role="group" aria-labelledby={titleId} data-testid="game-plan-file-notice">
      <p id={titleId} className={styles.decisionTitle}>{t(readable ? 'gamePlan.file.changed' : 'gamePlan.file.unreadable')}</p>
      <p>{readable ? t('gamePlan.file.changedHint') : planFileProblemText(t, view.file)}</p>
      {view.file.changes.length ? (
        <ul className={styles.edits}>
          {view.file.changes.map((change, i) => <li key={`${change.kind}:${change.stageId ?? i}`}><PlanDifference change={change} stages={view.stages} scope={scope} /></li>)}
        </ul>
      ) : null}
      {viewerOnly ? null : (
        <div className={styles.actions}>
          {readable ? (
            <Button {...lock} size="sm" variant="primary" data-testid="game-plan-file-use"
              onClick={() => { void act(() => plan.resolveFile('accept', view.file.hash), t('gamePlan.said.fileUsed'), 'gamePlan.failed.fileMoved'); }}>
              {t('gamePlan.file.use')}
            </Button>
          ) : null}
          <Button {...lock} size="sm" variant={readable || view.file.byAgent ? 'ghost' : 'primary'} data-testid="game-plan-file-restore"
            onClick={() => { void act(() => plan.resolveFile('restore'), t('gamePlan.said.fileRestored')); }}>
            {t('gamePlan.file.restore')}
          </Button>
        </div>
      )}
    </div>
  );
}
