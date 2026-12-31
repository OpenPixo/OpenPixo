import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, type GameVerifyContext, type GetProjectCheckpointResponse, type ListProjectCheckpointsResponse } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { freezeGame, type TurnChanges } from './frozen-copy.js';

export const GAME_FREEZE_USAGE = `${PRODUCT_CLI_NAME} game freeze [--before-turn] [--project <id>] [--json]
    Copies the game as it is now, so \`game verify --frozen <id>\` and \`game playtest --frozen <id>\` check that version while the game goes on changing. Web games and Godot. The last two copies of a run are kept until it ends.
    --before-turn copies the game as it was before this turn, with the files in checks/ as they are now. Play it and the game with the same --player when something about how it plays should change: easier, longer, less dull. The two rounds show what there was to do before and what there is now.`;

/** So many files are a game built from nothing, and nobody compares that with its starter. */
const MOST_CHANGED = 500;

/** What the turn changed so far. The app keeps the state each run began with, for its undo. */
async function turnChanges(project: string, headers: Record<string, string>, runId: string | undefined): Promise<TurnChanges> {
  const read = async <T>(suffix: string): Promise<T> => {
    const response = await fetch(`${project}/checkpoints${suffix}`, { headers });
    const body = await response.json() as T & { error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? `Could not read what this turn changed (${response.status})`);
    return body;
  };
  const list = await read<ListProjectCheckpointsResponse>(runId ? `?runId=${encodeURIComponent(runId)}` : '');
  const runs = list.checkpoints.filter(checkpoint => checkpoint.kind === 'run'), start = runId ? runs.at(-1) : runs[0];
  if (!start) throw new Error(`The app kept no state of this game from before the turn${list.status === 'unavailable' ? ` (${list.reason})` : ''}, so there is nothing to compare with.`);
  const { currentChanges } = await read<GetProjectCheckpointResponse>(`/${encodeURIComponent(start.id)}`);
  if (currentChanges.length > MOST_CHANGED) throw new Error(`This turn changed ${currentChanges.length} files. A copy from before it works up to ${MOST_CHANGED}.`);
  return {
    paths: currentChanges.map(change => change.path),
    before: async (file) => {
      const response = await fetch(`${project}/checkpoints/${encodeURIComponent(start.id)}/file?${new URLSearchParams({ path: file, side: 'before' })}`, { headers });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      const { error } = await response.json() as { error?: { code?: string; message?: string } };
      if (error?.code === 'CHECKPOINT_FILE_ABSENT') return null;
      throw new Error(`${file}: ${error?.message ?? `could not be read (${response.status})`}`);
    },
  };
}

/** Runs in the caller's own process, like the checks: the daemon copies no files for an agent. */
export async function runGameFreezeCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_FREEZE_USAGE); return; }
    const { values } = parseArgs({ args: args.slice(1), options: { project: { type: 'string' }, json: { type: 'boolean' }, 'before-turn': { type: 'boolean' }, 'daemon-url': { type: 'string' } } });
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_FREEZE_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const project = `${base}/api/projects/${encodeURIComponent(projectId)}`;
    const headers = { Origin: new URL(base).origin, ...(process.env.PIXO_TOOL_TOKEN ? { authorization: `Bearer ${process.env.PIXO_TOOL_TOKEN}` } : {}) };
    const response = await fetch(`${project}/game/verify/context`, { headers });
    const context = await response.json() as GameVerifyContext & { error?: { message?: string } };
    if (!response.ok) throw new Error(context.error?.message ?? `Could not read the game's folder (${response.status})`);
    const runId = context.runId ?? process.env.PIXO_RUN_ID;
    const turn = values['before-turn'] ? await turnChanges(project, headers, runId) : undefined;
    const frozen = await freezeGame({ ...context, runId, ...(turn ? { turn } : {}) });
    if (json) process.stdout.write(`${JSON.stringify({ frozen: frozen.id, dir: frozen.dir, files: frozen.files, ...(turn ? { changedInTurn: turn.paths.length } : {}) })}\n`);
    else console.log(`Frozen copy: ${frozen.id} (${frozen.files} files)${turn ? `, the game before this turn, which changed ${turn.paths.length} ${turn.paths.length === 1 ? 'file' : 'files'} so far` : ''}\nFolder: ${frozen.dir}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
