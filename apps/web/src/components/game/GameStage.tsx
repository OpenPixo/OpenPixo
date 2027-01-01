import { Button } from '@openpixo/components';
import type { GameEngineId, GamePageMessage } from '@openpixo/contracts';
import { LoaderCircle, Play } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';

import { useT } from '../../i18n';
import { Icon } from '../Icon';
import { giveKeysToGame } from './game-keys';
import type { NewVersion } from './useNewVersion';
import styles from './GameStage.module.css';

export type GameStageContent =
  | { kind: 'live'; url: string; fixedPage: boolean }
  | { kind: 'native'; shot: GameStageShot | null }
  | { kind: 'shot'; shot: GameStageShot }
  /** `runsEmpty`: the game runs, and shows nothing but the starter it was made from. */
  | { kind: 'empty'; runsEmpty?: boolean };

/**
 * A new game that is not there yet. While its plan is being made, all there is to run is the empty starter, and a
 * first-time user of 2026-12-30 who followed "press Run and your game opens here" got a green square on a dark field.
 * The first build then takes half an hour to an hour and a half, and the same line stood there all that time.
 * `building-asks-soon`: it asks which pictures to make first. `asks`: it does, and nothing goes on until the answer. The
 * user before was told to go and do something else, and two minutes later the work stood still over that question.
 */
export type GameNotYet = 'planning' | 'building' | 'building-notifies' | 'building-asks-soon' | 'asks';

/** `asked`: from a check or a replay the user has just started. They look at the picture, so nothing goes over it. */
export interface GameStageShot { src: string; alt: string; asked?: boolean }

/**
 * What the 游戏 stage shows (specs/current/openpixo-game-panel.md §4), in
 * order: a running web game whose URL passed the loopback check plays live;
 * a running game without one (Godot, Unity, desktop builds) is in its own
 * window, so the stage says so over the last screenshot; otherwise the newest
 * screenshot; otherwise the empty state.
 */
export function gameStageContent({ running, liveUrl, shot, engine, starterOnly }: {
  running: boolean; liveUrl: string | null; shot: GameStageShot | null; engine?: GameEngineId;
  /** Nothing of the game exists yet: what runs, and what the AI's own check took a picture of, is the starter's placeholder. */
  starterOnly?: boolean;
}): GameStageContent {
  if (starterOnly && running && liveUrl) return { kind: 'empty', runsEmpty: true };
  if (starterOnly && !running && !shot?.asked) return { kind: 'empty' };
  if (running && liveUrl) return { kind: 'live', url: liveUrl, fixedPage: engine === 'phaser' || engine === 'threejs' };
  if (running) return { kind: 'native', shot };
  if (shot) return { kind: 'shot', shot };
  return { kind: 'empty' };
}

/**
 * The live game runs on a separate loopback origin. Its iframe
 * keeps its place in the tree for as long as the same
 * URL is live, so maximising the panel or switching views never reloads the
 * game. A canvas engine's page never scrolls, whatever the project's own CSS
 * does; a page-based web game may need to.
 */
