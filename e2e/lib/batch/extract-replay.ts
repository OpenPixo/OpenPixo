// Turns a finished OpenPixo run into a replay bundle for replay-codex.ts.
//
// Every run already records what a replay needs: the daemon keeps each turn's
// user message, normalized agent events and run id in app.sqlite, and the
// checkpoint store keeps the game folder before (refs/openpixo/checkpoints/<id>)
// and after (refs/openpixo/checkpoint-results/<id>) each run. This reads both,
// read-only, and writes:
//
//   <out>/replay.json            turns: user text, events, done key, changed files
//   <out>/turns/<n>/files/...    the files each turn wrote, as they were after it
//
// CLI: e2e/scripts/batch-extract-replay.ts
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

type Row = Record<string, unknown>;
type Database = { prepare(sql: string): { all(...args: unknown[]): Row[]; get(...args: unknown[]): Row | undefined } };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string, options: { readOnly: boolean }) => Database;
};

export type ReplayEvent =
  | { kind: 'text'; text: string }
  | { kind: 'command'; command: string; output: string; exitCode: number };

export type ReplayTurn = {
  runId: string | null;
  /** Which recorded conversation the turn ran in, counted from 0 in the order they started. */
  conversation: number;
  user: string;
  doneKey: string | null;
  sessionMode: string | null;
  recordedMs: number | null;
  assistant: string;
  events: ReplayEvent[];
  files: { written: string[]; deleted: string[] };
};

export type ReplayBundle = {
  source: { dataDir: string; projectId: string; name: string; templateId: string | null; baseDir: string | null; approvedAfterTurn: number | null };
  setup: unknown;
  turns: ReplayTurn[];
};

const OUTPUT_CAP = 4000;
const FILE_CAP_BYTES = 25 * 1024 * 1024;

function events(json: string | null): { events: ReplayEvent[]; doneKey: string | null } {
  const raw = json ? (JSON.parse(json) as Array<Record<string, unknown>>) : [];
  const out: ReplayEvent[] = [];
  const results = new Map<string, Record<string, unknown>>();
  for (const event of raw) if (event.kind === 'tool_result' && typeof event.toolUseId === 'string') results.set(event.toolUseId, event);
  let doneKey: string | null = null;
  for (const event of raw) {
    if (event.kind === 'done_key' && typeof event.key === 'string') doneKey = event.key;
    if (event.kind === 'text' && typeof event.text === 'string') {
      const last = out.at(-1);
      if (last?.kind === 'text') last.text += event.text;
      else out.push({ kind: 'text', text: event.text });
    }
    if (event.kind === 'tool_use') {
      const input = (event.input ?? {}) as Record<string, unknown>;
      const command = typeof input.command === 'string' ? input.command : `# ${String(event.name)} ${JSON.stringify(input).slice(0, 300)}`;
      const result = typeof event.id === 'string' ? results.get(event.id) : undefined;
      const content = typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content ?? '');
      out.push({ kind: 'command', command, output: content.slice(0, OUTPUT_CAP), exitCode: result?.isError === true ? 1 : 0 });
    }
  }
  return { events: out, doneKey };
}

function git(baseDir: string, args: string[]): Buffer {
  return execFileSync('git', ['-C', baseDir, ...args], { maxBuffer: 512 * 1024 * 1024 });
}

const MESSAGE_PREFIX = 'OpenPixo checkpoint ';

/** Run id → checkpoint id, read from each checkpoint commit's subject (`OpenPixo checkpoint {json}`). */
function checkpointsByRun(baseDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const raw = git(baseDir, ['for-each-ref', '--format=%(contents:subject)', 'refs/openpixo/checkpoints/']).toString('utf8');
  for (const line of raw.split('\n')) {
    if (!line.startsWith(MESSAGE_PREFIX)) continue;
    try {
      const checkpoint = JSON.parse(line.slice(MESSAGE_PREFIX.length)) as { id?: unknown; runId?: unknown };
      if (typeof checkpoint.id === 'string' && typeof checkpoint.runId === 'string') map.set(checkpoint.runId, checkpoint.id);
    } catch { /* not a checkpoint this reader knows */ }
  }
  return map;
}

