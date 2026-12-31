import type { GamePlanDifference, GameStageView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { PlanDisclosure } from './PlanDisclosure';
import { planChangeText, planChangeWords } from './plan-text';
import { PlanText, type PlanTextScope } from './PlanText';
import styles from './GamePlan.module.css';

/** What a change does in one line, which opens to the text before and after it. */
export function PlanDifference({ change, stages, scope }: { change: GamePlanDifference; stages: readonly GameStageView[]; scope: PlanTextScope }) {
  const t = useT();
  // An order is stored as the ids of the stages.
  const order = (ids: string) => ids.split(' ').flatMap((id) => {
    const title = stages.find((stage) => stage.id === id)?.title;
    return title ? [title] : [];
  });
  const side = (text: GamePlanDifference['before']) => (
    <>
      {change.kind === 'edit' && change.before?.title !== change.after?.title ? <p className={styles.newName}>{text?.title}</p> : null}
      {change.kind === 'order'
        ? <ol className={styles.order}>{order(text?.text ?? '').map((title, i) => <li key={i}>{title}</li>)}</ol>
        : text?.text ? <PlanText text={text.text} scope={scope} /> : <p className={styles.quiet}>{t('gamePlan.nothing')}</p>}
    </>
  );
  // A new stage has nothing before it, and a dropped one nothing after.
  const both = change.before !== null && change.after !== null;
  return (
    <PlanDisclosure label={planChangeText(t, change)}>
      {both ? (
        <>
          <p className={styles.label}>{t('gamePlan.after')}</p>
          {side(change.after)}
          <p className={styles.label}>{t('gamePlan.before')}</p>
          {side(change.before)}
        </>
      ) : side(change.after ?? change.before)}
    </PlanDisclosure>
  );
}

/** The user's own words a change came from. */
export function PlanQuote({ text }: { text: string | undefined }) {
  const t = useT();
  // Long messages are cut after a few lines; all of it is the hover title.
  const words = planChangeWords(t, text);
  return words ? <p className={styles.quote} title={words}>{words}</p> : null;
}
