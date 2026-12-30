// OpenPixo game projects: engine profile, verify loop, templates.
// Spec: specs/current/openpixo-phase1-game-harness.md
import { parseGameCompareTarget } from './game-compare.js';
import type { GameArchitecture, GamePerspective, GameProjectSetup, GameTemplateConflict } from './game-setup.js';
import type { GameEngineOption } from './game-plan.js';
import type { GameArtPlan } from './game-art-plan.js';
import {
  GAME_ASSERTION_LIMITS, gameAssertionsFor, isGameAssertion,
  type GameAssertion, type GameAssertionReport, type GameSnapshot,
} from './game-assertions.js';
import type { GameModuleId } from './game-composition.js';
import { parseGameViewport, type GameViewport } from './game-viewport.js';
import { parseGameUrlQuery } from './game-capture.js';
import { parseGamePlayerPath, type GameFastState } from './game-fast-playtest.js';
import { GAME_BURST, GAME_BURST_FIELDS, gameBurstTimes, parseGameBurst, type GamePlaytestBurst } from './game-playtest-burst.js';
import { GAME_RELOAD } from './game-reload.js';
import { GAME_HIDDEN } from './game-hidden.js';
import { GAME_WALK_LIMITS } from './game-walk.js';
import { GAME_LOOK_LIMITS } from './game-look.js';
import { parseGameMoment, type GameMomentClaim } from './game-moments.js';

export const GAME_ENGINE_IDS = [
  'godot',
  'unity',
  'unreal',
  'phaser',
  'threejs',
  'cocos-creator',
  'bevy',
  'rpg-maker',
  'web-generic',
  'unknown',
] as const;
export type GameEngineId = (typeof GAME_ENGINE_IDS)[number];

export interface EngineCommand {
  /** argv[0] is a logical tool id ('godot', 'unity', 'npm', 'cargo'); resolved at execution time. */
  argv: string[];
  /** Project-relative working directory. */
  cwd: string;
  timeoutMs: number;
  /** Engine-documented success codes. Omitted means [0]; retain the actual exit code. */
  successExitCodes?: number[];
}

export type EngineConfidence = 'certain' | 'likely' | 'unknown';

export interface EngineToolStatus {
  id: string;
  resolved: boolean;
  source?: 'settings' | 'path';
  /** `id` is not installed, but this package manager is, and OpenPixo runs the game's install and scripts with it. */
  standIn?: GamePackageManager;
}

export interface EngineProfile {
  detectorVersion: number;
  engine: GameEngineId;
  engineVersion?: string;
  confidence: EngineConfidence;
  /** Project-relative files that justified the result. */
  evidence: string[];
  languages: string[];
  /** Project-relative asset roots in priority order. */
  assetRoots: string[];
  importMetadata: 'unity-meta' | 'godot-import' | 'none';
  commands: {
    /** Fastest static/headless check. */
    check?: EngineCommand;
    build?: EngineCommand;
    /** Used for screenshots. */
    run?: EngineCommand;
  };
  /** Logical tool ids the commands need, with resolution state. */
  tools: EngineToolStatus[];
  /** Why a safe command could not be inferred. */
  unavailableReasons?: Partial<Record<'check' | 'build' | 'run', string>>;
  detectedAt: number;
}

/** GET /api/projects/:id/engine and POST /api/projects/:id/engine/refresh */
export interface EngineProfileResponse {
  profile: EngineProfile;
}

export const GAME_VERIFY_STEPS = ['check', 'build', 'run'] as const;
export type GameVerifyStepName = (typeof GAME_VERIFY_STEPS)[number];

/** POST /api/projects/:id/game/verify */
export interface GameVerifyRequest {
  steps?: GameVerifyStepName[];
  screenshot?: boolean;
  runId?: string;
  /** Window size of the screenshot; absent means 1280x720, in Godot the project's own size. */
  viewport?: GameViewport;
  /** Project-relative path of the screen's target image, put beside the screenshot (`parseGameCompareTarget`); needs `screenshot`. */
  compare?: string;
  /**
   * Screenshot delay in milliseconds after the canvas appears (and after `waitFor` holds),
   * up to `GAME_CAPTURE_WAIT_MAX_MS`; absent means one second. A Godot capture records this long.
   */
  waitMs?: number;
  /** Web games: take the screenshot once `window.openpixoState()` reports this, for a game that opens on an intro. */
  waitFor?: import('./game-capture.js').GameCaptureCondition;
  /** Web games: URL parameters the game opens with (`parseGameUrlQuery`), such as `layout=example`. */
  query?: string;
}

export interface GameVerifyStep {
  name: GameVerifyStepName;
  status?: 'passed' | 'failed' | 'unavailable' | 'skipped';
  message?: string;
  /** `EXPORT_TEMPLATES_MISSING`: a Godot export was skipped because its user has no export templates. The game is not at fault. */
  reasonCode?: 'SCREENSHOT_HOST_UNAVAILABLE' | 'EXPORT_TEMPLATES_MISSING';
  argv: string[];
  exitCode: number | null;
  durationMs: number;
  /** Opaque id; fetch via GET /api/projects/:id/game/verify/:ref. */
  logRef: string;
  timedOut: boolean;
}

export interface GameVerifyScreenshot {
  ref: string;
  width: number;
  height: number;
  /** Absolute path inside the daemon artifact area; set for CLI/agent consumers. */
  path?: string;
}

export interface GameVerifyToolGuidance {
  tool: string;
  name: string;
  /** Human-readable installation/configuration guidance for CLI consumers. */
  hint: string;
  installUrl?: string;
  configuration: 'engine-settings' | 'path';
}

