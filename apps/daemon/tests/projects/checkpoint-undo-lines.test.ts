import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCodexAppServerNormalizer } from '../../src/agent-protocol/codex-app-server/normalize.js';
import { createClaudeStreamHandler } from '../../src/runtimes/claude-stream.js';
import { checkpointStore, type CheckpointStore } from '../../src/projects/checkpoint-store.js';
import { createRunCheckpointHook, type CheckpointRun } from '../../src/projects/checkpoint-run.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { clearRunFileWrites, noteRunFileWrites, noteRunStep, reportedRunFileWrites } from '../../src/projects/run-file-writes.js';
import { createRunSideEffectLedger, foldEventIntoRunSideEffectLedger, type RunSideEffectLedger } from '../../src/runtimes/run-lifecycle-analytics.js';

/**
 * A developer typed into files that the agent changed too, hundreds of lines away from its change:
 * one edit after the run, one during it. Undoing the run put each file back whole. The texts that the
 * engine had compiled from a changed table stayed behind, as "perhaps your own".
 */

let root: string;
let folder: string;
let store: CheckpointStore | undefined;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-undo-lines-'));
  folder = path.join(root, 'game');
  await mkdir(folder);
  await writeFile(path.join(root, 'gitconfig'), '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', root);
  store = checkpointStore(root, 'project-1');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  clearRunFileWrites();
  await rm(root, { recursive: true, force: true });
});

const file = (relative: string) => path.join(folder, relative);
const read = (relative: string) => readFile(file(relative), 'utf8').catch(() => null);
async function save(files: Record<string, string | Buffer>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(path.dirname(file(relative)), { recursive: true });
    await writeFile(file(relative), text);
  }
}
/** Forty lines, with some of them replaced (by number, from 1). */
const lines = (changed: Record<number, string> = {}, ending = '\n') =>
  Array.from({ length: 40 }, (_, index) => `${changed[index + 1] ?? `line ${index + 1}`}${ending}`).join('');

const checkpoints = () => new ProjectCheckpoints(folder, undefined, store);
async function checkpointOf(runId: string) {
  const found = (await checkpoints().list()).checkpoints.find(item => item.runId === runId);
  if (!found) throw new Error(`no checkpoint for ${runId}`);
  return found;
}
const preview = async (runId: string) => checkpoints().show((await checkpointOf(runId)).id, { scope: 'run' });
const undo = async (runId: string, options: { includeUnknown?: boolean } = {}) => checkpoints().restore((await checkpointOf(runId)).id, { scope: 'run', ...options });
const paths = (changes: readonly { path: string }[] | undefined) => (changes ?? []).map(change => change.path);
const reasons = (kept: readonly { path: string; reason: string }[] | undefined) => Object.fromEntries((kept ?? []).map(item => [item.path, item.reason]));

