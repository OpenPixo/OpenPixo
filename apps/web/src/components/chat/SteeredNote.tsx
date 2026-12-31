import type { useT } from '../../i18n';
import styles from './SteeredNote.module.css';

/** The line under a message passed into a running turn: it stands below the reply that took it in, and above the next one. */
export function SteeredNote({ t }: { t: ReturnType<typeof useT> }) {
  return <span className={styles.note}>{t('chat.steeredInto')}</span>;
}
