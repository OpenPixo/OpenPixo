import { Button } from '@openpixo/components';
import { GAME_MARK_DIR } from '@openpixo/contracts';
import { isOpenPixoHostAvailable } from '@openpixo/host';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';

import { useT } from '../../i18n';
import { uploadProjectFiles } from '../../providers/registry';
import type { ChatAttachment } from '../../types';
import { Icon } from '../Icon';
import { gameFrame, giveKeysToGame } from './game-keys';
import { markedPictureFile, PEN, penWidths, pointInPicture, shownGamePicture, strokePath, takeGamePicture, type GamePicture, type Stroke } from './game-mark';
import type { GameStageContent } from './GameStage';
import { tellGamePage } from './useNewVersion';
import styles from './GameMark.module.css';

/** Sends the user's words and the picture to the AI. */
export type ShowAi = (text: string, attachments: ChatAttachment[]) => void | Promise<void>;
export type GameMark = ReturnType<typeof useGameMark>;

/**
 * "This up here is cut off." Somebody who plays their game sees what is wrong and has no word for it, and showing it took
 * Windows' own screenshot keys. One press holds the picture of this moment, they draw on it, write what they want below it and
 * send. Everything happens on the picture: going over to the message box would cost a step, and take the picture away while they
 * describe it.
 */
export function useGameMark({ projectId, content, held, onShowAi }: {
  projectId: string;
  content: GameStageContent;
  /** Set while they are at it: the game they come back to must not be loaded anew by then. */
  held: MutableRefObject<boolean>;
  /** Absent while there is nobody to tell: a plan is being made, or this viewer may not write. */
  onShowAi?: ShowAi | undefined;
}) {
  const [picture, setPicture] = useState<(GamePicture & { live: boolean }) | null>(null);
  const [taking, setTaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const byMouse = useRef(false);
  const shot = content.kind === 'shot' || content.kind === 'native' ? content.shot : null;
  // A browser cannot see into the running game. A picture on the stage is an ordinary file.
  const possible = content.kind === 'live' ? isOpenPixoHostAvailable() : shot !== null;

  const open = async () => {
    if (taking) return;
    setTaking(true);
    setFailed(false);
    try {
      const frame = gameFrame();
      const taken = shot ? await shownGamePicture(shot.src) : frame ? await takeGamePicture(frame) : null;
      if (taken) setPicture({ ...taken, live: !shot });
      else setFailed(true);
    } catch (error) {
      console.warn('No picture of the game', error);
      setFailed(true);
    } finally {
      setTaking(false);
    }
  };
  const close = useCallback(() => setPicture(null), []);
  const toggle = (event: { detail: number }) => {
    // Enter and Space make a click without a `detail`.
    byMouse.current = event.detail > 0;
    if (picture) close(); else void open();
  };

  const busy = taking || picture !== null;
  useEffect(() => {
    if (!busy) return;
    held.current = true;
    tellGamePage('hold');
    return () => { held.current = false; tellGamePage('free'); };
  }, [busy, held]);
  // Afterwards they play on, or, with the keyboard, stand where they were.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (picture) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (!(byMouse.current && giveKeysToGame())) button.current?.focus();
  }, [picture]);

  return { projectId, onShowAi, available: Boolean(onShowAi) && (possible || picture !== null), button, picture, taking, failed, toggle, close };
}

export function GameMarkButton({ mark }: { mark: GameMark }) {
  const t = useT();
  if (!mark.available) return null;
  return <Button ref={mark.button} size="sm" variant="secondary" className={`${styles.button} ${styles.open}`} disabled={mark.taking} aria-pressed={mark.picture !== null}
    title={t('panel.game.markTip')} data-testid="game-mark" onClick={mark.toggle}>
    <span><Icon name="pencil" size={13} /></span><span>{t('panel.game.mark')}</span>
  </Button>;
}