/** POST / GET / DELETE /api/projects/:id/game/run. Process ids stay daemon-private. */
export interface GameRunStatus {
  status: 'idle' | 'starting' | 'running' | 'exited' | 'failed';
  engine?: GameEngineId;
  url?: string;
  startedAt?: number;
  exitedAt?: number;
  exitCode?: number | null;
  reasonCode?: 'UNSUPPORTED_ENGINE' | 'DEPENDENCIES_MISSING' | 'MISSING_TOOL'
    | 'START_FAILED' | 'START_TIMEOUT' | 'WRONG_PORT' | 'PROCESS_EXITED' | 'NODE_INCOMPATIBLE' | 'NODE_MISSING' | 'NPM_MISSING' | 'PACKAGE_MANAGER_MISSING' | 'INSTALL_BUSY';
  message?: string;
  /** For `WRONG_PORT`: the port the game's server was given in `PORT`, and the one it opened instead. */
  expectedPort?: number;
  actualPort?: number;
  /**
   * Another program has the port this game is usually opened on. A browser keeps saves by address,
   * so the game's earlier progress does not show in this run.
   */
  usualAddressTaken?: boolean;
  installCommand?: string;
  packageManager?: GamePackageManager;
  requestedPackageManager?: GamePackageManager;
  fallback?: boolean;
  missingToolGuidance?: GameVerifyToolGuidance[];
  /** Opaque log id; fetch via GET /api/projects/:id/game/run/logs/:ref. */
  logRef?: string;
  /** Bounded recent output, also available after the process exits. */
  logTail?: string;
  /**
   * When the daemon last made the running web game serve an agent run's changed files.
   * A view showing the game loads it again when this changes, or offers to while somebody plays.
   */
  refreshedAt?: number;
  /** Set with it: when the newest of those files was written. A page loaded after that already shows them. */
  filesChangedAt?: number;
  /** The project is still the starter it was made from, so running it shows a placeholder and nothing of the game. */
  starterOnly?: true;
}

/** What changed since the first screen's comparison: its `src/visuals.json` entry, the target picture or the pieces' images. */
export type GameFirstScreenChange = 'inventory' | 'target' | 'images';

/**
 * The approved first screen's proof, and why it no longer counts. Before this was
 * reported a later stage's shared pieces made the proof stale without a word to the
 * user or the agent (合兵守堤 run, 2026-12-21).
 */
export interface GameFirstScreenReview {
  status: NonNullable<GameVerifyResult['visualReview']>;
  /** The screen the stored comparison captured, as its id in `src/visuals.json`. */
  screen?: string;
  /** For `stale`: what changed since that comparison, when the proof recorded enough to tell. */
  changed?: GameFirstScreenChange[];
  /** For `stale`: what the recheck finds wrong with that screen now. */
  issues?: string[];
}

export interface GameVerifyResult {
  /** Evidence for an approved first screen, independent of compilation or server startup. */
  visualReview?: 'pending' | 'needs-replay' | 'reviewed' | 'stale';
  /** Set by the daemon beside `visualReview`: which screen's proof it is and, when stale, why. */
  firstScreen?: GameFirstScreenReview;
  /** How the screenshot was taken, when it was not the default one second after the canvas appeared. */
  capture?: import('./game-capture.js').GameCaptureSettings;
  visual?: import('./game-visual.js').GameVisualReport;
  /**
   * What was measured as wrong on the screenshot, the worst first. Empty: measured, and nothing found.
   * Absent: nothing there can be measured, as in a game that paints everything itself. Beside a target
   * picture these fail the check.
   */
  drawing?: import('./game-drawing.js').GameDrawingFault[];
  /** What players would notice in the finished game though no picture shows it. Absent when there is nothing. It never fails a check. */
  shipping?: import('./game-shipping.js').GameShippingNote[];
  /** What a web game loses when its window is enlarged while it runs. Absent when there is nothing, or nothing certain. It never fails a check. */
  enlarged?: import('./game-enlarged.js').GameEnlargedReport;
  /** Set by the daemon when it hands the result out, never stored in it: what earlier checks found wrong elsewhere and none has seen repaired. */
  open?: import('./game-open-faults.js').GameOpenFinding[];
  status: 'passed' | 'failed' | 'unavailable';
  steps: GameVerifyStep[];
  screenshots: GameVerifyScreenshot[];
  /**
   * Set by the daemon for the game view: the newest picture of the game, whichever check or replay
   * took it. A replay is stored apart from this result, and a plain check takes no picture.
   */
  picture?: GameVerifyScreenshot;
  missingTools: string[];
  /** Authoritative tool guidance, also retained in registered CLI results. */
  missingToolGuidance?: GameVerifyToolGuidance[];
  /** Originating execution record, retained when the CLI registers its result. */
  runId?: string;
  /** The frozen copy (`game freeze`) this ran in. It proves nothing about the game as it is now. */
  frozen?: string;
  /** playtests share verification artifacts and the CLI confinement boundary. */
  playtest?: GamePlaytestReport;
  /** The `compare` target and the first screenshot side by side, target on the left. */
  comparison?: GameVerifyComparison;
  /**
   * The game view's screenshot named a `compare` target that is no longer in the project
   * (renamed or deleted): the screenshot ran without it. Never set alongside `comparison`.
   */
  comparisonSkipped?: GameVerifyComparisonSkipped;
}

export interface GameVerifyComparison {
  /** The project-relative target path the request named. */
  target: string;
  image: GameVerifyScreenshot;
  /** The same spots of both at their own size, target on the left of each pair. Absent in older results. */
  closeups?: GameVerifyScreenshot;
}

export interface GameVerifyComparisonSkipped {
  /** The project-relative target path the request named. */
  target: string;
  reason: 'missing';
}

