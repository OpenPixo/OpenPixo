import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createCommandInvocation, forceStopWindowsProcessTree } from '@openpixo/platform';
import type { CodexImageReasonCode, GeneratedProjectAssetFile, ImageOutputSize, ProjectMetadata } from '@openpixo/contracts';
import { kindFor, mimeFor, resolveProjectDir, resolveProjectWritePath } from '../projects.js';
import { clampCodexReasoning } from '../runtimes/defs/shared.js';
import { codexImageDataRoot, resolveCodexImageRuntime, type CodexImageRuntime } from './codex-image-runtime.js';
import { cropSafeAreaInstruction, finalSizeInstruction, keyedBackgroundInstruction, letterboxInstruction, type PixelSize, type RgbColor, type ShapedImage } from './image-output.js';

/**
 * How long a job may take: 8 minutes for one picture, 20 for four. The slowest of 300 finished local
 * jobs took 6.3 minutes (2026-12); a Codex that stalls never ends by itself.
 */
const jobTimeoutMs = (count: number) => (4 + 4 * count) * 60 * 1000;
/** Codex ended its turn at most 11 s after it saved the picture (98 local jobs). After this long it has stalled. */
const STALLED_AFTER_PICTURE_MS = 30 * 1000;
const PICTURE_CHECK_MS = 1000;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const DIAGNOSTIC_LIMIT = 16 * 1024;

/**
 * An image job carries only what one image_gen call needs. A build makes
 * 50–160 images on the user's own ChatGPT plan, and each turn otherwise loads
 * the user's whole Codex setup: on Codex CLI 0.160.0 a real thread carried
 * ~42 KB of global skill instructions, ~34 KB of AGENTS.md found by walking up
 * from the temp cwd, the multi-agent role blocks and the recommended-plugin
 * list, about 45k input tokens per request. The skill list also sent the model
 * looking for an "imagegen skill" through a 41 KB tool listing before it drew.
 *
 * - `project_doc_max_bytes=0`: no AGENTS.md discovery.
 * - `skills.include_instructions=false`: no skills block.
 * - `agents.enabled=false`: no multi-agent role/mode blocks. The model catalogue
 *   turns multi-agent v2 on for some models, so `--disable multi_agent` alone
 *   does not remove them.
 * - `--disable plugins` / `--disable apps`: no plugin or connector instructions.
 *
 * Measured with `codex debug prompt-input`: 85.7k → 10.7k characters of input
 * items. A real image with the same reference then took two requests,
 * 12.9k + 15.4k input tokens (28k), where the old thread took 167k. The user's MCP servers stay configured: an empty `mcp_servers` table
 * merges instead of clearing them. Image runs only; the agent runtime keeps the
 * user's full setup.
 *
 * The user's global `AGENTS.md` in CODEX_HOME still arrives: Codex has no switch for it.
 * `codexImageInstruction` says which of its rules this job already settles.
 */
export const CODEX_IMAGE_CONTEXT_ARGS: readonly string[] = [
  '-c', 'project_doc_max_bytes=0',
  '-c', 'skills.include_instructions=false',
  '-c', 'agents.enabled=false',
  '--disable', 'plugins',
  '--disable', 'apps',
];

/**
 * An image job runs on the Codex model the user picked in OpenPixo, at low
 * reasoning. The model only turns the request into one image_gen call, so the
 * user's agent reasoning (often `high`) would think for nothing on each of a
 * build's 50–160 images. With no picked model the CLI's own default applies.
 * `low` is clamped the way agent runs clamp it (`gpt-5.1-codex-mini` → `medium`).
 */
export function codexImageModelArgs(model: string | undefined): string[] {
  return [...(model ? ['-m', model] : []), '-c', `model_reasoning_effort="${clampCodexReasoning(model, 'low')}"`];
}