/** A run whose tool calls arrive as the daemon folds them into the run's ledger. */
async function agentRun(id: string, { begunHere = false } = {}) {
  const run: CheckpointRun & { sideEffectLedger: RunSideEffectLedger } = { id, projectId: 'project-1', conversationId: 'conversation-1', status: 'running', sideEffectLedger: createRunSideEffectLedger() };
  let [end, begin] = [() => {}, () => {}];
  const terminal = new Promise<void>(resolve => { end = resolve; });
  const started = new Promise<void>(resolve => { begin = resolve; });
  const finished = createRunCheckpointHook({
    projectDirectory: () => folder, ...(store ? { store: () => store! } : {}),
    runs: { wait: () => terminal, isTerminal: status => status === 'succeeded' },
    reportedWrites: () => reportedRunFileWrites(run), steps: () => run.sideEffectLedger.steps, begunHere: () => begunHere,
  })(run, { body: { message: id }, requestAnalyticsContext: null }, async () => { begin(); });
  await started;
  let calls = 0;
  /** As `emitAgentEvent` in server.ts. */
  const event = (data: Record<string, unknown>) => {
    if (data.type === 'helper_step') noteRunStep(run.sideEffectLedger.steps, data.step as Record<string, unknown>);
    else foldEventIntoRunSideEffectLedger(run.sideEffectLedger, { event: 'agent', data });
  };
  const tool = (name: string, input: unknown, isError = false) => {
    const toolId = `${id}-${++calls}`;
    event({ type: 'tool_use', id: toolId, name, input });
    event({ type: 'tool_result', toolUseId: toolId, content: '', isError });
  };
  return {
    event, tool,
    /** Claude's Edit: changes the file as it is at that moment. */
    async edit(relative: string, from: string, to: string) {
      const text = (await readFile(file(relative), 'utf8'));
      const crlf = text.includes('\r\n');
      await save({ [relative]: text.replace(crlf ? from.replaceAll('\n', '\r\n') : from, () => crlf ? to.replaceAll('\n', '\r\n') : to) });
      tool('Edit', { file_path: file(relative), old_string: from, new_string: to });
    },
    async write(relative: string, text: string) { await save({ [relative]: text }); tool('Write', { file_path: file(relative), content: text }); },
    async command(command: string, files: Record<string, string | Buffer> = {}) { await save(files); tool('Bash', { command }); },
    async end() { run.status = 'succeeded'; end(); await finished; },
  };
}

