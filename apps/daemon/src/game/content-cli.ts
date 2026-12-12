import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import {
  GAME_CONTENT_KINDS, PRODUCT_CLI_NAME, isGameContentDocument,
  type GameContentRequest, type GameContentResponse,
} from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';

export const GAME_CONTENT_USAGE = `${PRODUCT_CLI_NAME} game content list [--project <id>] [--json]
${PRODUCT_CLI_NAME} game content show <kind> [--json]
${PRODUCT_CLI_NAME} game content validate [--prompt-file <path|->] [--json]
${PRODUCT_CLI_NAME} game content generate <kind> [--count <n>] [--seed <n>] [--apply] [--json]
${PRODUCT_CLI_NAME} game content simulate <kind> [--seed <n>] [--trials <n>] [--json]
${PRODUCT_CLI_NAME} game content replace --prompt-file <path|-> [--file-hash <sha256|new>] [--json]
Kinds: ${GAME_CONTENT_KINDS.join(', ')}.
All commands use --project <id> or PIXO_PROJECT_ID. Generate previews unless --apply is set.
Pass list --json output to replace with its original fileHash, or a document and --file-hash.
Generate and simulate also accept --prompt-file. Use - to read JSON from stdin.`;

export async function runGameContentDispatch(args: string[], fallback: (args: string[]) => Promise<void>): Promise<void> {
  if (args[0] === 'content') return runGameContentCli(args.slice(1));
  await fallback(args);
  if (!args.length || args[0] === '--help' || args[0] === '-h') console.log(GAME_CONTENT_USAGE);
}

async function inputDocument(file: string) {
  const source = file === '-' ? await text(process.stdin) : await readFile(file, 'utf8');
  const value: unknown = JSON.parse(source.replace(/^\uFEFF/u, ''));
  if (isGameContentDocument(value)) return { document: value, fileHash: undefined };
  if (value && typeof value === 'object' && 'document' in value && isGameContentDocument(value.document)) {
    const original = 'fileHash' in value ? value.fileHash : undefined;
    if (original !== undefined && original !== null && typeof original !== 'string') throw new Error('Invalid fileHash');
    return { document: value.document, fileHash: original };
  }
  throw new Error('Expected a content document or the output of game content list --json');
}

export async function runGameContentCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(GAME_CONTENT_USAGE); return; }
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
      'file-hash': { type: 'string' }, 'prompt-file': { type: 'string' }, apply: { type: 'boolean' },
      count: { type: 'string' }, seed: { type: 'string' }, trials: { type: 'string' },
    } });
    const [action, table] = positionals;
    const kind = GAME_CONTENT_KINDS.find(id => id === table);
    const read = action === 'list' || action === 'show';
    const needsKind = action === 'show' || action === 'generate' || action === 'simulate';
    if ((!read && action !== 'replace' && action !== 'validate' && action !== 'generate' && action !== 'simulate')
      || (needsKind ? !kind || positionals.length !== 2 : positionals.length !== 1)
      || ((values.apply || values.count !== undefined) && action !== 'generate')
      || (values.trials !== undefined && action !== 'simulate')
      || (values.seed !== undefined && action !== 'simulate' && action !== 'generate')
      || (values['file-hash'] !== undefined && action !== 'replace' && !values.apply)
      || (read && values['prompt-file'] !== undefined)
      || (action === 'replace' && !values['prompt-file'])) throw new Error(GAME_CONTENT_USAGE);
    const project = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!project) throw new Error('Use --project <id> or PIXO_PROJECT_ID');
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const url = `${base}/api/projects/${encodeURIComponent(project)}/game/content`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    async function request(body?: GameContentRequest): Promise<GameContentResponse> {
      const res = await fetch(url, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
      const payload = await res.json() as GameContentResponse & { error?: { code?: string; message?: string } };
      if (!res.ok) throw Object.assign(new Error(payload.error?.message ?? `Content request failed (${res.status})`), { code: payload.error?.code });
      return payload;
    }
    let result: GameContentResponse;
    if (read) result = await request();
    else {
      const input = values['prompt-file'] ? await inputDocument(values['prompt-file']) : await request();
      const fileHash = values['file-hash'] === 'new' ? null : values['file-hash'] ?? input.fileHash;
      if ((action === 'replace' || values.apply) && fileHash === undefined) throw new Error('Supply --file-hash <sha256|new> or include fileHash in the JSON.');
      result = await request({
        action, document: input.document,
        ...(fileHash !== undefined ? { fileHash } : {}),
        ...(kind ? { kind } : {}),
        ...(values.count !== undefined ? { count: Number(values.count) } : {}),
        ...(values.seed !== undefined ? { seed: Number(values.seed) } : {}),
        ...(values.trials !== undefined ? { trials: Number(values.trials) } : {}),
      });
      if (values.apply && !result.issues.length && fileHash !== undefined) {
        result = await request({ action: 'replace', document: result.document, fileHash });
      }
    }
    const selected = result.document.tables.find(t => t.kind === kind);
    if (action === 'show' && !selected) throw new Error(`Missing table ${table}`);
    if (json) process.stdout.write(JSON.stringify(action === 'show' ? selected : result, null, 2) + '\n');
    else {
      if (action === 'show' || action === 'generate') console.log(JSON.stringify(selected, null, 2));
      else if (result.simulation) console.log(JSON.stringify(result.simulation, null, 2));
      else for (const entry of result.document.tables) console.log(`${entry.kind}  ${entry.rows.length} rows`);
      if (result.fileHash) console.log(`File hash ${result.fileHash}`);
      if (result.checkpointId) console.log(`Checkpoint ${result.checkpointId}`);
      for (const issue of result.issues) console.error(issue.message);
    }
    if (!read && result.issues.length) process.exitCode = 1;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (json) process.stdout.write(JSON.stringify({ error: { code: (cause as { code?: string })?.code, message } }) + '\n');
    else process.stderr.write(message + '\n');
    process.exitCode = 1;
  }
}
