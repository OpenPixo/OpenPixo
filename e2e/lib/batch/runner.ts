// Batch runner: N replayed games, each in its own headless daemon, in parallel.
// CLI: e2e/scripts/batch-run.ts.
//
// Each game: start an isolated daemon → set the onboarding choices → create the game
// from its recorded template and setup → replay the recorded turns through POST /api/runs,
// waiting on each run's event stream → check every answered <question-form> against the
// form the previous turn showed → approve the plan where the user did → follow the move
// into the next stage's conversation → check the files each turn wrote → stop the daemon.
// The report holds per-turn timings, event counts and checks, as JSON and Markdown.
//
// Replays only; nothing here reaches a real agent or hosted media. Real Codex games are
// real-runner.ts, behind batch-run.ts --real.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, freemem, totalmem } from 'node:os';

import { startInstance, type Instance } from './instance.ts';
import {
  approvePlan, configure, createGame, messages, nextStageConversation, questionForms, startTurn, waitForRun,
  type CreatedGame,
} from './driver.ts';
import type { ReplayBundle } from './extract-replay.ts';

export type GameSpec = { name: string; replay: string; turns?: number };
export type TurnReport = {
  turn: number; conversation: number; runId: string; status: string; ms: number; recordedMs: number | null;
  sseEvents: number; agentEvents: number; replayMatched: boolean | null; answeredForm: string | null; answeredFormShown: boolean | null;
  formsShown: string[]; filesExpected: number; filesPresent: number; planStatusAfter: string | null;
};
export type GameReport = {
  name: string; ok: boolean; error: string | null; daemonDied: boolean; attempt: number; startMs: number; createMs: number; totalMs: number; daemonMemMb: number | null;
  projectId: string | null; baseDir: string | null; turns: TurnReport[];
};

function readReplayLog(instance: Instance): Array<{ event: string; index?: number; matched?: boolean }> {
  const file = join(instance.replayState, 'replay-log.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function alive(pid: number | null): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export async function runGame(spec: GameSpec, outRoot: string, index: number, attempt = 1): Promise<GameReport> {
  const bundle = JSON.parse(readFileSync(join(spec.replay, 'replay.json'), 'utf8')) as ReplayBundle;
  const turns = bundle.turns.slice(0, spec.turns ?? bundle.turns.length);
  const report: GameReport = { name: spec.name, ok: false, error: null, daemonDied: false, attempt, startMs: 0, createMs: 0, totalMs: 0, daemonMemMb: null, projectId: null, baseDir: null, turns: [] };
  const began = Date.now();
  let instance: Instance | null = null;
  try {
    const folder = attempt === 1 ? spec.name : `${spec.name}-attempt${attempt}`;
    instance = await startInstance({ root: join(outRoot, folder), namespace: `batch-${process.pid}-${index}-${attempt}`, replayBundle: spec.replay });
    report.startMs = instance.startMs;
    const base = instance.baseUrl;
    const created = Date.now();
    await configure(base, instance.codexBin, join(instance.root, 'home', '.codex'));
    if (!bundle.source.templateId) throw new Error('the recording has no starter template; replaying imported folders is not in the prototype');
    const game: CreatedGame = await createGame(base, {
      templateId: bundle.source.templateId, parentDir: instance.gamesDir, name: bundle.source.name, setup: bundle.setup,
    });
    report.createMs = Date.now() - created;
    report.projectId = game.projectId;
    report.baseDir = game.baseDir;

    let conversationId = game.conversationId;
    let conversation = 0;
    let previousForms: string[] = [];
    for (const [turnIndex, turn] of turns.entries()) {
      let message = turn.user;
      if (turn.conversation !== conversation) {
        // The user moved to a fresh conversation for the next stage, as the plan bar offers.
        const locale = /[\u4e00-\u9fff]/.test(turn.user) ? 'zh-CN' : 'en';
        const next = await nextStageConversation(base, game.projectId, conversationId, locale);
        conversationId = next.conversationId;
        conversation = turn.conversation;
        previousForms = [];
        message = next.firstMessage;
      }
      const answered = /^\[form answers — ([^\]\n]+)\]/.exec(message)?.[1]?.trim() ?? null;
      const runId = await startTurn(base, { projectId: game.projectId, conversationId }, message);
      const outcome = await waitForRun(base, runId, 10 * 60_000);
      const stored = await messages(base, { projectId: game.projectId, conversationId });
      const reply = [...stored].reverse().find(entry => entry.role === 'assistant');
      const forms = questionForms(reply?.content ?? '').map(form => form.id);
      const served = readReplayLog(instance).filter(entry => entry.event === 'turn').at(-1);
      const present = turn.files.written.filter(path => game.baseDir && existsSync(join(game.baseDir, path))).length;
      let planStatusAfter: string | null = null;
      if (bundle.source.approvedAfterTurn === turnIndex + 1) {
        if (outcome.status !== 'succeeded' || served?.index !== turnIndex || !served.matched || !reply || reply.content !== turn.assistant) {
          throw new Error('The replay did not reproduce the recorded plan approval turn.');
        }
        planStatusAfter = (await approvePlan(base, game.projectId, { messageId: reply.id, content: turn.assistant })).status;
      }
      report.turns.push({
        turn: turnIndex + 1, conversation: turn.conversation, runId, status: outcome.status, ms: outcome.ms, recordedMs: turn.recordedMs,
        sseEvents: Object.values(outcome.events).reduce((sum, n) => sum + n, 0),
        agentEvents: Object.entries(outcome.events).filter(([key]) => key.startsWith('agent')).reduce((sum, [, n]) => sum + n, 0),
        replayMatched: served?.index === turnIndex ? Boolean(served.matched) : null,
        answeredForm: answered, answeredFormShown: answered ? previousForms.includes(answered) : null,
        formsShown: forms, filesExpected: turn.files.written.length, filesPresent: present, planStatusAfter,
      });
      previousForms = forms;
      if (outcome.status !== 'succeeded') throw new Error(`turn ${turnIndex + 1} ended ${outcome.status}`);
    }
    report.daemonMemMb = instance.memoryMb();
    report.ok = report.turns.every(turn => turn.replayMatched !== false && turn.answeredFormShown !== false && turn.filesPresent === turn.filesExpected);
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    report.daemonDied = instance !== null && !alive(instance.daemonPid);
  } finally {
    report.totalMs = Date.now() - began;
    if (instance) await instance.stop();
  }
  return report;
}

