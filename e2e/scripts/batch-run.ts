// Explicit opt-in local batch runner: replays recorded games through headless daemons.
// Not part of hermetic CI test discovery. Proposal: specs/current/batch-game-testing.md.
//
// --real runs the owner's own Codex instead (spends their quota; only with their go-ahead for
// that run). The bundle gives only the start; the runner takes every recommendation:
//   ... batch-run.ts --real --replay <bundle dir> [--copies 2] [--stages 2] [--model gpt-6.1-sol] [--reasoning high]
//       [--codex <codex.cmd>] [--codex-home <~/.codex>] [--resume [--resume-message <text>] [--approve-revision <sha256>]] [--only game-2] [--no-desktop]
// --resume continues the games already in --out (same data folders) from their last question form.
// Each real game also gets a hidden desktop window so the agent's playtest can capture the game;
// --no-desktop leaves it out (the agent then cannot see its own screen).
//
//   pnpm --filter @openpixo/e2e exec tsx scripts/batch-run.ts --replay <bundle dir> [--copies 4] [--parallel 4] [--turns 7] [--out <dir>]
//   pnpm --filter @openpixo/e2e exec tsx scripts/batch-run.ts --spec <batch.json> [--out <dir>]
//
// batch.json: { "parallel": 4, "games": [ { "name": "ricochet-1", "replay": "<bundle dir>", "turns": 7 } ] }
// Make a bundle from a finished run with scripts/batch-extract-replay.ts.
// --real --quality <plan.json> checks actual gameplay before the last daemon shuts down.
// --assess <evidence.json> rescores captured trials offline. See docs/testing/batch-quality.md.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

import { pool, runBatch, type GameSpec } from '../lib/batch/runner.ts';
import { realMarkdown, runRealGame } from '../lib/batch/real-runner.ts';
import { assessBatch, qualityMarkdown } from '../lib/batch/quality.ts';
import { parseQualityPlan } from '../lib/batch/quality-live.ts';

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const out = resolve(flag('--out') ?? join(process.cwd(), '.tmp', `batch-${Date.now()}`));

function jsonInput(option: string): unknown {
  const file = flag(option);
  if (!file || file.startsWith('--')) throw new Error(`${option} needs a JSON file`);
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function saveQuality(input: unknown, tag = '') {
  const report = assessBatch(input);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `quality${tag}.json`), JSON.stringify(report, null, 2));
  writeFileSync(join(out, `quality${tag}.md`), qualityMarkdown(report));
  console.log(`Quality report saved to ${join(out, `quality${tag}.md`)}`);
}

if (process.argv.includes('--assess')) {
  if (process.argv.includes('--real')) throw new Error('--assess is offline. Omit --real.');
  saveQuality(jsonInput('--assess'));
  process.exit(0);
}

const quality = process.argv.includes('--quality') ? parseQualityPlan(jsonInput('--quality')) : undefined;
if (quality && !process.argv.includes('--real')) throw new Error('Use --assess for offline evidence. --quality requires a real run.');

if (process.argv.includes('--real')) {
  const replay = flag('--replay');
  if (!replay) {
    console.error('--real needs --replay <bundle dir> for the starting point');
    process.exit(2);
  }
  const copies = Number(flag('--copies') ?? 1);
  const approveRevision = flag('--approve-revision');
  const common = {
    ...(quality ? { quality } : {}),
    replay: resolve(replay), stages: Number(flag('--stages') ?? 2),
    model: flag('--model') ?? 'gpt-6.1-sol', reasoning: flag('--reasoning') ?? 'high',
    codexCommand: flag('--codex') ?? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'npm', 'codex.cmd'),
    codexHome: flag('--codex-home') ?? join(homedir(), '.codex'),
    resume: process.argv.includes('--resume'),
    ...(approveRevision ? { approveRevision } : {}),
    desktop: !process.argv.includes('--no-desktop'),
    ...(flag('--resume-message') ? { resumeMessage: flag('--resume-message')! } : {}),
  };
  mkdirSync(out, { recursive: true });
  const began = Date.now();
  const only = flag('--only');
  const picked = Array.from({ length: copies }, (_, i) => i).filter(i => !only || only.split(',').includes(`game-${i + 1}`));
  if (process.argv.includes('--approve-revision') &&
      (!common.resume || picked.length !== 1 || !approveRevision || !/^[a-f0-9]{64}$/iu.test(approveRevision))) {
    throw new Error('--approve-revision <sha256> requires --resume and exactly one selected game.');
  }
  const reports = await pool(picked, Number(flag('--parallel') ?? picked.length),
    (i) => runRealGame({ ...common, name: `game-${i + 1}` }, out, i));
  const meta = { mode: 'real', games: picked.length, ok: reports.filter(r => r.ok).length, wallMs: Date.now() - began, model: common.model, reasoning: common.reasoning, stages: common.stages };
  const tag = only ? `-${only.replace(/,/g, '+')}` : '';
  if (quality && reports.length) {
    const evidence = reports.map(r => r.quality);
    writeFileSync(join(out, `evidence${tag}.json`), JSON.stringify(evidence, null, 2));
    saveQuality(evidence, tag);
  }
  writeFileSync(join(out, `report${tag}.json`), JSON.stringify({ meta, reports }, null, 1));
  writeFileSync(join(out, `report${tag}.md`), realMarkdown(reports, meta));
  console.log(JSON.stringify(meta));
  for (const r of reports) console.log(`${r.name}: ${r.ok ? 'ok' : `FAILED ${r.error ?? ''}`} in ${(r.totalMs / 60_000).toFixed(1)} min, folder ${r.baseDir}`);
  console.log(`report: ${join(out, 'report.md')}`);
  process.exit(reports.every(r => r.ok) ? 0 : 1);
}
let games: GameSpec[];
let parallel = Number(flag('--parallel') ?? 2);
const specFile = flag('--spec');
if (specFile) {
  const spec = JSON.parse(readFileSync(specFile, 'utf8').replace(/^﻿/, '')) as { parallel?: number; games: GameSpec[] };
  games = spec.games;
  if (spec.parallel && !flag('--parallel')) parallel = spec.parallel;
} else {
  const replay = flag('--replay');
  if (!replay) {
    console.error('give --spec <file> or --replay <bundle dir>');
    process.exit(2);
  }
  const turns = flag('--turns');
  games = Array.from({ length: Number(flag('--copies') ?? 1) }, (_, i) => ({
    name: `game-${i + 1}`, replay: resolve(replay), ...(turns ? { turns: Number(turns) } : {}),
  }));
}

const { meta, reports } = await runBatch(games, parallel, out);
console.log(JSON.stringify(meta));
for (const report of reports) {
  console.log(`${report.name}: ${report.ok ? 'ok' : `FAILED ${report.error ?? ''}`} in ${(report.totalMs / 1000).toFixed(1)} s${report.attempt > 1 ? ' (second attempt)' : ''}`);
}
console.log(`report: ${join(out, 'report.md')}`);
process.exitCode = reports.every(report => report.ok) ? 0 : 1;
