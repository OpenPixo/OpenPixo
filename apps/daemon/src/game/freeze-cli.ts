import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { freezeGame } from './frozen-copy.js';

export const GAME_FREEZE_USAGE = `${PRODUCT_CLI_NAME} game freeze [--project <id>] [--json]
    Copies the game as it is now, so \`game verify --frozen <id>\` and \`game playtest --frozen <id>\` check that version while the game goes on changing. Web games and Godot. The last two copies of a run are kept until it ends.`;

/** Runs in the caller's own process, like the checks: the daemon copies no files for an agent. */
export async function runGameFreezeCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_FREEZE_USAGE); return; }
    const { values } = parseArgs({ args: args.slice(1), options: { project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' } } });
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_FREEZE_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/game/verify/context`, { headers: { Origin: new URL(base).origin,
      ...(process.env.PIXO_TOOL_TOKEN ? { authorization: `Bearer ${process.env.PIXO_TOOL_TOKEN}` } : {}) } });
    const context = await response.json() as GameVerifyContext & { error?: { message?: string } };
    if (!response.ok) throw new Error(context.error?.message ?? `Could not read the game's folder (${response.status})`);
    const frozen = await freezeGame({ ...context, runId: context.runId ?? process.env.PIXO_RUN_ID });
    if (json) process.stdout.write(`${JSON.stringify({ frozen: frozen.id, dir: frozen.dir, files: frozen.files })}\n`);
    else console.log(`Frozen copy: ${frozen.id} (${frozen.files} files)\nFolder: ${frozen.dir}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
