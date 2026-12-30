import { useEffect, useId, useRef, useState } from 'react';
import { Button, Input, Select, Tag, Textarea } from '@openpixo/components';
import { GAME_ASSERTION_GENRES, gameAssertionsFor, gameFreezeClock, gameFreezeSeconds, gameReloadKinds, gameStarterPlaytest, GAME_RELOAD, GAME_VIEWPORT_DEFAULT, gameViewportText, isGamePlaytestSeed,
  parseGamePlaytestRequest, type GamePlaytestPresetId, type GamePlaytestResult, type GameViewport } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { GAME_PLAYTEST_PRESETS, PLAYTEST_INPUT_COPY, PLAYTEST_PRESET_COPY, gamePlaytestPreset, gamePlaytestPresetInfo,
  randomGamePlaytestSeed } from './playtest-presets';
import { DrawingFaults } from './DrawingFaults';
import { GameFailure } from './GameFailure';
import { gameRequestError, readGameResponse } from './GameRun.errors';
import { GameSummaryRow } from './GameSummaryRow';
import { GameViewportSelect, sendsViewport } from './GameViewportSelect';
import styles from './GamePlaytest.module.css';

const STATUS_KEYS = { passed: 'gameVerify.status.passed', failed: 'gameVerify.status.failed', unavailable: 'gameVerify.status.unavailable' } as const;

/** Which preset (and seed) produced the script in the editor. Editing the script by hand clears it,
 * so the request never claims a provenance the daemon would reject or a report would misstate. */
type PlaytestSource = { preset: GamePlaytestPresetId; seed?: number };
interface PlaytestDraft { script: string; duration: string; source: PlaytestSource | null; genre?: string; rules?: string }

export type GamePlaytestController = ReturnType<typeof useGamePlaytest>;

/**
 * Playtest state for the 游戏 view (specs/current/openpixo-game-panel.md §4).
 * The editor (a sheet), the 试玩 ▾ presets and the report's replay all share
 * this draft, so the editor always shows what ran last. Same
 * `POST /game/playtest` request as the former dialog.
 */
