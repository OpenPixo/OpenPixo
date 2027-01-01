import { PRODUCT_CLI_NAME, gameCaptureConditionText, gameDrawingFaultLines, gameEnlargedLines, gameShippingNoteText, gameVisualCheckedNote, parseGameCaptureConditionText, parseGameCaptureDelayText, parseGameCompareTarget, parseGameUrlQuery,
  parseGameViewportText, type GameFirstScreenReview } from '@openpixo/contracts';
import type { GameVerifyContext, GameVerifyRegisterRequest, GameVerifyResult, GameVerifyStepName, GameWebCaptureResult } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { gameToolResolver, verifyGame } from './verify.js';
import { GAME_RUN_USAGE, runGameRunCli } from './run-cli.js';
import { GAME_PLAYTEST_USAGE, runGamePlaytestCli } from './playtest-cli.js';
import { GAME_PLAN_USAGE, runGamePlanCli } from './plan-cli.js';
import { GAME_FREEZE_USAGE, runGameFreezeCli } from './freeze-cli.js';
import { GAME_MOMENTS_USAGE, gameMomentNotes, runGameMomentsCli } from './moments-cli.js';
import { GAME_WORKER_USAGE, runGameWorkerCli } from './worker-cli.js';
import { frozenGameDir } from './frozen-copy.js';
import { gameReportJson } from './agent-report.js';
import { gameCheckOptions, gameReportPathFromArgs, withPlayerNotes, writeGameErrorReport, writeGameReport } from './cli-report.js';

const USAGE = `${PRODUCT_CLI_NAME} game verify [--project <id>] [--steps check,build,run] [--screenshot [--viewport <WIDTHxHEIGHT>] [--compare <image>] [--wait-for <state field[=value]>] [--delay <seconds>] [--query <name=value&…>]] [--frozen <id>] [--json] [--report <file>]
    --wait-for waits until window.openpixoState() reports the field (any truthy value, or the one after =) before the screenshot, for a game that opens on an intro; for example --wait-for phaseName=prepare.
    --delay sets the wait after the canvas appears and after --wait-for holds (default 1, at most 30 seconds).
    --query opens the web game with these URL parameters, for example --query layout=example.
    --frozen checks a copy made with \`game freeze\` instead of the game's own folder.\n${GAME_RUN_USAGE}`;

/** One line on the approved first screen's proof: which screen, and why it no longer counts. */
export function firstScreenLine(review: GameFirstScreenReview | undefined, status: string): string {
  const screen = review?.screen ? ` (screen ${review.screen})` : '';
  if (status !== 'stale') return `First screen: ${status}${screen}`;
  const what = { inventory: 'its entry in src/visuals.json', target: 'its target picture', images: 'its pieces\' images' };
  const changed = review?.changed?.length ? review.changed.map(part => what[part]).join(', ') : 'its inventory, target or images';
  return `First screen: stale${screen}. The comparison was taken before ${changed} changed`
    + (review?.issues?.length ? `, and the screen now has issues: ${review.issues.join('; ')}` : '')
    + '. Compare it again with --screenshot --compare <target>, adding --wait-for or --delay if the game opens on an intro, then replay one input on it.';
}

