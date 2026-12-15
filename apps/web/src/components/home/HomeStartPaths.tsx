import { Gamepad2 } from 'lucide-react';
import { useT } from '../../i18n';
import styles from './HomeStartPaths.module.css';

/** The sample starts the walkthrough until it has been completed. */
export function HomeStartPaths({ guide, busy, onStart, className }: {
  guide: boolean;
  busy: boolean;
  onStart: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <button type="button" className={[styles.tile, className].join(' ')} data-path={guide ? 'guide' : 'sample'}
      disabled={busy} aria-busy={busy || undefined} onClick={onStart}>
      <span className={styles.icon} aria-hidden="true"><Gamepad2 size={18} /></span>
      <span className={styles.title}>{t(guide ? 'home.paths.guideTitle' : 'home.paths.sampleTitle')}</span>
      <span className={styles.body}>{busy ? t('home.paths.busy') : t(guide ? 'home.paths.guideBody' : 'home.paths.sampleBody')}</span>
      <span className={styles.cost}>{t(guide ? 'home.paths.guideCost' : 'home.paths.instant')}</span>
    </button>
  );
}
