import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@openpixo/components';
import { gameStartPoints, gameStartUrl } from '@openpixo/contracts';
import { LoaderCircle } from 'lucide-react';
import { useT } from '../../i18n';
import { projectRawUrl } from '../../providers/registry';
import { Icon } from '../Icon';
import { GameRunButton, GameRunNotice, useGameRunController } from '../game/GameRun';
import { GameHudSummary } from '../game/GameHud';
import { GameMapsSummary, useGameMaps } from '../game/GameMaps';
import { GameVerifyNotice, GameVerifySummary, useGameVerify } from '../game/GameVerify';
import { GamePlaytestEditor, GamePlaytestNotice, GamePlaytestSummary, useGamePlaytest } from '../game/GamePlaytest';
import { GameMarkButton, GameMarkSheet, useGameMark, type ShowAi } from '../game/GameMark';
import { gameHasKeys, gamepadActive, giveKeysAfterClick, giveKeysToGame } from '../game/game-keys';
import { useGameHud } from '../game/useGameHud';
import { tellGamePage, useNewVersion } from '../game/useNewVersion';
import { GameViewportSelect } from '../game/GameViewportSelect';
import { GameStage, gameStageContent, type GameNotYet, type GameStageShot } from '../game/GameStage';
import { ShareButton, ShareDialog, useShareAvailable } from '../game/ShareDialog';
import { GameToolbarMenu, type GameToolbarMenuItem } from '../game/GameToolbarMenu';
import { GAME_PLAYTEST_PRESETS, PLAYTEST_PRESET_COPY } from '../game/playtest-presets';
import type { GameViewGuide } from '../first-run/ProjectGuide';
import { listGameTuning } from '../tuning/tuning-api';
import { TuningPanel } from '../tuning/TuningPanel';
import { PanelSheet } from './PanelSheet';
import { GAME_SPLIT_PROPERTY, GameSplitHandle } from './GameSplitHandle';
import { clampGameSplit, GAME_SPLIT_DEFAULT, readGameSplit, writeGameSplit } from './game-split';
import toolbar from './ViewToolbar.module.css';
import styles from './GameView.module.css';

/** A moment of the game the user starts from. Another `start` is another start, also at the same moment. */
export interface GameStart { name: string; opensAt: string; start: number }

/** What ProjectView tells the 游戏 view about the project's game controls. */
export interface GameViewControls {
  /** False hides Verify and Playtest; every project has a folder they can read. */
  verifyAvailable: boolean;
  /** A request from the composer's slash commands: start this action (or, for a playtest, open its menu), once per nonce. */
  startRequest: { kind: 'run-game' | 'verify' | 'playtest'; nonce: number } | null;
  /** The first-login walkthrough, while one of its steps is in the game. */
  guide?: GameViewGuide;
}

/**
 * 游戏 view (specs/current/openpixo-game-panel.md §4): Run / Stop, Verify and
 * Playtest in the toolbar; their guidance inline below it; the stage; the
 * last verify and playtest; tuning and logs in disclosures. While one of those
 * is open, a divider between the stage and the bottom area sets their heights
 * (game-split.ts; remembered per viewer). The playtest script
 * editor opens as a sheet over the view; Share, for web games, opens its dialog.
 *
 * Always mounted (hidden while another view or a stack item shows), so a
 * running game keeps its iframe, polling continues and starter requests are
 * consumed whichever view is showing. Without `controls` the toolbar is
 * empty and nothing is read from the game endpoints.
 */
