import { randomUUID } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_CAPTURE_WAIT_DEFAULT_MS, GAME_DRAWING_MAX_FAULTS, GAME_SCREENSHOT_HOST_UNAVAILABLE, checkedGameEnlargedReport, gameDrawingFaults, gameDrawingFaultText, gameUrlWithQuery, parseGameCompareTarget, parseGameDrawing,
  type EngineProfile, type GameCaptureSettings, type GameDrawing,
  type GameVerifyRequest, type GameVerifyResult, type GameVerifyStep, type GameVerifyStepName, type GameWebCaptureRequest, type GameWebCaptureResult } from '@openpixo/contracts';
import { missingGameToolGuidance } from './verify-tools.js';
import { resolveGameCommandDirectory, resolveGameCommandTool, supportsGameScripts, type GameToolContext, type GameToolResolver } from './install-deps.js';
import { executeGameProcess, GameCommandTimeout, VERIFY_LOG_LIMIT } from './verify-process.js';
import sharp from 'sharp';
import { GAME_VISUAL_TIMEOUT_MS } from '@openpixo/contracts';
import { missingPictureParts } from './picture/presence.js';
import { findCutScreen } from './picture/screen.js';
import { auditVisualScreen } from './visual-check.js';
import { gamePictureDifferences } from './picture-match.js';
import { gameCompareViewport, saveGameCloseups, saveGameComparison, saveGameEnlarged, saveGameFrame } from './frame-store.js';
import { godotMovieArgs, godotRunsAtRoot } from './playtest-godot.js';
import { copyGodotGame, godotFillsScreen } from './playtest-godot-input.js';
import { watchGodotScreen } from './playtest-godot-drawing.js';
import { GODOT_MOVIE_FPS, godotMovieFile, godotMovieFrames, readGodotMovieFrame } from './playtest-godot-movie.js';
import { createGodotExportReader, godotTemplatesMissingText, onlyReleaseTemplate } from './godot-export.js';
import { godotHomeEnv, godotTemplatesDir } from './godot-home.js';
import { godotRunSaves } from './godot-saves.js';
import { rememberGodotImport } from './godot-import.js';
import { godotScriptArgs, unreadableGodotScripts, unreadableGodotScriptsText } from './godot-scripts.js';
import { findGameTool } from './engine-detect.js';
import { godotInConfiguredFolder } from './godot-locate.js';
import { findUnityEditor } from './unity-locate.js';
import { nodeOfPackageManager } from './node-locate.js';
import { createGodotErrorCollector, godotProjectUsesCSharp, godotReadTooEarly } from './playtest-diagnostics.js';
import { webProjectCwd } from '../publish/web-project.js';
import { findOutsideProjectReferences, formatOutsideProjectReferences, formatUnsureReferences } from './project-boundary.js';
import { findGameShippingNotes } from './shipping/index.js';
import { unusedMaps, unusedMapsText } from './map/used.js';
export { gameLocalUrl, VERIFY_LOG_LIMIT } from './verify-process.js';
export type GameWebCapture = (input: GameWebCaptureRequest) => Promise<GameWebCaptureResult>;

/**
 * Where a game tool's executable is: the path set in Settings, else PATH, and
 * for Godot also where Windows users unpack or install it (`godot-locate.ts`),
 * and for Node.js and npm the installer's folder (`node-locate.ts`).
 * A Godot path in Settings may name the folder Godot was unpacked into.
 * `unity` is the Editor, never the Unity CLI of the same name: the one on PATH
 * when it is an Editor, else Unity Hub's editor for the project's version
 * (`unity-locate.ts`).
 */