export function useGamePlaytest({ projectId, enabled = true }: { projectId: string; enabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [script, setScript] = useState('[]'), [duration, setDuration] = useState('5');
  const [source, setSource] = useState<PlaytestSource | null>({ preset: 'observe' });
  const [seed, setSeed] = useState(() => randomGamePlaytestSeed()), [seedText, setSeedText] = useState(() => String(seed));
  const [copied, setCopied] = useState<'form' | 'result' | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  const [invalid, setInvalid] = useState(false);
  const [genre, setGenre] = useState('');
  const [rules, setRules] = useState(DEFAULT_RULES);
  const chooseGenre = (value: string) => {
    setGenre(value); setInvalid(false);
    if (value) setSource(null);
  };
  const fillInputs = (starter: NonNullable<ReturnType<typeof gameStarterPlaytest>>) => {
    setScript(JSON.stringify(starter.script, null, 2));
    setSource(null); setDuration(String(starter.durationMs / 1000)); setInvalid(false);
  };
  const [error, setError] = useState<ReturnType<typeof gameRequestError> | null>(null);
  const [state, setState] = useState<{ result: GamePlaytestResult; completedAt: number; missingChecks: boolean } | null>(null);
  const [selected, setSelected] = useState(0);
  /** Screen size for playtests and Run + screenshot; script points are in this space. */
  const [viewport, setViewport] = useState<GameViewport>({ ...GAME_VIEWPORT_DEFAULT });
  const viewportRef = useRef(viewport);
  const artifactBase = '/api/projects/' + encodeURIComponent(projectId) + '/game/verify/';
  const seeded = source ? gamePlaytestPresetInfo(source.preset).seeded : false;
  const seedValid = /^\d{1,10}$/.test(seedText) && isGamePlaytestSeed(Number(seedText));

  /** Expand a preset into the editor exactly as `pixo game playtest --preset` would. */
  const applyPreset = (preset: GamePlaytestPresetId, presetSeed = seed, size = viewportRef.current): PlaytestDraft => {
    const info = gamePlaytestPresetInfo(preset);
    const value = gamePlaytestPreset(preset, { ...(info.seeded ? { seed: presetSeed } : {}), ...(sendsViewport(size) ? { viewport: size } : {}) });
    const draft: PlaytestDraft = { script: JSON.stringify(value.script, null, 2), duration: String(value.durationMs / 1000),
      source: info.seeded ? { preset, seed: presetSeed } : { preset } };
    if (info.seeded) { setSeed(presetSeed); setSeedText(String(presetSeed)); }
    setGenre(''); setScript(draft.script); setDuration(draft.duration); setSource(draft.source); setInvalid(false);
    return draft;
  };
  /** A preset in the editor is expanded again for the new size; a hand-written script is kept as written. */
  const changeViewport = (next: GameViewport) => {
    viewportRef.current = next; setViewport(next);
    if (source) applyPreset(source.preset, seed, next);
  };
  const changeSeed = (text: string) => {
    setSeedText(text);
    if (!/^\d{1,10}$/.test(text) || !isGamePlaytestSeed(Number(text))) return;
    if (source && seeded) applyPreset(source.preset, Number(text)); else setSeed(Number(text));
  };
  const copySeed = async (value: number, where: 'form' | 'result') => {
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(where); window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(null), 1600);
    } catch { /* Clipboard permission denied: the seed stays visible to copy by hand. */ }
  };
  /** Validates the draft; false when it cannot be sent (the editor then explains why). */
  const run = async (draft: PlaytestDraft): Promise<boolean> => {
    try {
      return await send({ script: JSON.parse(draft.script), durationMs: Number(draft.duration) * 1000, ...draft.source,
        ...(draft.genre === 'custom' ? { assertions: JSON.parse(draft.rules ?? '') } : draft.genre ? { assertGenre: draft.genre } : {}) }, Boolean(draft.genre));
    } catch { if (enabled && !busy) setInvalid(true); return false; }
  };
  const send = async (input: object, checked = false): Promise<boolean> => {
    if (!enabled || busy) return false;
    const size = viewportRef.current, request = parseGamePlaytestRequest({ ...input, ...(sendsViewport(size) ? { viewport: size } : {}) });
    setInvalid(false); setError(null);
    setBusy(true);
    void (async () => {
      try {
        const response = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/game/playtest', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
        });
        const value = await readGameResponse<GamePlaytestResult>(response);
        if (!value.playtest) throw new Error();
        const missingChecks = checked && value.playtest.completed && !value.playtest.assertions;
        setState({ result: value, completedAt: Date.now(), missingChecks });
        // The first frame is often taken before the game's first paint; open on the final state.
        setSelected(Math.max(0, value.playtest.frames.length - 1));
      } catch (cause) { setError(gameRequestError(cause)); }
      finally { setBusy(false); }
    })();
    return true;
  };
  /** 试玩 ▾ preset: a seeded preset gets a fresh seed, recorded in the report for replay. */
  const runPreset = (preset: GamePlaytestPresetId) => run(applyPreset(preset, randomGamePlaytestSeed()));
  /** Sends the hero everywhere, as `pixo game playtest --walk` does. The editor keeps its script. */
  const runWalk = () => send({ walk: true });
  const runDraft = () => run({ script, duration, source, genre, rules });
  return {
    enabled, busy, script, setScript, duration, setDuration, source, setSource, seed, seedText, seeded, seedValid, copied, viewport, changeViewport,
    invalid, error, result: state?.result ?? null, completedAt: state?.completedAt, selected, setSelected, artifactBase,
    applyPreset, changeSeed, copySeed, run, runPreset, runWalk, runDraft,
    genre, chooseGenre, rules, setRules, fillInputs, missingChecks: state?.missingChecks,
  };
}

const DEFAULT_RULES = JSON.stringify([{ step: 'finish', path: 'score', op: 'gt', value: 0 }], null, 2);