export function GameView({
  projectId,
  projectName,
  hidden,
  controls,
  viewerOnly,
  probeHeld,
  refreshKey,
  agentRunning,
  askedAt,
  notYet,
  plan,
  look,
  startPoints = NO_POINTS,
  startAt = null,
  onStartAt,
  playAsked = 0,
  onShowAi,
  onOpenEngineSettings,
  onOpenAccount,
  onOpenFileAtLine,
  onRefreshFiles,
}: {
  projectId: string;
  /** Seeds the title of a game's public link. */
  projectName?: string;
  /** True while another view, or an item on this view's stack, is showing. */
  hidden: boolean;
  controls?: GameViewControls;
  viewerOnly?: boolean;
  /** The project row is not on the daemon yet: read nothing. */
  probeHeld?: boolean;
  /** Re-probe tuning when the project's files change. */
  refreshKey?: number;
  /** An agent turn is in flight in this project: it may start or stop the game, so watch the run closely. */
  agentRunning?: boolean;
  /** When the user last wrote to the AI. */
  askedAt?: number | undefined;
  /** A new game that is still being planned or built for the first time. */
  notYet?: GameNotYet | undefined;
  /** The plan that waits for the user's yes (`PlanDraft`). */
  plan?: ReactNode;
  /** The picture the user approved with the plan, by its path in the project. */
  look?: string | undefined;
  /** The moments of the game it can be started at (`gameStartPoints`). */
  startPoints?: ReturnType<typeof gameStartPoints>;
  startAt?: GameStart | null;
  /** Null: from the beginning. */
  onStartAt?: ((point: Pick<GameStart, 'name' | 'opensAt'> | null) => void) | undefined;
  /** Goes up when the plan page asks for the game. */
  playAsked?: number;
  /** Sends the AI a picture of the game that the user drew on, with their words. */
  onShowAi?: ShowAi | undefined;
  onOpenEngineSettings?: () => void;
  onOpenAccount?: () => void;
  onOpenFileAtLine: (path: string, line: number) => void;
  onRefreshFiles: () => Promise<void>;
}) {
  const t = useT();
  const held = probeHeld === true;
  // Keep the workbench geometry stable while the daemon creates the row.
  // The controls reserve their normal space, with probes and actions off.
  const showRun = Boolean(controls);
  const runEnabled = showRun && !held;
  const verifyEnabled = Boolean(controls?.verifyAvailable) && !held;
  const start = controls?.startRequest ?? null;
  const run = useGameRunController({ projectId, hidden, enabled: runEnabled, startRequest: start?.kind === 'run-game' ? start.nonce : 0, agentRunning: agentRunning === true });
  // The game gets the keys when the user asks for it. The walkthrough waits for their own click into it, as a sign that they play.
  const keys = useRef(false);
  const guided = Boolean(controls?.guide);
  const play = () => { keys.current = !guided; onStartAt?.(null); run.start(); };
  const starts = useRef(startAt);
  useEffect(() => {
    if (!startAt || starts.current === startAt) return;
    starts.current = startAt;
    keys.current = !guided;
    if (!run.url && runEnabled) run.start();
  });
  const played = useRef(playAsked);
  useEffect(() => {
    if (played.current === playAsked || !runEnabled) return;
    played.current = playAsked;
    keys.current = !guided;
    onStartAt?.(null);
    if (!run.url) run.start();
  });
  const liveUrl = run.url && startAt ? gameStartUrl(run.url, startAt.opensAt, startAt.start) : run.url;
  const playRequest = start?.kind === 'run-game' ? start.nonce : 0;
  useEffect(() => { if (playRequest && !guided && !giveKeysToGame()) keys.current = true; }, [playRequest, guided]);
  useEffect(() => { if (playRequest) onStartAt?.(null); }, [playRequest, onStartAt]);
  // Playtests own the chosen screen size; Run + screenshot uses the same one.
  const playtest = useGamePlaytest({ projectId, enabled: verifyEnabled });
  const verify = useGameVerify({ projectId, replayAt: playtest.completedAt, filesKey: refreshKey, watch: !!agentRunning && !hidden, enabled: verifyEnabled, startRequest: start?.kind === 'verify' ? start.nonce : 0, viewport: playtest.viewport });
  const maps = useGameMaps(projectId, verifyEnabled && !hidden, refreshKey ?? 0);
  // While the game is still planned or built for the first time, there is no fight to dress.
  const hudEnabled = verifyEnabled && notYet === undefined;
  // It tells what the last playtest showed, and an agent's is there by the end of its turn.
  const hud = useGameHud(projectId, hudEnabled && !hidden, [refreshKey, playtest.completedAt, agentRunning].join());
  const lastPlaytest = useRef<HTMLDivElement>(null);
  const showPlaytest = () => {
    const row = lastPlaytest.current?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (row?.getAttribute('aria-expanded') === 'false') row.click();
    row?.scrollIntoView?.({ block: 'start' });
    row?.focus({ preventScroll: true });
  };
  const [editorOpen, setEditorOpen] = useState(false);
  const shareAvailable = useShareAvailable(projectId, runEnabled && !viewerOnly, refreshKey ?? 0);
  const [shareOpen, setShareOpen] = useState(false);
  const now = useClock(!hidden && (verify.completedAt !== undefined || playtest.completedAt !== undefined));
  // Editable projects can start a data table before the first tunable parameter exists.
  const canEditContent = runEnabled && !viewerOnly;
  const hasParameters = useHasTuningParameters(projectId, held || canEditContent, refreshKey ?? 0);
  const hasTuning = canEditContent || hasParameters || (held && showRun);
  const [tuningOpen, setTuningOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const marking = useRef(false);
  const version = useNewVersion({ url: liveUrl, refreshedAt: run.run.refreshedAt, filesChangedAt: run.run.filesChangedAt, midChange: run.run.midChange, askedAt, keys, held: marking });
  const guide = controls?.guide;
  // A step that points at a setting opens 调参 for it; the user can still close it.
  const guideTuningKey = guide?.tuning?.key ?? null;
  useEffect(() => { if (guideTuningKey) setTuningOpen(true); }, [guideTuningKey]);
  useGamePlayed(!hidden && run.url ? guide?.onPlayed ?? null : null);
  // The divider exists while a bottom section is open; closed, the stage takes the room the rows leave.
  const splitOpen = (hasTuning && tuningOpen) || (Boolean(run.run.logTail) && logsOpen);
  const split = useGameSplit();

  const shot = newestShot(verify, playtest, t);
  const startImage = startAt ? startPoints.find(({ opensAt }) => opensAt === startAt.opensAt)?.image : undefined;
  const stage = gameStageContent({
    running: run.run.status === 'running' || run.url !== null,
    liveUrl,
    shot,
    engine: run.run.engine,
    starterOnly: notYet !== undefined && notYet !== 'planning' && run.run.starterOnly === true,
  });
  const mark = useGameMark({ projectId, content: stage, held: marking, onShowAi: runEnabled && !viewerOnly && notYet !== 'planning' ? onShowAi : undefined });
  // The agent checks its work halfway, on a new game as on a change, and a red "failed" then is no verdict on the game.
  // Its last check stands once the turn ends. A check the user started shows at once.
  const unfinishedCheck = (notYet !== undefined || agentRunning === true) && !verify.fresh && !!verify.result && verify.result.status !== 'passed';
  const busy = playtest.busy || verify.busy || run.installing || run.run.status === 'starting';
  const calm = !busy && !mark.failed && ['idle', 'running', 'exited'].includes(run.run.status);
  const newer = stage.kind === 'live' && version.waiting && version.stopped === null;
  const statusText = playtest.busy ? t('gamePlaytest.running') : verify.busy ? t('gameVerify.running') : mark.failed ? t('panel.game.markNoPicture') : run.statusLabel;

  const points = onStartAt && runEnabled ? startPoints : NO_POINTS;
  const playtestItems: GameToolbarMenuItem[] = [
    ...points.map((point, i) => ({
      id: `start-${i}`,
      label: point.name,
      ...(point.image ? { image: `${verify.base}/${point.image}` } : {}),
      ...(i ? {} : { heading: t('panel.game.startHere') }),
      disabled: run.installing || !!run.busy,
      onSelect: () => onStartAt!(point),
    })),
    ...GAME_PLAYTEST_PRESETS.map((info, i) => ({
      id: info.id,
      ...(i ? {} : { heading: t('panel.game.computerPlays'), separated: points.length > 0 }),
      label: t(PLAYTEST_PRESET_COPY[info.id].name),
      hint: t('gamePlaytest.presetSeconds', { s: info.durationMs / 1000 }),
      onSelect: () => { void playtest.runPreset(info.id); },
    })),
    { id: 'edit', label: t('panel.game.editScript'), separated: true, onSelect: () => setEditorOpen(true) },
    { id: 'capture', label: t('gameVerify.capture'), disabled: verify.busy, onSelect: () => { void verify.verify(true); } },
  ];

  return (
    <div className={toolbar.view} hidden={hidden} data-testid="panel-game-view" aria-busy={held || undefined}>
      <div className={toolbar.toolbar} role="toolbar" aria-label={t('panel.game.toolbar')}>
        {showRun ? <GameRunButton controller={run} disabled={held} onStart={play} /> : null}
        <GameMarkButton mark={mark} />
        {controls?.verifyAvailable ? (
          <>
            <Button size="sm" variant="secondary" disabled={!verifyEnabled || verify.busy} data-testid="game-verify"
              onClick={() => { void verify.verify(); }}>{t('gameVerify.verify')}</Button>
            <GameToolbarMenu label={t('panel.game.playtestMenu')} trigger={t('gamePlaytest.open')} disabled={!verifyEnabled || playtest.busy}
              testId="game-playtest-menu" items={playtestItems}
              openSignal={start?.kind === 'playtest' ? start.nonce : 0} />
            <GameViewportSelect className={styles.viewport} value={playtest.viewport} disabled={!verifyEnabled || playtest.busy || verify.busy}
              onChange={playtest.changeViewport} />
          </>
        ) : null}
        {shareAvailable ? <ShareButton onClick={() => setShareOpen(true)} /> : null}
        <span className={toolbar.spacer} />
        {/* Not over the game: there it covered the score and the pause button of an upright game for as long as somebody played. */}
        {newer ? <>
          <span className={styles.newer} role="status" title={t('panel.game.newVersionNote')} data-testid="panel-game-new-version">{t('panel.game.newVersionNote')}</span>
          <Button size="sm" variant="primary" className={styles.take} title={t('panel.game.newVersionNote')} onClick={version.take}>{t('panel.game.newVersionTake')}</Button>
        </> : null}
        <span className={styles.status} hidden={newer && calm} role="status" aria-live="polite" data-calm={calm || undefined} data-testid="panel-game-status">
          {busy ? <LoaderCircle size={13} aria-hidden="true" className={styles.spinner} /> : null}
          <span className={styles.statusText}>{statusText}</span>
        </span>
        {run.url ? (
          <Button size="icon" variant="ghost" className={styles.iconButton} aria-label={t('gameRun.openBrowser')} title={t('gameRun.openBrowser')}
            data-testid="panel-game-open-browser" onClick={() => { void run.openBrowser(); }}>
            <Icon name="external-link" size={15} />
          </Button>
        ) : null}
      </div>
      <div ref={split.bodyRef} className={styles.body} style={split.style}>
        <div className={styles.top}>
          {runEnabled ? <GameRunNotice controller={run} onOpenSettings={onOpenEngineSettings} /> : null}
          {verifyEnabled ? <GameVerifyNotice verify={verify} onOpenSettings={onOpenEngineSettings} /> : null}
          {verifyEnabled ? <GamePlaytestNotice playtest={playtest} onOpenSettings={onOpenEngineSettings} /> : null}
          {startAt && stage.kind === 'live' ? <p className={styles.startedAt} role="note" data-testid="panel-game-started-at">
            <span>{t('panel.game.startedAt', { name: startAt.name })}</span>
            <Button size="sm" variant="ghost" onClick={() => { keys.current = !guided; onStartAt?.(null); }}>{t('panel.game.fromStart')}</Button>
          </p> : null}
          <GameStage content={stage} keys={keys} onRun={showRun ? play : undefined} runDisabled={!runEnabled || run.installing || !!run.busy}
            reloadKey={version.reloadKey} newVersion={version} aiWorks={agentRunning === true}
            onFix={onShowAi && runEnabled && !viewerOnly && notYet === undefined ? error => { void onShowAi(t('panel.game.stoppedPrompt', { error }), []); } : undefined}
            startingLabel={runEnabled && (run.installing || run.run.status === 'starting') ? run.statusLabel : undefined}
            loadingShot={startImage ? `${verify.base}/${startImage}` : startAt ? undefined : shot?.src}
            notYet={notYet} plan={plan} lookSrc={look ? projectRawUrl(projectId, look) : undefined} playable={verify.result?.status === 'passed'}
            ring={stage.kind === 'live' && !mark.taking && !mark.picture ? guide?.stageRing ?? undefined : undefined}
            bare={mark.taking && stage.kind === 'live'} cover={mark.picture ? <GameMarkSheet mark={mark} /> : undefined} />
          {guide ? guide.render(run.installing ? 'installing' : run.run.status === 'starting' ? 'starting'
            : run.run.status === 'running' ? 'running'
              : run.run.status === 'failed' || run.installation?.status === 'failed' ? 'failed' : 'stopped') : null}
        </div>
        {splitOpen ? (
          <GameSplitHandle host={split.bodyRef} height={split.height} available={split.available} measure={split.measure}
            onCommit={split.commit} onReset={split.reset} />
        ) : null}
        <div className={styles.bottom} data-split={splitOpen ? 'true' : undefined} data-testid="panel-game-bottom">
          {verifyEnabled && !unfinishedCheck ? <GameVerifySummary verify={verify} now={now} /> : null}
          {verifyEnabled ? <div ref={lastPlaytest}><GamePlaytestSummary playtest={playtest} now={now} /></div> : null}
          {maps ? <GameMapsSummary found={maps} now={now} /> : null}
          {hudEnabled && hud ? <GameHudSummary key={projectId} found={hud} playtest={playtest} now={now} readOnly={viewerOnly === true} onShowPlaytest={showPlaytest} onRefreshFiles={onRefreshFiles} /> : null}
          {hasTuning ? (
            <Disclosure label={t('gameTuning.tab')} testId="panel-game-tuning-toggle" disabled={held} open={!held && tuningOpen} onToggle={() => setTuningOpen((value) => !value)}>
              {(open) => (
                <TuningPanel
                  projectId={projectId}
                  viewerOnly={viewerOnly}
                  active={open && !hidden}
                  runningPreviewUrl={run.url}
                  highlight={guide?.tuning ?? undefined}
                  onRefreshFiles={async () => { guide?.onTuned(); tellGamePage('take'); await onRefreshFiles(); }}
                  onOpenFile={onOpenFileAtLine}
                  onReloadGame={version.load}
                />
              )}
            </Disclosure>
          ) : null}
          {run.run.logTail ? (
            <Disclosure label={t('panel.game.logs')} testId="panel-game-logs-toggle" open={logsOpen} onToggle={() => setLogsOpen((value) => !value)}>
              {() => (
                <div className={styles.logs}>
                  <p className={styles.logsTitle}>{t('gameRun.logs')}</p>
                  <pre>{run.run.logTail}</pre>
                </div>
              )}
            </Disclosure>
          ) : null}
        </div>
      </div>
      {verifyEnabled ? (
        <PanelSheet open={editorOpen && !hidden} title={t('gamePlaytest.title')} onClose={() => setEditorOpen(false)} testId="panel-playtest-sheet">
          <GamePlaytestEditor playtest={playtest} onStarted={() => setEditorOpen(false)} />
        </PanelSheet>
      ) : null}
      {shareAvailable ? (
        <ShareDialog projectId={projectId} projectName={projectName} open={shareOpen} onClose={() => setShareOpen(false)} onOpenAccount={onOpenAccount} />
      ) : null}
    </div>
  );
}

const NO_POINTS: ReturnType<typeof gameStartPoints> = [];

/** The stage's fallback picture: the newest one any check took, or the frame selected in the user's own playtest when that is newer. */
function newestShot(
  verify: ReturnType<typeof useGameVerify>,
  playtest: ReturnType<typeof useGamePlaytest>,
  t: ReturnType<typeof useT>,
): GameStageShot | null {
  const verifyRef = (verify.result?.picture ?? verify.result?.screenshots.at(-1))?.ref;
  const frames = playtest.result?.playtest.frames ?? [];
  const frameIndex = Math.min(playtest.selected, frames.length - 1);
  const frame = frames.length ? frames[frameIndex] : undefined;
  // A playtest only exists for this page's session; a stored verify result has no time, so it is older.
  const playtestNewer = frame && (!verifyRef || frames.some(item => item.ref === verifyRef) || (playtest.completedAt ?? 0) >= (verify.pictureAt ?? 0));
  if (frame && playtestNewer) return { src: playtest.artifactBase + frame.ref, alt: t('gamePlaytest.frame', { n: frameIndex + 1 }), asked: true };
  if (verifyRef) return { src: `${verify.base}/${verifyRef}`, alt: t('panel.game.lastScreenshot'), asked: verify.fresh };
  return null;
}

/** How often the walkthrough looks for the user inside the game, and for how long in all before it counts as playing. */
const GAME_PLAYED_POLL_MS = 500;
const GAME_PLAYED_AFTER_MS = 5_000;

/**
 * Tells the walkthrough when the user has been in the running game for a while.
 * The game runs in another origin. Count sustained frame focus or gamepad
 * input, since using a controller need never move focus into the frame.
 */
function useGamePlayed(onPlayed: (() => void) | null): void {
  useEffect(() => {
    if (!onPlayed) return;
    let inGame = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (!gameHasKeys() && !gamepadActive()) return;
      inGame += GAME_PLAYED_POLL_MS;
      if (inGame >= GAME_PLAYED_AFTER_MS) {
        window.clearInterval(timer);
        onPlayed();
      }
    }, GAME_PLAYED_POLL_MS);
    return () => window.clearInterval(timer);
  }, [onPlayed]);
}

