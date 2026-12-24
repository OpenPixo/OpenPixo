import type { GamePlanView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { useShownGamePlan } from '../game-plan/useGamePlan';
import { Icon } from '../Icon';
import styles from './TurnPlanChanges.module.css';

type Change = GamePlanView['changes'][number];

/**
 * 「改了计划：阶段 3」. The plan file is not in the list of changed files (`turn-changes.ts`):
 * what a turn did to the plan is said in the plan's words and opens the Plan view. One line,
 * and nothing for a turn that left the plan alone or whose change was taken back or undone.
 */
export function TurnPlanChanges({ projectId, runId, onSeePlan }: {
  projectId: string;
  runId: string;
  onSeePlan?: (() => void) | undefined;
}) {
  const t = useT();
  const view = useShownGamePlan(projectId);
  const mine = view?.changes.filter((change) => change.runId === runId) ?? [];
  const name = (change: Change): string => {
    switch (change.kind) {
      case 'add': return t('chat.turnPlan.add', { title: change.title });
      case 'drop': return t('chat.turnPlan.drop', { title: change.title });
      case 'edit': {
        const number = view?.stages.find((stage) => stage.id === change.stageId)?.number;
        return number ? t('chat.turnPlan.stage', { n: number }) : t('chat.turnPlan.stageTitle', { title: change.title });
      }
      case 'about': return t('chat.turnPlan.about');
      case 'rest': return t('chat.turnPlan.rest');
      case 'order': return t('chat.turnPlan.order');
    }
  };
  // The view lists the newest change first; a sentence reads better in the order they were made.
  const list = (states: readonly Change['state'][]) =>
    [...new Set(mine.filter((change) => states.includes(change.state)).reverse().map(name))].join(t('chat.record.listJoin'));
  const changed = list(['applied', 'built']), waiting = list(['waiting']);
  if (!changed && !waiting) return null;
  const said = changed ? t('chat.turnPlan.changed', { list: changed }) : '';
  const asked = waiting ? t('chat.turnPlan.waiting', { list: waiting }) : '';
  const text = said && asked ? t('chat.turnPlan.both', { changed: said, waiting: asked }) : said || asked;
  const line = <><Icon name="file-text" size={13} className={styles.icon} />{text}</>;
  return onSeePlan
    ? <button type="button" className={`${styles.line} ${styles.open}`} title={t('chat.planQuestion.see')} data-testid="turn-plan-changes" onClick={onSeePlan}>{line}</button>
    : <div className={styles.line} data-testid="turn-plan-changes">{line}</div>;
}