function GameplayChecks({ playtest }: { playtest: GamePlaytestController }) {
  const t = useT(), id = useId();
  const { genre, rules, busy, setRules, chooseGenre } = playtest;
  const checks = gameAssertionsFor(genre);
  const starter = gameStarterPlaytest(genre);
  const steps = [...new Set(checks.map(check => check.step))];
  return <div className={styles.checks}>
    <label htmlFor={id}>{t('gamePlaytest.stateChecks')}
      <Select id={id} value={genre} disabled={busy} onChange={event => chooseGenre(event.target.value)}>
        <option value="">{t('gamePlaytest.stateOff')}</option>
        {GAME_ASSERTION_GENRES.map(name => <option key={name} value={name}>{t(`gamePlaytest.stateGenre.${name}`)}</option>)}
        <option value="custom">{t('gamePlaytest.stateCustom')}</option>
      </Select>
    </label>
    {genre === 'custom' ? <>
      <p className={styles.hint}>{t('gamePlaytest.stateCustomGuide')}</p>
      <label className={styles.script} htmlFor={id + '-custom'}>{t('gamePlaytest.stateRules')}
        <Textarea id={id + '-custom'} value={rules} rows={6} maxLength={32768} disabled={busy} spellCheck={false}
          onChange={event => setRules(event.target.value)} />
      </label>
    </> : null}
    {steps.length ? <>
      <p className={styles.hint}>{t('gamePlaytest.stateGuide')}</p>
      <code className={styles.labels}>{steps.join(' → ')}</code>
      <details className={styles.advanced}>
        <summary>{t('gamePlaytest.stateRules')}</summary>
        <pre className={styles.log}>{JSON.stringify(checks, null, 2)}</pre>
      </details>
      {starter ? <div className={styles.fillRow}>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => playtest.fillInputs(starter)}>
          {t('gamePlaytest.stateDemo')}
        </Button>
        <span className={styles.hint}>{t('gamePlaytest.stateDemoHint')}</span>
      </div> : null}
    </> : null}
  </div>;
}

function GameplayReport({ report }: { report: GamePlaytestResult['playtest'] }) {
  const t = useT();
  const { assertions, snapshots } = report;
  if (!assertions) return null;
  const failed = assertions.checks.filter(check => !check.ok);
  const passed = assertions.checks.length - failed.length;
  return <div className={styles.checks}>
    <h3>{t(assertions.ok ? 'gamePlaytest.statePassed' : 'gamePlaytest.stateFailed')}</h3>
    <span>{t('gamePlaytest.stateCount', { passed, total: assertions.checks.length })}</span>
    {failed.map((check, i) => <div key={i} className={styles.alert}>
      <code>{check.step} · {check.path}</code>{' '}
      {check.message === 'Missing snapshot.' ? t('gamePlaytest.stateNoData') : t('gamePlaytest.stateProblem')}
    </div>)}
    <details className={styles.advanced}>
      <summary>{t('gamePlaytest.stateDetails')}</summary>
      <pre className={styles.log}>{assertions.checks.map(check =>
        [check.ok ? '✓' : '✕', check.step, check.path, check.message].join(' ')).join('\n')}</pre>
    </details>
    {snapshots?.length ? <details className={styles.advanced}>
      <summary>{t('gamePlaytest.stateSnapshots')}</summary>
      <pre className={styles.log}>{snapshots.map(snapshot => JSON.stringify(snapshot)).join('\n')}</pre>
    </details> : null}
  </div>;
}

function CopiedStatus({ playtest, where }: { playtest: GamePlaytestController; where: 'form' | 'result' }) {
  const t = useT();
  // Kept mounted so the confirmation can fade out instead of vanishing on unmount.
  return <span role="status" className={styles.copied + (playtest.copied === where ? ' ' + styles.copiedActive : '')}>
    {playtest.copied === where ? t('gamePlaytest.seedCopied') : ''}</span>;
}

