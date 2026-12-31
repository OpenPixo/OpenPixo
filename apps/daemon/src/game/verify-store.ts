import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { writePrivateFileAtomic } from '../storage/private-file.js';
import path from 'node:path';
import { checkedGameDrawingFaults, checkedGameEnlargedReport, checkedGameShippingNotes, GAME_BURST, GAME_PLAYTEST_LIMITS, opensLater, parseGameCaptureSettings, parseGameCompareTarget, parseGameUrlQuery, type GameFirstScreenChange, type GameFirstScreenReview, type GamePlaytestComparison, type GameVerifyComparison, type GameVerifyResult,
  type GameVerifyScreenshot } from '@openpixo/contracts';
import { VERIFY_LOG_LIMIT } from './verify.js';
import { auditVisualScreen, checkedVisualReport } from './visual-check.js';
import { missingGameToolGuidance } from './verify-tools.js';
import { normalizeGamePlaytestReport } from './playtest-store.js';
import { gameFrameSize, pruneGameVerifyArtifacts } from './frame-store.js';
import type { GameScreenState } from './plan-record.js';
import { FROZEN_GAME_ID } from './frozen-copy.js';
import { keepGameMoments } from './moments-store.js';

const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The caller must supply the daemon's resolved artifact root, never a cwd fallback. */
export function gameVerifyArtifactDir(artifactsRoot: string, projectId: string): string {
  return path.resolve(artifactsRoot, 'game-verify', createHash('sha256').update(projectId).digest('hex'));
}

export async function gameVerifyArtifact(dir: string, ref: string, kind: 'log' | 'png' | 'jpg'): Promise<string> {
  if (!REF.test(ref)) throw new Error('Invalid verification artifact reference');
  const file = path.join(dir, `${ref}.${kind}`);
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.isSymbolicLink() || info.size > (kind === 'log' ? VERIFY_LOG_LIMIT : 20 * 1024 * 1024)) throw new Error('Invalid verification artifact');
  return file;
}

/** A stored frame or screenshot: JPEG since frames were made small, PNG in older results. */
export async function gameVerifyImage(dir: string, ref: string): Promise<GameVerifyScreenshot> {
  let file: string;
  try { file = await gameVerifyArtifact(dir, ref, 'jpg'); } catch { file = await gameVerifyArtifact(dir, ref, 'png'); }
  const size = await gameFrameSize(await readFile(file));
  if (!size) throw new Error('Invalid screenshot image');
  return { ref, ...size, path: file };
}

/** A comparison rebuilt from its files. Its pictures are never the result's own screenshots. */
async function storedComparison(dir: string, value: GameVerifyResult, pair: GameVerifyComparison): Promise<GameVerifyComparison> {
  const ref = pair?.image?.ref, closeups = pair?.closeups?.ref;
  const own = (id: string) => value.screenshots.some(shot => shot.ref === id);
  if (typeof ref !== 'string' || own(ref) || !value.screenshots.length) throw new Error('Invalid comparison image');
  if (closeups !== undefined && (typeof closeups !== 'string' || closeups === ref || own(closeups))) throw new Error('Invalid close-up image');
  return { target: parseGameCompareTarget(pair.target), image: await gameVerifyImage(dir, ref),
    ...(closeups === undefined ? {} : { closeups: await gameVerifyImage(dir, closeups) }) };
}

