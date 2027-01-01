import { useT } from '../../i18n';
import { Icon } from '../Icon';
import { useSkillNames } from './SkillNames';
import styles from './TurnSkills.module.css';

/**
 * 「这一轮用了 ××、××」。执行记录一轮跑完就收起,所以它在壳外;没用技能时不出现。
 * `picked`:用户点选了、但没看到 agent 打开的专题,另起一行,不算用过。
 */
export function TurnSkills({ skillIds, picked = false }: { skillIds: readonly string[]; picked?: boolean }) {
  const t = useT();
  const skillNames = useSkillNames();
  if (skillIds.length === 0) return null;
  return (
    <div className={styles.line} data-testid={picked ? 'turn-picked-topics' : 'turn-skills'}>
      <Icon name="sparkles" size={13} className={styles.icon} />
      <span>{t(picked ? 'chat.turnSkills.picked' : 'chat.turnSkills.used')}</span>
      <span className={styles.names}>
        {skillNames(skillIds).join(t('chat.record.listJoin'))}
      </span>
    </div>
  );
}
