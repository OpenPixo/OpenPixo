// Real-agent batch games: the owner's own Codex, one headless daemon per game.
// CLI: e2e/scripts/batch-run.ts --real. Spends the owner's Codex quota; never runs by itself.
//
// A replay bundle supplies only the starting point (template, setup, first message). From there
// the runner answers like a user who takes every recommendation, as the owner did in the iso test:
// - a <question-form>: the recommended option of each question, else the first;
// - a complete proposal pauses the batch for review and an explicit revision on resume;
// - after a stage: the option that continues, until `stages` stages are done.
// While a turn runs, Codex permission requests are answered here: a lone `pixo game
// verify|install-deps|playtest` (optionally piped into JSON formatting) is accepted, anything
// else is declined and listed in the report.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { formatFormAnswers, type QuestionForm } from '@openpixo/contracts';

import { startInstance, type Instance } from './instance.ts';
import {
  api, approveReviewedPlan, configure, createGame, gamePlan, messages, pendingApprovals, questionForms, respondApproval, reviewPlan, startTurn, waitForRun,
  type CreatedGame,
} from './driver.ts';
import type { ReplayBundle } from './extract-replay.ts';
import { assessGame, type QualityEvidence } from './quality.ts';
import { captureQuality, type QualityPlan } from './quality-live.ts';

export type RealGameSpec = {
  name: string;
  quality?: QualityPlan;
  /** Bundle whose template, setup and first message start the game. */
  replay: string;
  /** Build stages to finish after the plan is approved. */
  stages: number;
  model: string;
  reasoning: string;
  codexCommand: string;
  codexHome: string;
  /** Continue the game already in `<out>/<name>` (same data folder) instead of creating one. */
  resume?: boolean;
  /** Revision from the reviewed proposal.json, scoped to a single resumed game. */
  approveRevision?: string;
  /** With `resume`: send this instead of answering the last reply's question form. */
  resumeMessage?: string;
  /** Start a hidden desktop window too, so the agent's `pixo game playtest` can capture the game. */
  desktop?: boolean;
};

export type RealTurnReport = {
  turn: number; phase: 'plan' | 'build'; sent: string; runId: string; status: string; ms: number;
  formsShown: string[]; stageReached: number | null; approvalsAccepted: string[]; approvalsDeclined: string[];
};

export type RealGameReport = {
  quality?: QualityEvidence;
  name: string; ok: boolean; error: string | null; startMs: number; totalMs: number; agentMs: number; planMs: number;
  stageMs: number[]; projectId: string | null; conversationId: string | null; baseDir: string | null; dataDir: string | null; turns: RealTurnReport[];
};

const TURN_TIMEOUT_MS = 90 * 60_000;
const MAX_TURNS = 16;
const RECOMMENDED = /\((?:recommended)\)|（推荐）|\(推荐\)/i;

