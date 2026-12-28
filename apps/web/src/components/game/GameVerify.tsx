import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@openpixo/components';
import { GAME_CAPTURE_WAIT_DEFAULT_MS, GAME_VIEWPORT_DEFAULT, gameCaptureConditionText, type GameCaptureSettings, type GameDrawingFault, type GameVerifyRequest, type GameVerifyResult,
  type GameVerifyStep, type GameViewport } from '@openpixo/contracts';

import { useT } from '../../i18n';
import { notifyStarterFactsChanged } from '../project-start/events';
import styles from './GameVerify.module.css';
import { GameFailure } from './GameFailure';
import { gameRequestError, readGameResponse } from './GameRun.errors';
import { GameStepPill, GameSummaryRow, stepStatus } from './GameSummaryRow';
import { sendsViewport } from './GameViewportSelect';
import { firstScreenChangedText } from './first-screen-text';

export function StepLog({ step, url, headers }: { step: GameVerifyStep; url: string; headers: Record<string, string> }) {
  const t = useT();
  const [log, setLog] = useState<string | null>(null);
  const [error, setError] = useState(false);
  return <details className={styles.step} onToggle={event => {
    if (!event.currentTarget.open || log !== null) return;
    void fetch(url, { headers }).then(async response => {
      if (!response.ok) throw new Error();
      setLog(await response.text());
    }).catch(() => setError(true));
  }}>
    <summary><strong>{t(`gameVerify.step.${step.name}`)}</strong><span>{t(`gameVerify.status.${stepStatus(step)}`)}</span></summary>
    <p>{t('gameVerify.stepDetails', { code: step.exitCode ?? '—', ms: step.durationMs })}{step.timedOut ? ` · ${t('gameVerify.timedOut')}` : ''}</p>
    {step.message && step.reasonCode !== 'SCREENSHOT_HOST_UNAVAILABLE' ? <GameFailure context="verify" failure={{ code: step.reasonCode, detail: step.message }} fallback={step.status === 'failed' ? 'gameVerify.stepFailedHint' : 'gameVerify.stepUnavailableHint'} /> : null}
    {step.argv.length ? <code className={styles.command}>{step.argv.join(' ')}</code> : null}
    <pre aria-label={t('gameVerify.log')}>{error ? t('gameVerify.loadFailed') : log ?? t('gameVerify.loading')}</pre>
  </details>;
}

export function Screenshot({ url, headers, index, alt }: { url: string; headers: Record<string, string>; index: number; alt?: string }) {
  const t = useT();
  const [src, setSrc] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    void fetch(url, { headers, signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setSrc(objectUrl); }
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, headers]);
  return src ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={alt ?? t('gameVerify.screenshot', { n: index + 1 })} /></a>
    : <p>{t(error ? 'gameVerify.loadFailed' : 'gameVerify.loading')}</p>;
}

export type GameVerifyController = ReturnType<typeof useGameVerify>;

/**
 * Whether two results are the same verification. Every run writes new step logs
 * and screenshots under fresh refs, so the refs identify it; the stored result has
 * no timestamp. A check or build alone has no screenshot, and comparing screenshots
 * only kept a stale failure on screen after later passes (2026-12-16).
 */
function sameVerification(a: GameVerifyResult, b: GameVerifyResult): boolean {
  const refs = (result: GameVerifyResult) => JSON.stringify([result.status, result.missingTools ?? [],
    result.steps.map(step => step.logRef), (result.screenshots ?? []).map(shot => shot.ref)]);
  return refs(a) === refs(b);
}

/**
 * Verification for the 游戏 view (specs/current/openpixo-game-panel.md §4):
 * `POST /game/verify` as before, plus `GET /game/verify/latest` once so the
 * view can show the last result (and its screenshot) the CLI or an earlier
 * session recorded. `completedAt` is known only for results produced here:
 * the stored result carries no timestamp.
 */
