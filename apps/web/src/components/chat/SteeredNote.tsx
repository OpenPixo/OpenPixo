import type { useT } from '../../i18n';
import styles from './SteeredNote.module.css';

/**
 * A line under a user's message that needs one. A message passed into a running turn stands below the reply that took
 * it in, and above the next one. The one that starts a fresh look at a stage came from the app: its reader did not write
 * it, and may not know that the game is there to play.
 */
export function SteeredNote({ t, freshLook = false }: { t: ReturnType<typeof useT>; freshLook?: boolean }) {
  return <span className={styles.note}>{t(freshLook ? 'chat.freshLook' : 'chat.steeredInto')}</span>;
}
