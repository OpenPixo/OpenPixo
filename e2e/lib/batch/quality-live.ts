import {
  evaluateGameAssertions, gameAssertionsFor, parseGamePlaytestRequest, type GamePlaytestRequest, type GamePlaytestResult,
} from '@openpixo/contracts';
import { api } from './driver.ts';
import { assertEvidence, type QualityEvidence } from './quality.ts';

export type QualityPlan = Pick<QualityEvidence, 'brief' | 'genre' | 'loopChecks' | 'saveChecks' | 'modificationChecks'> & {
  playtest: GamePlaytestRequest;
  firstPlaytest?: GamePlaytestRequest;
};

function interactionChecks(request: GamePlaytestRequest) {
  const script = request.script ?? [];
  const indexOf = (name?: string) => script.findIndex(step => 'capture' in step && step.capture === name);
  const rules = request.assertions ?? gameAssertionsFor(request.assertGenre);
  return rules.some(rule => {
    if (rule.op !== 'increased' && rule.op !== 'decreased') return false;
    const start = indexOf(rule.from), end = indexOf(rule.step);
    return start >= 0 && end > start && script.slice(start + 1, end).some(step => !('wait' in step || 'capture' in step));
  }) ? rules : null;
}

/** Fail before starting any real agent if the requested steps cannot provide the evidence. */
export function parseQualityPlan(value: unknown): QualityPlan {
  if (!value || typeof value !== 'object') throw new Error('Expected a quality plan');
  const { brief, genre, playtest, firstPlaytest, loopChecks, saveChecks, modificationChecks } = value as QualityPlan;
  assertEvidence({ brief, genre, agent: 'codex', engine: 'template', loopChecks, saveChecks, modificationChecks });
  if (!playtest || typeof playtest !== 'object' || playtest.assertGenre !== undefined || playtest.assertions !== undefined) {
    throw new Error('Supply a playtest script. Set genre or loopChecks on the plan.');
  }
  const request = parseGamePlaytestRequest({ ...playtest, ...(loopChecks ? { assertions: loopChecks } : { assertGenre: genre }) });
  const first = firstPlaytest === undefined ? undefined : parseGamePlaytestRequest(firstPlaytest);
  if (first && !interactionChecks(first)) throw new Error('First play requires input between two captures and an increased or decreased check.');
  for (const checks of [saveChecks, modificationChecks]) {
    if (checks) parseGamePlaytestRequest({ ...playtest, assertions: checks });
  }
  return { brief, genre, playtest: request, ...(first && { firstPlaytest: first }), ...(loopChecks && { loopChecks }), ...(saveChecks && { saveChecks }),
    ...(modificationChecks && { modificationChecks }) };
}

function recordProbe(evidence: QualityEvidence, result: GamePlaytestResult, first?: GamePlaytestRequest): void {
  if (result.status === 'unavailable') return;
  const capture = result.playtest;
  const consoleError = capture.console?.some(message => message.level === 'error');
  const rendered = capture.completed && capture.frames.length > 0 && !capture.pageErrors.length && !consoleError;
  if (first) {
    const rules = interactionChecks(first);
    if (!rules || !capture.inputSupported || !capture.snapshots?.length || !capture.frames.length) return;
    const observed = new Set(capture.snapshots.map(snapshot => snapshot.step));
    if (!rules.every(rule => observed.has(rule.step) && (!rule.from || observed.has(rule.from)))) return;
    const verification = evaluateGameAssertions(capture.snapshots, rules);
    evidence.firstPlayable = rendered && result.status === 'passed' && capture.assertions?.ok !== false && verification.ok;
    return;
  }
  if (capture.seed !== undefined) evidence.seed = capture.seed;
  // An executed but empty capture is a failed check, unlike a missing probe.
  evidence.snapshots = capture.snapshots ?? [];
  if (!capture.inputSupported) {
    evidence.runtimeFailure = 'The host did not support scripted gameplay input.';
  } else if (consoleError) {
    evidence.runtimeFailure = 'The game logged a console error during the playtest.';
  } else if (!rendered || (result.status === 'failed' && capture.assertions?.ok !== false)) {
    evidence.runtimeFailure = capture.pageErrors[0] || 'The scripted game run failed or produced no frames.';
  } else if (capture.assertions?.ok === false) {
    // A real failed loop can still have an independently working save. If the same checks
    // pass locally, the contradictory recording cannot substantiate either outcome.
    const rules = evidence.loopChecks ?? gameAssertionsFor(evidence.genre);
    if (evaluateGameAssertions(evidence.snapshots, rules).ok) {
      evidence.runtimeFailure = 'Host gameplay checks failed despite a passing local replay.';
    }
  }
}

export async function captureQuality(base: string, id: string, plan: QualityPlan, evidence: QualityEvidence, phase: 'first' | 'final') {
  const project = `/api/projects/${encodeURIComponent(id)}`;
  if (phase === 'first') {
    const body = plan.firstPlaytest ?? plan.playtest;
    if (!interactionChecks(body)) return;
    const result = await api<GamePlaytestResult>(base, project + '/game/playtest', { body });
    recordProbe(evidence, result, body);
    return;
  }
  const result = await api<GamePlaytestResult>(base, project + '/game/playtest', { body: plan.playtest });
  recordProbe(evidence, result);
  // Only settled project art credits. The agent's subscription and open reservations
  // are deliberately not inferred from elapsed time, tokens, or turn count.
  const ledger = await api<{ budget: { spentCredits: number } | null }>(base, project + '/art-budget').catch(() => null);
  if (ledger?.budget) evidence.generationCredits = ledger.budget.spentCredits;
}
