// A stand-in for `codex app-server` that replays one recorded game run turn by turn.
//
// The daemon spawns it through a per-instance `codex.cmd` shim (see instance.ts) that
// passes `--bundle <dir> --state <dir>` before the daemon's own arguments. Each
// `turn/start` serves the next recorded turn: its text, its shell commands (as
// finished commandExecution items, with the recorded output) and its file changes,
// which are written into the thread's working directory so the game folder ends
// the turn as the recorded run's did. No model, no network.
//
// Runs under plain `node` (type stripping): node builtins only, no local imports.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';

type ReplayEvent =
  | { kind: 'text'; text: string }
  | { kind: 'command'; command: string; output: string; exitCode: number };

type ReplayTurn = {
  runId: string | null;
  conversation: number;
  user: string;
  doneKey: string | null;
  events: ReplayEvent[];
  files: { written: string[]; deleted: string[] };
};

type ReplayBundle = { turns: ReplayTurn[] };

const argv = process.argv.slice(2);
function takeFlag(name: string): string | null {
  const index = argv.indexOf(name);
  if (index < 0) return null;
  const value = argv[index + 1] ?? null;
  argv.splice(index, 2);
  return value;
}
const bundleDir = takeFlag('--bundle');
const stateDir = takeFlag('--state');

function log(entry: Record<string, unknown>): void {
  if (!stateDir) return;
  mkdirSync(stateDir, { recursive: true });
  appendFileSync(join(stateDir, 'replay-log.jsonl'), JSON.stringify({ at: Date.now(), pid: process.pid, ...entry }) + '\n');
}

function writeJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value) + '\n');
}

if (argv.includes('--version')) {
  process.stdout.write('codex-cli 0.0.0-replay\n');
} else if (argv[0] === 'login' && argv[1] === 'status') {
  process.stdout.write('Logged in using ChatGPT (replay)\n');
} else if (argv[0] === 'app-server') {
  if (!bundleDir || !stateDir) {
    process.stderr.write('replay-codex: --bundle and --state are required\n');
    process.exit(2);
  }
  serve(bundleDir, stateDir);
} else {
  // `exec --json`, `debug models` and anything else: refuse loudly so a test never
  // mistakes an unsupported call for a model answer. The daemon falls back to its
  // static model list when `debug models` fails.
  log({ event: 'unsupported', args: argv });
  process.stderr.write(`replay-codex: unsupported invocation: ${argv.join(' ')}\n`);
  process.exitCode = 2;
}

function nextTurnIndex(state: string): number {
  const file = join(state, 'cursor.json');
  const current = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { next: number }).next : 0;
  writeFileSync(file, JSON.stringify({ next: current + 1 }));
  return current;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function serve(bundle: string, state: string): void {
  const replay = JSON.parse(readFileSync(join(bundle, 'replay.json'), 'utf8')) as ReplayBundle;
  let threadId = `replay-thread-${process.pid}`;
  let cwd = process.cwd();
  let turnSeq = 0;
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    let request: { id?: number | string; method?: string; params?: Record<string, unknown> };
    try { request = JSON.parse(line); } catch { return; }
    const reply = (result: unknown) => writeJson({ id: request.id, result });
    switch (request.method) {
      case 'initialize':
        reply({ userAgent: 'codex-replay/0.0.0' });
        return;
      case 'initialized':
        return;
      case 'thread/start':
      case 'thread/resume': {
        const params = request.params ?? {};
        if (typeof params.threadId === 'string' && params.threadId) threadId = params.threadId;
        if (typeof params.cwd === 'string' && params.cwd) cwd = params.cwd;
        reply({ thread: { id: threadId } });
        return;
      }
      case 'turn/start': {
        const turnId = `replay-turn-${++turnSeq}`;
        reply({ turn: { id: turnId, status: 'inProgress' } });
        const input = ((request.params?.input as Array<{ type?: string; text?: string }> | undefined) ?? [])
          .filter(item => item.type === 'text').map(item => item.text ?? '').join('\n');
        try {
          playTurn(replay, bundle, state, cwd, threadId, turnId, input);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log({ event: 'error', message });
          notify(threadId, turnId, 'turn/completed', { turn: { id: turnId, status: 'failed', error: { message } } });
        }
        return;
      }
      case 'turn/interrupt':
        reply({});
        return;
      default:
        if (request.id !== undefined) {
          log({ event: 'unsupported-method', method: request.method });
          writeJson({ id: request.id, error: { code: -32601, message: `replay-codex does not implement ${String(request.method)}` } });
        }
    }
  });
  // The real server exits when the host closes stdin.
  lines.on('close', () => process.exit(0));
}