/** Over the whole stage. The game waits out of sight below it (`GameStage`). */
export function GameMarkSheet({ mark: { picture, projectId, onShowAi, close } }: { mark: GameMark }) {
  const t = useT();
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const drawing = useRef(false);
  const words = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { words.current?.focus(); }, []);
  if (!picture || !onShowAi) return null;

  const undo = () => setStrokes((all) => all.slice(0, -1));
  const spot = (event: PointerEvent<SVGSVGElement>) => pointInPicture(event, event.currentTarget.getBoundingClientRect(), picture);
  const begin = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || sending) return;
    // The line goes on when the hand slips off the picture.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drawing.current = true;
    const point = spot(event);
    setStrokes((all) => [...all, [point]]);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return;
    const point = spot(event);
    setStrokes((all) => [...all.slice(0, -1), [...(all[all.length - 1] ?? []), point]]);
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    words.current?.focus();
  };

  const wish = text.trim();
  const send = async () => {
    if (!wish || sending) return;
    setSending(true);
    setFailed(false);
    try {
      const { uploaded } = await uploadProjectFiles(projectId, [await markedPictureFile(picture, strokes)], GAME_MARK_DIR);
      if (uploaded.length) {
        close();
        void onShowAi(wish, uploaded);
        return;
      }
    } catch (error) {
      console.warn('The marked picture was not saved', error);
    }
    setFailed(true);
    setSending(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    // While Chinese is being typed, Enter and Esc belong to the list of characters.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!sending) close();
    } else if (event.key === 'Enter' && !event.shiftKey && event.target === words.current) {
      event.preventDefault();
      void send();
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !text && strokes.length) {
      event.preventDefault();
      undo();
    }
  };

  const { width, height } = picture, widths = penWidths(picture);
  return <form className={styles.sheet} tabIndex={-1} aria-label={t('panel.game.mark')} data-testid="game-mark-sheet"
    onKeyDown={onKeyDown} onSubmit={(event: FormEvent) => { event.preventDefault(); void send(); }}>
    <div className={styles.head}>
      <p className={styles.hint}>{t(picture.live ? 'panel.game.markHint' : 'panel.game.markHintLast')}</p>
      <Button size="sm" variant="ghost" className={styles.button} disabled={!strokes.length || sending} title={t('panel.game.markUndoTip')}
        data-testid="game-mark-undo" onClick={() => { undo(); words.current?.focus(); }}>
        <Icon name="undo" size={13} />{t('panel.game.markUndo')}
      </Button>
      <Button size="sm" variant="ghost" className={styles.button} disabled={sending} title={t('panel.game.markCancelTip')} data-testid="game-mark-cancel" onClick={close}>
        <Icon name="close" size={13} />{t('common.cancel')}
      </Button>
    </div>
    {/* A press on the picture leaves the cursor in the words, so they draw and then type. */}
    <svg className={styles.picture} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t('panel.game.markPicture')} data-testid="game-mark-picture"
      onMouseDown={(event) => event.preventDefault()} onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <image href={picture.src} width={width} height={height} />
      <svg width={width} height={height} fill="none" strokeLinecap="round" strokeLinejoin="round">
        {(['rim', 'line'] as const).map((part) => <g key={part} stroke={PEN[part]} strokeWidth={widths[part]} data-part={part}>
          {strokes.map((stroke, index) => <path key={index} d={strokePath(stroke)} />)}
        </g>)}
      </svg>
    </svg>
    {failed ? <p className={styles.failed} role="alert">{t('panel.game.markFailed')}</p> : null}
    <div className={styles.foot}>
      <textarea ref={words} className={styles.words} rows={1} value={text} readOnly={sending} aria-label={t('panel.game.markWords')}
        placeholder={t('panel.game.markPlaceholder')} data-testid="game-mark-words" onChange={(event) => setText(event.target.value)} />
      <Button type="submit" size="sm" variant="primary" className={styles.send} disabled={!wish || sending} aria-busy={sending} data-testid="game-mark-send">
        <Icon name="send" size={13} />{t(sending ? 'panel.game.markSending' : 'panel.game.markSend')}
      </Button>
    </div>
  </form>;
}
