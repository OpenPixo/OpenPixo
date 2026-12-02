import { useState } from 'react';
import { Button } from '@openpixo/components';
import type { MotionCharacter, MotionMode } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { deleteMotion, motionPoster } from '../../providers/motion';
import { codeText } from './motion-text';
import { megabytes } from './MotionDetail';
import { MotionProgress } from './MotionProgress';
import styles from './Motion.module.css';

const MODE_BADGE: Record<MotionMode, keyof Dict> = {
  bust: 'motion.badge.bust',
  full: 'motion.badge.full',
  'living-cg': 'motion.badge.livingCg',
};

/** One moving character in the list: its poster, or how far it is, or why it did not work out. */
export function MotionCard({ character: c, onOpen, onDeleted, onChange }: { character: MotionCharacter; onOpen: () => void; onDeleted: () => void; onChange: () => void }) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const badge = <span className={styles.cardBadge} data-testid="motion-card-badge">{t(MODE_BADGE[c.mode ?? 'bust'])}</span>;
  if (c.state === 'ready') {
    return <button type="button" className={styles.card} onClick={onOpen} data-testid="motion-card" data-state="ready" data-mode={c.mode ?? 'bust'}>
      <span className={styles.cardStage}>
        {badge}
        <img className={c.mode === 'living-cg' ? styles.posterCover : styles.poster} src={motionPoster(c.id)} alt="" loading="lazy" draggable={false} />
      </span>
      <h3>{c.name}</h3>
      {c.file && <span className={styles.cardMeta}>{megabytes(c.file.bytes)}</span>}
    </button>;
  }
  return <article className={styles.card} data-testid="motion-card" data-state={c.state} data-mode={c.mode ?? 'bust'}>
    <div className={`${styles.cardStage} ${c.state === 'making' ? styles.cardMaking : styles.cardDown}`}>
      {badge}
      {c.state === 'making' && c.job ? <button type="button" className={styles.cardOpen} onClick={onOpen}><MotionProgress job={c.job} compact /></button>
        : <div className={styles.cardFailed}>
          <strong>{t('motion.state.failed')}</strong>
          <span>{codeText(t, c.job?.errorCode ?? null)}</span>
          <span>{t('motion.creditsBack')}</span>
          <Button size="sm" disabled={removing} onClick={() => { setRemoving(true); deleteMotion(c.id).then(onDeleted, () => { setRemoving(false); onChange(); }); }}>{t('motion.remove')}</Button>
        </div>}
    </div>
    <h3>{c.name}</h3>
    {c.state === 'making' && <span className={styles.cardMeta}>{t('motion.state.making')}</span>}
  </article>;
}
