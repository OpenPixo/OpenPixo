/** A message the app wrote for the user when they pressed a button: it stands as that button, with the words one click away. */
import type { useT } from '../../i18n';
import type { AppAsk } from '../../runtime/chat/app-ask';
import styles from './FreshLookMessage.module.css';

export function AppAskMessage({ ask, content, t }: { ask: AppAsk; content: string; t: ReturnType<typeof useT> }) {
  return (
    <div className={styles.card} data-testid="app-ask-message">
      <strong className={styles.ask}>{ask.title}</strong>
      {ask.note ? <p className={styles.note}>{ask.note}</p> : null}
      <details>
        <summary>{t('chat.freshLook.words')}</summary>
        <p>{content}</p>
      </details>
    </div>
  );
}
