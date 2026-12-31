import { GAME_ASSERTION_LIMITS, GAME_BURST, GAME_COURSE, GAME_PLAYTEST_LIMITS, GAME_PLAYTEST_SEEDED_PRESETS, checkedGameFreezes, checkedGameLookReport, checkedGameMomentClaims, checkedGameReloads, checkedGameWatchReport, gameFastStateFields, isGamePlaytestPresetId, isGamePlaytestSeed, isGameSnapshot,
  parseGamePlayerPath, parseGameUrlQuery, parseGameViewport, type GameAssertionReport, type GameFastState, type GameSnapshot,
  type GamePlaytestComparison, type GamePlaytestReport, type GameVerifyScreenshot } from '@openpixo/contracts';

/** Only explicitly labelled captures can carry a bounded JSON state. */
export function checkedSnapshots(input: unknown): GameSnapshot[] {
  if (!Array.isArray(input) || input.length >= GAME_PLAYTEST_LIMITS.frames) throw new Error('Invalid playtest snapshots');
  const seen = new Set<string>();
  return input.map(snapshot => {
    if (!isGameSnapshot(snapshot) || !/^[\w-]{1,64}$/.test(snapshot.step) || seen.has(snapshot.step)
      || Buffer.byteLength(JSON.stringify(snapshot.state)) > GAME_ASSERTION_LIMITS.snapshotBytes) {
      throw new Error('Invalid playtest snapshot');
    }
    seen.add(snapshot.step);
    return { step: snapshot.step, state: snapshot.state };
  });
}

/** Bounded plain fields over a fast run, in time order. */
export function checkedFastStates(input: unknown): GameFastState[] {
  if (!Array.isArray(input) || input.length > GAME_PLAYTEST_LIMITS.fastStates) throw new Error('Invalid playtest states');
  let last = 0;
  return input.map(entry => {
    const { atMs, state } = (entry ?? {}) as Partial<GameFastState>;
    if (!Number.isFinite(atMs) || atMs! < last || atMs! > GAME_PLAYTEST_LIMITS.fastDurationMs + 5000 || !state || typeof state !== 'object') throw new Error('Invalid playtest state');
    last = atMs!;
    return { atMs: atMs!, state: gameFastStateFields(state) };
  });
}

function checkedAssertions(report: GameAssertionReport, snapshots: GameSnapshot[]): GameAssertionReport {
  if (!report || typeof report.ok !== 'boolean' || !Array.isArray(report.checks) || !report.checks.length
    || report.checks.length > GAME_ASSERTION_LIMITS.assertions) throw new Error('Invalid gameplay checks');
  const checks = report.checks.map(check => {
    if (!check || typeof check.step !== 'string' || !/^[\w-]{1,64}$/.test(check.step)
      || typeof check.path !== 'string' || !check.path || check.path.length > GAME_ASSERTION_LIMITS.path
      || typeof check.ok !== 'boolean' || typeof check.message !== 'string' || check.message.length > GAME_PLAYTEST_LIMITS.messageLength
      || (check.ok && !snapshots.some(snapshot => snapshot.step === check.step))) throw new Error('Invalid gameplay check');
    return { step: check.step, path: check.path, ok: check.ok, message: check.message };
  });
  if (checks.every(check => check.ok) !== report.ok) throw new Error('Inconsistent gameplay checks');
  return { ok: report.ok, checks };
}