/** The script editor, shown in a sheet from 试玩 ▾. `onStarted` fires once a valid run was sent. */
export function GamePlaytestEditor({ playtest, disabled, onStarted }: {
  playtest: GamePlaytestController; disabled?: boolean; onStarted?: () => void;
}) {
  const t = useT(), id = useId();
  const { busy, source, seeded, seedValid, seedText, seed } = playtest;
  return <div className={styles.editor}>
    <div className={styles.form}>
      <fieldset className={styles.picker} disabled={busy}>
        <legend className={styles.legend}>{t('gamePlaytest.presets')}</legend>
        <p className={styles.hint}>{t('gamePlaytest.presetsHint')}</p>
        <div className={styles.presetGrid}>
          {GAME_PLAYTEST_PRESETS.map(info => {
            const copy = PLAYTEST_PRESET_COPY[info.id], base = id + '-' + info.id;
            return <label key={info.id} className={styles.preset}>
              <input type="radio" name={id + '-preset'} className={styles.radio} checked={source?.preset === info.id}
                aria-labelledby={base + '-name'} aria-describedby={base + '-purpose'} onChange={() => playtest.applyPreset(info.id)} />
              <span id={base + '-name'} className={styles.presetName}>{t(copy.name)}</span>
              <span id={base + '-purpose'} className={styles.presetPurpose}>{t(copy.purpose)}</span>
              <span className={styles.presetMeta}>
                <Tag>{t(PLAYTEST_INPUT_COPY[info.input])}</Tag>
                <Tag>{t('gamePlaytest.presetSeconds', { s: info.durationMs / 1000 })}</Tag>
                {info.seeded ? <Tag>{t('gamePlaytest.seeded')}</Tag> : null}
              </span>
            </label>;
          })}
        </div>
      </fieldset>
      <div className={`${styles.seedDisclosure} accordion-collapsible${seeded ? ' open' : ''}`} aria-hidden={!seeded}>
        <div className="accordion-collapsible-inner">
          <div className={styles.seedRow}>
            <label htmlFor={id + '-seed'}>{t('gamePlaytest.seed')}
              <Input id={id + '-seed'} inputMode="numeric" value={seedText} disabled={busy || !seeded} spellCheck={false}
                aria-invalid={!seedValid} aria-describedby={id + '-seed-hint'} onChange={event => playtest.changeSeed(event.target.value)} />
            </label>
            <Button size="sm" variant="secondary" disabled={busy || !seeded}
              onClick={() => { if (source) playtest.applyPreset(source.preset, randomGamePlaytestSeed()); }}>{t('gamePlaytest.newSeed')}</Button>
            <Button size="sm" variant="secondary" disabled={!seeded || !seedValid} onClick={() => void playtest.copySeed(seed, 'form')}>{t('gamePlaytest.copySeed')}</Button>
            <CopiedStatus playtest={playtest} where="form" />
          </div>
          <p id={id + '-seed-hint'} className={styles.hint}>{seedValid ? t('gamePlaytest.seedHint') : t('gamePlaytest.seedInvalid')}</p>
        </div>
      </div>
      <GameplayChecks playtest={playtest} />
      <details className={styles.advanced} open={!!playtest.genre || undefined}>
        <summary>{t('gamePlaytest.advanced')}</summary>
        <label className={styles.script} htmlFor={id + '-script'}>{t('gamePlaytest.script')}
          <Textarea id={id + '-script'} value={playtest.script} rows={5} maxLength={32768} disabled={busy} spellCheck={false}
            aria-describedby={id + '-hint'} onChange={event => { playtest.setScript(event.target.value); playtest.setSource(null); }} />
        </label>
        <p id={id + '-hint'} className={styles.hint}>{t('gamePlaytest.scriptHint')}</p>
      </details>
      <label className={styles.viewport} htmlFor={id + '-viewport'}>{t('gameViewport.label')}
        <GameViewportSelect id={id + '-viewport'} labelled describedBy={id + '-viewport-hint'} value={playtest.viewport} disabled={busy}
          onChange={playtest.changeViewport} />
      </label>
      <label htmlFor={id + '-duration'}>{t('gamePlaytest.duration')}
        <Input id={id + '-duration'} type="number" min="0.1" max="30" step="0.1" value={playtest.duration} disabled={busy}
          onChange={event => playtest.setDuration(event.target.value)} />
      </label>
      <p id={id + '-viewport-hint'} className={styles.viewportHint}>{t('gameViewport.hint')}</p>
    </div>
    {playtest.invalid ? <p role="alert" className={styles.alert}>{t(playtest.genre ? 'gamePlaytest.stateInvalid' : 'gamePlaytest.invalid')}</p> : null}
    <div className={styles.footer}>
      <Button size="sm" variant="primary" disabled={busy || disabled || (seeded && !seedValid)}
        onClick={() => { void playtest.runDraft().then(sent => { if (sent) onStarted?.(); }); }}>{t('gamePlaytest.start')}</Button>
    </div>
  </div>;
}

