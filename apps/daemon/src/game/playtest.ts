import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_DRAWING_MAX_FAULTS, GAME_PLAYTEST_LIMITS, GAME_VISUAL_TIMEOUT_MS, GAME_VIEWPORT_DEFAULT, canWalkGame, checkedGameHeardReport, checkedGameReloads, checkedGameWatchReport, evaluateGameAssertions, gameAssertionsFor, gameBurstOf, gameMomentClaims, gameDrawingFaults, gamePlaytestPreset, gameUrlWithQuery, gameWalkReport, gameWalkShortLines, isGameBlindPlayer, isGameLookPicture, isGameWalkPicture, parseGamePlaytestRequest, parseGameWalkTrace, type EngineProfile, type GameDrawing, type GamePlaytestReason,
  type GamePlaytestRequest, type ParsedGamePlaytestRequest, type GamePlaytestResult, type GameVerifyStep, type GameWebCaptureResult, type GameWebPlaytestCapture } from '@openpixo/contracts';
import { resolveGameCompareTarget, type GameWebCapture } from './verify.js';
import { missingGameToolGuidance } from './verify-tools.js';
import { resolveGameCommandTool } from './install-deps.js';
import { executeGameProcess, GameCommandTimeout, VERIFY_LOG_LIMIT } from './verify-process.js';
import { gamePictureDifferences } from './picture-match.js';
import { saveGameBurst, saveGameCloseups, saveGameComparison, saveGameFrame, saveGamePlaytestOverview } from './frame-store.js';
import { godotMovieArgs, godotRunsAtRoot } from './playtest-godot.js';
import { godotFastArgs } from './playtest-godot-fast.js';
import { godotMovieFile, godotMovieFrames, readGodotMovieFrame } from './playtest-godot-movie.js';
import { godotFillsScreen, godotMovieSamples, prepareGodotPlayback } from './playtest-godot-input.js';
import { godotHomeEnv } from './godot-home.js';
import { godotRunSaves } from './godot-saves.js';
export { godotMovieArgs } from './playtest-godot.js';
import { lookAtPlaytest } from './playtest-look.js';
import { createGodotErrorCollector, godotProjectUsesCSharp } from './playtest-diagnostics.js';
import { checkedFastStates, checkedSnapshots } from './playtest-store.js';
import { auditVisualScreen } from './visual-check.js';
import { gameWalkHitsPicture, gameWalkPicture } from './walk-picture.js';
import { mapFolder, mapNames } from './map/files.js';
import { mapWalk } from './map/walked.js';

/** A request that names a preset (and seed) must be replayable: its script has to be exactly that
 * preset's output, otherwise the report's provenance would describe a run that never happened. */
export function assertGamePlaytestProvenance(request: ParsedGamePlaytestRequest): void {
  if (!request.preset) return;
  const expected = parseGamePlaytestRequest(gamePlaytestPreset(request.preset, {
    ...(request.seed === undefined ? {} : { seed: request.seed }), ...(request.viewport ? { viewport: request.viewport } : {}) }));
  if (JSON.stringify(expected.script) !== JSON.stringify(request.script)) throw new Error('Playtest script does not match the declared preset and seed');
}

/** The player as the game names it: a path in the folder that the dev server hands out, or that Godot opens. */
async function servedPlayer(projectDir: string, cwd: string, player: string, web: boolean): Promise<string> {
  if (isGameBlindPlayer(player)) return player;
  if (player.endsWith('.gd') === web) throw new Error(web ? '--player names a .js or .ts file for a web game' : '--player names a .gd file for a Godot game, for example checks/player.gd');
  const folder = cwd.replaceAll('\\', '/').replace(/^\.\/|\/$/g, '');
  const served = player.startsWith(folder + '/') ? player.slice(folder.length + 1) : player;
  const file = await stat(path.join(projectDir, cwd, served)).catch(() => null);
  if (!file?.isFile()) throw new Error(`--player: there is no ${player} in the game's folder`);
  return served;
}