/** Rebuild report frames (and the overview) from validated on-disk artifacts; ignore all client-supplied paths. */
export function normalizeGamePlaytestReport(value: GamePlaytestReport, shots: GameVerifyScreenshot[], overview?: GameVerifyScreenshot,
  comparisons?: GamePlaytestComparison[], films: GameVerifyScreenshot[] = []): GamePlaytestReport {
  const invalid = (): never => { throw new Error('Invalid playtest report'); };
  const longest = (value?.fast === true ? GAME_PLAYTEST_LIMITS.fastDurationMs : GAME_PLAYTEST_LIMITS.durationMs) + 5000;
  if (!value || typeof value.completed !== 'boolean' || typeof value.inputSupported !== 'boolean'
    || !Number.isFinite(value.durationMs) || value.durationMs < 0 || value.durationMs > longest
    || !Array.isArray(value.frames) || value.frames.length > GAME_PLAYTEST_LIMITS.frames
    || !Array.isArray(value.console) || value.console.length > GAME_PLAYTEST_LIMITS.consoleMessages
    || !Array.isArray(value.pageErrors) || value.pageErrors.length > GAME_PLAYTEST_LIMITS.pageErrors
    || value.pageErrors.some(message => typeof message !== 'string' || message.length > GAME_PLAYTEST_LIMITS.messageLength)) return invalid();
  const time = (ms: number) => Number.isFinite(ms) && ms >= 0 && ms <= longest;
  const frames = value.frames.map(frame => {
    const shot = shots.find(candidate => candidate.ref === frame.ref);
    if (!shot || !time(frame.atMs) || (frame.label !== undefined && (typeof frame.label !== 'string' || !/^[\w-]{1,64}$/.test(frame.label)))) return invalid();
    return { ...shot, atMs: frame.atMs, ...(frame.label ? { label: frame.label } : {}) };
  });
  if (new Set(frames.map(frame => frame.ref)).size !== frames.length || shots.length !== frames.length) return invalid();
  const bursts = (value.bursts ?? []).map(({ name, atMs, durationMs, pictures }, index) => {
    if (typeof name !== 'string' || !/^[\w-]{1,64}$/.test(name) || !time(atMs) || !time(durationMs) || !Number.isInteger(pictures) || pictures < 1 || pictures > GAME_BURST.pictures || !films[index]) return invalid();
    return { name, atMs, durationMs, pictures, image: films[index] };
  });
  const messages = value.console.map(message => {
    if (!message || !['debug', 'info', 'log', 'warning', 'error'].includes(message.level)
      || typeof message.text !== 'string' || message.text.length > GAME_PLAYTEST_LIMITS.messageLength || !time(message.atMs)) return invalid();
    return { level: message.level, text: message.text, atMs: message.atMs };
  });
  const fps = value.fps;
  if (fps !== null && (!fps || !Number.isFinite(fps.min) || !Number.isFinite(fps.avg) || fps.min <= 0 || fps.avg < fps.min
    || fps.avg > 100_000 || !Number.isInteger(fps.samples) || fps.samples < 1 || fps.samples > 10_000)) return invalid();
  if (value.reasonCode && !['UNSUPPORTED_ENGINE', 'RUN_COMMAND_UNAVAILABLE', 'SCRIPT_UNSUPPORTED', 'SCREENSHOT_HOST_UNAVAILABLE',
    'CAPTURE_UNAVAILABLE', 'GODOT_CAPTURE_UNAVAILABLE'].includes(value.reasonCode)) return invalid();
  // Provenance follows the request rule: a seed exists exactly when the preset is a seeded one.
  if (value.preset !== undefined && !isGamePlaytestPresetId(value.preset)) return invalid();
  const seeded = value.preset !== undefined && GAME_PLAYTEST_SEEDED_PRESETS.includes(value.preset);
  if (seeded ? !isGamePlaytestSeed(value.seed) : value.seed !== undefined) return invalid();
  let viewport;
  try { viewport = value.viewport === undefined ? undefined : parseGameViewport(value.viewport); } catch { return invalid(); }
  let query: string | undefined;
  try { query = value.query === undefined ? undefined : parseGameUrlQuery(value.query); } catch { return invalid(); }
  if (value.course !== undefined && (value.fast !== true || typeof value.course !== 'string' || value.course.length > GAME_COURSE.text || /[\u0000-\u001f\u007f]/.test(value.course))) return invalid();
  if (value.fast !== true && (value.player !== undefined || value.states !== undefined || value.watch !== undefined)) return invalid();
  // Reports from before the watcher have none.
  const watch = value.watch === undefined ? undefined : checkedGameWatchReport(value.watch);
  if (watch === null) return invalid();
  const look = value.look === undefined ? undefined : checkedGameLookReport(value.look);
  if (look === null) return invalid();
  let fast = {};
  if (value.fast === true) {
    try { fast = { fast: true, ...(value.player !== undefined ? { player: parseGamePlayerPath(value.player) } : {}), states: checkedFastStates(value.states ?? []) }; }
    catch { return invalid(); }
  }
  if ((value.snapshots === undefined) !== (value.assertions === undefined)) return invalid();
  const freezes = value.freezes === undefined ? undefined : checkedGameFreezes(value.freezes);
  if (freezes === null) return invalid();
  // Reports from before the step have none.
  const reloads = value.reloads === undefined ? undefined : checkedGameReloads(value.reloads);
  if (reloads === null) return invalid();
  const moments = checkedGameMomentClaims((value as { moments?: unknown }).moments);
  if (moments === null) return invalid();
  const snapshots = checkedSnapshots(value.snapshots ?? []);
  return { completed: value.completed, inputSupported: value.inputSupported, durationMs: value.durationMs,
    ...(typeof value.inputReplayed === 'boolean' ? { inputReplayed: value.inputReplayed && value.completed && value.inputSupported } : {}),
    ...(value.assertions !== undefined ? { snapshots, assertions: checkedAssertions(value.assertions, snapshots) } : {}),
    frames, console: messages, pageErrors: value.pageErrors, fps: fps ? { min: fps.min, avg: fps.avg, samples: fps.samples } : null, ...(freezes ? { freezes } : {}), ...(reloads?.length ? { reloads } : {}),
    ...(value.reasonCode ? { reasonCode: value.reasonCode } : {}), ...(overview ? { overview } : {}), ...(value.course === undefined ? {} : { course: value.course }), ...(bursts.length ? { bursts } : {}), ...(comparisons?.length ? { comparisons } : {}), ...(moments.length ? { moments } : {}), ...(watch ? { watch } : {}), ...(look ? { look } : {}),
    ...(value.preset !== undefined ? { preset: value.preset } : {}), ...(seeded ? { seed: value.seed! } : {}),
    ...(viewport ? { viewport } : {}), ...(query ? { query } : {}), ...fast };
}