/** Register locally-produced artifacts; supplied filesystem paths are never trusted. */
export async function registerGameVerifyResult(dir: string, input: unknown, runId?: string, firstTarget?: string): Promise<GameVerifyResult> {
  const value = input as GameVerifyResult | undefined;
  if (!value || !['passed', 'failed', 'unavailable'].includes(value.status)
    || !Array.isArray(value.steps) || value.steps.length > 3 || !Array.isArray(value.screenshots) || value.screenshots.length > (value.playtest ? 24 : 3)
    || !Array.isArray(value.missingTools) || value.missingTools.some(id => typeof id !== 'string' || id.length > 100)) throw new Error('Invalid verification result');
  const result: GameVerifyResult = { status: value.status, steps: [], screenshots: [], missingTools: value.missingTools,
    ...(value.missingTools.length ? { missingToolGuidance: missingGameToolGuidance(value.missingTools) } : {}),
    ...(runId ? { runId } : {}) };
  if (value.frozen !== undefined) {
    if (typeof value.frozen !== 'string' || !FROZEN_GAME_ID.test(value.frozen)) throw new Error('Invalid frozen copy');
    result.frozen = value.frozen;
  }
  const capture = parseGameCaptureSettings(value.capture);
  if (capture) result.capture = capture;
  for (const step of value.steps) {
    if (!['check', 'build', 'run'].includes(step.name) || !Array.isArray(step.argv) || step.argv.length > 100
      || step.argv.some(arg => typeof arg !== 'string' || arg.length > 32768)
      || (step.exitCode !== null && !Number.isInteger(step.exitCode)) || !Number.isFinite(step.durationMs) || step.durationMs < 0
      || typeof step.timedOut !== 'boolean' || (step.status && !['passed', 'failed', 'unavailable', 'skipped'].includes(step.status))) throw new Error('Invalid verification step');
    await gameVerifyArtifact(dir, step.logRef, 'log');
    result.steps.push({ name: step.name, argv: step.argv, exitCode: step.exitCode, durationMs: step.durationMs,
      logRef: step.logRef, timedOut: step.timedOut, ...(step.status ? { status: step.status } : {}),
      ...((step.status === 'unavailable' && step.reasonCode === 'SCREENSHOT_HOST_UNAVAILABLE')
        || (step.name === 'build' && step.status === 'skipped' && step.reasonCode === 'EXPORT_TEMPLATES_MISSING') ? { reasonCode: step.reasonCode } : {}),
      ...(typeof step.message === 'string' ? { message: step.message.slice(0, 2000) } : {}) });
  }
  for (const shot of value.screenshots) result.screenshots.push(await gameVerifyImage(dir, shot.ref));
  if (value.visual !== undefined) {
    result.visual = checkedVisualReport(value.visual);
    if (!result.screenshots.length || (result.status === 'passed' && result.visual.issues.length)) throw new Error('Invalid visual evidence');
  }
  if (value.drawing !== undefined) {
    const faults = checkedGameDrawingFaults(value.drawing);
    if (!faults || !result.screenshots.length || (result.status === 'passed' && faults.length && value.comparison !== undefined)) throw new Error('Invalid drawing evidence');
    result.drawing = faults;
  }
  if (value.shipping !== undefined) {
    const notes = checkedGameShippingNotes(value.shipping);
    if (!notes) throw new Error('Invalid shipping notes');
    if (notes.length) result.shipping = notes;
  }
  if (value.enlarged !== undefined) {
    const report = checkedGameEnlargedReport(value.enlarged), ref = value.enlarged?.image?.ref;
    if (!report || !result.screenshots.length || (ref !== undefined && (typeof ref !== 'string' || value.screenshots.some(shot => shot.ref === ref)))) throw new Error('Invalid report of the enlarged game');
    result.enlarged = { ...report, ...(ref === undefined ? {} : { image: await gameVerifyImage(dir, ref) }) };
  }
  if (value.playtest) {
    const overviewRef = value.playtest.overview?.ref;
    if (overviewRef !== undefined && (typeof overviewRef !== 'string' || value.screenshots.some(shot => shot.ref === overviewRef))) throw new Error('Invalid playtest overview');
    const overview = overviewRef === undefined ? undefined : await gameVerifyImage(dir, overviewRef);
    const bursts = value.playtest.bursts ?? [], films: GameVerifyScreenshot[] = [];
    if (!Array.isArray(bursts) || bursts.length > GAME_BURST.perPlaytest) throw new Error('Invalid playtest bursts');
    for (const burst of bursts) {
      if (typeof burst?.image?.ref !== 'string' || value.screenshots.some(shot => shot.ref === burst.image.ref)) throw new Error('Invalid playtest burst');
      films.push(await gameVerifyImage(dir, burst.image.ref));
    }
    const pairs = value.playtest.comparisons ?? [];
    if (!Array.isArray(pairs) || pairs.length >= GAME_PLAYTEST_LIMITS.frames) throw new Error('Invalid playtest comparisons');
    const comparisons: GamePlaytestComparison[] = [];
    for (const pair of pairs) {
      if (!value.playtest.frames?.some(frame => frame.label !== undefined && frame.label === pair?.step)) throw new Error('Invalid playtest comparison');
      const drawing = pair.drawing === undefined ? undefined : checkedGameDrawingFaults(pair.drawing);
      if (drawing === null) throw new Error('Invalid drawing evidence');
      comparisons.push({ step: pair.step, ...await storedComparison(dir, value, pair), ...(drawing ? { drawing } : {}) });
    }
    result.playtest = normalizeGamePlaytestReport(value.playtest, result.screenshots, overview, comparisons, films);
    if (result.status === 'passed' && (!result.playtest.completed || !result.playtest.frames.length || result.playtest.assertions?.ok === false
      || result.playtest.pageErrors.length || result.playtest.console.some(message => message.level === 'error'))) throw new Error('Invalid passing playtest result');
  }
  if (value.comparison !== undefined) {
    result.comparison = await storedComparison(dir, value, value.comparison);
  }
  if (value.comparisonSkipped !== undefined) {
    if (value.comparison !== undefined || value.comparisonSkipped?.reason !== 'missing') throw new Error('Invalid skipped comparison');
    result.comparisonSkipped = { target: parseGameCompareTarget(value.comparisonSkipped.target), reason: 'missing' };
  }
  if (firstTarget && !result.frozen) result.visualReview = result.visual?.target === firstTarget && result.status === 'passed' &&
    result.comparison?.target === firstTarget ? 'needs-replay' : 'pending';
  await mkdir(dir, { recursive: true });
  // Keep every registration (including its runId) and a cheap toolbar read pointer.
  const record = randomUUID();
  const data = JSON.stringify(result);
  await writePrivateFileAtomic(path.join(dir, `${record}.json`), data);
  // Also from a frozen copy: the worker that plays a finished stage plays one. What was seen never costs a result.
  await keepGameMoments(dir, result, (value.playtest as { moments?: unknown } | undefined)?.moments, runId)
    .catch(error => console.warn('[game-moments] could not keep what a playtest saw', error));
  if (result.frozen) {
    // A worker played an older version. That must neither complete a stage, stand as a screen's
    // comparison, nor replace what the game view shows for the game as it is.
    await pruneGameVerifyArtifacts(dir).catch(() => 0);
    return result;
  }
  if (firstTarget && result.visual?.target === firstTarget) {
    await writePrivateFileAtomic(path.join(dir, result.playtest ? 'first-input.json' : 'first-visual.json'), data);
  }
  if (result.comparison) await writePrivateFileAtomic(path.join(dir, screenProofFile(result.comparison.target)), data);
  for (const { step: _step, drawing, ...comparison } of result.playtest?.comparisons ?? []) {
    // A replay that measured nothing on the screen never clears what was found there before.
    const file = path.join(dir, screenProofFile(comparison.target));
    const last = drawing ? null : await readFile(file, 'utf8').then(text => JSON.parse(text) as GameVerifyResult).catch(() => null);
    if (!last?.drawing?.length) await writePrivateFileAtomic(file, JSON.stringify({ ...result, playtest: undefined, comparison, ...(drawing ? { drawing } : {}) }));
    // It keeps who put the two beside each other last (`picturesComparedBy`).
    else if (runId) await writePrivateFileAtomic(file, JSON.stringify({ ...last, runId }));
  }
  await keepScreenOpenings(dir, result);
  await writePrivateFileAtomic(path.join(dir, value.playtest ? 'latest-playtest.json' : 'latest.json'), data);
  if (result.screenshots.length) await writePrivateFileAtomic(path.join(dir, 'latest-picture.json'), data);
  // Only another input replay of an agent run replaces the one a stage counts: watching the game
  // afterwards, or the user's own Playtest, takes nothing back from it.
  if (runId && result.playtest?.inputReplayed !== undefined && result.status !== 'unavailable') {
    await writePrivateFileAtomic(path.join(dir, 'latest-replay.json'), data);
  }
  // Housekeeping must never cost the user a registered result.
  await pruneGameVerifyArtifacts(dir).catch(() => 0);
  return result;
}