export function gameToolResolver(overrides: Partial<Record<string, string>> = {}): (id: string, context?: GameToolContext) => string | null {
  return (id, context) => {
    const configured = overrides[id]?.trim();
    if (!configured && id === 'unity') return findUnityEditor(context?.engineVersion);
    if (!configured) return findGameTool(id);
    if (id === 'godot') {
      const inFolder = godotInConfiguredFolder(configured);
      if (inFolder) return inFolder;
    }
    try {
      if (!path.isAbsolute(configured) || !statSync(configured).isFile()) return null;
      if (process.platform === 'win32' && !/\.(exe|cmd|bat|com)$/i.test(configured)) return null;
      accessSync(configured, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
      return configured;
    } catch { return null; }
  };
}

/** Kept from a screenshot's time for the answer to get back. */
const CAPTURE_REPLY_MS = 1000;
const COMPARE_TARGET_MAX_BYTES = 25 * 1024 * 1024;

/** The `compare` target names nothing in the project folder (never made, renamed or deleted). */
export class GameCompareTargetMissing extends Error {
  constructor(readonly target: string) { super(`No image at ${target} in the project folder`); }
}

/**
 * The `compare` target as a readable image file inside the project folder, links
 * resolved, checked before any command runs so a wrong path costs no game start.
 */
export async function resolveGameCompareTarget(projectDir: string, target: unknown): Promise<string> {
  const relative = parseGameCompareTarget(target);
  const root = await realpath(projectDir);
  let file: string;
  try { file = await realpath(path.resolve(root, relative)); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new GameCompareTargetMissing(relative);
    throw new Error(`No image at ${relative} in the project folder`);
  }
  const inside = path.relative(root, file);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('The --compare target must stay inside the project folder');
  const info = await stat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > COMPARE_TARGET_MAX_BYTES) throw new Error(`${relative} is not an image file of at most 25 MB`);
  const meta = await sharp(file, { limitInputPixels: 64_000_000 }).metadata().catch(() => null);
  if (!meta?.width || !meta.height) throw new Error(`${relative} is not an image this host can read`);
  return file;
}

/**
 * The `compare` target's file, or why there is none. A target someone named (`pixo game
 * verify --compare`) must exist, so a typo stops before the game starts instead of quietly
 * dropping the check. A target carried over from the last result (`'skip'`, the game view's
 * Run + screenshot) only rides along: once its image is gone the screenshot runs without it,
 * and the result says so instead of every later screenshot failing.
 */
async function gameCompareFile(projectDir: string, compare: string | undefined, whenMissing: 'fail' | 'skip'):
  Promise<{ file?: string; skipped?: GameVerifyResult['comparisonSkipped'] }> {
  if (compare === undefined) return {};
  try { return { file: await resolveGameCompareTarget(projectDir, compare) }; }
  catch (error) {
    if (whenMissing === 'skip' && error instanceof GameCompareTargetMissing) return { skipped: { target: error.target, reason: 'missing' } };
    throw error;
  }
}

