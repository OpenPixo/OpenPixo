/**
 * The first message of a fresh look at a finished stage (`renderFreshLookKickoff`). The app wrote it for the agent, and it
 * is the first thing on screen when a stage is done: the window has just left the conversation that said so. So it is told
 * as what it is for the user. The game is ready, how to play it is one click away, and the AI goes on by itself.
 *
 * What the AI does by itself leaves the way the game plays alone. A round of its own, after which it may change that, is
 * the user's to ask for: the second button sends it as a message in this conversation, and it waits its turn there.
 */
import { createContext, useContext } from 'react';
import { Button } from '@openpixo/components';
import { freshLookStage } from '@openpixo/contracts';
import type { useT } from '../../i18n';
import { translateForAsk } from '../../runtime/chat/app-ask';
import styles from './FreshLookMessage.module.css';

/** Opens the conversation that built the stage. A context, as with `StageCardContext`. */
export const StageEndContext = createContext<(() => void) | null>(null);

/** Sends the AI the wish for a round of its own. Null where that cannot be asked for, or was already. */
export const PlayRoundContext = createContext<((message: string) => void) | null>(null);

/**
 * The conversation the button asked for. It opens at the start of its answer, which says how to play, and not at the
 * question below it. Kept outside React, because the chat is built anew for every conversation.
 */
let askedForAnswer: string | null = null;
export function openAtAnswer(conversationId: string): void {
  askedForAnswer = conversationId;
}
/** True once, for the conversation that was asked for. */
export function takeOpenAtAnswer(conversationId: string | null): boolean {
  if (askedForAnswer === null || askedForAnswer !== conversationId) return false;
  askedForAnswer = null;
  return true;
}

export function FreshLookMessage({ content, t }: { content: string; t: ReturnType<typeof useT> }) {
  const openStageEnd = useContext(StageEndContext);
  const playRound = useContext(PlayRoundContext);
  const { stage, total } = freshLookStage(content) ?? { stage: 1, total: null };
  return (
    <div className={styles.card} data-testid="fresh-look-message">
      <strong className={styles.title}>{total === 1 ? t('chat.freshLook.ready') : t('chat.freshLook.stageReady', { stage })}</strong>
      {openStageEnd ? <Button size="sm" variant="secondary" onClick={openStageEnd}>{t('chat.freshLook.howToPlay')}</Button> : null}
      <p>{t('chat.freshLook.goesOn')}</p>
      {total !== null && stage < total ? <p>{t('chat.freshLook.thenNext', { stage: stage + 1 })}</p> : null}
      {playRound ? (
        <div className={styles.offer}>
          {/* In the language of the look itself: while it runs, no reply tells which one that is. */}
          <Button size="sm" variant="secondary" onClick={() => playRound(translateForAsk([{ role: 'assistant', content }], t)('chat.freshLook.playMessage', { stage }))}>{t('chat.freshLook.play')}</Button>
          <p>{t('chat.freshLook.playHint')}</p>
        </div>
      ) : null}
      <details>
        <summary>{t('chat.freshLook.words')}</summary>
        <p>{content}</p>
      </details>
    </div>
  );
}