/** What the game view shows of a game that was replayed but never verified: its newest picture, or null. */
export async function onlyLatestPicture(dir: string): Promise<GameVerifyResult | null> {
  const shown = await withLatestPicture(dir, { status: 'unavailable', steps: [], screenshots: [], missingTools: [] });
  return shown.picture ? shown : null;
}

/** The result with the newest picture of the game, for the view that shows it. */
export async function withLatestPicture(dir: string, result: GameVerifyResult): Promise<GameVerifyResult> {
  try {
    const { screenshots } = JSON.parse(await readFile(path.join(dir, 'latest-picture.json'), 'utf8')) as GameVerifyResult;
    const picture = screenshots.at(-1);
    return picture ? { ...result, picture } : result;
  } catch { return result; }
}

/** The last comparison with one picture. A later one of another screen leaves it alone. */
const screenProofFile = (target: string) => `screen-${createHash('sha256').update(target).digest('hex').slice(0, 32)}.json`;

/** The parameters that open the game at one screen, from the last comparison that needed them (`GameScreenView.opensAt`). */
const screenOpensFile = (target: string) => screenProofFile(target).replace('screen-', 'opens-');
/** A screen the agent only reached by playing on for a while is not where the parameters lead. */
const OPENS_WITHIN_MS = 10_000;