const GODOT_TIMEOUT_MS = 120_000;
/** Real time kept for the last picture of a fast Godot round. */
const GODOT_REPLY_MS = 10_000;
/** Written under pictures that lie far apart, where an agent looks when it judges a replay by them. */
const farApart = (frames: readonly { atMs: number }[]): string => {
  const apart = frames.length > 1 ? (frames.at(-1)!.atMs - frames[0]!.atMs) / (frames.length - 1) / 1000 : 0;
  return apart < 0.5 ? '' : `About ${apart < 10 ? apart.toFixed(1) : Math.round(apart)} s apart: this shows places, not how it plays. {"burst":"name"} in the script, or burst: "name" from the player, films a moment close up.`;
};
const reached = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
/** What ended a replay early. What was seen up to then stays in the report. */
function assertNoProblem({ problem }: { problem?: string }): void {
  if (problem) throw new Error(`${problem.slice(0, GAME_PLAYTEST_LIMITS.messageLength)} The pictures and states up to there are in this report.`);
}
/** Why a round on the fast clock ended early. */
function assertFastRound(round: { completed: boolean; durationMs: number; problem?: string }, durationMs: number): void {
  assertNoProblem(round);
  if (!round.completed) throw new Error(`The fast clock reached ${reached(round.durationMs)} of ${reached(durationMs)} game time before the time for one playtest ran out. The frames and states up to there are valid. Use a shorter --duration.`);
}

