import { parseArgs } from 'node:util';
import { GAME_WORKER_ROLES, PRODUCT_CLI_NAME, type GameWorkerGuideResponse } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';

export const GAME_WORKER_USAGE = `${PRODUCT_CLI_NAME} game worker <${GAME_WORKER_ROLES.join('|')}> [--project <id>] [--json]
    Prints the instructions of a worker, the second agent a build stage hands its art or its checking to. Only inside a run.`;

export async function runGameWorkerCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_WORKER_USAGE); return; }
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true,
      options: { project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' } } });
    const role = GAME_WORKER_ROLES.find(known => known === positionals[0]);
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!role || positionals.length > 1 || !projectId) throw new Error(`Usage: ${GAME_WORKER_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/game/worker/${role}`, { headers: { Origin: new URL(base).origin,
      ...(process.env.PIXO_TOOL_TOKEN ? { authorization: `Bearer ${process.env.PIXO_TOOL_TOKEN}` } : {}) } });
    const answer = await response.json() as GameWorkerGuideResponse & { error?: { message?: string } };
    if (!response.ok) throw new Error(answer.error?.message ?? `Could not read the worker's instructions (${response.status})`);
    process.stdout.write(json ? `${JSON.stringify(answer)}\n` : `${answer.guide}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