async function keepScreenOpenings(dir: string, { capture, comparison, playtest }: GameVerifyResult): Promise<void> {
  const seen = playtest ? (playtest.comparisons ?? []).filter(({ step }) => playtest.frames.some(({ label, atMs }) => label === step && atMs <= OPENS_WITHIN_MS)) : comparison ? [comparison] : [];
  const opensAt = playtest ? playtest.query : capture?.query;
  if (opensLater(opensAt)) await Promise.all(seen.map(({ target }) => writePrivateFileAtomic(path.join(dir, screenOpensFile(target)), JSON.stringify({ target, opensAt }))));
}

async function screenOpensAt(dir: string, target: string, proof: GameVerifyResult | null): Promise<string | undefined> {
  // A game from before this was kept has it where the comparison was one picture and no replay.
  const kept = await readFile(path.join(dir, screenOpensFile(target)), 'utf8').then(text => JSON.parse(text) as { opensAt?: unknown }, () => null);
  try {
    const opensAt = parseGameUrlQuery(kept?.opensAt ?? proof?.capture?.query);
    return opensLater(opensAt) ? opensAt : undefined;
  } catch { return undefined; }
}

/** How each picture of the plan stands beside the game. A comparison that cannot be read counts as none. */
export async function gameScreenStates(dir: string, projectDir: string, targets: readonly string[]): Promise<Map<string, GameScreenState>> {
  const state = async (target: string): Promise<GameScreenState> => {
    if (!(await lstat(path.join(projectDir, target)).catch(() => null))?.isFile()) return { check: 'no-picture', faults: 0 };
    try {
      const proof = JSON.parse(await readFile(path.join(dir, screenProofFile(target)), 'utf8')) as GameVerifyResult;
      if (proof.comparison?.target !== target) return { check: 'none', faults: 0 };
      // A run that failed for another reason, such as an error in the game, is one thing to put right too.
      const faults = proof.drawing?.length || (proof.status === 'passed' ? 0 : 1), opensAt = await screenOpensAt(dir, target, proof);
      return { check: faults ? 'faults' : 'compared', faults, ...(opensAt ? { opensAt } : {}) };
    } catch { return { check: 'none', faults: 0 }; }
  };
  return new Map(await Promise.all([...new Set(targets)].map(async target => [target, await state(target)] as const)));
}

/** The pictures of the plan that this run put the game beside, whatever it found. */
export async function picturesComparedBy(dir: string, targets: readonly string[], runId: string): Promise<string[]> {
  const mine = await Promise.all(targets.map(async target => {
    try {
      const proof = JSON.parse(await readFile(path.join(dir, screenProofFile(target)), 'utf8')) as GameVerifyResult;
      return proof.runId === runId && proof.comparison?.target === target;
    } catch { return false; }
  }));
  return targets.filter((_, i) => mine[i]);
}