/** Files a run changed, from its pre-run checkpoint commit to its post-run tree. */
function turnFiles(baseDir: string | null, checkpoints: Map<string, string>, runId: string | null, filesDir: string): ReplayTurn['files'] {
  const files: ReplayTurn['files'] = { written: [], deleted: [] };
  const id = runId ? checkpoints.get(runId) : undefined;
  if (!baseDir || !id) return files;
  const before = `refs/openpixo/checkpoints/${id}`;
  const after = `refs/openpixo/checkpoint-results/${id}`;
  try { git(baseDir, ['rev-parse', '--verify', '--quiet', after]); } catch { return files; }
  const diff = git(baseDir, ['diff-tree', '-r', '--no-renames', '--name-status', '-z', `${before}^{tree}`, after]).toString('utf8').split('\0');
  for (let i = 0; i + 1 < diff.length; i += 2) {
    const status = diff[i]!;
    const path = diff[i + 1]!;
    // The checkpoint's own notes on line endings (`AS_WRITTEN` in checkpoints.ts), no file of the game.
    if (path.startsWith('.file-versions/')) continue;
    if (status === 'D') { files.deleted.push(path); continue; }
    const size = Number(git(baseDir, ['cat-file', '-s', `${after}:${path}`]).toString().trim());
    if (size > FILE_CAP_BYTES) throw new Error(`${path} is ${size} bytes, over the replay cap`);
    const target = join(filesDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, git(baseDir, ['cat-file', 'blob', `${after}:${path}`]));
    files.written.push(path);
  }
  return files;
}

export function extractReplay(options: { dataDir: string; out: string; project?: string; turns?: number }): ReplayBundle {
  const db = new DatabaseSync(join(options.dataDir, 'app.sqlite'), { readOnly: true });
  const projects = db.prepare(`select p.id, p.name, p.metadata_json, count(m.id) turns from projects p
    join conversations c on c.project_id = p.id join messages m on m.conversation_id = c.id and m.role = 'assistant'
    group by p.id order by turns desc`).all();
  const project = options.project ? projects.find(p => p.id === options.project || p.name === options.project) : projects[0];
  if (!project) throw new Error(`no project ${options.project ?? ''} in ${options.dataDir}`);
  const meta = JSON.parse(String(project.metadata_json ?? '{}')) as Record<string, any>;
  const baseDir = typeof meta.baseDir === 'string' ? meta.baseDir : null;
  const checkpoints = baseDir ? checkpointsByRun(baseDir) : new Map<string, string>();
  const messages = db.prepare(`select m.role, m.content, m.events_json, m.run_id, m.session_mode, m.started_at, m.ended_at, m.conversation_id
    from messages m join conversations c on c.id = m.conversation_id where c.project_id = ? order by m.created_at, m.position`).all(project.id);

  rmSync(options.out, { recursive: true, force: true });
  const turns: ReplayTurn[] = [];
  const lastUser = new Map<string, string>();
  const conversationOrder: string[] = [];
  const approvedAt = typeof meta.gamePlan?.approvedAt === 'number' ? meta.gamePlan.approvedAt : null;
  let approvedAfterTurn: number | null = null;
  for (const message of messages) {
    if (message.role === 'user') { lastUser.set(String(message.conversation_id), String(message.content)); continue; }
    if (message.role !== 'assistant' || !message.run_id) continue;
    if (options.turns !== undefined && turns.length >= options.turns) break;
    const index = turns.length;
    const parsed = events(typeof message.events_json === 'string' ? message.events_json : null);
    const runId = String(message.run_id);
    const conversationId = String(message.conversation_id);
    if (!conversationOrder.includes(conversationId)) conversationOrder.push(conversationId);
    turns.push({
      runId,
      conversation: conversationOrder.indexOf(conversationId),
      user: lastUser.get(String(message.conversation_id)) ?? '',
      doneKey: parsed.doneKey,
      sessionMode: typeof message.session_mode === 'string' ? message.session_mode : null,
      recordedMs: typeof message.started_at === 'number' && typeof message.ended_at === 'number' ? message.ended_at - message.started_at : null,
      assistant: String(message.content),
      events: parsed.events,
      files: turnFiles(baseDir, checkpoints, runId,join(options.out, 'turns', String(index), 'files')),
    });
    if (approvedAt && typeof message.ended_at === 'number' && message.ended_at <= approvedAt) approvedAfterTurn = index + 1;
  }
  const bundle: ReplayBundle = {
    source: { dataDir: options.dataDir, projectId: String(project.id), name: String(project.name), templateId: meta.templateId ?? null, baseDir, approvedAfterTurn },
    setup: meta.gameSetup ?? null,
    turns,
  };
  mkdirSync(options.out, { recursive: true });
  writeFileSync(join(options.out, 'replay.json'), JSON.stringify(bundle, null, 1));
  return bundle;
}