/** argv is exclusively the detected profile; capture flags are host-owned constants. */
export async function verifyGame(options: {
  profile: EngineProfile; projectDir: string; artifactDir: string; request?: GameVerifyRequest;
  resolveTool: GameToolResolver; captureWeb?: GameWebCapture;
  /** What a `compare` target that is not in the project does: stop before anything runs (default), or skip the comparison. */
  whenCompareMissing?: 'fail' | 'skip';
  visualTarget?: string;
}): Promise<GameVerifyResult> {
  const { profile, artifactDir, resolveTool } = options;
  const request = options.request ?? {};
  const web = ['phaser', 'threejs', 'web-generic'].includes(profile.engine);
  const deadline = web && request.screenshot ? Date.now() + GAME_VISUAL_TIMEOUT_MS : Infinity;
  const requested = request.steps ?? ['check', ...(profile.commands.build ? ['build' as const] : []), ...(request.screenshot ? ['run' as const] : [])];
  const names = (['check', 'build', 'run'] as const).filter(name => requested.includes(name));
  const result: GameVerifyResult = { status: 'unavailable', steps: [], screenshots: [], missingTools: [], ...(request.runId ? { runId: request.runId } : {}) };
  if (options.visualTarget) result.visualReview = 'pending';
  if (request.compare !== undefined && !request.screenshot) throw new Error('--compare puts a target image beside the screenshot; add --screenshot');
  if ((request.waitMs !== undefined || request.waitFor !== undefined || request.query !== undefined) && !request.screenshot) {
    throw new Error('--delay, --wait-for and --query set how the screenshot is taken; add --screenshot');
  }
  if ((request.waitFor !== undefined || request.query !== undefined) && !web) {
    throw new Error(`--wait-for and --query apply to web games; this project runs in ${profile.engine}`);
  }
  const capture: GameCaptureSettings = { ...(request.waitMs !== undefined ? { waitMs: request.waitMs } : {}),
    ...(request.waitFor ? { waitFor: request.waitFor } : {}), ...(request.query ? { query: request.query } : {}) };
  if (Object.keys(capture).length) result.capture = capture;
  const { file: compareFile, skipped: comparisonSkipped } = await gameCompareFile(options.projectDir, request.compare, options.whenCompareMissing ?? 'fail');
  if (comparisonSkipped) result.comparisonSkipped = comparisonSkipped;
  // Every step's tool is found before any runs, so a missing one stops nothing halfway.
  const resolved = new Map<GameVerifyStepName, { executable: string; argv: string[] }>();
  for (const name of names) {
    const argv = profile.commands[name]?.argv;
    if (!argv?.[0]) continue;
    const command = await resolveGameCommandTool(argv, resolveTool, { engineVersion: profile.engineVersion });
    if (!command) result.missingTools.push(argv[0]); else resolved.set(name, command);
  }
  const scriptGroups = new Map<string, { scripts: string[]; executable: string }>();
  for (const [step, tool] of resolved) {
    if (tool.argv[1] !== 'run' || !tool.argv[2]) continue;
    const cwd = profile.commands[step]!.cwd;
    scriptGroups.set(cwd, { scripts: [...(scriptGroups.get(cwd)?.scripts ?? []), tool.argv[2]], executable: tool.executable });
  }
  for (const [relative, { scripts, executable }] of scriptGroups) {
    const cwd = await resolveGameCommandDirectory(options.projectDir, relative);
    if (!await supportsGameScripts(cwd, nodeOfPackageManager(executable) ?? await resolveTool('node'), scripts)) result.missingTools.push('node');
  }
  result.missingTools = [...new Set(result.missingTools)];
  if (result.missingTools.length) { result.missingToolGuidance = missingGameToolGuidance(result.missingTools); return result; }
  await mkdir(artifactDir, { recursive: true });
  // Scripts and configs that reach outside the project fail the first check or build step.
  const boundaryStep = names.find(name => name === 'check' || name === 'build');
  const named = boundaryStep ? await findOutsideProjectReferences(options.projectDir) : [];
  const outside = named.filter(reference => !reference.unsure), unsure = named.filter(reference => reference.unsure);
  if (boundaryStep) {
    // Read beside the check. Files that change under it are no reason to stop.
    const shipping = await findGameShippingNotes(options.projectDir, profile.engine, web ? webProjectCwd(profile) : profile.commands[boundaryStep]?.cwd).catch(() => []);
    if (shipping.length) result.shipping = shipping;
  }
  // A map that was checked and never loaded is no fault of the check, and the agent has to hear of it here: nothing else tells.
  const maps = boundaryStep ? await unusedMaps(options.projectDir, profile).catch(() => []) : [];
  let unavailable = false;
  // The capture at its own size: the stored screenshot is smaller, which hides a blurred edge.
  let captured: Buffer | undefined, drawing: GameDrawing | null = null;
  // Seen beside its picture, a screen is captured at the picture's size, so both show the same detail.
  const viewport = request.viewport ?? (web && compareFile ? await gameCompareViewport(compareFile) : undefined);
  const projectUsesCSharp = profile.engine === 'godot' ? await godotProjectUsesCSharp(options.projectDir) : true;
  const engineEnv = profile.engine === 'godot' ? await godotHomeEnv(artifactDir) : {};
  /** `cutsIn` is the folder of a game that can be built from a cut picture. */
  const judgeDrawing = async (step: GameVerifyStep, picture: Buffer, cutsIn?: string) => {
    if (!drawing) return;
    result.drawing = gameDrawingFaults(drawing);
    const target = request.compare ?? result.visual?.target;
    const beside = compareFile ?? (result.visual?.target ? (await gameCompareFile(options.projectDir, result.visual.target, 'skip')).file : undefined);
    if (beside && target) {
      // A screen built from its cut picture is looked at part by part, any other piece by piece.
      const cut = cutsIn === undefined ? null : await findCutScreen(cutsIn, target);
      result.drawing = [...cut ? await missingPictureParts(cut, beside, picture) : await gamePictureDifferences(beside, picture, drawing), ...result.drawing].slice(0, GAME_DRAWING_MAX_FAULTS);
    }
    // Without a picture to match they are for the agent to weigh. Beside one, the material is what is checked.
    if (result.drawing.length && (compareFile || result.visual?.target)) {
      step.status = 'failed';
      step.message = [step.message, ...result.drawing.map(gameDrawingFaultText)].filter(Boolean).join('\n');
    }
  };
  for (const name of names) {
    const command = profile.commands[name], logRef = randomUUID(), started = Date.now();
    const step: GameVerifyStep = { name, argv: [...(command?.argv ?? [])], exitCode: null, durationMs: 0, logRef, timedOut: false, status: 'skipped' };
    result.steps.push(step);
    let log = Buffer.alloc(0), movieDir: string | undefined, drawnInGodot: (() => Promise<GameDrawing | null>) | undefined;
    let godotErrors = createGodotErrorCollector({ projectUsesCSharp }), godotExport = createGodotExportReader();
    const append = (chunk: Buffer | string) => {
      godotErrors.append(chunk); godotExport.append(chunk);
      if (log.length < VERIFY_LOG_LIMIT) log = Buffer.concat([log, Buffer.from(chunk).subarray(0, VERIFY_LOG_LIMIT - log.length)]);
    };
    try {
      if (!command) { step.message = profile.unavailableReasons?.[name] ?? 'No command in the engine profile';
        if (profile.unavailableReasons?.[name] || (name === 'run' && request.screenshot)) {
          step.status = 'unavailable'; unavailable = true;
        }
        continue; }
      if (Date.now() >= deadline) throw new GameCommandTimeout();
      if (name === 'run' && (['unity', 'bevy'].includes(profile.engine) || (request.screenshot && !web && profile.engine !== 'godot'))) {
        step.message = 'Run capture is not supported for this engine';
        if (request.screenshot) { step.status = 'unavailable'; unavailable = true; }
        continue;
      }
      if (name === 'run' && request.screenshot && web && !options.captureWeb) {
        Object.assign(step, GAME_SCREENSHOT_HOST_UNAVAILABLE); unavailable = true; continue;
      }
      const tool = resolved.get(name)!;
      let argv = [...tool.argv], game = { dir: options.projectDir, cwd: command.cwd }, env = engineEnv;
      if (name === 'run' && profile.engine === 'godot') {
        movieDir = path.join(artifactDir, randomUUID()); await mkdir(movieDir);
        env = { ...engineEnv, ...(await godotRunSaves(artifactDir, movieDir)).env };
        const recordedMs = Math.max(100, request.waitMs ?? GAME_CAPTURE_WAIT_DEFAULT_MS);
        argv = godotMovieArgs(argv, godotMovieFile(movieDir), recordedMs, viewport);
        const needsCopy = Boolean(viewport) || await godotFillsScreen(options.projectDir, command.cwd);
        // Beside its picture a screen is measured too, which also takes a copy. A game that cannot be copied is still compared.
        if (godotRunsAtRoot(argv) && (needsCopy || compareFile)) {
          const made = await copyGodotGame(options.projectDir, movieDir, command.cwd, viewport).catch(error => { if (needsCopy) throw error; return null; });
          if (made) game = { dir: made.copy, cwd: '.' };
          if (made && compareFile) drawnInGodot = await watchGodotScreen(made.copy, made.config, Math.ceil(recordedMs * GODOT_MOVIE_FPS / 1000) - 1);
        }
      }
      step.argv = argv;
      const bounded = { ...command, cwd: game.cwd, timeoutMs: Math.min(command.timeoutMs, Math.max(1, deadline - Date.now())) };
      const outcome = await executeGameProcess<GameWebCaptureResult | undefined>({ projectDir: game.dir, command: bounded, argv,
        executable: tool.executable, output: append, env,
        ...(name === 'run' && web ? { action: async ({ urlReady, remainingMs }) => {
          const url = gameUrlWithQuery(await urlReady, request.query);
          // The capture ends first, so a page that never got a canvas can still say why.
          return request.screenshot ? options.captureWeb!({ url, timeoutMs: Math.max(1, remainingMs() - CAPTURE_REPLY_MS), waitMs: request.waitMs ?? GAME_CAPTURE_WAIT_DEFAULT_MS, enlarge: true,
            ...(request.waitFor ? { waitFor: request.waitFor } : {}),
            ...(viewport ? { viewport } : {}) }) : undefined;
        } } : {}),
      });
      if (outcome.value && outcome.value.status !== 'passed') {
        Object.assign(step, outcome.value); unavailable ||= outcome.value.status === 'unavailable';
      } else {
        // A web zero records a completed readiness/capture operation; cleanup intentionally stops its server.
        step.exitCode = name === 'run' && web ? 0 : outcome.exitCode;
        step.status = (command.successExitCodes ?? [0]).includes(step.exitCode!) ? 'passed' : 'failed';
        if (outcome.value?.status === 'passed' && !outcome.value.playtest) {
          captured = Buffer.from(outcome.value.pngBase64, 'base64');
          result.screenshots.push(await saveGameFrame(artifactDir, captured));
          drawing = parseGameDrawing(outcome.value.drawing);
          const enlarged = outcome.value.enlarged && checkedGameEnlargedReport(outcome.value.enlarged.report);
          if (enlarged) result.enlarged = { ...enlarged, ...await saveGameEnlarged(artifactDir, outcome.value.enlarged!).then(image => ({ image })).catch(() => ({})) };
          if (profile.engine === 'phaser') {
            const visual = await auditVisualScreen(options.projectDir, outcome.value.visualProbe,
              comparisonSkipped ? undefined : request.compare, options.visualTarget, drawing);
            if (visual) {
              result.visual = visual;
              if (visual.issues.length) {
                // A working game without a mounted visual kit still produced a real capture.
                // The separate visual check stays incomplete and cannot approve a handoff.
                if (options.visualTarget && !outcome.value.visualProbe) unavailable = true;
                else step.status = 'failed';
                step.message = visual.issues.join('\n');
              }
            }
          }
          await judgeDrawing(step, captured, path.join(options.projectDir, ...webProjectCwd(profile).split('/')));
          // The picture stays: it shows how far the game got.
          if (outcome.value.errorText) {
            step.status = 'failed';
            step.message = [outcome.value.errorText, step.message].filter(Boolean).join('\n');
          }
        }
      }
      if (movieDir && request.screenshot && step.status === 'passed') {
        const last = (await godotMovieFrames(movieDir)).at(-1);
        if (!last) throw new Error('Godot produced no movie frames; a working graphics/display driver is required, without --headless');
        captured = await readGodotMovieFrame(movieDir, last);
        result.screenshots.push(await saveGameFrame(artifactDir, captured));
      }
      if (profile.engine === 'godot') {
        let errors = godotErrors.finish(), exported = godotExport.finish();
        const repeat = async (why: string) => {
          godotErrors = createGodotErrorCollector({ projectUsesCSharp }); godotExport = createGodotExportReader();
          append(`\n${why}\n`);
          const again = await executeGameProcess({ projectDir: options.projectDir, command: { ...command, timeoutMs: Math.min(command.timeoutMs, Math.max(1, deadline - Date.now())) }, argv, executable: tool.executable, output: append, env: engineEnv });
          step.argv = argv;
          step.exitCode = again.exitCode;
          step.status = again.exitCode === 0 ? 'passed' : 'failed';
          errors = godotErrors.finish(); exported = godotExport.finish();
        };
        if (name === 'check' && step.status === 'passed' && godotReadTooEarly(errors)) await repeat('The first import read a file before it was imported. Importing once more.');
        if (name === 'build' && step.status === 'failed' && argv.includes('--export-debug')
          && await onlyReleaseTemplate(path.resolve(options.projectDir, command.cwd), argv.at(-1)!, godotTemplatesDir(engineEnv), exported.version)) {
          argv = argv.map(arg => arg === '--export-debug' ? '--export-release' : arg);
          await repeat('Only the release export template is installed. Exporting with that one.');
        }
        if (name === 'build' && step.status === 'failed' && exported.templatesMissing) {
          Object.assign(step, { status: 'skipped', reasonCode: 'EXPORT_TEMPLATES_MISSING', message: godotTemplatesMissingText(exported.version) });
        } else if (errors.length) {
          step.status = 'failed';
          step.message = [...exported.reasons, ...errors.slice(0, 3)].join('\n').slice(0, 1800) + '\nOpen the step log for the full Godot output.';
        }
        if (captured && drawnInGodot) {
          drawing = await drawnInGodot();
          await judgeDrawing(step, captured, path.join(options.projectDir, ...command.cwd.split('/')));
        }
        const loading = name === 'check' && step.status === 'passed' ? await godotScriptArgs(argv, artifactDir) : null;
        if (loading) {
          const loaded = createGodotErrorCollector({ projectUsesCSharp }), left = Math.min(60_000, Math.max(1, deadline - Date.now()));
          let output = '';
          // One that cannot be tried this way is no fault of the game.
          await executeGameProcess({ projectDir: options.projectDir, command: { ...command, timeoutMs: left }, argv: loading, executable: tool.executable, env: engineEnv,
            output: chunk => { append(chunk); loaded.append(chunk); output += chunk.toString(); } }).catch(() => undefined);
          const unreadable = unreadableGodotScripts(output);
          if (unreadable.length) {
            step.status = 'failed';
            step.message = [unreadableGodotScriptsText(unreadable), ...loaded.finish().slice(0, 4)].join('\n').slice(0, 1800) + '\nOpen the step log for the full Godot output.';
          }
        }
        // Godot's check is its import, so the next Run need not repeat it.
        if (name === 'check' && step.status === 'passed') await rememberGodotImport(path.resolve(options.projectDir, command.cwd), started);
      }
    } catch (error) {
      step.status = 'failed'; step.timedOut = error instanceof GameCommandTimeout;
      step.message = error instanceof Error ? error.message : String(error);
    } finally {
      if (name === boundaryStep && outside.length) {
        step.status = 'failed';
        step.message = [step.message, formatOutsideProjectReferences(outside)].filter(Boolean).join('\n');
      }
      if (name === boundaryStep && unsure.length) step.message = [step.message, formatUnsureReferences(unsure)].filter(Boolean).join('\n');
      if (name === boundaryStep && maps.length) step.message = [step.message, unusedMapsText(maps)].filter(Boolean).join('\n');
      step.durationMs = Date.now() - started; if (step.message) append('\n' + step.message + '\n');
      await writeFile(path.join(artifactDir, logRef + '.log'), log);
      if (movieDir) await rm(movieDir, { recursive: true, force: true, maxRetries: 3 });
    }
    // With a screenshot there is still something to compare, whatever failed.
    if (step.status === 'failed' && !result.screenshots.length) { result.status = 'failed'; return result; }
  }
  if (request.screenshot && !result.screenshots.length) unavailable = true;
  result.status = result.steps.some(step => step.status === 'failed') ? 'failed'
    : !unavailable && result.steps.some(step => step.status === 'passed') ? 'passed' : 'unavailable';
  const shot = result.screenshots[0];
  if (shot && !comparisonSkipped && (compareFile || result.visual?.target)) {
    const target = parseGameCompareTarget(request.compare ?? result.visual?.target);
    const file = compareFile ?? (await gameCompareFile(options.projectDir, target, 'skip')).file;
    if (file) {
      const closeups = captured && await saveGameCloseups(artifactDir, file, captured, drawing);
      result.comparison = { target, image: await saveGameComparison(artifactDir, file, target, shot), ...(closeups ? { closeups } : {}) };
    }
    else result.comparisonSkipped = { target, reason: 'missing' };
  }
  if (options.visualTarget && result.status === 'passed' && result.visual?.target === options.visualTarget &&
    result.comparison?.target === options.visualTarget) result.visualReview = 'needs-replay';
  return result;
}
