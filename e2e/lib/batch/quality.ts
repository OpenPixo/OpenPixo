// Batch evaluation is independent of conversation progress. Re-evaluate collected state
// here so a result cannot pass just by returning an "ok" field or completing every stage.
import {
  evaluateGameAssertions, gameAssertionsFor, GAME_ASSERTION_LIMITS, isGameAssertion, isGameSnapshot,
  type GameAssertion, type GameSnapshot,
} from '@openpixo/contracts';

export interface QualityEvidence {
  brief: string;
  genre: string;
  agent: string;
  engine: string;
  seed?: number;
  elapsedMs?: number;
  generationCredits?: number;
  repairAttempts?: number;
  /** Human observations. Missing means no reviewer has made this judgment. */
  artConsistent?: boolean;
  manualRepair?: boolean;
  /** Outcome of the first launch probe. An unavailable probe leaves this absent. */
  firstPlayable?: boolean;
  /** Raw observations and optional project-specific acceptance criteria. */
  snapshots?: GameSnapshot[];
  loopChecks?: GameAssertion[];
  saveChecks?: GameAssertion[];
  modificationChecks?: GameAssertion[];
  /** The host detected a broken run, such as a page exception. */
  runtimeFailure?: string;
}

export const targets = {
  firstPlayable: { minimum: 0.90 }, coreLoop: { minimum: 0.85 }, saveReload: { minimum: 0.95 },
  modification: { minimum: 0.90 }, manualRepair: { below: 0.10 }, artConsistent: null,
} as const;

type Metric = keyof typeof targets;
const metrics = Object.keys(targets) as Metric[];

export function assertChecks(value: unknown, key: string): asserts value is GameAssertion[] {
  if (!Array.isArray(value) || !value.length || value.length > GAME_ASSERTION_LIMITS.assertions || !value.every(isGameAssertion)) {
    throw new Error(`Invalid ${key} rule list`);
  }
}

export function assertEvidence(value: unknown): asserts value is QualityEvidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a game evidence object');
  const row = value as Record<string, unknown>;
  for (const key of ['brief', 'genre', 'agent', 'engine', 'runtimeFailure']) {
    if (key === 'runtimeFailure' && row[key] === undefined) continue;
    if (typeof row[key] !== 'string' || !row[key].trim()) throw new Error(`Missing or invalid ${key}`);
  }
  for (const key of ['firstPlayable', 'manualRepair', 'artConsistent']) {
    if (row[key] !== undefined && typeof row[key] !== 'boolean') throw new Error(`Invalid ${key}`);
  }
  for (const key of ['seed', 'elapsedMs', 'generationCredits', 'repairAttempts']) {
    const n = row[key];
    if (n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)) throw new Error(`Invalid ${key}`);
  }
  for (const key of ['loopChecks', 'saveChecks', 'modificationChecks']) {
    if (row[key] !== undefined) assertChecks(row[key], key);
  }
  const { snapshots } = row;
  if (snapshots !== undefined && (!Array.isArray(snapshots) || snapshots.length > GAME_ASSERTION_LIMITS.snapshots || !snapshots.every(isGameSnapshot))) {
    throw new Error('Invalid gameplay snapshots');
  }
}

export function assessGame(evidence: QualityEvidence) {
  assertEvidence(evidence);
  const failures: string[] = evidence.runtimeFailure ? [evidence.runtimeFailure] : [];
  const rules = evidence.loopChecks ?? gameAssertionsFor(evidence.genre);
  // Only built-in presets define what a save round trip means. Custom loops supply saveChecks.
  const persistence = evidence.saveChecks ?? (!evidence.loopChecks && rules.some(c => c.step === 'reload' && c.from === 'save' && c.op === 'same')
    ? rules.filter(c => c.step === 'save' || c.step === 'reset' || c.step === 'reload') : undefined);
  function check(name: string, checks?: readonly GameAssertion[]): boolean | null {
    if (!checks?.length) return null;
    if (evidence.runtimeFailure) return false;
    if (evidence.snapshots === undefined) return null;
    const result = evaluateGameAssertions(evidence.snapshots, checks);
    for (const c of result.checks) if (!c.ok) failures.push(`${name} ${c.step} ${c.path} — ${c.message}`);
    return result.ok;
  }
  const outcomes: Record<Metric, boolean | null> = {
    firstPlayable: evidence.firstPlayable ?? null,
    coreLoop: check('Loop', rules),
    saveReload: check('Save', persistence),
    modification: check('Change', evidence.modificationChecks),
    manualRepair: evidence.manualRepair ?? null,
    artConsistent: evidence.artConsistent ?? null,
  };
  return { evidence, outcomes, failures };
}

type Assessment = ReturnType<typeof assessGame>;

function summarize(games: Assessment[]) {
  return metrics.map(metric => {
    const values = games.map(g => g.outcomes[metric]).filter(value => value !== null);
    const count = values.filter(Boolean).length;
    const measured = values.length;
    const rate = measured ? count / measured : null;
    const target = targets[metric];
    // Never present a group with incomplete coverage as having met its target.
    const meetsTarget = rate === null || target === null || measured !== games.length ? null :
      'below' in target ? rate < target.below : rate >= target.minimum;
    return { metric, count, measured, missing: games.length - measured, rate, target, meetsTarget };
  });
}

export function assessBatch(input: unknown) {
  if (!Array.isArray(input) || !input.length) throw new Error('Expected a nonempty list of game evidence');
  const games = input.map(value => assessGame(value));
  const groups = new Map<string, Assessment[]>();
  for (const game of games) {
    const key = game.evidence.genre;
    const group = groups.get(key) ?? [];
    group.push(game);
    groups.set(key, group);
  }
  return {
    genres: [...groups.entries()].map(([genre, group]) => ({ genre, games: group.length, metrics: summarize(group) })),
    games,
  };
}

const cell = (value: unknown) => String(value ?? '–').replace(/[\r\n|]/g, ' ').replaceAll('<', '&lt;');

export function qualityMarkdown(report: ReturnType<typeof assessBatch>): string {
  const lines = ['# Gameplay quality', '', 'A dash indicates missing evidence. Rates only include measured games. Manual repair counts games that needed intervention.', '',
    '| Genre | Metric | Yes / measured | Missing | Rate | Target | Met |', '|---|---|---|---|---|---|---|'];
  for (const group of report.genres) {
    for (const m of group.metrics) {
      const target = m.target === null ? 'Human review' : 'below' in m.target ? `<${m.target.below * 100}%` : `≥${m.target.minimum * 100}%`;
      lines.push(`| ${cell(group.genre)} | ${m.metric} | ${m.count}/${m.measured} | ${m.missing} | ${m.rate === null ? '–' : (m.rate * 100).toFixed(1) + '%'} | ${target} | ${cell(m.meetsTarget)} |`);
    }
  }
  lines.push('', '## Trials', '',
    `| Brief | Genre | Agent | Engine | Seed | Seconds | Credits | Repairs | ${metrics.join(' | ')} | Failures |`,
    `|${'---|'.repeat(9 + metrics.length)}`);
  for (const { evidence: e, outcomes, failures } of report.games) {
    const fields = [e.brief, e.genre, e.agent, e.engine, e.seed, e.elapsedMs === undefined ? undefined : e.elapsedMs / 1000,
      e.generationCredits, e.repairAttempts, ...metrics.map(metric => outcomes[metric]), failures.join(' / ')];
    lines.push(`| ${fields.map(cell).join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}