/** A screenshot, an empty script, or an older turn cannot prove an interaction. */
async function hasReplay(dir: string, result: GameVerifyResult): Promise<boolean> {
  if (result.status !== 'passed' || !result.playtest?.completed || !result.playtest.inputSupported ||
      !result.playtest.inputReplayed || !result.playtest.frames.length || result.visual?.issues.length ||
      !result.steps.some(step => step.name === 'run' && step.status === 'passed' && step.exitCode === 0 && !step.timedOut)) return false;
  // The report counts a film only beside its picture, so a replay that filmed something brings them along.
  const films = (result.playtest.bursts ?? []).map(burst => burst.image);
  const replay = normalizeGamePlaytestReport(result.playtest, result.screenshots, undefined, undefined, films);
  if (replay.assertions?.ok === false || replay.pageErrors.length || replay.console.some(item => item.level === 'error')) return false;
  for (const frame of replay.frames) await gameVerifyImage(dir, frame.ref);
  return true;
}

/** Only registration with a validated, project-scoped tool token supplies run lineage. */
export async function stageReplayPassed(dir: string, runId: string): Promise<boolean> {
  try {
    const replay = await readFile(path.join(dir, 'latest-replay.json'), 'utf8')
      // Projects played before replays had a file of their own.
      .catch(() => readFile(path.join(dir, 'latest-playtest.json'), 'utf8'));
    const latest = JSON.parse(replay) as GameVerifyResult;
    return Boolean(runId) && latest.runId === runId && await hasReplay(dir, latest);
  } catch { return false; }
}

/**
 * Evidence is screen-specific. A later compile-only check cannot replace it. A stale proof
 * names its screen and, when both sides recorded the revision's parts, what changed since.
 */
export async function firstScreenReview(dir: string, projectDir: string, target: string): Promise<GameFirstScreenReview> {
  let screen: string | undefined;
  try {
    const proof = JSON.parse(await readFile(path.join(dir, 'first-visual.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return 'null';
      throw error;
    })) as GameVerifyResult | null;
    if (!proof) return { status: 'pending' };
    if (proof.status !== 'passed' || proof.comparison?.target !== target || proof.visual?.target !== target || proof.visual.issues.length ||
      !proof.steps.some(step => step.name === 'run' && step.exitCode === 0 && step.status === 'passed')) return { status: 'pending' };
    screen = proof.visual.screen;
    await gameVerifyImage(dir, proof.comparison.image.ref);
    await gameVerifyImage(dir, proof.screenshots[0]!.ref);
    const review = await auditVisualScreen(projectDir, JSON.stringify({ screen: proof.visual.screen,
      visible: proof.visual.visible, issues: [] }), target, target);
    if (!review || review.revision !== proof.visual.revision || review.issues.length) {
      const before = proof.visual.parts, now = review?.parts;
      const changed = before && now ? (['inventory', 'target', 'images'] as const).filter(part => before[part] !== now[part]) : [];
      return { status: 'stale', screen, ...(changed.length ? { changed: changed as GameFirstScreenChange[] } : {}),
        ...(review?.issues.length ? { issues: review.issues.slice(0, 5) } : {}) };
    }
    const played = JSON.parse(await readFile(path.join(dir, 'first-input.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return 'null';
      throw error;
    })) as GameVerifyResult | null;
    if (!played || played.visual?.revision !== proof.visual.revision || !await hasReplay(dir, played)) return { status: 'needs-replay', screen };
    return { status: 'reviewed', screen };
  } catch { return { status: 'stale', ...(screen ? { screen } : {}) }; }
}

export async function firstScreenReviewStatus(dir: string, projectDir: string, target: string):
  Promise<NonNullable<GameVerifyResult['visualReview']>> {
  return (await firstScreenReview(dir, projectDir, target)).status;
}

export async function firstScreenReviewed(dir: string, projectDir: string, target: string): Promise<boolean> {
  return await firstScreenReviewStatus(dir, projectDir, target) === 'reviewed';
}
