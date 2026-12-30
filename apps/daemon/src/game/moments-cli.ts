import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, gameMomentLines, type GameMomentsResponse, type GameMomentView } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';

export const GAME_MOMENTS_USAGE = `${PRODUCT_CLI_NAME} game moments [--project <id>] [--json]
  Lists the places and story moments of the plan's "The whole game" with the picture a playtest took of each, or "not seen yet".
  A playtest adds to it: name what a picture shows, {"capture":"last","moment":"The launch"} or {"burst":"liftoff","moment":"The launch"} in a --script, and { burst: 'liftoff', moment: 'The launch' } from a --player. A capture beside the one picture the plan names for a moment counts without a name.
  A picture only proves that the moment was reached. Whether it shows what the plan promises there is for you to look at.`;

const STATE = { todo: 'not started', doing: 'being built', ready: 'built, the user is trying it', done: 'finished' } as const;

/** The list for a reader: each moment with its picture, and the plan's words under it to compare the two. */
export function gameMomentsText({ moments, tracked, currentStage, places }: GameMomentsResponse): string {
  if (!moments.length) return ['The plan of this game names no places or story moments.', ...places ?? []].join('\n');
  const lines = tracked ? [] : ['No playtest has run yet since this list is kept.'];
  let stage = 0;
  for (const moment of moments) {
    const current = moment.stage === currentStage;
    if (moment.stage !== stage) lines.push(...(lines.length ? [''] : []), `Stage ${stage = moment.stage} (${STATE[current && moment.state === 'todo' ? 'doing' : moment.state]})`);
    lines.push(...momentText(moment, moment.state === 'todo' && !current));
  }
  if (places?.length) lines.push('', ...places);
  return lines.join('\n');
}

function momentText({ name, big, text, seen }: GameMomentView, later: boolean): string[] {
  const words = text.length > 160 ? `${text.slice(0, 159).trimEnd()}…` : text;
  return [`- ${name}${big ? ' (the big moment)' : ''}: ${seen ? `seen, ${seen.image.path}` : later ? 'not built yet' : 'not seen yet'}`, ...(words ? [`  The plan: ${words}`] : [])];
}

/** Where a command of this process asks the daemon, and as whom. */
export interface GameMomentsCaller { base: string; projectId: string; headers: Record<string, string> }

async function readMoments({ base, projectId, headers }: GameMomentsCaller): Promise<GameMomentsResponse> {
  const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/game/moments`, { headers });
  const body = await response.json() as GameMomentsResponse & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `The request failed (${response.status})`);
  return body;
}

/**
 * What a playtest or a verification says about the moments at its end, as `lines` and as the field for `--json`. The
 * JSON has the same sentences, because agents mostly ask for JSON and names alone do not say what to do about them.
 * Both are empty when all was seen, and when it cannot be read: it only tells, so it never costs a check its result.
 */
export async function gameMomentNotes(caller: GameMomentsCaller): Promise<{ lines: string[]; json: { moments?: string[] } }> {
  try {
    const lines = gameMomentLines(await readMoments(caller));
    return { lines, json: lines.length ? { moments: lines } : {} };
  } catch { return { lines: [], json: {} }; }
}

export async function runGameMomentsCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_MOMENTS_USAGE); return; }
    const { values } = parseArgs({ args: args.slice(1), options: { project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' } } });
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_MOMENTS_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, '');
    const moments = await readMoments({ base, projectId, headers: { Origin: new URL(base).origin,
      ...(process.env.PIXO_TOOL_TOKEN ? { authorization: `Bearer ${process.env.PIXO_TOOL_TOKEN}` } : {}) } });
    console.log(json ? JSON.stringify(moments, null, 2) : gameMomentsText(moments));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`); else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