/** The inner PowerShell command of a Codex shell request, or the request itself. */
export function innerCommand(command: string): string {
  try {
    const argv = JSON.parse(command) as unknown;
    if (Array.isArray(argv) && argv.every(arg => typeof arg === 'string')) {
      const at = argv.findIndex(arg => /^-command$/i.test(arg));
      return at >= 0 ? argv.slice(at + 1).join(' ') : argv.join(' ');
    }
  } catch { /* a plain command line */ }
  const quoted = /-Command\s+(["'])([\s\S]*)\1\s*$/i.exec(command);
  return quoted ? quoted[2]! : command;
}

const PIXO_GAME_CHECK = /^& (\$env:PIXO_NODE_BIN \$env:PIXO_BIN|'[^']*node\.exe' '[^']*daemon\\+dist\\+cli\.js'|pixo) game (verify|install-deps|playtest)( [\w,=.:-]+| --[\w-]+)*$/;
const FORMAT_ONLY = /^(ConvertFrom-Json|ConvertTo-Json( -Depth \d+)?|Select-Object [\w,]+)$/;

/** Whether a permission request is only OpenPixo's own game check, the one thing accepted unattended. */
export function isPixoGameCheck(command: string | null): boolean {
  if (!command) return false;
  const inner = innerCommand(command).trim();
  const parts = inner.split(/; (?=& )/);
  return parts.every((part) => {
    const [head, ...tail] = part.split(/ \| /);
    return !/[;&]/.test(head!.replace(/^& /, '')) && PIXO_GAME_CHECK.test(head!.trim()) && tail.every(t => FORMAT_ONLY.test(t.trim()));
  });
}

/** The answer a user who takes every recommendation gives; `prefer` picks first when present. */
export function recommendedAnswer(form: QuestionForm, prefer?: (label: string) => boolean): { body: string; picks: string[] } {
  const answers: Record<string, string | string[]> = {};
  const picks: string[] = [];
  for (const question of form.questions) {
    const options = question.options ?? [];
    const free = /自己填|我来|describe|my own/i;
    const pick = (prefer ? options.find(o => prefer(o.label)) : undefined)
      ?? options.find(o => RECOMMENDED.test(o.label)) ?? options.find(o => !free.test(o.label) && !ADJUST.test(o.label)) ?? options[0];
    if (pick !== undefined) {
      answers[question.id] = question.type === 'checkbox' ? [pick.value] : pick.value;
      picks.push(`${question.label}: ${pick.label}`);
    } else {
      answers[question.id] = '按你的建议来。';
      picks.push(`${question.label}: 按你的建议来。`);
    }
  }
  return { body: formatFormAnswers(form, answers), picks };
}

const CJK_DIGITS = '零一二三四五六七八九十';
/** An option that stays to change things ("先调整…", "Adjust first"); "…节奏调整与最终验证" is not one. */
const ADJUST = /^(先|再|我想|还需)?\s*(调整|修改)|^(adjust|change)/i;

/** The stage number an option or header names: "继续第 2 阶段", "继续阶段二", "Continue to stage 3". */
export function namedStage(label: string): number | null {
  const match = /第\s*([0-9]+|[一二三四五六七八九十])\s*阶段|阶段\s*([0-9]+|[一二三四五六七八九十])|stage\s+([0-9]+)/i.exec(label);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!raw) return null;
  return /^[0-9]+$/.test(raw) ? Number(raw) : CJK_DIGITS.indexOf(raw);
}

/**
 * The highest stage a reply offers to move on to, past `current`. A stage is finished only when
 * the agent offers a later one: agents print the "阶段 1 / 共 3" header when a stage starts too,
 * and "continue stage 1 to finish testing" is not the next stage.
 */
export function offeredNextStage(forms: QuestionForm[], current: number): number | null {
  let best: number | null = null;
  for (const form of forms) for (const question of form.questions) for (const option of question.options ?? []) {
    const stage = namedStage(option.label);
    if (stage !== null && stage > current && !ADJUST.test(option.label)) best = Math.max(best ?? 0, stage);
  }
  return best;
}

function stageReached(text: string): number | null {
  const all = [...text.matchAll(/阶段\s*(\d+)\s*\/\s*共\s*\d+|Stage\s+(\d+)\s+(?:of|\/)\s*\d+/gi)];
  const last = all.at(-1);
  return last ? Number(last[1] ?? last[2]) : null;
}

export async function runRealGame(spec: RealGameSpec, outRoot: string, index: number): Promise<RealGameReport> {
  const bundle = JSON.parse(readFileSync(join(spec.replay, 'replay.json'), 'utf8')) as ReplayBundle;
  const root = join(outRoot, spec.name);
  const previous = spec.resume ? JSON.parse(readFileSync(join(root, 'report.json'), 'utf8')) as RealGameReport : null;
  const report: RealGameReport = previous
    // Stage times restart: the earlier run may have counted a stage's opening form as its end.
    ? { ...previous, ok: false, error: null, stageMs: [], conversationId: previous.conversationId ?? null }
    : { name: spec.name, ok: false, error: null, startMs: 0, totalMs: 0, agentMs: 0, planMs: 0, stageMs: [], projectId: null, conversationId: null, baseDir: null, dataDir: null, turns: [] };
  const began = Date.now() - (previous?.totalMs ?? 0);
  // Never reuse final observations from before an edit. A resumed trial cannot
  // reconstruct a first build from the current state of the project.
  delete report.quality;
  if (spec.quality) {
    const { brief, genre, loopChecks, saveChecks, modificationChecks } = spec.quality;
    const template = bundle.source.templateId ?? 'unknown';
    report.quality = {
      brief, genre, agent: `codex/${spec.model}`,
      engine: template.startsWith('godot') ? 'godot' : template.startsWith('phaser') ? 'phaser' : template.startsWith('threejs') ? 'threejs' : template,
      ...(loopChecks && { loopChecks }), ...(saveChecks && { saveChecks }), ...(modificationChecks && { modificationChecks }),
    };
    const prior = previous?.quality;
    if (prior?.brief === brief && prior.genre === genre && prior.firstPlayable !== undefined) report.quality.firstPlayable = prior.firstPlayable;
  }
  mkdirSync(root, { recursive: true });
  const log = (line: string) => appendFileSync(join(root, 'progress.log'), `${new Date().toISOString()} ${line}\n`);
  let instance: Instance | null = null;
  try {
    instance = await startInstance({ root, namespace: `realbatch-${process.pid}-${index}${spec.resume ? '-resume' : ''}`, realCodex: { command: spec.codexCommand, codexHome: spec.codexHome }, desktop: spec.desktop ?? false });
    report.startMs = instance.startMs;
    report.dataDir = join(instance.root, 'data');
    const base = instance.baseUrl;
    log(`daemon ${base} pid ${instance.daemonPid}`);
    await configure(base, instance.codexBin, instance.codexHome, { model: spec.model, reasoning: spec.reasoning });
    const zh = /[\u4e00-\u9fff]/.test(bundle.turns[0]!.user);
    let game: CreatedGame;
    let message: string;
    let stagesDone = 0;
    if (previous) {
      if (!previous.projectId) throw new Error('nothing to resume: the earlier run created no game');
      const conversationId = previous.conversationId
        ?? (await api<{ conversations: Array<{ id: string }> }>(base, `/api/projects/${previous.projectId}/conversations`)).conversations[0]?.id;
      if (!conversationId) throw new Error('nothing to resume: the game has no conversation');
      game = { projectId: previous.projectId, conversationId, baseDir: previous.baseDir };
      const replies = (await messages(base, game)).filter(entry => entry.role === 'assistant');
      for (const entry of replies) {
        const offered = offeredNextStage(questionForms(entry.content), stageReached(entry.content) ?? 0);
        if (offered !== null) stagesDone = Math.max(stagesDone, offered - 1);
      }
      const forms = questionForms(replies.at(-1)?.content ?? '');
      if (spec.approveRevision) {
        const plan = await approveReviewedPlan(base, game.projectId, spec.approveRevision);
        if (plan.status !== 'approved') throw new Error('Plan approval was not accepted.');
        message = spec.resumeMessage ?? (zh ? '计划已批准，开始做第 1 阶段吧。' : 'Plan approved, start stage 1.');
      } else if (spec.resumeMessage) {
        message = spec.resumeMessage;
        log(`resumed with ${stagesDone} stage(s) done; sends the given message`);
      } else {
        if (forms.length === 0) throw new Error('resume needs the last reply to end in a question form, or --resume-message');
        const current = stageReached(replies.at(-1)!.content) ?? stagesDone;
        const answer = recommendedAnswer(forms.at(-1)!, label => (namedStage(label) ?? 0) > current && !ADJUST.test(label));
        message = answer.body;
        log(`resumed with ${stagesDone} stage(s) done; answers ${forms.at(-1)!.id}: ${answer.picks.join(' | ')}`);
      }
    } else {
      if (!bundle.source.templateId) throw new Error('the recording has no starter template');
      game = await createGame(base, { templateId: bundle.source.templateId, parentDir: instance.gamesDir, name: bundle.source.name, setup: bundle.setup });
      message = bundle.turns[0]!.user;
      log(`game ${game.projectId} at ${game.baseDir}`);
    }
    report.projectId = game.projectId;
    report.conversationId = game.conversationId;
    report.baseDir = game.baseDir;

    let nudges = 0;
    // An interrupted run leaves turn files its report never recorded; number after them.
    const turnFiles = readdirSync(root).filter(name => /^turn-\d+\.md$/.test(name)).length;
    const firstTurn = Math.max(report.turns.length, turnFiles) + 1;
    for (let turn = firstTurn; turn < firstTurn + MAX_TURNS; turn++) {
      const phase = (await gamePlan(base, game.projectId))?.status === 'approved' ? 'build' : 'plan';
      const accepted: string[] = [];
      const declined: string[] = [];
      const handled = new Set<string>();
      log(`turn ${turn} (${phase}) sends: ${message.slice(0, 160).replace(/\n/g, ' ⏎ ')}`);
      const runId = await startTurn(base, game, message);
      const outcome = await waitForRun(base, runId, TURN_TIMEOUT_MS, async () => {
        for (const request of await pendingApprovals(base, runId)) {
          if (handled.has(request.requestId)) continue;
          handled.add(request.requestId);
          const what = `${request.method}: ${request.command ?? request.paths?.join(', ') ?? request.reason ?? ''}`.slice(0, 400);
          const ok = request.method.includes('commandExecution') && isPixoGameCheck(request.command);
          await respondApproval(base, runId, request.requestId, ok ? 'accept' : 'decline').catch(() => undefined);
          (ok ? accepted : declined).push(what);
          log(`${ok ? 'accepted' : 'DECLINED'} ${what}`);
        }
      });
      report.agentMs += outcome.ms;
      if (phase === 'plan') report.planMs += outcome.ms;
      const stored = await messages(base, game);
      const reply = [...stored].reverse().find(entry => entry.role === 'assistant')?.content ?? '';
      const forms = questionForms(reply);
      const stage = phase === 'build' ? stageReached(reply) : null;
      report.turns.push({ turn, phase, sent: message.slice(0, 300), runId, status: outcome.status, ms: outcome.ms, formsShown: forms.map(f => f.id), stageReached: stage, approvalsAccepted: accepted, approvalsDeclined: declined });
      writeFileSync(join(root, `turn-${String(turn).padStart(2, '0')}.md`), reply);
      log(`turn ${turn} ${outcome.status} in ${(outcome.ms / 60_000).toFixed(1)} min, forms [${forms.map(f => f.id).join(', ')}], stage ${stage ?? '-'}`);
      if (outcome.status !== 'succeeded') {
        if (nudges++ >= 1) throw new Error(`turn ${turn} ended ${outcome.status} twice`);
        message = zh ? '继续。' : 'Continue.';
        continue;
      }

      if (phase === 'build') {
        const offered = offeredNextStage(forms, stage ?? stagesDone);
        if (offered !== null && offered - 1 > stagesDone) {
          stagesDone = offered - 1;
          report.stageMs.push(outcome.ms);
          if (spec.quality && report.quality && !previous && report.stageMs.length === 1) {
            await captureQuality(base, game.projectId, spec.quality, report.quality, 'first');
          }
        }
        if (stagesDone >= spec.stages) {
          if (spec.quality && report.quality) {
            await captureQuality(base, game.projectId, spec.quality, report.quality, 'final');
            const { outcomes, failures } = assessGame(report.quality);
            if (outcomes.coreLoop !== true || outcomes.saveReload === false || outcomes.modification === false) {
              throw new Error(failures.join(' / ') || 'Gameplay evidence is missing');
            }
          }
          report.ok = true;
          break;
        }
      }
      const { plan, proposal } = await reviewPlan(base, game.projectId);
      if (plan?.status === 'planning' && proposal) {
        writeFileSync(join(root, 'proposal.json'), JSON.stringify(proposal, null, 2));
        throw new Error(`Review ${spec.name}/proposal.json before resuming this game with --resume --approve-revision <sha256>.`);
      } else if (forms.length > 0) {
        const form = forms.at(-1)!;
        const current = stage ?? stagesDone;
        const answer = recommendedAnswer(form, phase === 'build'
          ? label => (namedStage(label) ?? 0) > current && !ADJUST.test(label)
          : undefined);
        log(`answers ${form.id}: ${answer.picks.join(' | ')}`);
        message = answer.body;
        nudges = 0;
      } else {
        if (nudges++ >= 2) throw new Error(`turn ${turn}: no form, no plan to approve, stopped after nudges`);
        message = zh ? '继续。' : 'Continue.';
      }
    }
    if (!report.ok && !report.error) report.error = `stopped after ${MAX_TURNS} turns with ${stagesDone} of ${spec.stages} stages`;
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    log(`error ${report.error}`);
  } finally {
    report.totalMs = Date.now() - began;
    if (report.quality) report.quality.elapsedMs = report.totalMs;
    if (instance) await instance.stop();
    writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 1));
  }
  return report;
}

