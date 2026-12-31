import { mkdtemp, mkdir, readdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CheckpointFileChange, ProjectCheckpoint } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointStore, type CheckpointStore } from '../../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { createRunCheckpointHook, type CheckpointRun } from '../../src/projects/checkpoint-run.js';
import { reportedRunFileWrites } from '../../src/projects/run-file-writes.js';
import { createRunSideEffectLedger, foldEventIntoRunSideEffectLedger, type RunSideEffectLedger } from '../../src/runtimes/run-lifecycle-analytics.js';
import { closeDatabase, insertConversation, insertProject, openDatabase, upsertMessage } from '../../src/db.js';
import { rewindConversation } from '../../src/routes/project/conversation-rewind.js';

/**
 * H16 (2026-12-22): three conversations of one game ran agents at once. Each run's checkpoint
 * listed every file all three wrote, undoing one run reverted the others, and the run that ended
 * last touched every file. Two runs here stand in for them: each writes its own module, both hook
 * into one shared file, one file appears during the overlap that no run reported writing (a script
 * or `pixo sound add`), and the second run writes one more file alone after the first has ended.
 */

let root: string;
let folder: string;
let store: CheckpointStore;
const SHARED_BEFORE = 'export const hooks: string[] = [];\n';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-overlap-'));
  folder = path.join(root, 'game');
  await mkdir(path.join(folder, 'src'), { recursive: true });
  const config = path.join(root, 'gitconfig');
  await writeFile(config, '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', root);
  await writeFile(path.join(folder, 'src', 'shared.ts'), SHARED_BEFORE);
  store = checkpointStore(root, 'project-1');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

/** The registry half the hook needs, with one terminal signal per run. */
function harness() {
  const terminals = new Map<string, ReturnType<typeof deferred<void>>>();
  const reported = new Map<string, Set<string>>();
  const changesSeen = new Map<string, CheckpointFileChange[]>();
  const hook = createRunCheckpointHook({
    projectDirectory: () => folder,
    store: () => store,
    runs: {
      wait: run => (terminals.get(run.id) ?? (terminals.set(run.id, deferred()), terminals.get(run.id)!)).promise,
      isTerminal: status => ['succeeded', 'failed', 'canceled'].includes(status),
    },
    reportedWrites: run => reported.get(run.id) ?? [],
    onRunChanges: ({ runId, changes }) => { changesSeen.set(runId, changes); },
  });
  return {
    changesSeen,
    /** Starts a run and resolves once its snapshot is taken and its agent is "running". */
    async start(id: string, prompt: string) {
      const run: CheckpointRun = { id, projectId: 'project-1', conversationId: `conversation-${id}`, status: 'running' };
      terminals.set(id, deferred());
      reported.set(id, new Set());
      const started = deferred();
      const finished = hook(run, { body: { message: prompt }, requestAnalyticsContext: null }, async () => { started.resolve(); return 'spawned'; });
      await started.promise;
      return {
        /** A write the agent's own tool call reports (Codex `fileChange`, Claude Write/Edit). */
        async write(relative: string, text: string, mode: 'write' | 'append' = 'write') {
          const target = path.join(folder, relative);
          await (mode === 'append' ? appendFile(target, text) : writeFile(target, text));
          reported.get(id)!.add(target);
        },
        async end() {
          run.status = 'succeeded';
          terminals.get(id)!.resolve();
          await finished;
        },
      };
    },
  };
}

async function checkpointFor(runId: string): Promise<ProjectCheckpoint> {
  const listed = await new ProjectCheckpoints(folder, undefined, store).list();
  const checkpoint = listed.checkpoints.find(item => item.runId === runId);
  if (!checkpoint) throw new Error(`no checkpoint for ${runId}`);
  return checkpoint;
}

const paths = (changes: readonly { path: string }[] | null | undefined) => (changes ?? []).map(change => change.path);