/** Inline under the toolbar: a playtest request that could not finish, or what is missing. */
export function GamePlaytestNotice({ playtest, onOpenSettings }: { playtest: GamePlaytestController; onOpenSettings?: () => void }) {
  const t = useT();
  const { error, result, busy } = playtest;
  if (busy) return null;
  const report = result?.playtest;
  const missing = result && result.missingTools.length ? result : null;
  if (!error && !report?.reasonCode && !missing) return null;
  return <section className={styles.notice} data-tone={error ? 'danger' : undefined} data-testid="game-playtest-notice" aria-label={t('gamePlaytest.title')}>
    {error ? <GameFailure context="playtest" failure={error} fallback="gamePlaytest.requestFailed" alert /> : null}
    {result && report?.reasonCode ? <GameFailure context="playtest" failure={{ code: report.reasonCode,
      detail: result.steps.map(step => step.message).filter(Boolean).join('\n') }} fallback="gamePlaytest.requestFailed" /> : null}
    {missing ? <div className={styles.missing}>
      <p>{t('gameVerify.missingTools', { tools: missing.missingTools.join(', ') })}</p>
      {missing.missingToolGuidance?.map(tool => <p key={tool.tool}>
        {t('gameVerify.toolUnavailable', { name: tool.name, tool: tool.tool })}{' '}
        {tool.installUrl ? <a href={tool.installUrl} target="_blank" rel="noreferrer">{t('gameVerify.downloadTool', { name: tool.name })}</a> : null}
      </p>)}
      {onOpenSettings ? <Button size="sm" variant="secondary" onClick={onOpenSettings}>{t('gameEngine.configure')}</Button> : null}
    </div> : null}
  </section>;
}

