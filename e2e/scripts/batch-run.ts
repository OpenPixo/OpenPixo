// Explicit opt-in local batch runner: replays recorded games through headless daemons.
// Not part of hermetic CI test discovery. Proposal: specs/current/batch-game-testing.md.
//
//   pnpm --filter @openpixo/e2e exec tsx scripts/batch-run.ts --replay <bundle dir> [--copies 4] [--parallel 4] [--turns 7] [--out <dir>]
//   pnpm --filter @openpixo/e2e exec tsx scripts/batch-run.ts --spec <batch.json> [--out <dir>]
//
// batch.json: { "parallel": 4, "games": [ { "name": "ricochet-1", "replay": "<bundle dir>", "turns": 7 } ] }
// Make a bundle from a finished run with scripts/batch-extract-replay.ts.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { runBatch, type GameSpec } from '../lib/batch/runner.ts';

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const out = resolve(flag('--out') ?? join(process.cwd(), '.tmp', `batch-${Date.now()}`));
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