/** Agent project commands execute in the CLI child; the host only operates the browser. */
export async function playtestGame(options: {
  profile: EngineProfile; projectDir: string; artifactDir: string; request?: GamePlaytestRequest; visualTarget?: string;
  resolveTool: (id: string) => string | null | Promise<string | null>; captureWeb?: GameWebCapture;
}): Promise<GamePlaytestResult> {
  const request = parseGamePlaytestRequest(options.request ?? {}), { profile, artifactDir } = options;
  assertGamePlaytestProvenance(request);
  const web = ['phaser', 'threejs', 'web-generic'].includes(profile.engine);
  const inputSupported = web || profile.engine === 'godot';
  const scriptInput = request.script.some(input => 'key' in input || 'click' in input || 'mouseDown' in input || 'drag' in input || 'move' in input);
  const provenance = { ...(inputSupported && (scriptInput || request.player) ? { inputReplayed: false } : {}),
    ...(request.preset ? { preset: request.preset } : {}), ...(request.seed !== undefined ? { seed: request.seed } : {}),
    ...(inputSupported && request.viewport ? { viewport: request.viewport } : {}), ...(web && request.query ? { query: request.query } : {}),
    ...(request.fast ? { fast: true, ...(request.player ? { player: request.player } : {}) } : {}) };
  const result: GamePlaytestResult = { status: 'unavailable', steps: [], screenshots: [], missingTools: [],
    playtest: { completed: false, durationMs: 0, frames: [], console: [], pageErrors: [], fps: null, inputSupported, ...provenance } };
  const unavailable = (reasonCode: GamePlaytestReason) => { result.status = 'unavailable'; result.playtest.reasonCode = reasonCode; return result; };
  if (!web && profile.engine !== 'godot') return unavailable('UNSUPPORTED_ENGINE');
  if (request.query && !web) throw new Error(`--query passes URL parameters to a web game; this project runs in ${profile.engine}`);
  if (request.walk && !canWalkGame(profile.engine)) throw new Error(`--walk finds the hero among the pictures of a Phaser game or a 2D Godot game; this project runs in ${profile.engine}. Walk it with a --player instead.`);
  if (request.keepSaves && web) throw new Error('--keep-saves continues a Godot game; a web game always starts in a fresh browser, and the step {"reload":true} opens it again as the same player');
  if (!web && request.script.some(input => 'reload' in input)) throw new Error('A Godot game is not opened again within one replay: end this script where {"reload":true} stands, and play the rest as a second playtest with --keep-saves, which continues with what the first one saved.');
  const command = profile.commands.run;
  if (!command?.argv[0]) return unavailable('RUN_COMMAND_UNAVAILABLE');
  if (web && !options.captureWeb) return unavailable('SCREENSHOT_HOST_UNAVAILABLE');
  const tool = await resolveGameCommandTool(command.argv, options.resolveTool);
  if (!tool) { result.missingTools = [command.argv[0]]; result.missingToolGuidance = missingGameToolGuidance(result.missingTools); return result; }
  const { executable } = tool;
  const played = request.player ? { ...request, player: await servedPlayer(options.projectDir, command.cwd, request.player, web) } : request;
  // A wrong path costs no game start.
  const compared: { step: string; target: string; file: string }[] = [];
  for (const input of request.script) {
    if ('capture' in input && input.compare) compared.push({ step: input.capture, target: input.compare, file: await resolveGameCompareTarget(options.projectDir, input.compare) });
  }
  await mkdir(artifactDir, { recursive: true });
  const logRef = randomUUID(), started = Date.now();
  const step: GameVerifyStep = { name: 'run', argv: [...tool.argv], status: 'failed', exitCode: null, durationMs: 0, logRef, timedOut: false };
  result.steps.push(step);
  let log = Buffer.alloc(0), movieDir: string | undefined, fastInput = false;
  const godotErrors = createGodotErrorCollector({ projectUsesCSharp: web || await godotProjectUsesCSharp(options.projectDir) });
  const append = (chunk: Buffer | string) => { godotErrors.append(chunk); if (log.length < VERIFY_LOG_LIMIT) log = Buffer.concat([log, Buffer.from(chunk).subarray(0, VERIFY_LOG_LIMIT - log.length)]); };
  const saveFrames = async (capture: GameWebPlaytestCapture, drawings?: Map<string, GameDrawing>) => {
    if (!capture.frames.length || capture.frames.length > GAME_PLAYTEST_LIMITS.pictures || !Number.isFinite(capture.durationMs)
      || capture.durationMs < 0 || capture.durationMs > (request.fast ? GAME_PLAYTEST_LIMITS.fastDurationMs : GAME_PLAYTEST_LIMITS.durationMs) + 5000
      || capture.console.length > GAME_PLAYTEST_LIMITS.consoleMessages || capture.pageErrors.length > GAME_PLAYTEST_LIMITS.pageErrors) throw new Error('Invalid playtest capture');
    result.playtest = { completed: capture.completed, durationMs: capture.durationMs, console: capture.console,
      pageErrors: capture.pageErrors, fps: capture.fps, ...(capture.freezes ? { freezes: capture.freezes } : {}), frames: [], inputSupported, ...provenance,
      ...(request.fast ? { states: checkedFastStates(capture.states ?? []) } : {}) };
    // They come through the game's own page, and only tell.
    const reloads = capture.reloads?.length ? checkedGameReloads(capture.reloads) : null;
    if (reloads) result.playtest.reloads = reloads;
    const moments = gameMomentClaims(request.script, capture.bursts);
    if (moments.length) result.playtest.moments = moments;
    if (request.assertGenre || request.assertions) {
      const labels = request.script.flatMap(step => 'capture' in step ? [step.capture] : []);
      const snapshots = checkedSnapshots(capture.snapshots ?? []);
      let next = 0;
      for (const { step: name } of snapshots) {
        const index = labels.indexOf(name, next);
        if (index < 0) throw new Error('Unexpected playtest snapshot label or order');
        next = index + 1;
      }
      result.playtest.snapshots = snapshots;
      result.playtest.assertions = evaluateGameAssertions(snapshots, request.assertions ?? gameAssertionsFor(request.assertGenre));
    }
    const filmed = new Map<string, { atMs: number; image: Buffer }[]>(), walked = new Map<string, Buffer>();
    for (const frame of capture.frames) {
      if (typeof frame.imageBase64 !== 'string' || frame.imageBase64.length > 28 * 1024 * 1024) throw new Error('Playtest frame exceeds capture limit');
      const image = Buffer.from(frame.imageBase64, 'base64'), film = gameBurstOf(frame.label);
      if (request.walk && isGameWalkPicture(frame.label)) { walked.set(frame.label, image); continue; }
      if (isGameLookPicture(frame.label)) continue;
      if (film) { filmed.set(film, [...filmed.get(film) ?? [], { atMs: frame.atMs, image }]); continue; }
      const shot = await saveGameFrame(artifactDir, image);
      result.screenshots.push(shot);
      result.playtest.frames.push({ ...shot, atMs: frame.atMs, ...(frame.label ? { label: frame.label } : {}) });
    }
    for (const burst of [...request.script.flatMap(step => 'burst' in step ? [step] : []), ...capture.bursts ?? []]) {
      const pictures = filmed.get(burst.burst);
      const image = pictures && await saveGameBurst(artifactDir, burst, pictures, request.viewport ?? (web ? GAME_VIEWPORT_DEFAULT : undefined));
      if (image) (result.playtest.bursts ??= []).push({ name: burst.burst, atMs: pictures[0]!.atMs, durationMs: pictures.at(-1)!.atMs - pictures[0]!.atMs, pictures: pictures.length, image });
    }
    // It comes through the game's own page or process, so it is read field by field. It only tells: without it the round is as good.
    const watch = capture.watch && checkedGameWatchReport(capture.watch);
    if (watch) result.playtest.watch = watch;
    const look = await lookAtPlaytest({ capture, bursts: filmed, ...(request.viewport ? { viewport: request.viewport } : {}), projectDir: options.projectDir, profile });
    if (look) result.playtest.look = look;
    const trace = request.walk ? parseGameWalkTrace(capture.walk) : null;
    if (trace) {
      // The maps only add to what the walk says. Without them the walk is as good.
      const [image, hits, maps, places] = await Promise.all([gameWalkPicture(trace, walked), gameWalkHitsPicture(trace, walked), mapWalk(options.projectDir, profile, trace, name => walked.get(name)).catch(() => ({ lines: [], place: undefined })), mapFolder(options.projectDir, profile).then(folder => mapNames(options.projectDir, folder)).catch(() => [])]);
      result.playtest.walk = gameWalkReport(trace, { ...(image ? { image: await saveGameFrame(artifactDir, image) } : {}), ...(hits ? { hits: await saveGameFrame(artifactDir, hits) } : {}) }, maps.lines, places, maps.place);
    }
    const overview = await saveGamePlaytestOverview(artifactDir, result.playtest.frames, (scriptInput || request.player) && !filmed.size ? farApart(result.playtest.frames) : '');
    if (overview) result.playtest.overview = overview;
    for (const { step, target, file } of compared) {
      const shot = result.playtest.frames.find(({ label }) => label === step);
      if (!shot) continue;
      const picture = await readFile(shot.path!), drawn = drawings?.get(step) ?? null;
      const closeups = await saveGameCloseups(artifactDir, file, picture, drawn);
      (result.playtest.comparisons ??= []).push({ step, target, image: await saveGameComparison(artifactDir, file, target, shot), ...(closeups ? { closeups } : {}),
        ...(drawn ? { drawing: [...await gamePictureDifferences(file, picture, drawn), ...gameDrawingFaults(drawn)].slice(0, GAME_DRAWING_MAX_FAULTS) } : {}) });
    }
  };
  try {
    let argv = [...tool.argv];
    // On the fast clock the duration is game time.
    const timeoutMs = !web && request.fast ? GODOT_TIMEOUT_MS : Math.min(web ? GAME_VISUAL_TIMEOUT_MS : GODOT_TIMEOUT_MS, command.timeoutMs + request.durationMs + 5000);
    let playback: Awaited<ReturnType<typeof prepareGodotPlayback>> | undefined;
    if (!web) {
      movieDir = path.join(artifactDir, randomUUID());
      await mkdir(movieDir);
      argv = request.fast ? godotFastArgs(argv, request.durationMs, request.viewport) : godotMovieArgs(argv, godotMovieFile(movieDir), request.durationMs, request.viewport);
      // The detected project may be in a subfolder. Run at the root of its private copy.
      const atRoot = godotRunsAtRoot(argv);
      if ((request.script.length || request.fast) && !atRoot) throw new Error('Scripted Godot playtests require a project-root run command');
      if (atRoot && (request.script.length || request.viewport || request.fast || await godotFillsScreen(options.projectDir, command.cwd))) {
        playback = await prepareGodotPlayback(options.projectDir, movieDir, played, command.cwd, { realMs: timeoutMs - GODOT_REPLY_MS });
      }
    }
    step.argv = argv;
    const saves = web ? undefined : await godotRunSaves(artifactDir, movieDir!, { continued: request.keepSaves === true });
    const env = web ? {} : { ...await godotHomeEnv(artifactDir), ...saves!.env };
    const outcome = await executeGameProcess<GameWebCaptureResult>({ projectDir: playback?.projectDir ?? options.projectDir, command: { ...command, cwd: playback ? '.' : command.cwd, timeoutMs }, argv, executable, output: append, env,
      ...(web ? { action: async ({ urlReady, remainingMs }) => {
        const url = gameUrlWithQuery(await urlReady, request.query); return options.captureWeb!({ url, timeoutMs: remainingMs(), waitMs: 0, playtest: played,
          ...(request.viewport ? { viewport: request.viewport } : {}) });
      } } : {}) });
    await saves?.keep();
    if (web) {
      const capture = outcome.value;
      if (!capture || capture.status !== 'passed') {
        result.status = capture?.status ?? 'failed'; step.status = result.status; step.message = capture?.message ?? 'No playtest capture returned';
        if (capture?.status === 'unavailable') result.playtest.reasonCode = capture.reasonCode ?? 'CAPTURE_UNAVAILABLE'; return result;
      }
      if (!capture.playtest) { step.status = 'unavailable'; return unavailable('CAPTURE_UNAVAILABLE'); }
      await saveFrames(capture.playtest);
      fastInput = request.fast === true && capture.playtest.played === true;
      // A player that only looked on replayed nothing.
      if (!scriptInput && !fastInput) delete result.playtest.inputReplayed;
      if (profile.engine === 'phaser' && !request.fast && capture.visualProbe && request.script.some(input =>
        'key' in input || 'click' in input || 'mouseDown' in input || 'drag' in input)) {
        const visual = await auditVisualScreen(options.projectDir, capture.visualProbe, undefined, options.visualTarget);
        if (visual) {
          result.visual = visual;
          if (visual.issues.length) throw new Error(visual.issues.join('\n'));
        }
      }
      assertNoProblem(capture.playtest);
      if (request.fast) assertFastRound(capture.playtest, request.durationMs);
      else if (!capture.playtest.completed || !capture.playtest.fps?.samples) throw new Error('Playtest did not complete or no animation frame timing was measured');
      // Zero describes a completed capture operation; the dev server is deliberately stopped afterward.
      step.exitCode = 0;
    } else if (request.fast) {
      step.exitCode = outcome.exitCode;
      const round = await playback!.round(), errors = godotErrors.finish();
      result.playtest.pageErrors = errors;
      if (!round?.frames.length) throw new Error(errors.length ? 'Godot stopped with errors before the first picture.' : 'The Godot round never started. Check the log and the project autoloads.');
      const hearing = round.hear?.();
      try {
        await saveFrames({ completed: round.completed && outcome.exitCode === 0, durationMs: round.durationMs, pageErrors: errors, fps: null,
          console: playback!.notes.map(text => ({ level: 'warning' as const, text, atMs: 0 })), states: round.states, bursts: round.bursts, freezes: round.freezes, ...(round.walk ? { walk: round.walk } : {}), ...(round.watch ? { watch: round.watch } : {}), ...(round.look ? { look: round.look } : {}),
          ...(request.assertGenre || request.assertions ? { snapshots: await playback!.snapshots() } : {}),
          frames: round.frames.map(({ picture, atMs, label }) => ({ imageBase64: picture.toString('base64'), width: 0, height: 0, atMs, ...(label ? { label } : {}) })) }, await playback!.drawings());
      } finally { await hearing; }
      const heard = checkedGameHeardReport(await hearing);
      if (heard && result.playtest.watch) result.playtest.watch.heard = heard;
      fastInput = round.played;
      if (!scriptInput && !fastInput) delete result.playtest.inputReplayed;
      assertFastRound(round, request.durationMs);
    } else {
      step.exitCode = outcome.exitCode;
      const files = await godotMovieFrames(movieDir!);
      const errors = godotErrors.finish();
      result.playtest.pageErrors = errors;
      if (!files.length) {
        if (errors.length || outcome.exitCode !== 0) {
          result.status = step.status = 'failed';
          result.playtest.durationMs = Math.min(request.durationMs, Date.now() - started);
          step.message = 'Godot exited with errors before producing movie frames.';
          return result;
        }
        step.status = 'unavailable'; step.message = 'Godot produced no movie frames. A graphics/display driver is required; --headless cannot capture gameplay.';
        return unavailable('GODOT_CAPTURE_UNAVAILABLE');
      }
      const played = !playback || await playback.completed();
      if (!played) step.message = 'Godot input playback did not complete. Check the movie log and the project autoloads.';
      const sampled = godotMovieSamples(files, request);
      await saveFrames({ completed: outcome.exitCode === 0 && played, durationMs: request.durationMs, pageErrors: errors, fps: null,
        console: (playback?.notes ?? []).map(text => ({ level: 'warning' as const, text, atMs: 0 })),
        ...(playback && (request.assertGenre || request.assertions) ? { snapshots: await playback.snapshots() } : {}),
        frames: await Promise.all(sampled.map(async ({ file, atMs, label }) => ({
          imageBase64: (await readGodotMovieFrame(movieDir!, file)).toString('base64'), width: 0, height: 0,
          atMs, ...(label ? { label } : {}) }))) }, await playback?.drawings());
    }
    if (inputSupported && result.playtest.completed && (scriptInput || fastInput)) result.playtest.inputReplayed = true;
    const unmet = result.playtest.assertions?.checks.find(check => !check.ok);
    if (unmet && !step.message) step.message = `Gameplay check failed at ${unmet.step} (${unmet.path}): ${unmet.message}`;
    const lost = request.script.flatMap(input => 'capture' in input && !result.playtest.frames.some(({ label }) => label === input.capture) ? [input.capture]
      : 'burst' in input && !result.playtest.bursts?.some(({ name }) => name === input.burst) ? [input.burst] : []);
    if (lost.length && !step.message) step.message = `The report had no room for these named pictures: ${lost.join(', ')}. Ask for fewer at once${web ? ' or use a smaller --viewport' : ''}.`;
    if (request.walk && !result.playtest.walk && !step.message) throw new Error('The walk left no record behind. Play the game once without --walk to see whether it starts.');
    // It read like a pass once, after the hero had fallen into the first gap for three minutes.
    const short = result.playtest.walk && gameWalkShortLines(result.playtest.walk)[0];
    if (short && !step.message) step.message = short;
    const failed = !result.playtest.completed || Boolean(short) || result.playtest.assertions?.ok === false
      || result.playtest.pageErrors.length > 0 || result.playtest.console.some(message => message.level === 'error');
    step.status = result.status = failed ? 'failed' : 'passed';
  } catch (error) {
    result.status = step.status = 'failed'; step.timedOut = error instanceof GameCommandTimeout;
    step.message = error instanceof Error ? error.message : String(error);
  } finally {
    step.durationMs = Date.now() - started; if (step.message) append(`\n${step.message}\n`);
    try { await writeFile(path.join(artifactDir, `${logRef}.log`), log); }
    finally { if (movieDir) await rm(movieDir, { recursive: true, force: true, maxRetries: 3 }); }
  }
  return result;
}