/** CLI preparation only: fetching this context never executes project commands. */
export interface GameVerifyContext {
  profile: EngineProfile;
  projectDir: string;
  artifactDir: string;
  /** Where `game freeze` puts its copies of the game. */
  frozenDir: string;
  /** Resolved daemon data root for CLI-owned dependency-install logs and child environment. */
  runtimeDataDir?: string;
  /** Configured executable overrides; other tools resolve on the CLI's PATH. */
  toolPaths: Partial<Record<'godot' | 'unity' | 'cocosCreator', string>>;
  webCaptureAvailable: boolean;
  visualTarget?: string;
  runId?: string;
}

/** The jobs a build stage hands to a second agent of the same runtime. */
export const GAME_WORKER_ROLES = ['art', 'checker'] as const;
export type GameWorkerRole = (typeof GAME_WORKER_ROLES)[number];

/**
 * GET /api/projects/:id/game/worker/:role, with the run's tool token: the instructions a worker
 * reads first. Example: `{ "role": "checker", "guide": "# Checker\n…" }`.
 */
export interface GameWorkerGuideResponse {
  role: GameWorkerRole;
  guide: string;
}

/** POST /api/projects/:id/game/verify/register; never executes commands. */
export interface GameVerifyRegisterRequest {
  result: GameVerifyResult;
  runId?: string;
}

/** Desktop host operation; it only loads a loopback URL, never starts commands. */
export interface GameWebCaptureRequest {
  url: string;
  timeoutMs: number;
  /** After the canvas appears, and after `waitFor` holds; at most `GAME_CAPTURE_WAIT_MAX_MS`. */
  waitMs: number;
  /** Poll `GAME_STATE_PROBE` until this holds, then wait `waitMs` and capture. Not with `playtest`. */
  waitFor?: import('./game-capture.js').GameCaptureCondition;
  playtest?: GamePlaytestRequest;
  /** Capture window size; absent means the playtest's viewport, else 1280x720, in Godot the project's own size. */
  viewport?: GameViewport;
  /** After the picture, also enlarge the game while it runs (`runGameEnlarged`). Not with `playtest`. */
  enlarge?: boolean;
}

export type GameWebCaptureResult =
  /** `errorText` is `gamePageErrorText` of the page: a picture was taken, but the game is not working. `drawing` is `GAME_DRAWING_PROBE`'s answer. */
  | { status: 'passed'; pngBase64: string; width: number; height: number; playtest?: undefined; visualProbe?: string; drawing?: string; errorText?: string; enlarged?: import('./game-enlarged.js').GameEnlargedCapture }
  | { status: 'passed'; playtest: GameWebPlaytestCapture; visualProbe?: string }
  | { status: 'failed' | 'unavailable'; message: string; reasonCode?: 'SCREENSHOT_HOST_UNAVAILABLE' };

/** Shared by direct verification, CLI registration and the desktop handoff. */
export const GAME_SCREENSHOT_HOST_UNAVAILABLE = {
  status: 'unavailable',
  reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE',
  message: 'Open the OpenPixo desktop app or install Chrome or Edge for local game capture.',
} as const;

export interface GameTemplateSummary {
  id: string;
  name: string;
  /** Optional Simplified Chinese catalog copy; name remains the English fallback. */
  nameZhCN?: string;
  engine: GameEngineId;
  description: string;
  descriptionZhCN?: string;
  /**
   * Genres this starter is a kit for, as new-game genre preset ids such as
   * `visual-novel`. A kit already has that genre's systems built; clients
   * offer it only for those genres. Absent on a general engine starter.
   */
  genres?: string[];
  /** Supported cameras, independent of the engine and genre. Absent for legacy manifests. */
  perspectives?: GamePerspective[];
  /** Systems built into this starter. Omit for a blank engine project. */
  architecture?: GameArchitecture;
  /** Only on a setup preview. Source modules that creation would copy into this starter. */
  includedModules?: GameModuleId[];
  /**
   * Daemon-relative URL of the template's catalog cover, an in-game screenshot
   * (`GET /api/game-templates/:id/cover`). Absent when the template ships no
   * `cover.webp` / `cover.png`; clients then fall back to their own artwork.
   */
  coverUrl?: string;
}

/** GET /api/game-templates */
export interface GameTemplatesResponse {
  templates: GameTemplateSummary[];
  /** When previewing a setup, explain why otherwise relevant starters were left out. */
  excluded?: Array<{ id: string; conflicts: GameTemplateConflict[] }>;
  /** Planning suggestions only. No media jobs or playtests run during preview. */
  artPlan?: GameArtPlan;
  playtestChecks?: string[];
  /** What this machine can run, by engine. Absent when the check failed. */
  engines?: GameEngineOption[];
  /** User workspace default, resolved by the host OS; not a daemon data path. */
  defaultParentDir?: string;
}

/** POST /api/projects/game-from-template */
export interface CreateGameFromTemplateRequest {
  templateId: string;
  /** Absolute path of the user-chosen parent directory. */
  parentDir: string;
  name: string;
  /** What the app calls the project while `setup` has no title. The folder keeps `name`, and the agent is not told of it. */
  projectName?: string;
  /** Explicit consent to create a missing parent directory recursively. */
  createParent?: boolean;
  /** Wizard answers stored as `metadata.gameSetup`; `art.styleId` also sets the project art style and `title` names the project. */
  setup?: GameProjectSetup;
  /**
   * The requests that follow outside the desktop app. The system dialog lists
   * them and a Yes returns `followUpPasses`, so they do not ask again.
   */
  followUps?: import('./follow-up-passes.js').NewGameFollowUps;
}

/**
 * Why a game folder name cannot be used, or null when it can. The one rule
 * shared by the daemon (which enforces it before writing) and the web dialog
 * (which explains it inline): a single Windows-safe path segment.
 */
export type GameFolderNameProblem =
  | 'empty'
  | 'whitespace'
  | 'dots'
  | 'characters'
  | 'trailing'
  | 'reserved';