export class CodexImageError extends Error {
  /**
   * Codex's own short reason, for the daemon log only (`[media] … "detail"`).
   * Never copied into task state, CLI output or the UI.
   */
  logDetail?: string;
  /** Codex ended the job with an answer in words and never drew, so asking again costs no image. */
  answeredInWords?: boolean;
  constructor(readonly code: CodexImageReasonCode, message: string,
    readonly status = 502, readonly retryable = false) {
    super(message);
    this.name = 'CodexImageError';
  }
}

const LOG_DETAIL_LIMIT = 300;

/**
 * The reason inside one Codex `error` / `turn.failed` message. The API's error
 * body arrives as a JSON string there; its inner message and code are what say
 * why (`The 'gpt-6.2-sol' model is not supported … (model_not_found)`).
 */
export function codexFailureReason(message: string): string | undefined {
  let reason = message;
  try {
    const body = JSON.parse(message);
    const inner = body?.error && typeof body.error === 'object' ? body.error : body;
    if (typeof inner?.message === 'string' && inner.message.trim()) {
      reason = inner.message + (typeof inner.code === 'string' && inner.code ? ` (${inner.code})` : '');
    }
  } catch { /* A plain sentence is already the reason. */ }
  const trimmed = reason.replace(/\s+/g, ' ').trim().slice(0, LOG_DETAIL_LIMIT);
  return trimmed || undefined;
}

/** Attach Codex's last reported reason to a failure, for the daemon log. */
function withLogDetail(error: CodexImageError, reason: string | undefined): CodexImageError {
  if (reason) error.logDetail = reason;
  return error;
}

// Codex's answer when the model it runs on is not offered to this sign-in (a
// ChatGPT login and a config.toml default it cannot use). Every image fails the
// same way, so it is not retryable, and the fix is another Codex model.
const MODEL_UNSUPPORTED_RE = /model_not_found|model is not supported/i;

export interface CodexImageOptions {
  dataRoot: string;
  prompt: string;
  negativePrompt?: string | undefined;
  count?: number | undefined;
  images?: readonly (string | { abs: string; dataUrl: string })[] | undefined;
  background?: 'transparent' | 'scene' | undefined;
  aspect?: string | undefined;
  resolution?: string | undefined;
  /** Final size the host resizes to; a composition hint for image_gen. */
  finalSize?: ImageOutputSize | undefined;
  /** Backdrop color to paint if image_gen cannot return alpha. */
  keyColor?: RgbColor | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  /** How long Codex may stay open once its pictures are saved. Tests shorten it. */
  stalledAfterPictureMs?: number | undefined;
  onProgress?: ((message: string) => void) | undefined;
  /** Tests supply a fake executable; production always uses the runtime detector. */
  resolveRuntime?: ((dataRoot: string, options?: { generating?: boolean }) => Promise<CodexImageRuntime>) | undefined;
}

/** Width over height of `WxH` or `W:H`, or null for anything else (`1k`, `720p`). */
function shapeRatio(value: string | undefined): number | null {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?)\s*[x:×]\s*(\d+(?:\.\d+)?)$/iu);
  if (!match) return null;
  const width = Number(match[1]), height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}

/**
 * The resolution hint image_gen may be given, or undefined. A hint whose shape
 * differs from the requested aspect or final size contradicted them: a style's
 * recommended 1024x1024 went out as "Aspect ratio: 16:9. Size hint: 1024x1024.
 * Final asset size: 1536x864". The aspect and final size are what the host
 * produces, so a hint that does not match their shape is left out.
 */
export function codexSizeHint(options: Pick<CodexImageOptions, 'aspect' | 'resolution' | 'finalSize'>): string | undefined {
  const resolution = options.resolution?.trim();
  if (!resolution) return undefined;
  const target = options.finalSize ? options.finalSize.width / options.finalSize.height : shapeRatio(options.aspect);
  if (target === null) return options.aspect ? undefined : resolution;
  const hinted = shapeRatio(resolution);
  return hinted !== null && Math.abs(hinted / target - 1) <= 0.02 ? resolution : undefined;
}