/** Re-renders every 30 s while a relative time is on screen. */
function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * The bottom area's height: the viewer's remembered split (or the default),
 * held inside the body as it is now. The body's size is watched, so a smaller
 * window clamps the split without forgetting what the viewer chose.
 */
function useGameSplit() {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [stored, setStored] = useState<number | null>(() => readGameSplit());
  const [available, setAvailable] = useState(0);
  const measure = useCallback(() => bodyRef.current?.clientHeight ?? 0, []);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    setAvailable(body.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setAvailable(body.clientHeight));
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  const commit = useCallback((next: number) => {
    setStored(next);
    writeGameSplit(next);
  }, []);
  const reset = useCallback(() => {
    setStored(null);
    writeGameSplit(null);
  }, []);
  const height = clampGameSplit(stored ?? GAME_SPLIT_DEFAULT, available);
  const style = { [GAME_SPLIT_PROPERTY]: `${height}px` } as CSSProperties;
  return { bodyRef, height, available, measure, commit, reset, style };
}

/** A bottom-of-view disclosure (调参, 日志): content mounts on first open and stays. */
function Disclosure({ label, testId, open, disabled, onToggle, children }: {
  disabled?: boolean;
  label: string;
  testId: string;
  open: boolean;
  onToggle: () => void;
  children: (open: boolean) => ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const id = useId();
  if (open && !mounted) setMounted(true);
  return (
    <section className={styles.disclosure}>
      <button
        type="button"
        className={styles.disclosureToggle}
        disabled={disabled}
        aria-expanded={open}
        aria-controls={id}
        data-testid={testId}
        onClick={(event) => { onToggle(); giveKeysAfterClick(event); }}
      >
        <Icon name="chevron-right" size={14} className={styles.chevron} />
        {label}
      </button>
      <div id={id} className={`${styles.collapsible} accordion-collapsible${open ? ' open' : ''}`} aria-hidden={!open}>
        <div className="accordion-collapsible-inner">{mounted ? children(open) : null}</div>
      </div>
    </section>
  );
}

/** Only probe for parameters when game data alone doesn't warrant the disclosure. */
function useHasTuningParameters(projectId: string, held: boolean, refreshKey: number): boolean {
  const [state, setState] = useState<{ projectId: string; has: boolean }>({ projectId, has: false });
  useEffect(() => {
    if (held) return;
    const controller = new AbortController();
    listGameTuning(projectId, controller.signal).then(
      (result) => {
        const parameters = (result as { parameters?: unknown } | null | undefined)?.parameters;
        if (!controller.signal.aborted) setState({ projectId, has: Array.isArray(parameters) && parameters.length > 0 });
      },
      () => {
        if (!controller.signal.aborted) setState({ projectId, has: false });
      },
    );
    return () => controller.abort();
  }, [projectId, held, refreshKey]);
  return !held && state.projectId === projectId && state.has;
}