export function useGameVerify({ projectId, watch = false, enabled = true, startRequest = 0, replayAt, viewport = GAME_VIEWPORT_DEFAULT }: {
  /** A local replay can satisfy a pending first-screen comparison. */
  replayAt?: number;
  projectId: string; enabled?: boolean; startRequest?: number; watch?: boolean;
  /** Screen size for Run + screenshot of a web game, shared with playtests. */
  viewport?: GameViewport;
}) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ result: GameVerifyResult; completedAt?: number; pictureAt?: number; fresh: boolean } | null>(null);
  const [error, setError] = useState<ReturnType<typeof gameRequestError> | null>(null);
  const consumedStartRequest = useRef(0);
  // Bumped when a verification here starts and ends: a poll that overlapped one may have read the stored result before it.
  const localRuns = useRef(0);
  const headers = useMemo<Record<string, string>>(() => ({}), []);
  const base = `/api/projects/${encodeURIComponent(projectId)}/game/verify`;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const started = localRuns.current;
      try {
        const response = await fetch(`${base}/latest`, { signal: controller.signal, ...(watch ? { headers: { 'X-OpenPixo-Live': '1' } } : {}) });
        const latest = await readGameResponse<GameVerifyResult | null>(response);
        if (controller.signal.aborted || started !== localRuns.current || !latest || !Array.isArray(latest.steps)) return;
        setState(old => {
          // A replay stores its picture without a verification: only the stage changes, not 上次验证.
          const pictured = old && latest.picture?.ref !== old.result.picture?.ref ? { pictureAt: Date.now() } : {};
          if (old && sameVerification(old.result, latest)) {
            // The proof can go stale without a new screenshot; keep its reason with it.
            return !('pictureAt' in pictured) && old.result.visualReview === latest.visualReview && JSON.stringify(old.result.firstScreen) === JSON.stringify(latest.firstScreen) ? old :
              { ...old, ...pictured, result: { ...old.result, visualReview: latest.visualReview, firstScreen: latest.firstScreen, picture: latest.picture } };
          }
          // Another verification was stored since this view loaded one: it has just finished.
          return { result: { ...latest, screenshots: latest.screenshots ?? [], missingTools: latest.missingTools ?? [] },
            fresh: false, ...pictured, ...(old ? { completedAt: Date.now() } : {}) };
        });
      } catch { /* A build can be between registrations. Keep the last visible frame. */ }
      finally { if (watch && !controller.signal.aborted) timer = setTimeout(refresh, 2000); }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [base, enabled, watch, replayAt]);
  const verify = async (screenshot = false) => {
    if (!enabled) return;
    localRuns.current++;
    setBusy(true); setError(null);
    try {
      // A screenshot compared with a screen's layout image (`--compare`) keeps being compared with it.
      // If that image is gone the daemon still screenshots and answers `comparisonSkipped`, which ends the carry-over.
      const compare = state?.result.visual ? undefined : state?.result.comparison?.target;
      // How the last screenshot was taken (a wait for the first screen after an intro, URL parameters)
      // carries over too, so this button can prove the same screen the agent compared.
      const capture = state?.result.capture;
      const input: GameVerifyRequest = screenshot ? { steps: ['check', 'build', 'run'], screenshot: true,
        ...(sendsViewport(viewport) ? { viewport: { width: viewport.width, height: viewport.height } } : {}),
        ...(compare ? { compare } : {}), ...capture } : {};
      const response = await fetch(base, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      setState({ result: await readGameResponse<GameVerifyResult>(response), completedAt: Date.now(), fresh: true });
      notifyStarterFactsChanged(projectId);
    } catch (cause) { setError(gameRequestError(cause)); }
    finally { localRuns.current++; setBusy(false); }
  };
  useEffect(() => {
    if (!startRequest || startRequest === consumedStartRequest.current || !enabled) return;
    consumedStartRequest.current = startRequest;
    if (!busy) void verify();
  });
  return { enabled, busy, error, result: state?.result ?? null, completedAt: state?.completedAt, pictureAt: state?.pictureAt ?? state?.completedAt, fresh: state?.fresh ?? false, verify, base, headers };
}

/**
 * Inline under the toolbar: why verification could not finish or what to
 * install. Only for a request made in this view; a stored result explains
 * itself in its summary row.
 */
