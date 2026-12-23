import { mkdtemp, mkdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CheckpointFileChange, ProjectCheckpoint } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointStore, type CheckpointStore } from '../../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { createRunCheckpointHook, type CheckpointRun } from '../../src/projects/checkpoint-run.js';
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

  it('keeps today\'s behaviour for a run that ran alone', async () => {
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
    // Undoing it still returns the whole project to before the run, later edits included.
    const preview = await new ProjectCheckpoints(folder, undefined, store).show(checkpoint.id, { scope: 'run' });
    expect(paths(preview.currentChanges)).toEqual(['later.txt', 'src/jump-table.json', 'src/jump.ts']);
    expect(preview.overlapFiles ?? []).toEqual([]);
    expect(preview.keptFiles ?? []).toEqual([]);
  }, 20_000);
});