export async function pool<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!, index);
    }
  }));
  return results;
}

export function markdown(reports: GameReport[], meta: Record<string, unknown>): string {
  const s = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);
  const lines = [`# Batch report`, '', '```json', JSON.stringify(meta, null, 1), '```', ''];
  for (const game of reports) {
    lines.push(`## ${game.name}${game.attempt > 1 ? ` (attempt ${game.attempt})` : ''}: ${game.ok ? 'ok' : game.daemonDied ? 'FAILED, daemon died' : 'FAILED'}`, '');
    if (game.error) lines.push(`Error: ${game.error}`, '');
    lines.push(`daemon start ${s(game.startMs)}, create game ${s(game.createMs)}, total ${s(game.totalMs)}, daemon memory ${game.daemonMemMb ?? '–'} MB`, '');
    lines.push('| turn | conv | status | replayed | recorded | SSE events | answered form shown | forms shown | files | plan |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const turn of game.turns) {
      lines.push(`| ${turn.turn} | ${turn.conversation} | ${turn.status} | ${s(turn.ms)} | ${s(turn.recordedMs)} | ${turn.sseEvents} | ${turn.answeredForm ? `${turn.answeredForm}: ${turn.answeredFormShown}` : '–'} | ${turn.formsShown.join(', ') || '–'} | ${turn.filesPresent}/${turn.filesExpected} | ${turn.planStatusAfter ?? ''} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export type BatchResult = { meta: Record<string, unknown>; reports: GameReport[] };

/**
 * Runs every game, `parallel` at a time. A game whose daemon died under it is run again
 * once in a fresh instance (this PC crashes a few percent of Node processes at random);
 * every attempt stays in the report.
 */
export async function runBatch(games: GameSpec[], parallel: number, out: string): Promise<BatchResult> {
  mkdirSync(out, { recursive: true });
  const began = Date.now();
  const attempts: GameReport[] = [];
  const reports = await pool(games, parallel, async (game, index) => {
    let report = await runGame(game, out, index);
    if (!report.ok && report.daemonDied) {
      attempts.push(report);
      report = await runGame(game, out, index, 2);
    }
    return report;
  });
  const meta = {
    games: games.length, parallel, wallMs: Date.now() - began, ok: reports.filter(r => r.ok).length,
    retriedAfterDaemonDied: attempts.map(r => `${r.name}: ${r.error}`),
    cpus: cpus().length, totalMemGb: Math.round(totalmem() / 2 ** 30), freeMemGbAfter: Math.round(freemem() / 2 ** 30),
  };
  writeFileSync(join(out, 'report.json'), JSON.stringify({ meta, reports, failedAttempts: attempts }, null, 1));
  writeFileSync(join(out, 'report.md'), markdown([...reports, ...attempts], meta));
  return { meta, reports };
}