describe('lines the user wrote after the run', () => {
  it('stay when the run\'s own lines go, and are named apart from what is lost', async () => {
    await save({ 'src/menu.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'line 3, by the agent\nand one more\n');
    await run.end();
    await save({ 'src/menu.gd': (await read('src/menu.gd'))!.replace('line 38\n', 'line 38, by hand\n') });

    const shown = await preview('menu');
    expect.soft(paths(shown.currentChanges)).toEqual(['src/menu.gd']);
    expect.soft(shown.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(shown.editedFiles).toEqual([]);
    const undone = await undo('menu');
    expect.soft(undone.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(undone.lostFiles).toEqual([]);
    expect.soft(await read('src/menu.gd')).toBe(lines({ 38: 'line 38, by hand' }));

    // Nothing of the run is left, and the undo itself can be taken back to the byte.
    expect.soft(reasons((await preview('menu')).keptFiles)).toEqual({ 'src/menu.gd': 'user' });
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await read('src/menu.gd')).toBe(lines({ 3: 'line 3, by the agent\nand one more', 38: 'line 38, by hand' }));
  }, 60_000);

  it('stay through two edits with a later run between them', async () => {
    await save({ 'src/menu.gd': lines() });
    const first = await agentRun('first');
    await first.edit('src/menu.gd', 'line 3\n', 'first run\n');
    await first.end();
    await save({ 'src/menu.gd': (await read('src/menu.gd'))!.replace('line 20\n', 'mine, 1\n') });
    const second = await agentRun('second');
    await second.edit('src/menu.gd', 'line 30\n', 'second run\n');
    await second.end();
    await save({ 'src/menu.gd': (await read('src/menu.gd'))!.replace('line 38\n', 'mine, 2\n') });

    // Only the later run, then both: a whole undo is not needed in between.
    expect.soft((await preview('second')).mergedFiles).toEqual(['src/menu.gd']);
    const shown = await preview('first');
    expect.soft(shown.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(shown.laterRunCount).toBe(1);
    await undo('first');
    expect(await read('src/menu.gd')).toBe(lines({ 20: 'mine, 1', 38: 'mine, 2' }));
  }, 60_000);

  it('go with the file when they touch the run\'s own, with the warning, and the answer says so', async () => {
    await save({ 'src/menu.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await run.end();
    await save({ 'src/menu.gd': lines({ 3: 'by the agent, and by hand', 38: 'by hand' }) });

    const shown = await preview('menu');
    expect.soft(shown.editedFiles).toEqual(['src/menu.gd']);
    expect.soft(shown.mergedFiles).toEqual([]);
    const undone = await undo('menu');
    expect.soft(undone.lostFiles).toEqual(['src/menu.gd']);
    expect.soft(await read('src/menu.gd')).toBe(lines());
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await read('src/menu.gd')).toBe(lines({ 3: 'by the agent, and by hand', 38: 'by hand' }));
  }, 60_000);

  it('cannot be told apart in a picture or in a file the run added', async () => {
    await save({ 'art/hero.bin': Buffer.from([0, 1, 2, 10, 3]) });
    const run = await agentRun('art');
    await run.command('node tools/draw.mjs art/hero.bin', { 'art/hero.bin': Buffer.from([0, 9, 9, 10, 3]) });
    await run.write('src/new.gd', lines());
    await run.end();
    await save({ 'art/hero.bin': Buffer.from([0, 9, 9, 10, 4]), 'src/new.gd': lines({ 20: 'by hand' }) });

    const shown = await preview('art');
    expect.soft(shown.editedFiles).toEqual(['art/hero.bin', 'src/new.gd']);
    expect.soft(shown.mergedFiles).toEqual([]);
    await undo('art');
    expect.soft(await readFile(file('art/hero.bin'))).toEqual(Buffer.from([0, 1, 2, 10, 3]));
    expect(await read('src/new.gd')).toBeNull();
  }, 60_000);

  it.each([['a store', true], ['the game\'s own repository, which stores LF', false]])('keep their line ends and encoding in %s', async (_where, ofStore) => {
    if (!ofStore) {
      store = undefined;
      await writeFile(path.join(root, 'gitconfig'), '[core]\n\tautocrlf = true\n[user]\n\tname = t\n\temail = t@local.invalid\n');
      execFileSync('git', ['init', '-q'], { cwd: folder });
    }
    const latin = (text: string) => Buffer.from(text, 'latin1');
    await save({ 'win.txt': lines({}, '\r\n'), 'unix.txt': lines(), 'mixed.txt': lines({}, '\r\n').replace('line 9\r\n', 'line 9\n'), 'old.txt': latin(lines({ 9: 'caf\xe9' }, '\r\n')) });
    if (!ofStore) execFileSync('git', ['-c', 'core.safecrlf=false', 'add', '-A'], { cwd: folder });
    const run = await agentRun('ends');
    for (const name of ['win.txt', 'unix.txt', 'mixed.txt']) await run.edit(name, 'line 3\n', 'agent\n');
    await run.command('node fix.mjs old.txt', { 'old.txt': latin(lines({ 3: 'agent', 9: 'caf\xe9' }, '\r\n')) });
    await run.end();
    await save({
      'win.txt': lines({ 3: 'agent', 30: 'mine é' }, '\r\n'), 'unix.txt': lines({ 3: 'agent', 30: 'mine é' }),
      'mixed.txt': lines({ 3: 'agent', 30: 'mine é' }, '\r\n').replace('line 9\r\n', 'line 9\n'), 'old.txt': latin(lines({ 3: 'agent', 9: 'caf\xe9', 30: 'mine \xe8' }, '\r\n')),
    });
    expect.soft((await preview('ends')).mergedFiles).toEqual(['mixed.txt', 'old.txt', 'unix.txt', 'win.txt']);
    await undo('ends');
    expect.soft(await read('win.txt')).toBe(lines({ 30: 'mine é' }, '\r\n'));
    expect.soft(await read('unix.txt')).toBe(lines({ 30: 'mine é' }));
    expect.soft(await read('mixed.txt')).toBe(lines({ 30: 'mine é' }, '\r\n').replace('line 9\r\n', 'line 9\n'));
    expect(await readFile(file('old.txt'))).toEqual(latin(lines({ 9: 'caf\xe9', 30: 'mine \xe8' }, '\r\n')));
  }, 60_000);

  it('stay in a game that OpenPixo began too', async () => {
    await save({ 'src/menu.gd': lines() });
    const run = await agentRun('menu', { begunHere: true });
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await run.end();
    await save({ 'src/menu.gd': lines({ 3: 'by the agent', 38: 'by hand' }) });
    expect.soft((await preview('menu')).mergedFiles).toEqual(['src/menu.gd']);
    await undo('menu');
    expect(await read('src/menu.gd')).toBe(lines({ 38: 'by hand' }));
  }, 60_000);

  it('stay when another run that went at the same time wrote them', async () => {
    await save({ 'src/menu.gd': lines() });
    const first = await agentRun('first');
    const second = await agentRun('second');
    await first.edit('src/menu.gd', 'line 3\n', 'first run\n');
    await first.end();
    await second.edit('src/menu.gd', 'line 30\n', 'second run\n');
    await second.end();
    const shown = await preview('first');
    expect.soft(shown.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(shown.overlapFiles).toEqual([]);
    await undo('first');
    expect(await read('src/menu.gd')).toBe(lines({ 30: 'second run' }));
  }, 60_000);
});

describe('lines the user wrote during the run', () => {
  it('stay when the agent\'s edits account for all the rest', async () => {
    await save({ 'src/menu.gd': lines(), 'src/level.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await save({ 'src/menu.gd': lines({ 3: 'by the agent', 30: 'by hand' }) });
    // The app takes a snapshot of its own in the middle of the run, as it does before it edits a table.
    await checkpoints().snapshot({ summary: 'table' });
    await run.edit('src/menu.gd', 'line 12\n', 'by the agent, again\n');
    await run.edit('src/level.gd', 'line 3\n', 'by the agent\n');
    await run.command('npm test');
    await run.end();

    expect.soft((await checkpointOf('menu')).alsoEdited).toEqual([{ path: 'src/menu.gd', kept: true }]);
    const shown = await preview('menu');
    expect.soft(paths(shown.currentChanges)).toEqual(['src/level.gd', 'src/menu.gd']);
    expect.soft(shown.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(shown.mixedFiles).toEqual([]);
    // And an edit after the run on top of it.
    await save({ 'src/menu.gd': (await read('src/menu.gd'))!.replace('line 38\n', 'by hand, later\n') });
    const undone = await undo('menu');
    expect.soft(undone.mergedFiles).toEqual(['src/menu.gd']);
    expect.soft(await read('src/level.gd')).toBe(lines());
    expect.soft(await read('src/menu.gd')).toBe(lines({ 30: 'by hand', 38: 'by hand, later' }));
    expect(reasons((await preview('menu')).keptFiles)).toEqual({ 'src/menu.gd': 'user' });
  }, 60_000);

  it('go too when a later edit touches the run\'s own lines, and the warning names the file', async () => {
    await save({ 'src/menu.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await save({ 'src/menu.gd': lines({ 3: 'by the agent', 30: 'by hand' }) });
    await run.end();
    await save({ 'src/menu.gd': lines({ 3: 'by both', 30: 'by hand' }) });
    const shown = await preview('menu');
    expect.soft([paths(shown.currentChanges), shown.mergedFiles, shown.editedFiles]).toEqual([['src/menu.gd'], [], ['src/menu.gd']]);
    expect.soft((await undo('menu')).lostFiles).toEqual(['src/menu.gd']);
    expect(await read('src/menu.gd')).toBe(lines());
  }, 60_000);

  it('stay beside a patch as Codex reports it', async () => {
    // Recorded on codex-cli 0.151.0 (w101-codex-file-change-diff-stat.test.ts).
    const diff = '@@ -2,3 +2,4 @@\n beta\n-gamma\n+GAMMA-1\n+GAMMA-2\n delta\n@@ -6,3 +7,2 @@\n zeta\n-eta\n theta\n';
    const before = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', ''].join('\r\n') + lines({}, '\r\n');
    const after = before.replace('gamma\r\n', 'GAMMA-1\r\nGAMMA-2\r\n').replace('\r\neta\r\n', '\r\n');
    await save({ 'note.md': before, 'gone.md': 'x\n' });
    const run = await agentRun('patch');
    const normalizer = createCodexAppServerNormalizer(run.event, Date.now, folder, () => 'thread', run.event);
    const changes = [{ path: file('note.md'), kind: { type: 'update', move_path: null }, diff }, { path: file('gone.md'), kind: { type: 'delete' }, diff: 'x\n' }];
    normalizer.handleNotification('item/started', { threadId: 'thread', item: { type: 'fileChange', id: 'call_1', changes, status: 'inProgress' } });
    await save({ 'note.md': after.replace('line 30\r\n', 'by hand\r\n') });
    await rm(file('gone.md'));
    normalizer.handleNotification('item/completed', { threadId: 'thread', item: { type: 'fileChange', id: 'call_1', changes, status: 'completed' } });
    await run.end();

    // A patch that also deletes a file leaves no row in the chat. Its files are the run's all the same.
    expect.soft(paths((await checkpointOf('patch')).runChanges ?? [])).toEqual(['gone.md', 'note.md']);
    expect.soft((await preview('patch')).mergedFiles).toEqual(['note.md']);
    await undo('patch');
    expect.soft(await read('gone.md')).toBe('x\n');
    expect(await read('note.md')).toBe(before.replace('line 30\r\n', 'by hand\r\n'));
  }, 60_000);

  it('go with a file that the agent wrote whole, with a warning of its own', async () => {
    await save({ 'notes.md': lines() });
    const run = await agentRun('notes');
    // The recorded turn of Codex writes the whole file.
    const normalizer = createCodexAppServerNormalizer(run.event, Date.now, undefined, undefined, run.event);
    for (const line of readFileSync(new URL('../fixtures/codex-app-server/turn-app-server.jsonl', import.meta.url), 'utf8').split('\n')) {
      if (!line.includes('"fileChange"')) continue;
      const { method, params } = JSON.parse(line.replaceAll('/WORK/notes.md', 'notes.md')) as { method: string; params: unknown };
      normalizer.handleNotification(method, params);
    }
    await save({ 'notes.md': 'BANANA\nby hand\n' });
    await run.end();

    expect.soft((await checkpointOf('notes')).alsoEdited).toEqual([{ path: 'notes.md', kept: false }]);
    const shown = await preview('notes');
    expect.soft([shown.mergedFiles, shown.editedFiles, shown.mixedFiles]).toEqual([[], [], ['notes.md']]);
    const undone = await undo('notes');
    expect.soft(undone.lostFiles).toEqual(['notes.md']);
    expect(await read('notes.md')).toBe(lines());
  }, 60_000);

  it('are not claimed where the recorded edits of Claude account for everything', async () => {
    const recorded = readFileSync(new URL('../fixtures/claude-cli-recordings/claude-2.1.259-no-partial-two-turns.jsonl', import.meta.url), 'utf8');
    const written = /"name":"Write","input":\{"file_path":"([^"]+)","content":"((?:[^"\\]|\\.)*)"/u.exec(recorded)!;
    await save({ 'alpha.html': lines() });
    const run = await agentRun('alpha');
    const stream = createClaudeStreamHandler((event: Record<string, unknown>) => run.event(event));
    stream.feed(recorded.replaceAll(written[1]!, 'alpha.html'));
    stream.flush();
    await save({ 'alpha.html': JSON.parse(`"${written[2]}"`) as string });
    await run.end();
    expect.soft(paths((await checkpointOf('alpha')).runChanges ?? [])).toEqual(['alpha.html']);
    expect((await checkpointOf('alpha')).alsoEdited ?? []).toEqual([]);
  }, 60_000);

  it.each([
    ['a command that names the file', 'sed -i s/30/by-script/ src/menu.gd'],
    ['a formatter that names none', 'npx prettier --write .'],
  ])('are not guessed after %s: the file goes back whole, with the warning', async (_what, command) => {
    await save({ 'src/menu.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await run.command(command, { 'src/menu.gd': lines({ 3: 'by the agent', 30: 'whose?' }) });
    await run.end();
    const shown = await preview('menu');
    expect.soft([shown.mergedFiles, shown.mixedFiles]).toEqual([[], ['src/menu.gd']]);
    await undo('menu');
    expect(await read('src/menu.gd')).toBe(lines());
  }, 60_000);

  it('are not suspected behind what OpenPixo wrote itself, nor behind edits that say nothing', async () => {
    await save({ 'src/menu.gd': lines(), 'src/level.gd': lines() });
    const run = await agentRun('menu');
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await save({ 'src/menu.gd': lines({ 3: 'by the agent', 30: 'by a command of OpenPixo' }), 'src/level.gd': lines({ 9: 'changed' }) });
    noteRunFileWrites('menu', [file('src/menu.gd')]);
    // As Antigravity and `codex exec --json` report an edit: the file alone.
    run.tool('Edit', { file_path: file('src/level.gd') });
    await run.end();
    expect.soft((await checkpointOf('menu')).alsoEdited ?? []).toEqual([]);
    await undo('menu');
    expect([await read('src/menu.gd'), await read('src/level.gd')]).toEqual([lines(), lines()]);
  }, 60_000);

  it('never leave a game that OpenPixo began half undone', async () => {
    await save({ 'src/menu.gd': lines(), 'src/level.gd': lines() });
    const run = await agentRun('menu', { begunHere: true });
    await run.edit('src/menu.gd', 'line 3\n', 'by the agent\n');
    await run.edit('src/level.gd', 'line 3\n', 'by the agent\n');
    // Its script puts the name together itself.
    await run.command(`node -e "w('menu')"`, { 'src/menu.gd': lines({ 3: 'by the agent', 30: 'by its script' }) });
    await run.command('sed -i s/30/x/ src/level.gd', { 'src/level.gd': lines({ 3: 'by the agent', 30: 'x' }) });
    await run.end();
    const shown = await preview('menu');
    expect.soft(shown.mergedFiles).toEqual([]);
    // Nobody can say of the first. The second is accounted for.
    expect.soft(shown.mixedFiles).toEqual(['src/menu.gd']);
    await undo('menu');
    expect([await read('src/menu.gd'), await read('src/level.gd')]).toEqual([lines(), lines()]);
  }, 60_000);
});

describe('what the engine makes of a file', () => {
  it('goes back with the table it was compiled from, whenever the engine did it', async () => {
    const before = { 'text/ui.csv': lines(), 'text/ui.en.translation': 'en 1', 'text/ui.zh_CN.translation': 'zh 1' };
    await save(before);
    const run = await agentRun('words');
    await run.edit('text/ui.csv', 'line 3\n', 'by the agent\n');
    await run.command('godot --headless --import', { 'text/ui.en.translation': 'en 2' });
    await run.end();
    expect.soft(paths((await checkpointOf('words')).runChanges ?? [])).toEqual(['text/ui.csv', 'text/ui.en.translation']);
    expect.soft((await checkpointOf('words')).unknownChanges).toEqual([]);
    // The user's table, and the engine again when they open the game.
    await save({ 'text/ui.csv': lines({ 3: 'by the agent', 30: 'by hand' }), 'text/ui.en.translation': 'en 3', 'text/ui.zh_CN.translation': 'zh 3', 'text/other.en.translation': 'mine' });

    const shown = await preview('words');
    expect.soft(paths(shown.currentChanges)).toEqual(['text/ui.csv', 'text/ui.en.translation', 'text/ui.zh_CN.translation']);
    expect.soft(shown.mergedFiles).toEqual(['text/ui.csv']);
    // Made by the engine, so nobody's work is lost with them.
    expect.soft(shown.editedFiles).toEqual([]);
    expect.soft(reasons(shown.keptFiles)).toEqual({ 'text/other.en.translation': 'user' });
    await undo('words');
    expect.soft(await read('text/ui.csv')).toBe(lines({ 30: 'by hand' }));
    expect([await read('text/ui.en.translation'), await read('text/ui.zh_CN.translation')]).toEqual(['en 1', 'zh 1']);
  }, 60_000);

  it('is the AI\'s too when the picture came from the run before', async () => {
    await save({ 'art/old.png': 'old', 'art/old.png.import': 'compress=1' });
    const first = await agentRun('draw');
    await save({ 'art/evening.png': 'picture' });
    noteRunFileWrites('draw', [file('art/evening.png')]);
    await first.end();
    const second = await agentRun('go on');
    // The engine imports the picture now. Meanwhile the user changes how an older one is imported.
    await second.command('godot --headless --quit', { 'art/evening.png.import': 'compress=0' });
    await save({ 'art/old.png.import': 'compress=2' });
    await second.end();
    const checkpoint = await checkpointOf('go on');
    expect.soft(paths(checkpoint.runChanges ?? [])).toEqual(['art/evening.png.import']);
    expect(paths(checkpoint.unknownChanges)).toEqual(['art/old.png.import']);
  }, 60_000);

  it('goes with a picture that goes, also when the engine saw it only after the run', async () => {
    await save({ 'art/old.png': 'old', 'art/old.png.import': 'compress=1' });
    const run = await agentRun('draw');
    await save({ 'art/new.png': 'picture', 'art/old.png': 'redrawn' });
    noteRunFileWrites('draw', [file('art/new.png'), file('art/old.png')]);
    await run.end();
    await save({ 'art/new.png.import': 'compress=0', 'art/old.png.import': 'compress=2' });
    const undone = await undo('draw');
    expect.soft(undone.lostFiles).toEqual([]);
    expect.soft([await read('art/new.png'), await read('art/new.png.import'), await read('art/old.png')]).toEqual([null, null, 'old']);
    // How a picture that stays is imported is the user's choice.
    expect(await read('art/old.png.import')).toBe('compress=2');
  }, 60_000);
});

it('still undoes a run recorded before any of this was noted', async () => {
  await save({ 'src/menu.gd': lines(), 'text/ui.csv': 'a\n', 'text/ui.en.translation': 'en 1' });
  const old = checkpoints();
  const checkpoint = (await old.snapshot({ runId: 'old', conversationId: 'c', summary: 'old' }))!;
  await save({ 'src/menu.gd': lines({ 3: 'by the agent' }), 'text/ui.csv': 'b\n', 'text/ui.en.translation': 'en 2' });
  await old.finish(checkpoint.id, {});
  // As an older version wrote it: no step was noted, and the engine's file was called unknown.
  const ref = `refs/openpixo/checkpoints/${checkpoint.id}`;
  const git = (...args: string[]) => execFileSync('git', [`--git-dir=${store!.dir}`, ...args], { encoding: 'utf8' }).trim();
  const message = git('log', '-1', '--format=%B', ref);
  const json = JSON.parse(message.slice(message.indexOf('{'))) as Record<string, unknown>;
  expect(json.alsoEdited).toBeUndefined();
  Object.assign(json, { unknownChanges: [{ path: 'text/ui.en.translation', status: 'modified' }],
    runChanges: [{ path: 'src/menu.gd', status: 'modified' }, { path: 'text/ui.csv', status: 'modified' }] });
  git('update-ref', ref, git('-c', 'user.name=t', '-c', 'user.email=t@local.invalid', 'commit-tree', `${ref}^{tree}`, '-m', `${message.slice(0, message.indexOf('{'))}${JSON.stringify(json)}`));
  await save({ 'src/menu.gd': lines({ 3: 'by the agent', 30: 'by hand' }) });

  const shown = await preview('old');
  expect.soft(shown.mergedFiles).toEqual(['src/menu.gd']);
  expect.soft(shown.mixedFiles).toEqual([]);
  await undo('old');
  expect([await read('src/menu.gd'), await read('text/ui.csv'), await read('text/ui.en.translation')]).toEqual([lines({ 30: 'by hand' }), 'a\n', 'en 1']);
}, 60_000);