/** image_gen spends this many pixels on a picture, whatever its shape: 1254x1254, 1672x941, 2172x724. */
const CODEX_IMAGE_PIXELS = 1536 * 1024;
/** The longest shape it draws, long side over short side. */
const CODEX_IMAGE_LONGEST = 3;

/**
 * The canvas image_gen draws a final size on: the shape it is asked for, up to three to one. It was
 * once taken to have three fixed canvases and asked for bars where a crop would cut. It then painted
 * the bars inside a picture that already had the right shape, and cutting them off took a sixth of
 * its width with it: half a title and the ends of its buttons (50 of 115 wide pictures, 2026-12-31).
 */
export function codexImageCanvas(final: PixelSize): PixelSize {
  const ratio = Math.min(CODEX_IMAGE_LONGEST, Math.max(1 / CODEX_IMAGE_LONGEST, final.width / final.height));
  return { width: Math.round(Math.sqrt(CODEX_IMAGE_PIXELS * ratio)), height: Math.round(Math.sqrt(CODEX_IMAGE_PIXELS / ratio)) };
}

/** `9:16` for a size, or `2.35:1` where whole numbers would say nothing. */
function shapeName({ width, height }: PixelSize): string {
  let [divisor, rest] = [width, height];
  while (rest) [divisor, rest] = [rest, divisor % rest];
  const [w, h] = [width / divisor, height / divisor];
  if (Math.max(w, h) <= 21) return `${w}:${h}`;
  return width > height ? `${+(width / height).toFixed(2)}:1` : `1:${+(height / width).toFixed(2)}`;
}

/**
 * Asks for the final shape itself, so nothing has to be cut off afterwards. It names the shape and no
 * pixels: "portrait picture of 941x1672" came back as 981x1602 four times of four, "one tall 9:16
 * picture" as 941x1672 (2026-12-31).
 */
function wholeCanvasInstruction(final: PixelSize): string {
  const shape = final.width === final.height ? 'square' : `${final.width > final.height ? 'wide' : 'tall'} ${shapeName(final)}`;
  return `Framing: one ${shape} picture, filled to all four edges, without bars or a border. Text, buttons and faces are whole, with a small margin to every edge.`;
}

export function codexImageInstruction(options: CodexImageOptions): string {
  const sizeHint = codexSizeHint(options);
  // A transparent subject is fitted whole. An opaque image is drawn in its final shape; only one longer
  // than image_gen draws is cropped from its canvas, and with a key colour the margins that go are
  // painted as bars the host can find and cut exactly.
  const framing = options.finalSize && options.background !== 'transparent'
    ? (options.keyColor
      ? letterboxInstruction(codexImageCanvas(options.finalSize), options.finalSize, options.keyColor, 'image_gen')
      : cropSafeAreaInstruction(codexImageCanvas(options.finalSize), options.finalSize, 'image_gen'))
      ?? wholeCanvasInstruction(options.finalSize)
    : undefined;
  // The aspect is one of five names. Beside the framing of a longer shape it would ask for another picture.
  const named = shapeRatio(options.aspect), final = framing && options.finalSize ? options.finalSize.width / options.finalSize.height : null;
  const aspect = named !== null && final !== null && Math.abs(named / final - 1) > 0.02 ? undefined : options.aspect;
  return [
    `Use your built-in image_gen tool to generate exactly ${options.count ?? 1} image(s).`,
    'Make one image_gen call per image. Do not use API/CLI fallbacks, write code, or run shell commands.',
    'The user already chose this tool for this image. Standing instructions about which image tool to use, or which file or skill to read before making images, are settled: do not look for them.',
    'Nobody can answer questions during this job. Never ask one: draw the best reading of the request.',
    ...(options.images?.length ? ['The attached images are references or edit targets. Preserve what the request does not ask to change.'] : []),
    ...(options.background === 'transparent' ? ['Use a genuinely transparent background and preserve the alpha channel.',
      ...(options.keyColor ? [`If you cannot return alpha: ${keyedBackgroundInstruction(options.keyColor)}`] : [])] : []),
    ...(aspect ? [`Aspect ratio: ${aspect}.`] : []),
    ...(sizeHint ? [`Size hint: ${sizeHint}.`] : []),
    // "864x1536" put a 9:16 picture on a 1024x1536 canvas, two times of three: where the shape is
    // named, a size is only told when it is so small that the drawing must be simpler.
    ...(options.finalSize && (!framing || Math.max(options.finalSize.width, options.finalSize.height) <= 256) ? [finalSizeInstruction(options.finalSize)] : []),
    ...(framing ? [`${framing} Put this framing in the image_gen prompt.`] : []),
    '', 'Image request:', options.prompt,
    ...(options.negativePrompt ? ['', 'Avoid:', options.negativePrompt] : []),
    '', 'When finished, reply only with DONE.',
  ].join('\n');
}

