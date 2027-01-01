import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { GamePageMessage, GamePageWord } from '@openpixo/contracts';

import { gameFrame, gameHasKeys, gamepadActive } from './game-keys';

/** A page of ours answers at once. One that does not belongs to another dev server, or hangs. */
const ANSWER_MS = 1_000;
const LOOK_MS = 250;
/** How long the daemon waits between making the dev server see an agent run's changes and saying so (`GAME_RUN_REFRESH_SETTLE_MS`). */
const DAEMON_SETTLE_MS = 500;
/** A page is loaded a moment after it asked for its files. */
const LOADING_MS = 1_000;

export interface NewVersion {
  /** Another version of the game is there, and somebody plays the one on screen. Not while the AI is in the middle of the next change: what is there now would take its place. */
  waiting: boolean;
  /** The one on screen was loaded in the middle of a change that still goes on. */
  midChange: boolean;
  /** The error that stopped the game on screen, for the AI. */
  stopped: string | null;
  /** That error kept it from starting at all, as a version does that the AI has half changed. */
  neverStarted: boolean;
  /** The user asks for it: the game is loaded again and gets the keys. */
  take: () => void;
  /** Every loading of the frame, also one the page did by itself. */
  onLoaded: () => void;
}

export function tellGamePage(openpixo: GamePageWord, more: Pick<GamePageMessage, 'asked'> = {}): void {
  gameFrame()?.contentWindow?.postMessage({ openpixo, ...more } satisfies GamePageMessage, '*');
}

/**
 * When the live game is loaded again after its files changed: at once while nobody plays, and only on request under the hands
 * of somebody who does. A page of ours decides that itself (`GamePageMessage`). For any other the view does it after an agent
 * run, and the page's own dev server between, as it always did.
 */
export function useNewVersion({ url, refreshedAt, filesChangedAt, midChange = false, askedAt, keys, held }: {
  url: string | null; refreshedAt: number | undefined; filesChangedAt: number | undefined; midChange?: boolean | undefined; askedAt?: number | undefined; keys: MutableRefObject<boolean>;
  /** The user draws on a picture of the game and comes back to it (`GameMark`). */
  held: MutableRefObject<boolean>;
}): NewVersion & { reloadKey: number; load: () => void } {
  const [reloadKey, setReloadKey] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [stopped, setStopped] = useState<string | null>(null);
  const [neverStarted, setNeverStarted] = useState(false);
  const loadedAt = useRef(0);
  const answeredAt = useRef(0);
  const [loadedHalf, setLoadedHalf] = useState(false);
  const half = useRef(midChange);
  half.current = midChange;
  const onLoaded = useCallback(() => { loadedAt.current = Date.now(); setWaiting(false); setStopped(null); setLoadedHalf(half.current); }, []);
  const load = useCallback(() => { onLoaded(); setReloadKey(value => value + 1); }, [onLoaded]);
  const take = useCallback(() => { keys.current = true; load(); }, [keys, load]);

  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent<Partial<GamePageMessage> | null>) => {
      const frame = gameFrame();
      if (!frame || source !== frame.contentWindow) return;
      const news = data?.openpixo;
      if (news === 'stopped') { setStopped(typeof data?.error === 'string' ? data.error : ''); setNeverStarted(data?.neverStarted === true); }
      if (news === 'goes-on') setStopped(null);
      if (news !== 'waiting' && news !== 'taking') return;
      answeredAt.current = Date.now();
      setWaiting(news === 'waiting');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const shown = useRef({ url, refreshedAt });
  useEffect(() => {
    const before = shown.current;
    shown.current = { url, refreshedAt };
    // A game that has just come on screen was loaded with everything there is.
    if (before.url !== url) { setWaiting(false); setStopped(null); return; }
    if (!url || !refreshedAt || before.refreshedAt === refreshedAt) return;
    // Most of a build's last minutes are checks: the game on screen has long been what the run made.
    if (filesChangedAt !== undefined && loadedAt.current > filesChangedAt + LOADING_MS) return;
    tellGamePage('changed', askedAt === undefined ? {} : { asked: Date.now() - askedAt });
    const toldAt = Date.now();
    const timer = window.setInterval(() => {
      if (answeredAt.current >= toldAt || loadedAt.current >= refreshedAt - DAEMON_SETTLE_MS) window.clearInterval(timer);
      else if (Date.now() - toldAt < ANSWER_MS) return;
      else if (held.current || (gameHasKeys() && document.hasFocus()) || gamepadActive()) setWaiting(true);
      else load();
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  // Not `askedAt`: a message sent later has nothing to do with this version.
  }, [url, refreshedAt, filesChangedAt, held, load]);

  return { waiting: waiting && !midChange, midChange: loadedHalf && midChange, stopped, neverStarted, take, onLoaded, reloadKey, load };
}
