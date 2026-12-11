// Explicit opt-in local tool: turns a finished OpenPixo run into a replay bundle for
// scripts/batch-run.ts. Reads the run's app.sqlite and its game folder's checkpoint
// refs; writes nothing outside --out.
//
//   pnpm --filter @openpixo/e2e exec tsx scripts/batch-extract-replay.ts --data-dir <run>/data --out <dir> [--project <id|name>] [--turns <n>]
import { extractReplay } from '../lib/batch/extract-replay.ts';

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const dataDir = flag('--data-dir');
const out = flag('--out');
if (!dataDir || !out) {
  console.error('usage: batch-extract-replay --data-dir <dir> --out <dir> [--project <id|name>] [--turns <n>]');
  process.exit(2);
}
const project = flag('--project');
const turns = flag('--turns');
const bundle = extractReplay({ dataDir, out, ...(project ? { project } : {}), ...(turns ? { turns: Number(turns) } : {}) });
console.log(JSON.stringify({
  out, name: bundle.source.name, template: bundle.source.templateId, turns: bundle.turns.length,
  approvedAfterTurn: bundle.source.approvedAfterTurn,
  filesPerTurn: bundle.turns.map(turn => turn.files.written.length + turn.files.deleted.length),
}));