// What Codex reports when OpenAI's safety system refuses an image_gen call: the tool error carries
// `moderation_blocked` / "rejected by the safety system", and the thread's last agent message says
// it was "blocked by the safety system". The thread still exits 0 with no image, so without this
// check the refusal reads as an empty result and the agent is told to switch models.
const SAFETY_BLOCK_RE = /moderation_blocked|(?:blocked|rejected) by (?:the |OpenAI'?s )?safety system|content[ _]polic(?:y|ies)/i;

// Codex's own sentence ("… or try again at Dec 28th, 2026 3:45 PM.") stays out of task state; only the time is taken.
const RESET_TIME_RE = /(?:try again|resets?) ((?:at (?:[A-Z][a-z]{2,8} \d{1,2}(?:st|nd|rd|th)?,? (?:\d{4},? )?)?\d{1,2}:\d{2}(?: ?[AP]M)?)|(?:in \d+ (?:day|hour|minute)s?(?:,? (?:and )?\d+ (?:day|hour|minute)s?)*))/i;

/** What one piece of Codex output says went wrong, or null when it names nothing known. */
function knownFailure(text: string): CodexImageError | null {
  if (SAFETY_BLOCK_RE.test(text)) {
    return new CodexImageError('CODEX_IMAGE_CONTENT_BLOCKED', "OpenAI's safety filter refused this picture, not OpenPixo. Often one word is enough for that: describe the same picture in other words and try again.", 400, false);
  }
  if (MODEL_UNSUPPORTED_RE.test(text)) {
    return new CodexImageError('CODEX_IMAGE_MODEL_UNSUPPORTED',
      'Codex cannot use its model with this sign-in. Pick a different Codex model in OpenPixo, then try again.', 400, false);
  }
  if (/quota|usage[_ ]limit|insufficient[_ ]credits?|credits?.{0,30}(?:exhausted|insufficient)|limit.{0,30}(?:reset|plan)|out of credits/i.test(text)) {
    const resets = RESET_TIME_RE.exec(text)?.[1];
    return new CodexImageError('CODEX_IMAGE_QUOTA_EXCEEDED',
      `Your Codex plan image limit has been reached.${resets ? ` It resets ${resets}.` : ''} Wait for it to reset or choose another image model.`, 429);
  }
  if (/not (?:logged|signed) in|not authenticated|login required|please (?:log|sign) in|unauthorized|(?<![\w.,])401(?!\w)|token.{0,30}expired/i.test(text)) {
    return new CodexImageError('CODEX_CLI_AUTH_REQUIRED', 'Codex sign-in is required. Run codex login with your ChatGPT account.', 401);
  }
  if (/rate[_ -]?limit|too many requests|(?<![\w.,])429(?!\w)|throttl/i.test(text)) {
    return new CodexImageError('CODEX_IMAGE_RATE_LIMITED', 'Codex image generation is rate limited. Try again later.', 429, true);
  }
  return null;
}

/** What a job printed, apart by who said it. */
interface CodexOutput { errors: string; words: string; stderr: string }

/**
 * Codex's own error events and answer decide. Its stderr also carries the log lines of the user's tool
 * servers, where a time like `10:39:03.401` once read as a 401, so it counts only when Codex named no error.
 * A Codex that ended its turn normally was signed in, so then a 401 there is a tool server's.
 */
function failureFrom({ errors, words, stderr }: CodexOutput, exit: number | null): CodexImageError {
  const logged = errors ? null : knownFailure(stderr);
  return knownFailure(`${errors}\n${words}`) ?? (exit === 0 && logged?.code === 'CODEX_CLI_AUTH_REQUIRED' ? null : logged)
    ?? new CodexImageError('CODEX_IMAGE_FAILED', 'Codex image generation failed. Check the CLI or choose another image provider.', 502, true);
}

const cancelled = () => new CodexImageError('CODEX_IMAGE_CANCELLED', 'Codex image generation was cancelled.', 499);

async function directories(root: string): Promise<string[]> {
  try { return await readdir(root); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

/** One picture, and the file in Codex's own folder it was read from. */
interface CodexPicture { bytes: Buffer; ext: string; file: string }

/** The pictures Codex saved for one thread, in name order. */
async function savedPictures(threadRoot: string): Promise<CodexPicture[]> {
  const pictures: CodexPicture[] = [];
  for (const name of (await directories(threadRoot)).sort()) {
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;
    const file = path.join(threadRoot, name);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) continue;
    pictures.push({ bytes: await readFile(file), ext, file });
  }
  return pictures;
}

/** Every picture asked for is there and whole. */
async function isCompleteSet(pictures: readonly CodexPicture[], count: number): Promise<boolean> {
  if (pictures.length < count) return false;
  try { await Promise.all(pictures.map(picture => sharp(picture.bytes, { failOn: 'error' }).raw().toBuffer())); return true; }
  catch { return false; }
}

/** The listed model that drew after Codex's own default was refused to this sign-in. */
let workingModel: string | undefined;

/**
 * One image request. A job that cannot have cost a picture is run once more:
 *
 * - Codex only answered in words. On 2026-12-23 a rule in the user's own Codex instructions made one of
 *   six jobs ask for a preferences file, and the user lost the picture.
 * - Codex's own default model is not offered to this sign-in, and the user picked none in OpenPixo. The
 *   model only passes the request on, so another one Codex lists does as well.
 */
export async function generateCodexImages(options: CodexImageOptions): Promise<CodexPicture[]> {
  const count = options.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error('Codex image count must be an integer from 1 to 4');
  if (options.signal?.aborted) throw cancelled();
  const runtime = await (options.resolveRuntime ?? resolveCodexImageRuntime)(options.dataRoot, { generating: true });
  const model = runtime.model ?? workingModel;
  try {
    return await runCodexImageJob(options, count, runtime, model);
  } catch (error) {
    if (!(error instanceof CodexImageError) || options.signal?.aborted) throw error;
    if (error.answeredInWords) return runCodexImageJob(options, count, runtime, model);
    if (error.code !== 'CODEX_IMAGE_MODEL_UNSUPPORTED' || runtime.model) throw error;
    const other = runtime.models?.find(id => id !== model && !error.logDetail?.includes(`'${id}'`));
    if (!other) throw error;
    const pictures = await runCodexImageJob(options, count, runtime, other);
    workingModel = other;
    return pictures;
  }
}

/** Set once a job without a session file said it was done and left no picture. See `args` below. */
let keepSession = false;

/** A new thread owns its output directory. Never search other threads as a fallback. */
async function runCodexImageJob(options: CodexImageOptions, count: number, runtime: CodexImageRuntime, model: string | undefined): Promise<CodexPicture[]> {
  if (!runtime.status.available || !runtime.executable) {
    throw new CodexImageError(runtime.status.reasonCode ?? 'CODEX_CLI_NOT_FOUND', runtime.status.reason ?? 'Codex CLI is unavailable.', 503);
  }
  const env: NodeJS.ProcessEnv = { ...runtime.env, PIXO_DATA_DIR: options.dataRoot };
  const imageRoot = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images');
  const existingThreads = new Set(await directories(imageRoot));
  const tempRoot = path.join(options.dataRoot, 'tmp', 'codex-image');
  await mkdir(tempRoot, { recursive: true });
  const cwd = await mkdtemp(path.join(tempRoot, 'run-'));
  try {
    // Codex takes file paths. Keep the validated snapshots in this task's
    // temporary directory so a later project edit cannot change the input.
    const images: string[] = [];
    for (const image of options.images ?? []) {
      if (typeof image === 'string') {
        images.push(path.resolve(image));
      } else {
        const file = path.join(cwd, `reference-${images.length + 1}${path.extname(image.abs)}`);
        await writeFile(file, Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(',') + 1), 'base64'), { flag: 'wx' });
        images.push(file);
      }
    }
    // No session file: it holds the whole picture as text (about 8 MB a job), and nobody opens it again.
    // Codex still writes the picture itself into generated_images (checked on 0.177.4). Every version
    // since at least 0.130 knows the flag; should one save no picture with it, the next job goes without.
    const args = ['exec', ...(keepSession ? [] : ['--ephemeral']), '--skip-git-repo-check', '-s', 'read-only', '--json', '--color', 'never',
      ...CODEX_IMAGE_CONTEXT_ARGS, ...codexImageModelArgs(model),
      ...images.map(image => `--image=${image}`), '-C', cwd, '-'];
    const invocation = createCommandInvocation({ command: runtime.executable, args, env });
    let threadId: string | undefined;
    const output: CodexOutput = { errors: '', words: '', stderr: '' };
    // The last reason Codex's own error events gave, for the daemon log.
    let failureReason: string | undefined;
    let lastMessage = '';
    const failed = (error: CodexImageError) => withLogDetail(error, failureReason);
    const noOutput = () => {
      const error = new CodexImageError('CODEX_IMAGE_NO_OUTPUT', 'Codex did not produce an image. Try another prompt or image provider.');
      // After DONE an image may exist somewhere and be paid for. Any other last word means none was drawn.
      error.answeredInWords = lastMessage !== '' && !/^done\b/i.test(lastMessage);
      if (!error.answeredInWords) keepSession = true;
      return withLogDetail(error, failureReason ?? (error.answeredInWords ? codexFailureReason(lastMessage) : undefined));
    };
    let pendingLine = '';
    let stopReason: CodexImageError | undefined;
    let stopping: Promise<void> | undefined;
    let ended = false;
    let pictureCheck: NodeJS.Timeout | undefined;
    let lastSeen = '';
    // Codex can save its pictures and then stall without ending the turn (two of 102 on 2026-12-15).
    const watchPictures = async (threadRoot: string): Promise<void> => {
      // A file Codex is still writing can refuse to be read; the next check gets it.
      const pictures = await savedPictures(threadRoot).catch(() => []);
      const seen = pictures.map(picture => `${picture.file}:${picture.bytes.length}`).join();
      const settled = seen === lastSeen && await isCompleteSet(pictures, count);
      lastSeen = seen;
      if (ended) return;
      pictureCheck = settled
        ? setTimeout(() => stop(), options.stalledAfterPictureMs ?? STALLED_AFTER_PICTURE_MS)
        : setTimeout(() => void watchPictures(threadRoot), PICTURE_CHECK_MS);
    };
    const append = (kind: keyof CodexOutput, text: string) => { output[kind] = (output[kind] + '\n' + text).slice(-DIAGNOSTIC_LIMIT); };
    const parseLine = (line: string) => {
      try {
        const event = JSON.parse(line);
        if (event.type === 'thread.started' && typeof event.thread_id === 'string'
          && /^[a-zA-Z0-9_-]{1,128}$/.test(event.thread_id) && !threadId) {
          threadId = event.thread_id as string;
          if (!existingThreads.has(threadId)) void watchPictures(path.join(imageRoot, threadId));
          options.onProgress?.('Codex · image_gen');
        }
        if (event.type === 'error' || event.type === 'turn.failed') {
          append('errors', line);
          const message = event.type === 'error' ? event.message : event.error?.message;
          if (typeof message === 'string') failureReason = codexFailureReason(message) ?? failureReason;
        }
        if (event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
          append('words', event.item.text);
          lastMessage = event.item.text.trim();
        }
      } catch { /* Non-JSON CLI diagnostics are not output paths. */ }
    };
    const spawnedAtMs = Date.now();
    const child = spawn(invocation.command, invocation.args, {
      cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      detached: process.platform !== 'win32',
    });
    // Without a reason: the pictures are there and only Codex's own end is missing.
    const stop = (reason?: CodexImageError) => {
      if (stopping) return;
      stopReason = reason;
      stopping = (async () => {
        if (!child.pid) return;
        if (process.platform === 'win32') await forceStopWindowsProcessTree(child.pid, { spawnedAtMs });
        else { try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; } }
      })().catch(() => { child.kill('SIGKILL'); });
    };
    const abort = () => stop(cancelled());
    const timeout = setTimeout(() => stop(new CodexImageError('CODEX_IMAGE_TIMEOUT', 'Codex image generation timed out. Try again or switch providers.', 504, true)), options.timeoutMs ?? jobTimeoutMs(count));
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    try {
      const exit = await new Promise<number | null>((resolve, reject) => {
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          pendingLine += chunk;
          let newline: number;
          while ((newline = pendingLine.indexOf('\n')) !== -1) {
            parseLine(pendingLine.slice(0, newline)); pendingLine = pendingLine.slice(newline + 1);
          }
          if (pendingLine.length > DIAGNOSTIC_LIMIT * 4) pendingLine = '';
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => append('stderr', chunk));
        child.stdin.on('error', () => { /* Early exit is classified from close/error. */ });
        child.once('error', error => reject(new CodexImageError(
          (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'CODEX_CLI_NOT_FOUND' : 'CODEX_IMAGE_FAILED',
          'Codex CLI could not be started. Detect the CLI again in Settings.', 503,
          // A program that is there and did not start had no memory left, or the like. That passes.
          (error as NodeJS.ErrnoException).code !== 'ENOENT')));
        child.once('close', code => resolve(code));
        child.stdin.end(codexImageInstruction(options), 'utf8');
      });
      if (pendingLine) parseLine(pendingLine);
      if (stopping) await stopping;
      if (options.signal?.aborted) throw cancelled();
      const pictures = threadId && !existingThreads.has(threadId) ? await savedPictures(path.join(imageRoot, threadId)) : [];
      // A finished job hands over what it drew. One that stalled or failed does so only with every picture whole.
      if (pictures.length && ((exit === 0 && !stopping) || await isCompleteSet(pictures, count))) return pictures;
      if (stopReason) throw stopReason;
      const failure = failureFrom(output, exit);
      if (exit !== 0 || failure.code !== 'CODEX_IMAGE_FAILED') throw failed(failure);
      throw noOutput();
    } finally {
      ended = true;
      clearTimeout(timeout);
      clearTimeout(pictureCheck);
      options.signal?.removeEventListener('abort', abort);
      if (stopping) await stopping;
    }
  } finally {
    await removeCodexImageWorkdir(cwd);
  }
}