export function GameVerifyNotice({ verify, onOpenSettings }: { verify: GameVerifyController; onOpenSettings?: () => void }) {
  const t = useT();
  const { error, result, fresh, busy } = verify;
  if (busy) return null;
  const hostUnavailable = fresh && result?.steps.some(step => step.reasonCode === 'SCREENSHOT_HOST_UNAVAILABLE');
  const missing = fresh && result && result.missingTools.length > 0 ? result : null;
  if (!error && !hostUnavailable && !missing) return null;
  return <section className={styles.notice} data-tone={error ? 'danger' : undefined} data-testid="game-verify-notice" aria-label={t('gameVerify.title')}>
    {error ? <GameFailure context="verify" failure={error} fallback="gameVerify.failedRequest" alert /> : null}
    {hostUnavailable ? <div>
      <p>{t('gameVerify.screenshotHostUnavailable')}</p>
      {result?.steps.some(step => step.name === 'build' && step.status === 'passed') ? <p>{t('gameVerify.buildPassed')}</p> : null}
    </div> : null}
    {missing ? <div className={styles.missing}>
      <p>{t('gameVerify.missingTools', { tools: missing.missingTools.join(', ') })}</p>
      {missing.missingToolGuidance?.map(guidance => <div key={guidance.tool}>
        <p>{t('gameVerify.toolUnavailable', { name: guidance.name, tool: guidance.tool })}</p>
        {guidance.installUrl ? <a href={guidance.installUrl} target="_blank" rel="noreferrer">{t('gameVerify.downloadTool', { name: guidance.name })}</a> : null}
        <p className={styles.muted}>{t(guidance.configuration === 'engine-settings' ? 'gameVerify.enginePathHint' : 'gameVerify.pathHint')}</p>
      </div>)}
      {onOpenSettings && (!missing.missingToolGuidance?.length || missing.missingToolGuidance.some(guidance => guidance.configuration === 'engine-settings'))
        ? <Button size="sm" variant="secondary" onClick={onOpenSettings}>{t('gameEngine.configure')}</Button> : null}
    </div> : null}
  </section>;
}

/** 上次验证: step pills and time; expands to the step logs and screenshots. */
export function GameVerifySummary({ verify, disabled, now }: { verify: GameVerifyController; disabled?: boolean; now: number }) {
  const t = useT();
  const { result, busy, completedAt, fresh, base, headers } = verify;
  const [expanded, setExpanded] = useState(false);
  // A failed or incomplete check run here opens on its details.
  const shown = useRef<GameVerifyResult | null>(null);
  useEffect(() => {
    if (!result || shown.current === result) return;
    shown.current = result;
    if (result.visual || result.visualReview || (fresh && result.status !== 'passed')) setExpanded(true);
  }, [result, fresh]);
  // A game that was only replayed has a picture and no verification to speak of.
  if (!result || (result.status === 'unavailable' && result.picture && !result.steps.length)) return null;
  return <GameSummaryRow
    label={t('panel.game.lastVerify')}
    status={result.status === 'passed' && result.visualReview && result.visualReview !== 'reviewed' ? 'unavailable' : result.status}
    completedAt={completedAt}
    now={now}
    expanded={expanded}
    onToggle={() => setExpanded(open => !open)}
    testId="game-verify-summary"
    busy={busy}
    meta={result.steps.map(step => <GameStepPill key={step.logRef} status={stepStatus(step)} label={t(`gameVerify.step.${step.name}`)} />)}
  >
    <div className={styles.body} aria-busy={busy}>
      {result.visualReview ? <p data-testid="game-verify-visual-review">{t(`gameVerify.visual.${result.visualReview}`)}</p> : null}
      {result.firstScreen?.status === 'stale' ? <p data-testid="game-verify-first-screen-stale">{t('gameVerify.visual.staleChanged', {
        screen: result.firstScreen.screen ?? '—', changed: firstScreenChangedText(t, result.firstScreen.changed) })}</p> : null}
      {result.capture ? <p className={styles.muted} data-testid="game-verify-capture">{t('gameVerify.captureSettings', { settings: captureSettingsText(t, result.capture) })}</p> : null}
      {result.visual?.issues.length ? <ul>{result.visual.issues.map((issue, index) =>
        <li key={index}>{issue}</li>)}</ul> : null}
      {result.drawing?.length ? <div data-testid="game-verify-drawing">
        <p>{t('gameVerify.drawing')}</p>
        <ul>{result.drawing.map((fault, index) => <li key={index}>{drawingFaultText(t, fault)}</li>)}</ul>
      </div> : null}
      {result.steps.map(step => <StepLog key={step.logRef} step={step} url={`${base}/${step.logRef}`} headers={headers} />)}
      {result.screenshots.length ? <div className={styles.screenshots}>{result.screenshots.map((shot, index) =>
        <Screenshot key={shot.ref} index={index} url={`${base}/${shot.ref}`} headers={headers} />)}</div> : null}
      {result.comparison ? <div className={styles.comparison} data-testid="game-verify-comparison">
        <p>{t('gameVerify.comparison', { target: result.comparison.target })}</p>
        <Screenshot index={0} url={`${base}/${result.comparison.image.ref}`} headers={headers}
          alt={t('gameVerify.comparisonImage', { target: result.comparison.target })} />
        {result.comparison.closeups ? <>
          <p>{t('gameVerify.closeups')}</p>
          <Screenshot index={0} url={`${base}/${result.comparison.closeups.ref}`} headers={headers}
            alt={t('gameVerify.closeupsImage', { target: result.comparison.target })} />
        </> : null}
      </div> : null}
      {result.comparisonSkipped ? <p className={styles.muted} data-testid="game-verify-comparison-skipped">
        {t('gameVerify.comparisonSkipped', { target: result.comparisonSkipped.target })}</p> : null}
      <div className={styles.actions}>
        <Button size="sm" variant="secondary" disabled={busy || disabled} onClick={() => void verify.verify()}>{t('gameVerify.verify')}</Button>
        <Button size="sm" variant="secondary" disabled={busy || disabled} onClick={() => void verify.verify(true)}>{t('gameVerify.capture')}</Button>
      </div>
    </div>
  </GameSummaryRow>;
}