export function GameStage({ content, onRun, runDisabled, reloadKey = 0, startingLabel, loadingShot, notYet, plan, lookSrc, playable, ring, keys, newVersion, aiWorks, onFix, bare, cover }: {
  content: GameStageContent;
  /**
   * Set while the game is installing or starting. The stage then says so, also over
   * the last picture, instead of offering a second Run button next to the toolbar's Stop.
   */
  startingLabel?: string | undefined;
  /** The game as it was seen last, or the moment it is started at. It stays until the live game has something to show. */
  loadingShot?: string | undefined;
  notYet?: GameNotYet | undefined;
  /** The plan that waits for the user's yes, to read while there is no game. */
  plan?: ReactNode;
  /** The picture the user approved with the plan. The first build takes long, and this is what they are waiting for. */
  lookSrc?: string | undefined;
  /** The AI's last check of the unfinished game passed. A first build takes about an hour, and the game runs long before its end. */
  playable?: boolean;
  /** Absent when this project cannot run here (no Run button then). */
  onRun?: () => void;
  runDisabled?: boolean;
  /** Changing it reloads the live game. */
  reloadKey?: number | string;
  /** The walkthrough's class while it points at the stage. */
  ring?: string | undefined;
  /** Set when the user asked for the game: it gets the keys once it is there. */
  keys?: MutableRefObject<boolean>;
  /** Whether a newer version waits for somebody who plays this one. */
  newVersion?: NewVersion;
  /** The AI is changing the game right now. */
  aiWorks?: boolean;
  /** Has the AI repair the error that stopped the game. Absent while it builds the game, and where nobody can write. */
  onFix?: ((error: string) => void) | undefined;
  /** Nothing of ours lies over the game while its picture is taken. */
  bare?: boolean;
  /** Lies over the whole stage (`GameMark`). A running game stands still out of sight meanwhile and goes on afterwards. */
  cover?: ReactNode;
}) {
  const t = useT();
  const ownKeys = useRef(false);
  const [lostLook, setLostLook] = useState<string>();
  const look = content.kind === 'empty' && notYet && notYet !== 'planning' && lookSrc !== lostLook ? lookSrc : undefined;
  const dimmed = content.kind === 'shot' && (Boolean(startingLabel) || (Boolean(onRun) && !content.shot.asked));
  // A game runs long before it is made, and looks finished then. Its faults of that hour are not the game's.
  const building = notYet?.startsWith('building') === true;
  const stopped = newVersion?.stopped ?? null;
  const [sent, setSent] = useState<string | null>(null);
  // A picture somebody took of the empty starter says less than the plan.
  if (plan && notYet === 'planning' && !startingLabel && (content.kind === 'empty' || (content.kind === 'shot' && !content.shot.asked))) {
    return <div className={styles.stage} data-testid="panel-game-stage" data-stage="plan">{plan}</div>;
  }
  return <>
  {building && content.kind === 'live' ? <p key="building" className={styles.building} role="note">{t('panel.game.stillBuildingNote')}</p>
  : content.kind === 'live' && newVersion?.midChange && stopped === null ? <p key="building" className={styles.building} role="note" data-testid="panel-game-loaded-mid-change">{t('panel.game.midChangeNote')}</p> : null}
  <div key="stage" className={ring ? `${styles.stage} ${ring}` : styles.stage} data-testid="panel-game-stage" data-stage={content.kind} data-bare={bare || undefined} data-covered={cover ? true : undefined}>
    {content.kind === 'live' ? <GameFrame key={`${content.url}#${reloadKey}`} url={content.url} fixedPage={content.fixedPage} keys={keys ?? ownKeys} onLoaded={newVersion?.onLoaded} shot={loadingShot} /> : null}
    {content.kind === 'shot' || (content.kind === 'native' && content.shot) ? (
      <img className={dimmed ? `${styles.shot} ${styles.dimmed}` : styles.shot} src={content.kind === 'shot' ? content.shot.src : content.shot!.src}
        alt={content.kind === 'shot' ? content.shot.alt : content.shot!.alt} data-testid="panel-game-shot" />
    ) : null}
    {/* A picture of the game looks exactly like the game. Until it runs, the middle of it says what it is. */}
    {content.kind === 'shot' && startingLabel ? <div className={styles.overShot} data-starting="true">
      <p className={styles.startingShot}><LoaderCircle size={16} aria-hidden="true" className={styles.spinner} />{startingLabel}</p>
    </div> : null}
    {content.kind === 'shot' && onRun && !startingLabel ? (content.shot.asked
      ? <Button size="sm" variant="primary" className={styles.runBeside} disabled={runDisabled} onClick={onRun}><Play size={13} aria-hidden="true" />{t('gameRun.run')}</Button>
      : <div className={styles.overShot}>
        <Button variant="primary" className={styles.playShot} disabled={runDisabled} onClick={onRun}><Play size={16} aria-hidden="true" />{t('gameRun.run')}</Button>
      </div>) : null}
    {content.kind === 'native' ? <div className={styles.native} data-has-shot={content.shot ? true : undefined} role="status">
      <Icon name="external-link" size={16} className={styles.icon} />
      <p className={styles.title}>{t('panel.game.nativeWindow')}</p>
      <p className={styles.body}>{t(content.shot ? 'panel.game.nativeWindowShot' : 'panel.game.nativeWindowNoShot')}</p>
    </div> : null}
    {look ? <img className={`${styles.shot} ${styles.dimmed}`} src={look} alt="" data-testid="panel-game-look" onError={() => setLostLook(look)} /> : null}
    {content.kind === 'empty' && startingLabel ? <div className={look ? `${styles.empty} ${styles.overLook}` : styles.empty} data-starting="true">
      <LoaderCircle size={20} aria-hidden="true" className={`${styles.icon} ${styles.spinner}`} />
      <p className={styles.title}>{startingLabel}</p>
    </div> : null}
    {content.kind === 'empty' && !startingLabel && notYet ? <div className={look ? `${styles.empty} ${styles.overLook}` : styles.empty} data-not-yet={notYet}>
      {look ? null : <Icon name="play" size={20} className={styles.icon} />}
      <p className={styles.title}>{t(look ? 'panel.game.lookTitle' : 'panel.game.notYetTitle')}</p>
      <p className={styles.body}>{t(notYet === 'planning' ? 'panel.game.planningBody' : notYet === 'asks' ? 'panel.game.asksBody' : content.runsEmpty ? 'panel.game.runsEmptyBody' : 'panel.game.buildingBody')}</p>
      {notYet === 'building-notifies' || notYet === 'building-asks-soon'
        ? <p className={styles.body}>{t(notYet === 'building-notifies' ? 'panel.game.buildingNotice' : 'panel.game.asksSoonNotice')}</p> : null}
    </div> : null}
    {content.kind === 'live' && stopped !== null && newVersion?.neverStarted && aiWorks ? <p className={styles.starterNote} role="status" data-testid="panel-game-mid-change">{t('panel.game.midChangeNote')}</p>
    : content.kind === 'live' && newVersion && stopped !== null ? <div className={`${styles.starterNote} ${styles.newVersion}`} role="alert" data-testid="panel-game-stopped">
      <span>{t('panel.game.stoppedNote')}</span>
      <Button size="sm" variant="secondary" onClick={newVersion.take}>{t('panel.game.stoppedAgain')}</Button>
      {onFix && sent !== stopped ? <Button size="sm" variant="primary" onClick={() => { setSent(stopped); onFix(errorForAi(stopped)); }}>{t('panel.game.stoppedFix')}</Button> : null}
    </div> : null}
    {notYet === 'planning' && !newVersion?.waiting && (content.kind === 'live' || content.kind === 'shot') ? <p className={styles.starterNote} role="note">{t('panel.game.starterNote')}</p> : null}
    {notYet && notYet !== 'planning' && content.kind === 'shot' && (playable || building) && onRun && !startingLabel
      ? <p className={styles.starterNote} role="note" data-half-done="true">{t(playable ? 'panel.game.halfDoneNote' : 'panel.game.stillBuildingNote')}</p> : null}
    {content.kind === 'empty' && !startingLabel && !notYet ? <div className={styles.empty}>
      <Icon name="play" size={20} className={styles.icon} />
      <p className={styles.title}>{t('panel.game.emptyTitle')}</p>
      {onRun ? <Button size="sm" variant="primary" className={styles.run} disabled={runDisabled} onClick={onRun}>
        <Play size={13} aria-hidden="true" />{t('gameRun.run')}
      </Button> : null}
    </div> : null}
    {cover}
  </div>
  </>;
}