/**
 * Removes a folder a job made. Best effort. On Windows the folder can stay busy for a moment after Codex
 * exits (2026-12-21: EBUSY on rmdir), and a throw here would replace a finished
 * image with a failure after the user's image quota was already spent.
 */
export async function removeCodexImageWorkdir(dir: string, remove: typeof rm = rm): Promise<void> {
  try {
    await remove(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.warn('[media] Codex image working folder was not removed', (error as NodeJS.ErrnoException).code ?? error);
  }
}

export interface CodexImageFilesOptions extends Omit<CodexImageOptions, 'dataRoot' | 'images'> {
  dataRoot?: string | undefined;
  projectsRoot: string;
  projectId: string;
  metadata?: ProjectMetadata | undefined;
  output: string;
  references: Array<{ abs: string; dataUrl: string }>;
  /** The files land in the game itself, so the copy Codex keeps in its own folder is removed afterwards. */
  discardCodexCopy?: boolean | undefined;
  /** Exact size / real alpha post-process, applied to each image before it is written. */
  shape?: ((bytes: Buffer) => Promise<ShapedImage>) | undefined;
  onBytesWritten?: ((written: { bytes: Buffer; name: string; mime: string; kind: string; mtime: number }) => void | Promise<void>) | undefined;
}

/** Persist every generated image through the same project-write boundary as other providers. */
export async function generateCodexImageFiles(options: CodexImageFilesOptions) {
  const outputs = await generateCodexImages({ ...options, dataRoot: codexImageDataRoot(options.dataRoot),
    images: options.references });
  const files = [];
  for (const [index, generated] of outputs.entries()) {
    const shaped = options.shape ? await options.shape(generated.bytes) : null;
    const output = shaped ? { bytes: shaped.bytes, ext: shaped.ext ?? generated.ext } : generated;
    const stem = options.output.slice(0, options.output.length - path.posix.extname(options.output).length);
    const name = `${stem}${outputs.length > 1 ? `-${index + 1}` : ''}${output.ext}`;
    const destination = await resolveProjectWritePath(options.projectsRoot, options.projectId, name, options.metadata);
    // Shaping takes a moment, too. A picture must not land in a stopped game, nor bring back one that is being deleted.
    if (options.signal?.aborted) throw cancelled();
    await stat(resolveProjectDir(options.projectsRoot, options.projectId, options.metadata));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, output.bytes);
    const info = await stat(destination);
    const file = { name, size: info.size, mtime: info.mtimeMs, kind: kindFor(name), mime: mimeFor(name),
      model: 'codex-image', surface: 'image' as const, providerId: 'codex-cli', providerNote: 'Codex · image_gen',
      providerError: null, usedStubFallback: false, intentionalStub: false, warnings: shaped?.warnings ?? [],
      ...(shaped?.width ? { width: shaped.width } : {}), ...(shaped?.height ? { height: shaped.height } : {}),
      ...(shaped?.sourceWidth && shaped.sourceHeight ? { renderedWidth: shaped.sourceWidth, renderedHeight: shaped.sourceHeight } : {}),
      ...(shaped?.transparent ? { transparent: true } : {}),
      ...(shaped?.drawn ? { drawn: shaped.drawn } : {}),
      ...(shaped?.letterboxed ? { letterboxed: true } : {}),
      assetProvenance: {
        contentHash: createHash('sha256').update(output.bytes).digest('hex'), provider: 'codex-cli', model: 'codex-image',
        promptText: options.prompt,
        params: { aspect: options.aspect, resolution: options.resolution, background: options.background, count: options.count ?? 1,
          ...(shaped ? { width: shaped.width, height: shaped.height, alpha: shaped.alpha } : {}),
          ...(options.finalSize ? { requestedWidth: options.finalSize.width, requestedHeight: options.finalSize.height } : {}) },
        referenceHashes: options.references.map(ref => createHash('sha256').update(Buffer.from(ref.dataUrl.split(',')[1]!, 'base64')).digest('hex')),
      } satisfies GeneratedProjectAssetFile['assetProvenance'],
    };
    try { await options.onBytesWritten?.({ bytes: output.bytes, ...file }); }
    catch (error) { console.warn('[media] Codex image snapshot capture failed', error); }
    files.push(file);
  }
  // Codex keeps every picture (about 1.7 MB) in a folder of its own thread, which nothing shows or cleans.
  // That thread is this job's own, and every picture it drew is saved above.
  if (options.discardCodexCopy) await removeCodexImageWorkdir(path.dirname(outputs[0]!.file));
  return { ...files[0]!, files };
}