/** Verification runs in the agent's CLI child; game lifecycle stays daemon-owned. */
export async function runGameCli(args: string[]): Promise<void> {
  if (args[0] === 'playtest') { await runGamePlaytestCli(args); return; }
  if (args[0] === 'freeze') { await runGameFreezeCli(args); return; }
  if (args[0] === 'moments') { await runGameMomentsCli(args); return; }
  if (args[0] === 'worker') { await runGameWorkerCli(args); return; }
  if (args[0] === 'export') { await (await import('./export-cli.js')).runGameExportCli(args); return; }
  if (args[0] === 'picture') { await (await import('./picture/picture-cli.js')).runGamePictureCli(args); return; }
  if (args[0] === 'map') { await (await import('./map/map-cli.js')).runGameMapCli(args); return; }
  if (args[0] === 'effect') { await (await import('./effects/effect-cli.js')).runGameEffectCli(args); return; }
  if (args[0] === 'hud') { await (await import('./hud/hud-cli.js')).runGameHudCli(args); return; }
  if (args[0] === 'plan' || args[0] === 'scaffold') { await runGamePlanCli(args); return; }
  if (['run', 'run-status', 'stop'].includes(args[0] ?? '')) { await runGameRunCli(args); return; }
  let json = args.includes('--json');
  const reportFile = gameReportPathFromArgs(args);
  try {
    if (args.includes('--help') || args.includes('-h') || args.length === 0) { console.log(USAGE + '\n' + GAME_PLAYTEST_USAGE + '\n' + GAME_FREEZE_USAGE + '\n' + GAME_MOMENTS_USAGE + '\n' + GAME_WORKER_USAGE + '\n' + GAME_PLAN_USAGE + '\n' + (await import('./export-cli.js')).GAME_EXPORT_USAGE + '\n' + (await import('./picture/picture-cli.js')).GAME_PICTURE_USAGE + '\n' + (await import('./map/map-cli.js')).GAME_MAP_USAGE + '\n' + (await import('./effects/effect-cli.js')).GAME_EFFECT_USAGE + '\n' + (await import('./hud/hud-cli.js')).GAME_HUD_USAGE); return; }
    if (args[0] !== 'verify') throw new Error(`Usage: ${USAGE}`);
    const values = gameCheckOptions('verify', args.slice(1), {
      project: { type: 'string' }, steps: { type: 'string' }, screenshot: { type: 'boolean' }, json: { type: 'boolean' },
      viewport: { type: 'string' }, compare: { type: 'string' }, report: { type: 'string' }, 'daemon-url': { type: 'string' },
      delay: { type: 'string' }, 'wait-for': { type: 'string' }, query: { type: 'string' }, frozen: { type: 'string' },
    });
    json = values.json === true;
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${USAGE}`);
    const steps = values.steps?.split(',') as GameVerifyStepName[] | undefined;
    if (steps?.some(step => !['check', 'build', 'run'].includes(step))) throw new Error('--steps must contain check, build, or run');
    // A web game's screenshot window size; Godot opens at its project's size.
    if (values.viewport !== undefined && !values.screenshot) throw new Error('--viewport sets the screenshot size; add --screenshot');
    const viewport = values.viewport === undefined ? undefined : parseGameViewportText(values.viewport);
    // The screen's target picture beside the capture, path relative to the project folder.
    if (values.compare !== undefined && !values.screenshot) throw new Error('--compare puts a target image beside the screenshot; add --screenshot');
    const compare = values.compare === undefined ? undefined : parseGameCompareTarget(values.compare);
    // When the screenshot is taken, and the URL parameters a web game opens with.
    for (const flag of ['delay', 'wait-for', 'query'] as const) {
      if (values[flag] !== undefined && !values.screenshot) throw new Error(`--${flag} sets how the screenshot is taken; add --screenshot`);
    }
    const waitMs = values.delay === undefined ? undefined : parseGameCaptureDelayText(values.delay);
    const waitFor = values['wait-for'] === undefined ? undefined : parseGameCaptureConditionText(values['wait-for']);
    const query = values.query === undefined ? undefined : parseGameUrlQuery(values.query);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const prefix = `${base}/api/projects/${encodeURIComponent(projectId)}/game/verify`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    const api = async <T>(suffix: string, body?: unknown): Promise<T> => {
      const response = await fetch(`${prefix}${suffix}`, { headers, method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `Verification request failed (${response.status})`);
      return data as T;
    };
    const prepared = await api<GameVerifyContext>('/context');
    if (values.frozen !== undefined) prepared.projectDir = await frozenGameDir(prepared.frozenDir, values.frozen);
    const runId = prepared.runId ?? process.env.PIXO_RUN_ID;
    const result = await verifyGame({ ...prepared, request: { ...(steps ? { steps } : {}),
      ...(values.screenshot !== undefined ? { screenshot: values.screenshot } : {}), ...(runId ? { runId } : {}), ...(viewport ? { viewport } : {}),
      ...(compare ? { compare } : {}), ...(waitMs !== undefined ? { waitMs } : {}), ...(waitFor ? { waitFor } : {}), ...(query ? { query } : {}) },
      resolveTool: gameToolResolver(prepared.toolPaths),
      ...(prepared.webCaptureAvailable ? { captureWeb: input => api<GameWebCaptureResult>('/capture', input) } : {}),
    });
    const registration: GameVerifyRegisterRequest = { result: { ...result, ...(values.frozen !== undefined ? { frozen: values.frozen } : {}) }, ...(runId ? { runId } : {}) };
    const registered = await api<GameVerifyResult>('/register', registration);
    // Of the game as it is, and only when it was run: a quick build check is no time to look at moments.
    const moments = registered.status !== 'unavailable' && values.frozen === undefined && (!steps || steps.includes('run')) ? await gameMomentNotes({ base, projectId, headers }) : null;
    const told = { ...withPlayerNotes(registered), ...moments?.json };
    const saved = await writeGameReport(values.report, told);
    if (json) process.stdout.write(gameReportJson(told));
    else {
      console.log(`Verification: ${registered.status}`);
      if (registered.visualReview) console.log(firstScreenLine(registered.firstScreen, registered.visualReview));
      const capture = registered.capture;
      if (capture) {
        console.log('Captured' + (capture.waitFor ? ` once openpixoState() ${gameCaptureConditionText(capture.waitFor)},` : '')
          + ` ${(capture.waitMs ?? 1000) / 1000} s after ${capture.waitFor ? 'that' : 'the canvas appeared'}`
          + (capture.query ? `, opened with ?${capture.query}` : ''));
      }
      for (const step of registered.steps) {
        console.log(`${step.name}: ${step.status ?? (step.exitCode === 0 ? 'passed' : 'failed')} (exit ${step.exitCode}, ${step.durationMs} ms${step.timedOut ? ', timed out' : ''})`);
        if (step.message) console.log(step.message);
      }
      if (registered.missingTools.length) console.log(`Missing tools: ${registered.missingTools.join(', ')}`);
      for (const guidance of registered.missingToolGuidance ?? []) {
        console.log(guidance.hint);
        if (guidance.installUrl) console.log(`Download ${guidance.name}: ${guidance.installUrl}`);
      }
      for (const shot of registered.screenshots) console.log(`Screenshot: ${shot.path}`);
      if (registered.comparison) console.log(`Comparison with ${registered.comparison.target}: ${registered.comparison.image.path}`);
      if (registered.comparison?.closeups) console.log(`Close-ups, target on the left of each pair: ${registered.comparison.closeups.path}`);
      const measured = registered.comparison ? [] : gameDrawingFaultLines(registered.drawing ?? []);
      if (measured.length) console.log(['Measured on the screenshot:', ...measured].join('\n- '));
      for (const line of gameVisualCheckedNote(registered.visual)) console.log(line);
      const noticed = [...(registered.enlarged ? gameEnlargedLines(registered.enlarged) : []), ...(registered.shipping ?? []).map(gameShippingNoteText)];
      if (noticed.length) console.log(['Players of the finished game would notice:', ...noticed].join('\n- '));
      for (const line of moments?.lines ?? []) console.log(line);
      if (saved) console.log(`Report: ${saved}`);
    }
    // The same codes as `game playtest`: a check that could not run is not a pass.
    if (registered.status !== 'passed') process.exitCode = registered.status === 'unavailable' ? 2 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeGameErrorReport(reportFile, { message });
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