export function realMarkdown(reports: RealGameReport[], meta: Record<string, unknown>): string {
  const m = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;
  const lines = ['# Real-agent batch report', '', '```json', JSON.stringify(meta, null, 1), '```', ''];
  for (const game of reports) {
    lines.push(`## ${game.name}: ${game.ok ? 'ok' : 'FAILED'}`, '');
    if (game.error) lines.push(`Error: ${game.error}`, '');
    lines.push(`agent ${m(game.agentMs)} (plan ${m(game.planMs)}, stages ${game.stageMs.map(m).join(' / ') || '–'}), wall ${m(game.totalMs)}`, '', `game folder: ${game.baseDir ?? '–'}`, '');
    lines.push('| turn | phase | status | time | forms shown | stage | approvals accepted / declined |', '|---|---|---|---|---|---|---|');
    for (const t of game.turns) lines.push(`| ${t.turn} | ${t.phase} | ${t.status} | ${m(t.ms)} | ${t.formsShown.join(', ') || '–'} | ${t.stageReached ?? ''} | ${t.approvalsAccepted.length} / ${t.approvalsDeclined.length} |`);
    const declined = game.turns.flatMap(t => t.approvalsDeclined);
    if (declined.length) lines.push('', 'Declined requests:', ...declined.map(d => `- \`${d.replace(/`/g, "'")}\``));
    lines.push('');
  }
  return lines.join('\n');
}