const minutes = (ms: number) => Math.floor(ms / 60_000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');

/** 上次试玩: preset · seed · outcome · frames; expands to the frames, fps and console. */
export function GamePlaytestSummary({ playtest, disabled, now }: { playtest: GamePlaytestController; disabled?: boolean; now: number }) {
  const t = useT();
  const { result, busy, selected, artifactBase } = playtest;
  const [expanded, setExpanded] = useState(false);
  const shown = useRef<GamePlaytestResult | null>(null);
  useEffect(() => {
    if (!result || shown.current === result) return;
    shown.current = result;
    setExpanded(true);
  }, [result]);
  const report = result?.playtest;
  if (!result || !report) return null;
  const status = result.status === 'passed' && (playtest.missingChecks || report.assertions?.ok === false) ? 'failed' : result.status;
  const frame = report.frames[selected];
  const reportSeed = report.preset !== undefined && report.seed !== undefined ? { preset: report.preset, seed: report.seed } : null;
  const meta = [
    report.preset ? t(PLAYTEST_PRESET_COPY[report.preset].name) : null,
    report.seed !== undefined ? t('gamePlaytest.resultSeed', { seed: report.seed }) : null,
    report.viewport ? gameViewportText(report.viewport) : null,
    t('panel.game.frameCount', { n: report.frames.length }),
  ].filter(Boolean).join(' · ');
  return <GameSummaryRow label={t('panel.game.lastPlaytest')} status={status} meta={<span className={styles.metaText}>{meta}</span>}
    completedAt={playtest.completedAt} now={now} expanded={expanded} busy={busy} onToggle={() => setExpanded(open => !open)} testId="game-playtest-summary">
    <section className={styles.result} aria-busy={busy}>
      <p role="status"><strong>{t(STATUS_KEYS[status])}</strong>
        {' · '}{report.fast ? t('gamePlaytest.fastResult', { time: minutes(report.durationMs) }) : t('gamePlaytest.durationResult', { ms: Math.round(report.durationMs) })}</p>
      {report.preset ? <div className={styles.provenance}>
        <span>{t('gamePlaytest.resultPreset', { name: t(PLAYTEST_PRESET_COPY[report.preset].name) })}</span>
        {reportSeed ? <>
          <code className={styles.seedValue}>{t('gamePlaytest.resultSeed', { seed: reportSeed.seed })}</code>
          <Button size="sm" variant="secondary" onClick={() => void playtest.copySeed(reportSeed.seed, 'result')}>{t('gamePlaytest.copySeed')}</Button>
          <CopiedStatus playtest={playtest} where="result" />
          {/* The editor plays in real time, so it cannot repeat a round on the fast clock. */}
          {report.fast ? null : <Button size="sm" variant="secondary" disabled={busy || disabled}
            onClick={() => {
              // A replay is the same run: the same preset, seed and screen size.
              const size = report.viewport ?? { ...GAME_VIEWPORT_DEFAULT };
              playtest.changeViewport(size);
              void playtest.run(playtest.applyPreset(reportSeed.preset, reportSeed.seed, size));
            }}>{t('gamePlaytest.replaySeed')}</Button>}
        </> : null}
      </div> : null}
      {playtest.missingChecks ? <p className={styles.alert}>{t('gamePlaytest.stateReportMissing')}</p> : null}
      <GameplayReport report={report} />
      {report.walk?.short ? <p className={styles.alert}>{report.walk.short.part === undefined ? t('gamePlaytest.walkStuck') : t('gamePlaytest.walkShort', { part: Math.max(1, Math.round(report.walk.short.part * 100)) })}</p>
        : result.status === 'failed' && !report.assertions ? <p>{t('gamePlaytest.failedHint')}</p> : null}
      <p>{t('gamePlaytest.consoleSummary', { errors: report.console.filter(message => message.level === 'error').length,
        warnings: report.console.filter(message => message.level === 'warning').length })}</p>
      {report.frames.length ? <>
        <h3>{t('gamePlaytest.frames', { n: report.frames.length })}</h3>
        {frame ? <a href={artifactBase + frame.ref} target="_blank" rel="noreferrer">
          <img className={styles.preview} src={artifactBase + frame.ref} alt={t('gamePlaytest.frame', { n: selected + 1 })} />
        </a> : null}
        <div className={styles.frames} role="group" aria-label={t('gamePlaytest.filmstrip')}>{report.frames.map((shot, i) => <Button key={shot.ref} size="sm" variant="secondary"
          className={styles.thumb} aria-pressed={selected === i} onClick={() => playtest.setSelected(i)}>
          <img src={artifactBase + shot.ref} alt={t('gamePlaytest.frame', { n: i + 1 })} />
          <span>{shot.label ?? (report.fast ? minutes(shot.atMs) : Math.round(shot.atMs) + ' ms')}</span>
        </Button>)}</div>
      </> : null}
      {report.walk ? <div className={styles.comparison} data-testid="game-playtest-walk">
        <p>{report.walk.hero ? t('gamePlaytest.walk') : t('gamePlaytest.walkNoHero')}</p>
        {report.walk.crossed.length ? <p>{t('gamePlaytest.walkCrossed', { names: report.walk.crossed.map(({ name }) => name).join(t('gamePlaytest.freezeSeparator')) })}</p> : null}
        {report.walk.hidden?.length ? <p>{t('gamePlaytest.walkHidden', { names: report.walk.hidden.map(({ name }) => name).join(t('gamePlaytest.freezeSeparator')) })}</p> : null}
        {report.walk.image ? <a href={artifactBase + report.walk.image.ref} target="_blank" rel="noreferrer">
          <img src={artifactBase + report.walk.image.ref} alt={t('gamePlaytest.walkImage')} />
        </a> : null}
        {report.walk.hits ? <><p>{t('gamePlaytest.walkHits')}</p><a href={artifactBase + report.walk.hits.ref} target="_blank" rel="noreferrer">
          <img src={artifactBase + report.walk.hits.ref} alt={t('gamePlaytest.walkHits')} />
        </a></> : null}
      </div> : null}
      {report.bursts?.map(({ name, atMs, durationMs, image }) => <div key={image.ref} className={styles.comparison} data-testid="game-playtest-burst">
        <p>{t('gamePlaytest.burst', { name, time: (atMs / 1000).toFixed(1), seconds: (durationMs / 1000).toFixed(1) })}</p>
        <a href={artifactBase + image.ref} target="_blank" rel="noreferrer">
          <img src={artifactBase + image.ref} alt={t('gamePlaytest.burst', { name, time: (atMs / 1000).toFixed(1), seconds: (durationMs / 1000).toFixed(1) })} />
        </a>
      </div>)}
      {report.comparisons?.map(({ step, target, image, closeups, drawing }) => <div key={image.ref} className={styles.comparison} data-testid="game-playtest-comparison">
        <p>{t('gamePlaytest.comparison', { step, target })}</p>
        {[image, ...(closeups ? [closeups] : [])].map(shot => <a key={shot.ref} href={artifactBase + shot.ref} target="_blank" rel="noreferrer">
          <img src={artifactBase + shot.ref} alt={t('gameVerify.comparisonImage', { target })} />
        </a>)}
        <DrawingFaults faults={drawing} />
      </div>)}
      {report.freezes?.length ? <p>{t('gamePlaytest.freezes', { count: report.freezes.length,
        longest: gameFreezeSeconds(Math.max(...report.freezes.map(freeze => freeze.ms))),
        list: report.freezes.map(({ atMs, ms }) => t('gamePlaytest.freeze', { seconds: gameFreezeSeconds(ms), time: gameFreezeClock(atMs) })).join(t('gamePlaytest.freezeSeparator')) })}</p> : null}
      {report.reloads?.map(reload => {
        const kept = gameReloadKinds(reload).kept.slice(0, GAME_RELOAD.listed).map(({ name, before }) => `${name} ${String(before)}`);
        return <p key={reload.atMs}>{t('gamePlaytest.reload', { time: gameFreezeClock(reload.atMs) })}{' '}
          {kept.length ? t('gamePlaytest.reloadKept', { list: kept.join(t('gamePlaytest.freezeSeparator')) }) : reload.fields.length ? t('gamePlaytest.reloadNothing') : null}</p>;
      })}
      {report.fps ? <p>{t('gamePlaytest.fps', { avg: report.fps.avg.toFixed(1), min: report.fps.min.toFixed(1), n: report.fps.samples })}</p>
        : report.completed && !report.fast ? <p>{t('gamePlaytest.fpsUnavailable')}</p> : null}
      {report.frames.length > 0 && (!report.inputSupported || result.steps.some(step => step.argv.includes('--write-movie'))) ? <p>{t('gamePlaytest.movieHint')}</p> : null}
      <h3>{t('gamePlaytest.errors')}</h3>
      {report.pageErrors.length ? <pre className={styles.log}>{report.pageErrors.join('\n')}</pre> : <p>{t('gamePlaytest.noErrors')}</p>}
      <h3>{t('gamePlaytest.console')}</h3>
      <pre className={styles.log}>{report.console.map(message => message.level + ': ' + message.text).join('\n') || t('gamePlaytest.noConsole')}</pre>
      {result.steps.filter(step => step.logRef).map(step => <a key={step.logRef} href={artifactBase + step.logRef} target="_blank" rel="noreferrer">{t('gameVerify.log')}</a>)}
    </section>
  </GameSummaryRow>;
}