/** Where in the game's own files, without the address it is played from. */
const errorForAi = (error: string) => error.replaceAll(/https?:\/\/[^/\s)]+\//g, '').replaceAll(/\?[\w=&.%-]*(?=:\d)/g, '');

/** A page of ours has said by then that it loads. One of another dev server never says anything. */
const LOADS_BY_MS = 500;
/** Whatever such a page shows after that is what there is to see. */
const LOADED_BY_MS = 30_000;

/**
 * One loading of the game. The next one takes its place, and keeps the keys if this one had them.
 * A game shows nothing while it loads its pictures: up to ten seconds of a dark field after Run, seen by a first-time user on
 * 2026-12-31. Until its page says that there is something to see, its last picture stays, and the mouse and keys go through.
 */
function GameFrame({ url, fixedPage, keys, onLoaded, shot }: { url: string; fixedPage: boolean; keys: MutableRefObject<boolean>; onLoaded: (() => void) | undefined; shot: string | undefined }) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [shows, setShows] = useState(false);
  const ours = useRef(false);
  const timer = useRef<number>();
  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent<Partial<GamePageMessage> | null>) => {
      if (!frame.current || source !== frame.current.contentWindow) return;
      if (data?.openpixo === 'loads') ours.current = true;
      if (data?.openpixo === 'shows' || data?.openpixo === 'stopped') setShows(true);
    };
    window.addEventListener('message', onMessage);
    const last = window.setTimeout(() => setShows(true), LOADED_BY_MS);
    return () => { window.removeEventListener('message', onMessage); window.clearTimeout(last); window.clearTimeout(timer.current); };
  }, []);
  useLayoutEffect(() => {
    const own = frame.current;
    return () => { if (own && document.activeElement === own) keys.current = true; };
  }, [keys]);
  return <><iframe ref={frame} className={styles.frame} title={t('gameRun.preview')}
    sandbox="allow-scripts allow-same-origin allow-pointer-lock" referrerPolicy="no-referrer"
    allow="fullscreen; gamepad; camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'"
    scrolling={fixedPage ? 'no' : undefined} data-testid="panel-game-frame" src={url}
    onLoad={() => {
      onLoaded?.(); if (keys.current) { keys.current = false; giveKeysToGame(frame.current); }
      timer.current = window.setTimeout(() => { if (!ours.current) setShows(true); }, LOADS_BY_MS);
    }} />
    {shows ? null : <div className={styles.loading} role="status" data-testid="panel-game-loading">
      {shot ? <img className={`${styles.shot} ${styles.dimmed}`} src={shot} alt="" /> : null}
      <p className={styles.startingShot}><LoaderCircle size={16} aria-hidden="true" className={styles.spinner} />{t('gameRun.status.starting')}</p>
    </div>}</>;
}
