import { useState } from 'react';
import { Button } from '@openpixo/components';
import type { GamePlanView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { PlanDifference, PlanQuote } from './PlanDifference';
import { CHANGE_STATE_KEYS, planChangeText } from './plan-text';
import type { PlanTextScope } from './PlanText';
import type { GamePlanStore } from './useGamePlan';
import type { PlanAct, PlanLock } from './usePlanActions';
import styles from './GamePlan.module.css';

/** The list opens to all of them; older ones are rarely what the user came for. */
const FIRST_CHANGES = 3;

/** Every change since the plan was approved, newest first, with the message that asked for it. */
export function PlanChanges({ view, plan, act, lock, scope, viewerOnly }: {
  view: GamePlanView;
  plan: Pick<GamePlanStore, 'decide'>;
  act: PlanAct;
  lock: PlanLock;
  scope: PlanTextScope;
  viewerOnly: boolean;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  // What waits for a yes is asked at its stage, and asking twice on one page would look like two changes.
  const asked = new Set(view.stages.map((stage) => stage.waiting?.changeId));
  const changes = view.changes.filter((change) => !asked.has(change.id));
  if (!changes.length) return null;
  const shown = all ? changes : changes.slice(0, FIRST_CHANGES);
  return (
    <section className={styles.section} aria-label={t('gamePlan.changes')} data-testid="game-plan-changes">
      <h3 className={styles.sectionTitle}>{t('gamePlan.changes')}</h3>
      <ul className={styles.changes}>
        {shown.map((change) => (
          <li key={change.id} className={styles.change} data-testid="game-plan-change" data-state={change.state}>
            <div className={styles.changeText}>
              <PlanDifference change={change} stages={view.stages} scope={scope} />
              <PlanQuote text={change.request?.text} />
              {/* Without a message it is the edit the user accepted. */}
              {change.request ? null : <p className={styles.quote}>{t('gamePlan.fromFile')}</p>}
            </div>
            <div className={styles.changeSide}>
              <span className={styles.changeState} data-state={change.state}>{t(CHANGE_STATE_KEYS[change.state])}</span>
              {change.canTakeBack && !viewerOnly ? (
                <Button {...lock} size="sm" variant="ghost" className={styles.takeBack} data-testid="game-plan-take-back"
                  aria-label={t('gamePlan.takeBackLabel', { change: planChangeText(t, change) })}
                  onClick={() => { void act(() => plan.decide(change.id, 'take-back'), t('gamePlan.said.takenBack')); }}>
                  {t('gamePlan.takeBack')}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {changes.length > FIRST_CHANGES ? (
        <Button size="sm" variant="ghost" className={styles.more} aria-expanded={all} data-testid="game-plan-more-changes" onClick={() => setAll(!all)}>
          {all ? t('gamePlan.showFewer') : t('gamePlan.showAll', { n: changes.length })}
        </Button>
      ) : null}
    </section>
  );
}