export function gameFolderNameProblem(name: string): GameFolderNameProblem | null {
  if (typeof name !== 'string' || !name) return 'empty';
  if (name !== name.trim()) return 'whitespace';
  if (name === '.' || name.includes('..')) return 'dots';
  if (/[\\/\x00-\x1f<>:"|?*]/.test(name)) return 'characters';
  if (/[. ]$/.test(name)) return 'trailing';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return 'reserved';
  return null;
}

/** POST /api/projects/game-from-template/check — never writes, never spends a picker token. */
export interface CheckGameTargetRequest {
  /** Absolute path of the parent directory, as it would be sent to create. */
  parentDir: string;
  name: string;
  /** Check a prospective parent without writing it. */
  createParent?: boolean;
}

export type GameTargetStatus =
  /** Nothing is in the way; create would write `target`. */
  | 'available'
  /** A file or folder named `name` already exists in the parent. */
  | 'exists'
  /** `name` breaks {@link gameFolderNameProblem}; `nameProblem` says how. */
  | 'invalid-name'
  /** The parent is not an absolute path to an existing directory. */
  | 'invalid-parent'
  /** The import policy refuses the target (data directory, credential folder, …). */
  | 'rejected'
  /** This daemon only accepts parents confirmed in the native folder picker,
   * and the request carried no valid, unexpired picker token for `parentDir`. */
  | 'picker-required';

export interface CheckGameTargetResponse {
  status: GameTargetStatus;
  /** Canonical folder the game would be created in, once the parent resolved. */
  target?: string;
  nameProblem?: GameFolderNameProblem;
  /** Daemon detail for `rejected`, `invalid-parent` and `picker-required`. */
  message?: string;
  reasonCode?: GameCreationReasonCode;
}

// project creation and dependency installation.
export type GameCreationReasonCode = 'INVALID_REQUEST' | 'INVALID_NAME' | 'PARENT_NOT_ABSOLUTE'
  | 'PARENT_NOT_FOUND' | 'PARENT_NOT_DIRECTORY' | 'PARENT_UNREADABLE' | 'TARGET_EXISTS'
  | 'TEMPLATE_NOT_FOUND' | 'TARGET_REJECTED' | 'PICKER_REQUIRED' | 'CREATE_FAILED';

export interface GameTemplateGitResult {
  status: 'initialized' | 'skipped' | 'failed';
  reasonCode?: 'GIT_MISSING' | 'GIT_INIT_FAILED';
  message?: string;
}

// bounded input scripts and measured playtest evidence.
export const GAME_PLAYTEST_LIMITS = {
  durationMs: 30_000, frames: 24, steps: 128, scriptBytes: 32_768,
  /** What a capture host may hand back: the frames of the report and the pictures its bursts are made of. */
  pictures: 24 + GAME_BURST.pictures * GAME_BURST.perPlaytest + GAME_WALK_LIMITS.views + GAME_WALK_LIMITS.hits + GAME_HIDDEN.shots + GAME_LOOK_LIMITS.pictures,
  /** Longest game time on the fast clock (`fast`): a whole round. */
  fastDurationMs: 3_600_000, fastStates: 40,
  consoleMessages: 200, pageErrors: 100, messageLength: 2000,
  /** Upper bound for one key hold or one drag gesture. */
  gestureMs: 5000,
  /** Seeds are unsigned 32-bit integers, so the number alone reproduces a preset's PRNG state. */
  seedMax: 0xffff_ffff,
} as const;
/** Viewport pixel coordinates inside the capture surface (the request's viewport, default 1280x720). */
export type GamePlaytestPoint = [number, number];
/** Absent means the left button. */
export type GamePlaytestButton = 'right';
export type GamePlaytestStep = { wait: number } | { key: string; down: boolean }
  | { key: string; press: true; holdMs?: number } | { click: GamePlaytestPoint; button?: GamePlaytestButton }
  /** A named picture. `compare` puts it beside a picture of the project, so a screen is compared as the replay reached it.
   *  `moment` is the plan's name for what it shows (`game-moments.ts`). */
  | { capture: string; compare?: string; moment?: string | string[] }
  /** A moment filmed close up while the steps after it go on (`game-playtest-burst.ts`). */
  | GamePlaytestBurst
  /** Pointer movement with no button change (hover, aim). */
  | { move: GamePlaytestPoint }
  /** Press/release for hold gestures; the capture host releases a still-held button at the end. */
  | { mouseDown: GamePlaytestPoint; button?: GamePlaytestButton } | { mouseUp: GamePlaytestPoint; button?: GamePlaytestButton }
  /** Left-button drag: press at `from`, move smoothly for `durationMs`, release at `to`. */
  | { drag: { from: GamePlaytestPoint; to: GamePlaytestPoint; durationMs?: number } }
  /** Web games: closes the game and opens it again as the same player (`game-reload.ts`). It takes no time of the script. */
  | { reload: true };
/** One-click scripts shared by the UI picker, the CLI `--preset` flag and the JSON editor. */
export const GAME_PLAYTEST_PRESET_IDS = ['observe', 'runJump', 'wasd', 'clickGrid', 'drag', 'random', 'monkey'] as const;
export type GamePlaytestPresetId = typeof GAME_PLAYTEST_PRESET_IDS[number];
/** Presets generated from a seed. The same preset and seed always produce the same script. */
export const GAME_PLAYTEST_SEEDED_PRESETS: readonly GamePlaytestPresetId[] = ['random', 'monkey'];
export function isGamePlaytestPresetId(value: unknown): value is GamePlaytestPresetId {
  return typeof value === 'string' && (GAME_PLAYTEST_PRESET_IDS as readonly string[]).includes(value);
}
export function isGamePlaytestSeed(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= GAME_PLAYTEST_LIMITS.seedMax;
}
/** POST /api/projects/:id/game/playtest. CLI --duration is seconds; the wire uses milliseconds.
 * `preset` and `seed` are provenance: the daemon checks that the script really is that preset's
 * output and records both in the report, so a run can be replayed exactly. */
export interface GamePlaytestRequest {
  script?: GamePlaytestStep[]; durationMs?: number; captureIntervalMs?: number;
  preset?: GamePlaytestPresetId; seed?: number;
  /** Opt in to state capture at named script steps with either a genre or custom checks. */
  assertGenre?: string;
  assertions?: GameAssertion[];
  /** Capture window size; pointer steps must lie inside it. Absent means 1280x720. A Godot game then opens at its own size and the steps are scaled to it. */
  viewport?: GameViewport;
  /** Web games: URL parameters the game opens with (`parseGameUrlQuery`), such as `layout=example`. */
  query?: string;
  /** Web and Godot games: run the game's own clock as fast as the PC can. Every time here and in the report is then game time. */
  fast?: boolean;
  /** With `fast`: a file in the project folder that plays after the script, such as `checks/player.js` or, in Godot, `checks/player.gd`. Or a player that sees nothing, by its name (`GAME_BLIND_PLAYERS`). */
  player?: string;
  /** Phaser and 2D Godot games, on the fast clock: walk the hero over everything after the script and draw where its feet went (`game-walk.ts`). A `player` then only answers menus. */
  walk?: boolean;
  /** With `walk`: the state field that holds the hero's health, such as `player.oxygen`, when its name does not say so. */
  health?: string;
  /** Godot games: continue with what the replay before this one saved. Otherwise every replay starts as a new player. */
  keepSaves?: boolean;
}
export interface ParsedGamePlaytestRequest extends GamePlaytestRequest {
  script: GamePlaytestStep[]; durationMs: number; captureIntervalMs: number;
}
export interface GamePlaytestFps { min: number; avg: number; samples: number }
export interface GamePlaytestConsole { level: 'debug' | 'info' | 'log' | 'warning' | 'error'; text: string; atMs: number }
/** `imageBase64` is a JPEG from a capture host and a PNG from Godot. A painted 1280x720 frame is 2 MB as PNG, and
 * the last named pictures of a whole round then found no room in the report. */
export interface GameWebPlaytestFrame { imageBase64: string; width: number; height: number; atMs: number; label?: string }
/** JPEG quality of a playtest frame on its way to the report, which stores it a little smaller still. */
export const GAME_PLAYTEST_FRAME_QUALITY = 90;
export interface GameWebPlaytestCapture {
  completed: boolean; durationMs: number; frames: GameWebPlaytestFrame[];
  /** Only for asserted scripts. Each step is the matching capture label. */
  snapshots?: GameSnapshot[];
  console: GamePlaytestConsole[]; pageErrors: string[];
  /** Measured rAF timing. MovieMaker's fixed FPS and the fast clock are never a performance measurement. */
  fps: GamePlaytestFps | null;
  /** When the game stood still for a player, in real time. Empty: measured, and it never did. Absent: not measured, as in a recording. */
  freezes?: import('./game-freeze.js').GamePlaytestFreeze[];
  /** Fast clock only: the game's plain state fields over the round. */
  states?: GameFastState[];
  /** Fast clock only: the script or the player sent any input. */
  played?: boolean;
  /** Every time the script or the player closed the game and opened it again. */
  reloads?: import('./game-reload.js').GamePlaytestReload[];
  /** What ended the replay early, on the fast clock or because the game did not come back after a reload. The frames and states up to then are valid. */
  problem?: string;
  /** Fast clock only: the moments the player asked to film. A script's own are in the request. */
  bursts?: GamePlaytestBurst[];
  /** Fast clock only: what a walk wrote down, for `parseGameWalkTrace`. */
  walk?: string;
  /** Fast clock only, when somebody played: where the round looked different from what counted in it (`game-watch.ts`). */
  watch?: import('./game-watch.js').GameWatchReport;
  /** Fast clock only, when somebody played: where its pictures could show a line that nobody means (`game-look.ts`). */
  look?: import('./game-look.js').GameLookNotes;
}
export type GamePlaytestReason = 'UNSUPPORTED_ENGINE' | 'RUN_COMMAND_UNAVAILABLE' | 'SCRIPT_UNSUPPORTED'
  | 'SCREENSHOT_HOST_UNAVAILABLE' | 'CAPTURE_UNAVAILABLE' | 'GODOT_CAPTURE_UNAVAILABLE';
export interface GamePlaytestFrame extends GameVerifyScreenshot { atMs: number; label?: string }
/** One filmed moment: `image` shows its pictures in order, cut to the action, each with its time. */
export interface GamePlaytestFilm { name: string; atMs: number; durationMs: number; pictures: number; image: GameVerifyScreenshot }
export interface GamePlaytestReport extends Omit<GameWebPlaytestCapture, 'frames' | 'played' | 'problem' | 'bursts' | 'walk' | 'look'> {
  /** At least one interaction was sent and the script ran to completion. False while a script with input did not finish. */
  inputReplayed?: boolean;
  frames: GamePlaytestFrame[]; inputSupported: boolean; reasonCode?: GamePlaytestReason;
  /** Evaluated by the daemon from the observed snapshots. */
  assertions?: GameAssertionReport;
  /** One image with every frame as a numbered, labelled tile: what an agent opens first. */
  overview?: GameVerifyScreenshot;
  /** The moments filmed close up, in the order they began. */
  bursts?: GamePlaytestFilm[];
  /** Named pictures beside the pictures their capture steps asked for, in script order. */
  comparisons?: GamePlaytestComparison[];
  /** What the script and the player said their pictures show, by the plan's names. */
  moments?: GameMomentClaim[];
  /** Provenance copied from the request: replaying `preset` with `seed` reproduces the exact input script. */
  preset?: GamePlaytestPresetId; seed?: number;
  /** The window size the request asked for; absent for the default. */
  viewport?: GameViewport;
  /** Played on the fast clock: `durationMs` and every `atMs` are game time. */
  fast?: boolean;
  /** The project module that played on the fast clock, or the name of a built-in player. */
  player?: string;
  /** What a player sees at first sight in its pictures, and art that is loaded and never shown (`game-look.ts`). */
  look?: import('./game-look.js').GameLookReport;
  /** Where the hero could and could not walk, when the request asked for a walk. */
  walk?: import('./game-walk.js').GameWalkReport;
  /** URL parameters the web game opened with; replaying needs the same ones. */
  query?: string;
}
/** `step` is the capture's name. `drawing` is what was measured as wrong there, absent as in a verification. It never fails a replay. */
export interface GamePlaytestComparison extends GameVerifyComparison { step: string; drawing?: import('./game-drawing.js').GameDrawingFault[] }
export interface GamePlaytestResult extends GameVerifyResult { playtest: GamePlaytestReport }

const PLAYTEST_KEYS = 'a letter, a digit, ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Space, Enter, Escape, Tab, Backspace, Shift, Control or Alt';
/** The name a capture host presses, or null. `KeyD` and `Digit1` are what a web game's own code calls d and 1. */
export function gamePlaytestKey(key: unknown): string | null {
  if (typeof key !== 'string') return null;
  const code = /^(?:Key([A-Z])|Digit(\d))$/.exec(key), name = code ? code[1]?.toLowerCase() ?? code[2]! : key;
  return /^(?:[a-zA-Z0-9]|Arrow(?:Left|Right|Up|Down)|Space|Enter|Escape|Tab|Backspace|Shift|Control|Alt)$/.test(name) ? name : null;
}

function gamePlaytestPoint(value: unknown, viewport: GameViewport): GamePlaytestPoint | null {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
  const [x, y] = value as [number, number];
  return x >= 0 && x < viewport.width && y >= 0 && y < viewport.height ? [x, y] : null;
}

/**
 * About six periodic frames across a playtest, never more than one a second. Every
 * frame an agent opens stays in its conversation, and a periodic frame every second
 * filled a 30-second playtest to the 24-frame cap with near-identical pictures.
 * Named `capture` steps are taken whatever the interval.
 */
export function gamePlaytestDefaultCaptureInterval(durationMs: unknown): number {
  return typeof durationMs === 'number' && Number.isFinite(durationMs) ? Math.max(1000, Math.ceil(durationMs / 6)) : 1000;
}

function parsePlaytestAssertions(value: Record<string, unknown>, script: GamePlaytestStep[]): Pick<GamePlaytestRequest, 'assertGenre' | 'assertions'> {
  const { assertGenre, assertions } = value;
  if (assertGenre === undefined && assertions === undefined) return {};
  if (assertGenre !== undefined && assertions !== undefined) throw new Error('Choose either assertGenre or assertions.');

  const checks: GameAssertion[] = [];
  if (assertGenre !== undefined) {
    if (typeof assertGenre !== 'string' || assertGenre.length > GAME_ASSERTION_LIMITS.step) throw new Error('Invalid playtest genre.');
    checks.push(...gameAssertionsFor(assertGenre));
    if (!checks.length) throw new Error('Unknown playtest genre.');
  } else {
    if (!Array.isArray(assertions) || !assertions.length || assertions.length > GAME_ASSERTION_LIMITS.assertions) {
      throw new Error('Provide between 1 and ' + GAME_ASSERTION_LIMITS.assertions + ' playtest assertions.');
    }
    for (const check of assertions) {
      if (!isGameAssertion(check)) throw new Error('Invalid playtest assertion at index ' + checks.length + '.');
      checks.push({ ...check });
    }
  }

  // Reject scripts that cannot produce the requested evidence before launching the engine.
  const labels = new Map<string, number>();
  for (const step of script) {
    if (!('capture' in step)) continue;
    if (labels.has(step.capture)) throw new Error('Duplicate playtest capture ' + step.capture + '.');
    labels.set(step.capture, labels.size);
  }
  let last = -1;
  for (const check of checks) {
    const index = labels.get(check.step);
    if (index === undefined) throw new Error('Missing playtest capture ' + check.step + '.');
    if (index < last) throw new Error('Playtest capture ' + check.step + ' is out of order.');
    if (check.from && (labels.get(check.from) ?? index) >= index) {
      throw new Error('Capture ' + check.from + ' before ' + check.step + '.');
    }
    last = index;
  }
  return assertGenre === undefined ? { assertions: checks } : { assertGenre: assertGenre.trim() };
}

function compareTarget(value: unknown, wrong: (why: string) => never): string {
  try { return parseGameCompareTarget(value); }
  catch { return wrong('"compare" is the path of a PNG, JPEG or WebP picture inside the project.'); }
}

/** Pure validation shared by CLI, HTTP and the privileged capture host.
 * The pointer has a left and a right button: for each, mouseDown/mouseUp alternate, and a click needs it released. A drag uses the left one. */
export function parseGamePlaytestRequest(input: unknown): ParsedGamePlaytestRequest {
  const fail = (why: string): never => { throw new Error(why); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('A playtest request is an object.');
  const value = input as Record<string, unknown>;
  const unknown = Object.keys(value).find(key => !['script', 'durationMs', 'captureIntervalMs', 'preset', 'seed', 'viewport', 'assertGenre', 'assertions', 'query', 'fast', 'player', 'walk', 'health', 'keepSaves'].includes(key));
  if (unknown !== undefined) return fail(`A playtest does not know ${JSON.stringify(unknown.slice(0, 40))}.`);
  if (value.fast !== undefined && typeof value.fast !== 'boolean') return fail('fast is true or false.');
  if (value.keepSaves !== undefined && typeof value.keepSaves !== 'boolean') return fail('keepSaves is true or false.');
  if (value.walk !== undefined && typeof value.walk !== 'boolean') return fail('walk is true or false.');
  const walk = value.walk === true, fast = value.fast === true || walk;
  if (value.player !== undefined && !fast) throw new Error('A player needs the fast clock: add --fast');
  if (value.health !== undefined && (!walk || typeof value.health !== 'string' || !/^[\w.]{1,80}$/u.test(value.health))) return fail('health names one state field for a walk, such as player.oxygen.');
  const longest = fast ? GAME_PLAYTEST_LIMITS.fastDurationMs : GAME_PLAYTEST_LIMITS.durationMs;
  const viewport = parseGameViewport(value.viewport);
  const durationMs = value.durationMs ?? (walk ? GAME_WALK_LIMITS.durationMs : 5000);
  if (Number.isInteger(durationMs) && (durationMs as number) > longest) {
    throw new Error(fast ? 'A fast playtest covers up to one hour of game time.'
      : 'A playtest covers up to 30 seconds. To see a whole round of a web or Godot game add --fast; --duration is then game time, up to 3600 seconds.');
  }
  const captureIntervalMs = value.captureIntervalMs ?? gamePlaytestDefaultCaptureInterval(durationMs);
  if (!Number.isInteger(durationMs) || (durationMs as number) < 100 || (durationMs as number) > longest
    || !Number.isInteger(captureIntervalMs) || (captureIntervalMs as number) < 100 || (captureIntervalMs as number) > longest) {
    return fail(`A playtest and the time between its periodic frames are whole milliseconds from 100 to ${longest}.`);
  }
  const preset = value.preset, seed = value.seed;
  if (walk && preset !== undefined) return fail('A walk follows a --script, not a preset.');
  if (preset !== undefined && !isGamePlaytestPresetId(preset)) return fail('Unknown playtest preset.');
  // A seed means something only for a seeded preset, and a seeded preset is not reproducible without one.
  const seeded = preset !== undefined && GAME_PLAYTEST_SEEDED_PRESETS.includes(preset);
  if (seeded ? !isGamePlaytestSeed(seed) : seed !== undefined) return fail(seeded ? `The preset ${preset} needs a seed.` : 'Only a random preset takes a seed.');
  const raw = value.script ?? [];
  if (!Array.isArray(raw)) return fail('A playtest script is a list of steps.');
  if (raw.length > GAME_PLAYTEST_LIMITS.steps || JSON.stringify(raw).length > GAME_PLAYTEST_LIMITS.scriptBytes) {
    return fail(`A playtest script has up to ${GAME_PLAYTEST_LIMITS.steps} steps and ${GAME_PLAYTEST_LIMITS.scriptBytes} characters.`);
  }
  let elapsed = 0, captures = 0, filmedUntil = 0, reloads = 0;
  const pressed = new Set<'left' | 'right'>(), bursts = new Set<string>();
  const script = raw.map((item: unknown, index): GamePlaytestStep => {
    const wrong = (why: string): never => fail(`Step ${index + 1} of the playtest script, ${(JSON.stringify(item) ?? 'undefined').slice(0, 120)}: ${why}`);
    const shape = 'use one of {"wait":500}, {"key":"ArrowRight","down":true}, {"key":"Space","press":true,"holdMs":80}, {"click":[x,y]} (or move, mouseDown, mouseUp; add "button":"right" for the right button), {"drag":{"from":[x,y],"to":[x,y],"durationMs":300}} and {"capture":"name"} (add "compare":"concept/screen-bag.png" to put it beside a picture) and {"burst":"swing"} (films the next moment close up; add "seconds", "around":[x,y] and "zoom") and {"reload":true} (closes a web game and opens it again as the same player). A capture and a burst take "moment":"The parade", the plan\'s name for what they show.';
    const point = (at: unknown): GamePlaytestPoint => gamePlaytestPoint(at, viewport) ?? wrong(`a point is [x, y] inside the ${viewport.width}x${viewport.height} window.`);
    const gesture = (ms: unknown, fallback: number): number => {
      const value = ms ?? fallback;
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > GAME_PLAYTEST_LIMITS.gestureMs) return wrong(`holdMs and durationMs are whole milliseconds from 0 to ${GAME_PLAYTEST_LIMITS.gestureMs}.`);
      elapsed += value as number; return value as number;
    };
    const released = (button: 'left' | 'right' = 'left') => { if (pressed.has(button)) wrong(`the ${button} button is still down. Release it with mouseUp first.`); };
    if (!item || typeof item !== 'object' || Array.isArray(item)) return wrong(shape);
    const step = item as Record<string, unknown>, keys = Object.keys(step).filter(key => key !== 'button' && !((key === 'compare' || key === 'moment') && 'capture' in step) && !('burst' in step && GAME_BURST_FIELDS.includes(key))), only = keys.length === 1 ? keys[0] : undefined;
    if ('button' in step && !(['click', 'mouseDown', 'mouseUp'].includes(only ?? '') && (step.button === 'left' || step.button === 'right'))) {
      return wrong('"button" is "left" or "right" and goes with click, mouseDown or mouseUp.');
    }
    // One held button is the one a bare mouseUp lets go of.
    const button = step.button === 'right' || only === 'mouseUp' && !('button' in step) && !pressed.has('left') && pressed.has('right') ? 'right' : 'left';
    const which = button === 'right' ? { button } as const : {};
    if (only === 'wait' && Number.isInteger(step.wait) && (step.wait as number) >= 0) { elapsed += step.wait as number; return { wait: step.wait as number }; }
    if (only === 'capture') {
      if (typeof step.capture !== 'string' || !/^[\w-]{1,64}$/.test(step.capture)) return wrong('a capture name has 1 to 64 letters, digits, _ and -.');
      captures++; return { capture: step.capture, ...('compare' in step ? { compare: compareTarget(step.compare, wrong) } : {}), ...('moment' in step ? { moment: parseGameMoment(step.moment, wrong) } : {}) };
    }
    if (only === 'burst') {
      const burst = parseGameBurst(step, point, wrong);
      if (bursts.has(burst.burst)) return wrong('another burst has this name.');
      if (bursts.size >= GAME_BURST.perPlaytest) return wrong(`a playtest films up to ${GAME_BURST.perPlaytest} bursts.`);
      bursts.add(burst.burst); filmedUntil = Math.max(filmedUntil, elapsed + gameBurstTimes(burst).at(-1)!);
      return burst;
    }
    if (only === 'reload') {
      if (step.reload !== true) return wrong('it is {"reload":true}, and nothing else.');
      released('left'); released('right');
      if (++reloads > GAME_RELOAD.perPlaytest) return wrong(`a playtest closes and opens the game up to ${GAME_RELOAD.perPlaytest} times.`);
      return { reload: true };
    }
    if (only === 'move') return { move: point(step.move) };
    if (only === 'click') { released(button); return { click: point(step.click), ...which }; }
    if (only === 'mouseDown') { released(button); pressed.add(button); return { mouseDown: point(step.mouseDown), ...which }; }
    if (only === 'mouseUp') {
      if (!pressed.delete(button)) return wrong('there is no mouseDown before it.');
      return { mouseUp: point(step.mouseUp), ...which };
    }
    if (only === 'drag') {
      released();
      const drag = step.drag as Record<string, unknown> | null;
      if (!drag || typeof drag !== 'object' || Array.isArray(drag) || Object.keys(drag).some(key => !['from', 'to', 'durationMs'].includes(key))) return wrong(shape);
      return { drag: { from: point(drag.from), to: point(drag.to), durationMs: gesture(drag.durationMs, 300) } };
    }
    const hold = keys.length === 2 && typeof step.down === 'boolean';
    if (!('key' in step) || !(hold || step.press === true && keys.every(key => ['key', 'press', 'holdMs'].includes(key)))) return wrong(shape);
    const key = gamePlaytestKey(step.key) ?? wrong(`a key is ${PLAYTEST_KEYS}.`);
    return hold ? { key, down: step.down as boolean } : { key, press: true, holdMs: gesture(step.holdMs, 80) };
  });
  if (elapsed > (durationMs as number)) return fail(`The script's waits and holds add up to ${elapsed / 1000} s, longer than the playtest (${(durationMs as number) / 1000} s).`);
  if (filmedUntil > (durationMs as number)) return fail(`A burst of this script films until ${filmedUntil / 1000} s, longer than the playtest (${(durationMs as number) / 1000} s).`);
  if (captures >= GAME_PLAYTEST_LIMITS.frames) return fail(`A script takes up to ${GAME_PLAYTEST_LIMITS.frames - 1} named captures.`);
  return { durationMs: durationMs as number, captureIntervalMs: captureIntervalMs as number, script,
    ...parsePlaytestAssertions(value, script),
    ...(preset !== undefined ? { preset } : {}), ...(seeded ? { seed: seed as number } : {}),
    ...(value.viewport !== undefined ? { viewport } : {}),
    ...(value.query !== undefined ? { query: parseGameUrlQuery(value.query) } : {}),
    ...(value.keepSaves === true ? { keepSaves: true } : {}),
    ...(fast ? { fast: true } : {}), ...(walk ? { walk: true } : {}), ...(value.health ? { health: value.health as string } : {}), ...(value.player !== undefined ? { player: parseGamePlayerPath(value.player) } : {}) };
}

export * from './game-playtest-presets.js';
export * from './game-playtest-burst.js';
export * from './game-viewport.js';
export * from './game-compare.js';
export * from './game-capture.js';
export * from './game-fast-playtest.js';

/** Use total measured time rather than averaging reciprocal frame intervals. */
export function gamePlaytestFps(timestamps: number[]): GamePlaytestFps | null {
  const deltas = timestamps.slice(1).map((time, i) => time - timestamps[i]!).filter(ms => Number.isFinite(ms) && ms > 0);
  if (!deltas.length) return null;
  return { min: 1000 / Math.max(...deltas), avg: deltas.length * 1000 / deltas.reduce((sum, ms) => sum + ms, 0), samples: deltas.length };
}

export type CreateGameFromTemplateResponse = import('./projects.js').ImportFolderResponse & {
  git: GameTemplateGitResult;
  /** Present when the request was confirmed in a system dialog and declared follow-ups. */
  followUpPasses?: import('./follow-up-passes.js').NewGameFollowUpPasses;
};
export type GamePackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

/** GET/POST /api/projects/:id/game/install-deps. DELETE ?installId=<id> cancels that install only. */
export interface GameInstallDepsResult {
  status: 'ready' | 'installing' | 'installed' | 'failed';
  /** Identifies a daemon-owned attempt across progress, cancellation and completion. */
  installId?: string;
  packageManager?: GamePackageManager;
  requestedPackageManager?: GamePackageManager;
  fallback?: boolean;
  installCommand?: string;
  /**
   * `NPM_MISSING`: Node.js is there without npm. `PACKAGE_MANAGER_MISSING`: neither the manager
   * the game asks for (`requestedPackageManager`) nor npm, which would do instead.
   */
  reasonCode?: 'NODE_INCOMPATIBLE' | 'NODE_MISSING' | 'NPM_MISSING' | 'PACKAGE_MANAGER_MISSING' | 'UNSUPPORTED_ENGINE'
    | 'INSTALL_FAILED' | 'INSTALL_TIMEOUT' | 'INSTALL_CANCELLED' | 'INSTALL_BUSY';
  message?: string;
  exitCode?: number | null;
  logRef?: string;
  logTail?: string;
}