function notify(threadId: string, turnId: string, method: string, params: Record<string, unknown>): void {
  writeJson({ method, params: { threadId, turnId, ...params } });
}

function playTurn(replay: ReplayBundle, bundle: string, state: string, cwd: string, threadId: string, turnId: string, input: string): void {
  const index = nextTurnIndex(state);
  const turn = replay.turns[index];
  notify(threadId, turnId, 'turn/started', { turn: { id: turnId, status: 'inProgress' } });
  if (!turn) {
    log({ event: 'exhausted', index });
    notify(threadId, turnId, 'turn/completed', { turn: { id: turnId, status: 'failed', error: { message: `replay has no turn ${index + 1}` } } });
    return;
  }
  // A replay is only meaningful when the host sent the recorded user message.
  const expected = normalize(turn.user).slice(0, 60);
  const matched = expected.length === 0 || normalize(input).includes(expected);
  // Done markers carry a per-turn nonce; swap the recorded one for the one this turn was given.
  const liveKey = /<pixo-done key="([0-9a-f]{8,})"/i.exec(input)?.[1] ?? null;
  const rekey = (text: string) => (turn.doneKey && liveKey ? text.split(turn.doneKey).join(liveKey) : text);
  log({ event: 'turn', index, runId: turn.runId, matched, promptChars: input.length, rekeyed: Boolean(turn.doneKey && liveKey), cwd });

  let item = 0;
  const textItems = turn.events.filter(event => event.kind === 'text').length;
  let textSeen = 0;
  for (const event of turn.events) {
    const id = `replay-${turnId}-${++item}`;
    if (event.kind === 'text') {
      textSeen += 1;
      const text = rekey(event.text);
      const base = { id, type: 'agentMessage', phase: textSeen === textItems ? 'final_answer' : 'commentary' };
      notify(threadId, turnId, 'item/started', { item: { ...base, text: '' } });
      notify(threadId, turnId, 'item/agentMessage/delta', { itemId: id, delta: text });
      notify(threadId, turnId, 'item/completed', { item: { ...base, text } });
    } else {
      const base = { id, type: 'commandExecution', command: event.command, cwd };
      notify(threadId, turnId, 'item/started', { item: { ...base, status: 'inProgress' } });
      notify(threadId, turnId, 'item/completed', {
        item: { ...base, status: event.exitCode === 0 ? 'completed' : 'failed', aggregatedOutput: event.output, exitCode: event.exitCode },
      });
    }
  }

  const changes = applyFiles(join(bundle, 'turns', String(index), 'files'), cwd, turn.files);
  if (changes.length > 0) {
    const id = `replay-${turnId}-${++item}`;
    const fileItem = { id, type: 'fileChange', changes, status: 'completed' };
    notify(threadId, turnId, 'item/started', { item: { ...fileItem, status: 'inProgress' } });
    notify(threadId, turnId, 'item/completed', { item: fileItem });
  }
  notify(threadId, turnId, 'turn/completed', { turn: { id: turnId, status: 'completed', error: null } });
}

function inside(root: string, relative: string): string {
  const target = resolve(root, relative);
  if (!target.startsWith(resolve(root) + sep)) throw new Error(`replay file escapes the game folder: ${relative}`);
  return target;
}

function applyFiles(source: string, cwd: string, files: ReplayTurn['files']): Array<{ path: string; kind: { type: string } }> {
  const changes: Array<{ path: string; kind: { type: string } }> = [];
  for (const path of files.written) {
    const target = inside(cwd, path);
    const existed = existsSync(target);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(inside(source, path), target);
    changes.push({ path: target, kind: { type: existed ? 'update' : 'add' } });
  }
  for (const path of files.deleted) {
    const target = inside(cwd, path);
    if (!existsSync(target)) continue;
    rmSync(target, { force: true });
    changes.push({ path: target, kind: { type: 'delete' } });
  }
  return changes;
}
