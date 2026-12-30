/**
 * The question card under a finished stage is the one place to go on from it. What the line above the message box
 * would say beside that (`NextStageLine`, closed meanwhile) stands here, quietly: what a screen still lacks, or what
 * the AI does first when the user goes on. While the plan asks about a change, the card waits for that answer.
 *
 * A context, because it belongs to one card and would otherwise pass through every memoized message.
 */
import { createContext } from 'react';
import { useT } from '../../i18n';
import styles from './StageCardNote.module.css';

export interface StageCard {
  /** The reply that asks. */
  messageId: string;
  note: string | null;
  /** The plan asks something above the message box, and that comes first. */
  held: boolean;
  /** Opens the Plan page at the stage's screens. Only with a note about them. */
  onSeeLacks?: (() => void) | undefined;
}

export const StageCardContext = createContext<StageCard | null>(null);

export function StageCardNote({ card }: { card: StageCard }) {
  const t = useT();
  if (!card.note) return null;
  return (
    <p className={styles.note} data-testid="stage-card-note">
      {card.note}
      {card.onSeeLacks ? <>{' '}<button type="button" className={styles.see} onClick={card.onSeeLacks}>{t('chat.nextStage.seeLacks')}</button></> : null}
    </p>
  );
}
