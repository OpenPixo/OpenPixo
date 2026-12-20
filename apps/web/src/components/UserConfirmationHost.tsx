import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '@openpixo/components';
import type { UserConfirmationRefusal } from '@openpixo/contracts';
import { useT } from '../i18n';
import type { Dict } from '../i18n/types';
import {
  answerUserConfirmationRefusal,
  useUserConfirmationState,
  type UserConfirmationRefusalPrompt,
} from '../providers/user-confirmation';
import { Icon } from './Icon';
import styles from './UserConfirmationHost.module.css';

const REFUSAL_TITLE: Record<UserConfirmationRefusal, keyof Dict> = {
  denied: 'approval.refused.denied',
  timeout: 'approval.refused.timeout',
  busy: 'approval.refused.busy',
  unavailable: 'approval.refused.unavailable',
};

/**
 * Mounted once for the whole app. While a request waits on the OpenPixo system
 * dialog it says so above every screen and dialog; when the user did not
 * confirm, it shows the daemon's reason and offers to send the request again
 * (`confirmAsUser`). Screens keep their own errors for when the user cancels.
 */
export function UserConfirmationHost() {
  const t = useT();
  const { waiting, refusal } = useUserConfirmationState();
  // Keep the last refusal on screen while its dialog plays its exit.
  const shown = useRef<UserConfirmationRefusalPrompt | null>(null);
  if (refusal) shown.current = refusal;
  const prompt = refusal ?? shown.current;

  return (
    <>
      {waiting && !refusal && typeof document !== 'undefined' ? createPortal(
        <div className={styles.waiting} role="status" aria-live="polite" data-testid="user-confirmation-waiting">
          <span className={styles.icon} aria-hidden><Icon name="spinner" size={14} /></span>
          <div className={styles.text}>
            <strong className={styles.title}>{t('approval.waiting.title')}</strong>
            <span className={styles.body}>{t('approval.waiting.body')}</span>
          </div>
        </div>,
        document.body,
      ) : null}
      <ConfirmDialog
        open={Boolean(refusal)}
        title={t(prompt?.reason ? REFUSAL_TITLE[prompt.reason] : 'approval.refused.title')}
        confirmLabel={t('approval.refused.retry')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => { if (refusal) answerUserConfirmationRefusal(true, refusal.id); }}
        // Runs after the exit animation; the id keeps it from answering a newer refusal.
        onCancel={() => { if (prompt) answerUserConfirmationRefusal(false, prompt.id); }}
      >
        <p className={styles.explanation}>{t('approval.refused.body')}</p>
        {prompt?.action ? (
          <p className={styles.request}>{t('approval.refused.request', { action: prompt.action.replaceAll('-', ' ') })}</p>
        ) : null}
        {prompt?.message ? <p className={styles.reason}>{prompt.message}</p> : null}
      </ConfirmDialog>
    </>
  );
}