describe('runs that overlap in one project', () => {
  it('give each run only its own changes, flag what they share, and undo one run without the other', async () => {
    const runs = harness();
    const attack = await runs.start('run-attack', 'Add attack effects');
    const sound = await runs.start('run-sound', 'Add sound');

    await attack.write('src/attackFx.ts', 'export const attackFx = 1;\n');
    await attack.write('src/shared.ts', 'hooks.push("attack");\n', 'append');
    await sound.write('src/sound.ts', 'export const sound = 1;\n');
    await sound.write('src/shared.ts', 'hooks.push("sound");\n', 'append');
    // Written while both ran, and neither run's tool calls name it.
    await writeFile(path.join(folder, 'src', 'generated.json'), '{"shapes":3}\n');
    await attack.end();
    // The sound run is alone now: whatever changes is its own, reported or not.
    await writeFile(path.join(folder, 'src', 'sound-bank.json'), '{"clips":2}\n');
    await sound.end();

    const attackCheckpoint = await checkpointFor('run-attack');
    const soundCheckpoint = await checkpointFor('run-sound');

    // Soft, so a red run shows every way today's attribution goes wrong, not only the first.
    expect.soft(attackCheckpoint.runChanges).toEqual([
      { path: 'src/attackFx.ts', status: 'added' },
      { path: 'src/shared.ts', status: 'modified' },
    ]);
    expect.soft(soundCheckpoint.runChanges).toEqual([
      { path: 'src/shared.ts', status: 'modified' },
      { path: 'src/sound-bank.json', status: 'added' },
      { path: 'src/sound.ts', status: 'added' },
    ]);
    expect.soft(attackCheckpoint.overlap).toMatchObject({
      runs: [{ runId: 'run-sound', conversationId: 'conversation-run-sound', summary: 'Add sound' }],
      shared: [{ path: 'src/shared.ts', runIds: ['run-sound'] }],
      unattributed: [{ path: 'src/generated.json', status: 'added', runIds: ['run-sound'] }],
    });
    expect.soft(soundCheckpoint.overlap).toMatchObject({
      runs: [{ runId: 'run-attack', summary: 'Add attack effects' }],
      shared: [{ path: 'src/shared.ts', runIds: ['run-attack'] }],
      unattributed: [{ path: 'src/generated.json', runIds: ['run-attack'] }],
    });

    // What a finished run hands on (the game preview's refresh touches exactly these files).
    expect.soft(paths(runs.changesSeen.get('run-attack'))).toEqual(['src/attackFx.ts', 'src/shared.ts']);
    expect.soft(paths(runs.changesSeen.get('run-sound'))).toEqual(['src/shared.ts', 'src/sound-bank.json', 'src/sound.ts']);

    // The diff a run's change list opens holds only its own files.
    const diff = await new ProjectCheckpoints(folder, undefined, store).diff(attackCheckpoint.id);
    expect.soft(paths(diff.files)).toEqual(['src/attackFx.ts', 'src/shared.ts']);
    await expect.soft(new ProjectCheckpoints(folder, undefined, store).diff(attackCheckpoint.id, 'src/sound.ts'))
      .rejects.toMatchObject({ code: 'CHECKPOINT_FILE_NOT_CHANGED' });

    // Undo the attack run: its files go back, the sound run's own files stay, and the confirm step
    // names the shared file and the file nobody claimed, with the run they may belong to.
    const preview = await new ProjectCheckpoints(folder, undefined, store).show(attackCheckpoint.id, { scope: 'run' });
    expect.soft(preview.scope).toBe('run');
    expect.soft(paths(preview.currentChanges)).toEqual(['src/attackFx.ts', 'src/generated.json', 'src/shared.ts']);
    expect.soft(paths(preview.keptFiles)).toEqual(['src/sound-bank.json', 'src/sound.ts']);
    expect.soft(preview.overlapFiles).toEqual([
      { path: 'src/generated.json', runIds: ['run-sound'], kind: 'unattributed' },
      { path: 'src/shared.ts', runIds: ['run-sound'], kind: 'shared' },
    ]);

    const restored = await new ProjectCheckpoints(folder, undefined, store).restore(attackCheckpoint.id, { scope: 'run' });
    expect.soft(paths(restored.restoredFiles)).toEqual(['src/attackFx.ts', 'src/generated.json', 'src/shared.ts']);
    await expect(readFile(path.join(folder, 'src', 'attackFx.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(path.join(folder, 'src', 'generated.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect.soft(readFile(path.join(folder, 'src', 'sound.ts'), 'utf8')).resolves.toBe('export const sound = 1;\n');
    await expect.soft(readFile(path.join(folder, 'src', 'sound-bank.json'), 'utf8')).resolves.toBe('{"clips":2}\n');
    // As the confirm step said: the shared file is back to before the attack run.
    expect(await readFile(path.join(folder, 'src', 'shared.ts'), 'utf8')).toBe(SHARED_BEFORE);
  }, 30_000);

  it('keeps the other conversation\'s files when a sent message is edited', async () => {
    const runs = harness();
    const attack = await runs.start('run-attack', 'Add attack effects');
    const sound = await runs.start('run-sound', 'Add sound');
    await attack.write('src/attackFx.ts', 'export const attackFx = 1;\n');
    await sound.write('src/sound.ts', 'export const sound = 1;\n');
    await attack.end();
    await sound.end();

    const db = openDatabase(root, { dataDir: root });
    try {
      const now = Date.now();
      insertProject(db, { id: 'project-1', name: 'P', createdAt: now, updatedAt: now });
      insertConversation(db, { id: 'conversation-run-attack', projectId: 'project-1', title: 'C', createdAt: now, updatedAt: now });
      upsertMessage(db, 'conversation-run-attack', { id: 'asked', role: 'user', content: 'Add attack effects' });
      upsertMessage(db, 'conversation-run-attack', { id: 'answered', role: 'assistant', content: 'Done', runId: 'run-attack', runStatus: 'succeeded' });

      const { files } = await rewindConversation({ db, checkpoints: new ProjectCheckpoints(folder, undefined, store) },
        'conversation-run-attack', { fromMessageId: 'asked', restoreFiles: true });
      expect.soft(files.restored && paths(files.restoredFiles)).toEqual(['src/attackFx.ts']);
      await expect.soft(readFile(path.join(folder, 'src', 'attackFx.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(path.join(folder, 'src', 'sound.ts'), 'utf8')).resolves.toBe('export const sound = 1;\n');
    } finally { closeDatabase(); }
  }, 20_000);

  it('gives a run without a record of its steps every file that changed while it ran alone', async () => {
    const runs = harness();
    const alone = await runs.start('run-alone', 'Tune jumping');
    await alone.write('src/jump.ts', 'export const jump = 2;\n');
    // Unreported writes of a run that ran alone are its own, as before.
    await writeFile(path.join(folder, 'src', 'jump-table.json'), '[1,2]\n');
    await alone.end();
    await writeFile(path.join(folder, 'later.txt'), 'edited after the run\n');

    const checkpoint = await checkpointFor('run-alone');
    expect(checkpoint.runChanges).toEqual([
      { path: 'src/jump-table.json', status: 'added' },
      { path: 'src/jump.ts', status: 'added' },
    ]);
    expect(checkpoint.overlap).toBeUndefined();
    const preview = await new ProjectCheckpoints(folder, undefined, store).show(checkpoint.id, { scope: 'run' });
    expect(paths(preview.currentChanges)).toEqual(['src/jump-table.json', 'src/jump.ts']);
    expect(preview.overlapFiles ?? []).toEqual([]);
    // Written after the run had ended, so by the user.
    expect(preview.keptFiles).toEqual([{ path: 'later.txt', status: 'added', reason: 'user' }]);
  }, 20_000);
});

/**
 * A developer kept working in their own editor while the agent ran: three edits, 39 stray files
 * deleted. All of it stood in the agent's list, and undoing the run took it away.
 */
describe('a user who works in the game beside the agent', () => {
  const file = (relative: string) => path.join(folder, relative);
  const read = (relative: string) => readFile(file(relative), 'utf8').catch(() => null);
  async function save(files: Record<string, string>): Promise<void> {
    for (const [relative, text] of Object.entries(files)) {
      await mkdir(path.dirname(file(relative)), { recursive: true });
      await writeFile(file(relative), text);
    }
  }
  const checkpoints = () => new ProjectCheckpoints(folder, undefined, store);
  const undo = async (id: string, options: { includeUnknown?: boolean } = {}) => checkpoints().restore((await checkpointFor(id)).id, { scope: 'run', ...options });
  const preview = async (id: string) => checkpoints().show((await checkpointFor(id)).id, { scope: 'run' });
  const reasons = (kept: readonly { path: string; reason?: string }[] | undefined) => Object.fromEntries((kept ?? []).map(item => [item.path, item.reason]));

  /** A run whose tool calls arrive as events, as the daemon folds them into the run's ledger. */
  async function agentRun(id: string, begunHere = false) {
    const run: CheckpointRun & { sideEffectLedger: RunSideEffectLedger } = { id, projectId: 'project-1', conversationId: 'conversation-1', status: 'running', sideEffectLedger: createRunSideEffectLedger() };
    const [terminal, started] = [deferred(), deferred()];
    const finished = createRunCheckpointHook({
      projectDirectory: () => folder, store: () => store,
      runs: { wait: () => terminal.promise, isTerminal: status => status === 'succeeded' },
      reportedWrites: () => reportedRunFileWrites(run),
      steps: () => run.sideEffectLedger.steps,
      begunHere: () => begunHere,
    })(run, { body: { message: id }, requestAnalyticsContext: null }, async () => { started.resolve(); });
    await started.promise;
    let calls = 0;
    const tool = (name: string, input: unknown, isError = false) => {
      const toolId = `${id}-${++calls}`;
      foldEventIntoRunSideEffectLedger(run.sideEffectLedger, { event: 'agent', data: { type: 'tool_use', id: toolId, name, input } });
      foldEventIntoRunSideEffectLedger(run.sideEffectLedger, { event: 'agent', data: { type: 'tool_result', toolUseId: toolId, content: '', isError } });
    };
    return {
      tool,
      async write(relative: string, text: string) { await save({ [relative]: text }); tool('Write', { file_path: file(relative), content: text }); },
      async command(command: string, files: Record<string, string> = {}) { await save(files); tool('Bash', { command }); },
      async end() { run.status = 'succeeded'; terminal.resolve(); await finished; },
    };
  }

  it('keeps what no step names, deletions included, and puts it back only when asked', async () => {
    const strays = Object.fromEntries(Array.from({ length: 39 }, (_, index) => [`stray/shot-${index}.txt`, `${index}\n`]));
    await save({ 'src/menu.ts': 'menu 1\n', 'src/level.ts': 'level 1\n', ...strays });
    const run = await agentRun('build-player');
    await run.write('src/player.ts', 'player\n');
    await run.command('magick logo.svg art/icon.png', { 'art/icon.png': 'icon' });
    // The script says nowhere what its pictures are called.
    await run.command('node tools/tiles.mjs --count 1', { 'art/tiles/tile-07.png': 'tile' });
    // The agent only looks at the file the user edits. Its own change of it fails.
    await run.command('Get-Content src/menu.ts; git diff --stat src/menu.ts; rg -n "menu" src/menu.ts');
    run.tool('Read', { file_path: file('src/menu.ts') });
    run.tool('Edit', { file_path: file('src/menu.ts'), old_string: 'menu 1', new_string: 'x' }, true);
    // The user, in their own editor and in the file manager.
    await save({ 'src/menu.ts': 'menu 2, by hand\n', 'src/hand-made.ts': 'new\n' });
    await rm(file('stray'), { recursive: true });
    await run.end();

    const checkpoint = await checkpointFor('build-player');
    expect.soft(paths(checkpoint.runChanges)).toEqual(['art/icon.png', 'src/player.ts']);
    const unknown = ['art/tiles/tile-07.png', 'src/hand-made.ts', 'src/menu.ts', ...Object.keys(strays)].sort();
    expect.soft(paths(checkpoint.unknownChanges).sort()).toEqual(unknown);

    const shown = await preview('build-player');
    expect.soft(paths(shown.currentChanges)).toEqual(['art/icon.png', 'src/player.ts']);
    expect.soft(paths(shown.keptFiles).sort()).toEqual(unknown);
    expect.soft(new Set((shown.keptFiles ?? []).map(item => item.reason))).toEqual(new Set(['unknown']));

    const undone = await undo('build-player');
    expect.soft(paths(undone.restoredFiles)).toEqual(['art/icon.png', 'src/player.ts']);
    expect.soft(paths(undone.keptFiles).sort()).toEqual(unknown);
    expect.soft([await read('src/player.ts'), await read('art/icon.png')]).toEqual([null, null]);
    expect.soft([await read('src/menu.ts'), await read('src/hand-made.ts'), await read('art/tiles/tile-07.png')]).toEqual(['menu 2, by hand\n', 'new\n', 'tile']);
    expect.soft(await readdir(file('stray')).catch(() => [])).toEqual([]);

    await undo('build-player', { includeUnknown: true });
    expect.soft([await read('src/menu.ts'), await read('src/hand-made.ts'), await read('art/tiles/tile-07.png')]).toEqual(['menu 1\n', null, null]);
    expect(await readdir(file('stray')).catch(() => [])).toHaveLength(39);
  }, 60_000);

  it('puts back what no step names in a game that OpenPixo began, and leaves it alone when asked to', async () => {
    await save({ 'src/art.ts': 'art 1\n', 'src/hud.ts': 'hud 1\n', 'src/pick.ts': 'pick 1\n' });
    const run = await agentRun('look', true);
    await run.write('src/art.ts', 'art 2\n');
    // The agent's script puts the names together itself: no text says "src/hud.ts".
    await run.command(`node -e "const w=(f,s)=>fs.writeFileSync('src/'+f+'.ts',s); w('hud',x); w('pick',y)"`, { 'src/hud.ts': 'hud 2\n', 'src/pick.ts': 'pick 2\n' });
    await run.end();
    await save({ 'notes.txt': 'mine, afterwards\n' });

    const checkpoint = await checkpointFor('look');
    expect.soft(paths(checkpoint.runChanges)).toEqual(['src/art.ts', 'src/hud.ts', 'src/pick.ts']);
    expect.soft(paths(checkpoint.unknownChanges)).toEqual(['src/hud.ts', 'src/pick.ts']);
    const shown = await preview('look');
    expect.soft(paths(shown.currentChanges)).toEqual(['src/art.ts', 'src/hud.ts', 'src/pick.ts']);
    expect.soft(shown.unknownFiles).toEqual(['src/hud.ts', 'src/pick.ts']);
    expect.soft(reasons(shown.keptFiles)).toEqual({ 'notes.txt': 'user' });

    const partly = await undo('look', { includeUnknown: false });
    expect.soft(paths(partly.restoredFiles)).toEqual(['src/art.ts']);
    expect.soft(reasons(partly.keptFiles)).toEqual({ 'notes.txt': 'user', 'src/hud.ts': 'unknown', 'src/pick.ts': 'unknown' });
    await undo('look');
    expect([await read('src/art.ts'), await read('src/hud.ts'), await read('src/pick.ts'), await read('notes.txt')]).toEqual(['art 1\n', 'hud 1\n', 'pick 1\n', 'mine, afterwards\n']);
  }, 60_000);

  it('puts back what nobody claims of two runs that overlapped in a game that OpenPixo began, and says so', async () => {
    const first = await agentRun('first', true);
    const second = await agentRun('second', true);
    await first.write('src/first.ts', 'first\n');
    await second.write('src/second.ts', 'second\n');
    await save({ 'art/drawn.png': 'nobody says who\n' });
    await first.end();
    await second.end();

    const shown = await preview('first');
    expect.soft(paths(shown.currentChanges)).toEqual(['art/drawn.png', 'src/first.ts']);
    expect.soft(shown.overlapFiles).toEqual([{ path: 'art/drawn.png', runIds: ['second'], kind: 'unattributed' }]);
    expect(reasons(shown.keptFiles)).toEqual({ 'src/second.ts': 'other_run' });
  }, 60_000);

  it('keeps what changed while no run was going, deletions included', async () => {
    await save({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'd.txt': 'd\n' });
    const first = await agentRun('first');
    await first.write('src/first.ts', 'first\n');
    await first.end();
    await save({ 'a.txt': 'a, between\n' });
    await rm(file('b.txt'));
    const second = await agentRun('second');
    await second.write('src/second.ts', 'second\n');
    await second.end();
    await save({ 'c.txt': 'c, after\n' });
    await rm(file('d.txt'));

    const shown = await preview('first');
    // Undoing the first answer still takes back the later one's changes.
    expect.soft(paths(shown.currentChanges)).toEqual(['src/first.ts', 'src/second.ts']);
    expect.soft(reasons(shown.keptFiles)).toEqual({ 'a.txt': 'user', 'b.txt': 'user', 'c.txt': 'user', 'd.txt': 'user' });
    await undo('first');
    expect.soft([await read('src/first.ts'), await read('src/second.ts')]).toEqual([null, null]);
    expect([await read('a.txt'), await read('b.txt'), await read('c.txt'), await read('d.txt')]).toEqual(['a, between\n', null, 'c, after\n', null]);
  }, 60_000);

  it('names the files of the run that the user changed afterwards, and puts them back', async () => {
    await save({ 'src/menu.ts': 'menu 1\n' });
    const run = await agentRun('menu');
    await run.write('src/menu.ts', 'menu 2\n');
    await run.end();
    await save({ 'src/menu.ts': 'menu 2, and by hand\n' });

    const shown = await preview('menu');
    expect.soft(paths(shown.currentChanges)).toEqual(['src/menu.ts']);
    expect.soft(shown.editedFiles).toEqual(['src/menu.ts']);
    await undo('menu');
    expect.soft(await read('src/menu.ts')).toBe('menu 1\n');

    // The run is undone, so what the user writes from here on is theirs alone.
    await save({ 'src/menu.ts': 'menu 3, by hand\n' });
    expect.soft(reasons((await preview('menu')).keptFiles)).toEqual({ 'src/menu.ts': 'user' });
    await undo('menu');
    expect(await read('src/menu.ts')).toBe('menu 3, by hand\n');
  }, 60_000);

  it('takes a later run\'s change out of a file and leaves the user\'s edit before it', async () => {
    await save({ 'src/menu.ts': 'menu 1\n' });
    const first = await agentRun('first');
    await first.write('src/first.ts', 'first\n');
    await first.end();
    await save({ 'src/menu.ts': 'menu 2, by hand\n' });
    const second = await agentRun('second');
    await second.write('src/menu.ts', 'menu 2, by hand\nby the agent\n');
    await second.end();

    await undo('first');
    expect.soft(await read('src/first.ts')).toBeNull();
    expect(await read('src/menu.ts')).toBe('menu 2, by hand\n');
  }, 60_000);
});