/** One thing measured on the screenshot, in the user's language. */
function drawingFaultText(t: ReturnType<typeof useT>, fault: GameDrawingFault): string {
  const { name } = fault;
  switch (fault.kind) {
    case 'enlarged': return t('gameVerify.drawing.enlarged', { name, times: Math.max(...fault.scale).toFixed(1) });
    case 'stretched': return t('gameVerify.drawing.stretched', { name });
    case 'small-text': return t('gameVerify.drawing.smallText', { name, size: fault.size, least: fault.least });
    case 'font': return t('gameVerify.drawing.font', { name, font: fault.font });
    case 'missing-picture': return t('gameVerify.drawing.missingPicture');
    case 'too-sharp': return t('gameVerify.drawing.tooSharp', { name });
    case 'too-soft': return t('gameVerify.drawing.tooSoft', { name });
    case 'size': return t(fault.shown[0] < fault.wanted[0] ? 'gameVerify.drawing.smaller' : 'gameVerify.drawing.larger',
      { name, percent: Math.round(Math.abs(fault.shown[0] / Math.max(1, fault.wanted[0]) - 1) * 100) });
    case 'colour': return t('gameVerify.drawing.colour', { name, shown: fault.shown, wanted: fault.wanted });
    case 'missing-part': return t('gameVerify.drawing.missingPart', { name });
  }
}

/** How a screenshot was taken, as a short list: the state it waited for, the delay, the URL parameters. */
function captureSettingsText(t: ReturnType<typeof useT>, capture: GameCaptureSettings): string {
  const parts = [
    ...(capture.waitFor ? [t('gameVerify.captureSetting.waitFor', { condition: gameCaptureConditionText(capture.waitFor) })] : []),
    ...(capture.waitMs !== undefined || capture.waitFor ? [t('gameVerify.captureSetting.delay', { seconds: (capture.waitMs ?? GAME_CAPTURE_WAIT_DEFAULT_MS) / 1000 })] : []),
    ...(capture.query ? [t('gameVerify.captureSetting.query', { query: capture.query })] : []),
  ];
  return parts.join(t('gameVerify.listSeparator'));
}
