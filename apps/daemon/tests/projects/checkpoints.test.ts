import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markCheckpointRunActive, ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { discoverGameTuning, setGameTuningValue } from '../../src/game/tuning.js';

const folders: string[] = [];
const input = { runId: 'run-1', conversationId: 'conversation-1', summary: 'Make the player jump higher' };

function git(folder: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true }).trim();
}

async function fixture(initialized = true): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'openpixo-t2-checkpoints-'));
  folders.push(folder);
  await writeFile(path.join(folder, '.gitignore'), 'ignored/\nignored.txt\n');
  await writeFile(path.join(folder, 'game.txt'), 'original\n');
  await writeFile(path.join(folder, 'deleted.txt'), 'keep me\n');
  if (initialized) {
    git(folder, 'init', '--quiet');
    git(folder, 'config', 'user.name', 'Fixture');
    git(folder, 'config', 'user.email', 'fixture@local.invalid');
    git(folder, 'config', 'core.autocrlf', 'false');
    git(folder, 'add', '-A');
    git(folder, 'commit', '--quiet', '-m', 'Initial fixture');
  }
  return folder;
}

beforeEach(async () => {
  const configDir = await mkdtemp(path.join(tmpdir(), 'openpixo-t2-git-config-'));
  folders.push(configDir);
  const config = path.join(configDir, 'gitconfig');
  await writeFile(config, '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('XDG_CONFIG_HOME', configDir);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true })));
});

describe('project checkpoints in real git repositories', () => {
  it('captures unstaged and untracked files, honors ignores, and preserves HEAD, branch, index and stash', async () => {
    const folder = await fixture();
    await writeFile(path.join(folder, 'game.txt'), 'stashed\n');
    git(folder, 'stash', 'push', '--quiet');
    await writeFile(path.join(folder, 'game.txt'), 'staged\n');
    git(folder, 'add', 'game.txt');
    await writeFile(path.join(folder, 'game.txt'), 'working tree\n');
    await writeFile(path.join(folder, 'new file.txt'), 'untracked\n');
    await writeFile(path.join(folder, 'ignored.txt'), 'private\n');
    const head = git(folder, 'rev-parse', 'HEAD');
    const branch = git(folder, 'symbolic-ref', 'HEAD');
    const stash = git(folder, 'rev-parse', 'refs/stash');
    const indexPath = path.join(folder, '.git', 'index');
    const index = await readFile(indexPath);

    const checkpoint = await new ProjectCheckpoints(folder).snapshot(input);
    expect(checkpoint).toMatchObject({ ...input, changedFileCount: 2, runChanges: null });
    const ref = `refs/openpixo/checkpoints/${checkpoint!.id}`;
    expect(git(folder, 'show', `${ref}:game.txt`)).toBe('working tree');
    expect(git(folder, 'show', `${ref}:new file.txt`)).toBe('untracked');
    expect(git(folder, 'ls-tree', '-r', '--name-only', ref)).not.toContain('ignored.txt');
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(folder, 'symbolic-ref', 'HEAD')).toBe(branch);
    expect(git(folder, 'rev-parse', 'refs/stash')).toBe(stash);
    expect(await readFile(indexPath)).toEqual(index);
    expect((await readdir(path.join(folder, '.git'))).filter(name => name.startsWith('openpixo-index-'))).toEqual([]);
  });

  it('restores modified/deleted files, removes created files, preserves ignored files and can undo the restore', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    await writeFile(path.join(folder, 'game.txt'), 'agent edit\n');
    await rm(path.join(folder, 'deleted.txt'));
    await writeFile(path.join(folder, 'created.txt'), 'agent addition\n');
    await writeFile(path.join(folder, 'ignored.txt'), 'keep private\n');
    const index = await readFile(path.join(folder, '.git', 'index'));
    const head = git(folder, 'rev-parse', 'HEAD');

    const finished = await checkpoints.finish(checkpoint.id);
    expect(finished.runChanges).toEqual([
      { path: 'created.txt', status: 'added' },
      { path: 'deleted.txt', status: 'deleted' },
      { path: 'game.txt', status: 'modified' },
    ]);
    const restored = await checkpoints.restore(checkpoint.id);
    expect(await readFile(path.join(folder, 'game.txt'), 'utf8')).toBe('original\n');
    expect(await readFile(path.join(folder, 'deleted.txt'), 'utf8')).toBe('keep me\n');
    await expect(readFile(path.join(folder, 'created.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(path.join(folder, 'ignored.txt'), 'utf8')).toBe('keep private\n');
    expect(await readFile(path.join(folder, '.git', 'index'))).toEqual(index);
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);

    await checkpoints.restore(restored.backupCheckpoint.id);
    expect(await readFile(path.join(folder, 'game.txt'), 'utf8')).toBe('agent edit\n');
    await expect(readFile(path.join(folder, 'deleted.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(path.join(folder, 'created.txt'), 'utf8')).toBe('agent addition\n');
    expect((await new ProjectCheckpoints(folder).list()).status).toBe('available');
  });

  it('persists run changes at completion instead of attributing later edits to an earlier run', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const first = (await checkpoints.snapshot(input))!;
    await writeFile(path.join(folder, 'game.txt'), 'first run\n');
    await checkpoints.finish(first.id);
    const second = (await checkpoints.snapshot({ ...input, runId: 'run-2' }))!;
    expect(second.changedFileCount).toBe(1);
    expect(git(folder, 'show', `refs/openpixo/checkpoints/${second.id}:game.txt`)).toBe('first run');
    expect(git(folder, 'show', `refs/openpixo/checkpoints/${first.id}:game.txt`)).toBe('original');
    await writeFile(path.join(folder, 'later.txt'), 'later edit\n');
    const shown = await new ProjectCheckpoints(folder).show(first.id);
    expect(shown.checkpoint.runChanges).toEqual([{ path: 'game.txt', status: 'modified' }]);
    expect(shown.currentChanges.map(change => change.path)).toEqual(['game.txt', 'later.txt']);
  });

  it('leaves OpenPixo atomic-write temporaries out of snapshots, so a write in flight cannot fail one', async () => {
    // `publishFiles` writes `<file>.pixo-<uuid>.tmp<ext>` and renames it. When the rename lands while
    // `git add -A` is scanning, Git fails the whole snapshot ("unable to index file"). Seen on
    // 2026-11-14 while an agent ran `pixo asset frames check` during a run.
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    const temporary = 'derived/report.json.pixo-6c1706c4-69ee-49d4-9d04-58d764ef72db.tmp.json';
    await mkdir(path.join(folder, 'derived'));
    await writeFile(path.join(folder, temporary), '{"partial":');
    await writeFile(path.join(folder, 'derived', 'report.json'), '{}\n');
    const shown = await checkpoints.show(checkpoint.id);
    expect(shown.currentChanges.map(change => change.path)).toEqual(['derived/report.json']);
    const finished = await checkpoints.finish(checkpoint.id);
    expect(finished.runChanges).toEqual([{ path: 'derived/report.json', status: 'added' }]);
    expect(git(folder, 'ls-tree', '-r', '--name-only', `refs/openpixo/checkpoint-results/${checkpoint.id}`)).not.toContain(temporary);
  });

  it('retries a snapshot when a file changes while Git reads it', async () => {
    // Seen 2026-11-14 while Codex edited src/main.ts mid-run: "short read while indexing src/main.ts",
    // "failed to insert into database", "adding files failed". The next read sees a whole file.
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    await writeFile(path.join(folder, 'game.txt'), 'agent edit\n');
    const proto = ProjectCheckpoints.prototype as unknown as { git: (...args: unknown[]) => Promise<string> };
    const original = proto.git;
    let failures = 0;
    const spy = vi.spyOn(proto, 'git').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      if (failures === 0 && (args[0] as string[])[0] === 'add') {
        failures++;
        throw Object.assign(new Error('Command failed: git add -A'), {
          stderr: 'error: short read while indexing game.txt\nerror: game.txt: failed to insert into database\nerror: unable to index file \'game.txt\'\nfatal: adding files failed\n',
        });
      }
      return original.apply(this, args);
    });
    try {
      const shown = await checkpoints.show(checkpoint.id);
      expect(failures).toBe(1);
      expect(shown.currentChanges).toEqual([{ path: 'game.txt', status: 'modified' }]);
    } finally { spy.mockRestore(); }
  });

  it('keeps a tuning edit inside the checkpoint queue through rename so restore backs up the edit', async () => {
    const folder = await fixture();
    const source = path.join(folder, 'player.gd');
    await writeFile(source, '@export var speed: float = 1.0\n');
    const checkpoints = new ProjectCheckpoints(folder);
    const target = (await checkpoints.snapshot(input))!;
    const [speed] = (await discoverGameTuning(folder)).parameters;
    const admission = vi.spyOn(ProjectCheckpoints.prototype as unknown as { exclusive: (work: () => Promise<unknown>) => Promise<unknown> }, 'exclusive');
    try {
      let restoring: ReturnType<ProjectCheckpoints['restore']> | undefined;
      let queuedBeforeRestore = 0;
      await setGameTuningValue(folder, { id: speed!.id, fileHash: speed!.fileHash, value: 2 }, {
        beforeWrite: async () => {
          queuedBeforeRestore = admission.mock.calls.length;
          restoring = checkpoints.restore(target.id);
        },
      });
      const restored = await restoring!;
      expect(queuedBeforeRestore).toBe(1);
      expect(await readFile(source, 'utf8')).toContain('1.0');
      await checkpoints.restore(restored.backupCheckpoint.id);
      expect(await readFile(source, 'utf8')).toContain('2.0');
    } finally { admission.mockRestore(); }
  });

  it('stores independent snapshot trees, without pinning previous checkpoints or branch history', async () => {
    const folder = await fixture();
    const head = git(folder, 'rev-parse', 'HEAD');
    const checkpoints = new ProjectCheckpoints(folder);
    const first = (await checkpoints.snapshot(input))!;
    await writeFile(path.join(folder, 'game.txt'), 'second\n');
    const second = (await checkpoints.snapshot(input))!;
    expect(second.changedFileCount).toBe(1);
    await checkpoints.finish(second.id);
    for (const entry of [first, second]) {
      expect(git(folder, 'rev-list', '--count', 'refs/openpixo/checkpoints/' + entry.id)).toBe('1');
    }
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('prunes legacy chains at 50 checkpoints without losing another worktree’s result', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    // Seed real historical commit objects directly. Only the 51st snapshot
    // needs a directory scan to exercise migration and eviction.
    const head = git(folder, 'rev-parse', 'HEAD');
    const tree = git(folder, 'rev-parse', 'HEAD^{tree}');
    const refs: string[] = [];
    let previous = head;
    for (let index = 0; index < 50; index += 1) {
      const checkpoint = { ...input, id: 'legacy-checkpoint-' + index, scope: 'main',
        createdAt: new Date(index * 1000).toISOString(), kind: 'run', changedFileCount: 0,
        runChanges: [], completedAt: new Date(index * 1000 + 1).toISOString() };
      previous = git(folder, 'commit-tree', tree, '-p', previous, '-m', 'OpenPixo checkpoint ' + JSON.stringify(checkpoint));
      refs.push(`create refs/openpixo/checkpoints/${checkpoint.id} ${previous}`);
      refs.push(`create refs/openpixo/checkpoint-results/${checkpoint.id} ${tree}`);
    }
    refs.push(`create refs/openpixo/checkpoint-results/other-worktree ${tree}`);
    execFileSync('git', ['update-ref', '--stdin'], { cwd: folder, input: refs.join('\n') + '\n', windowsHide: true });
    await checkpoints.snapshot(input);
    // Dropping the old ones is the project's next operation: this waits for it.
    await checkpoints.edit(async () => undefined);
    const listed = await checkpoints.list();
    expect(listed.status).toBe('available');
    expect(listed.checkpoints).toHaveLength(50);
    expect(listed.checkpoints.some(checkpoint => checkpoint.id === 'legacy-checkpoint-0')).toBe(false);
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
    const results = git(folder, 'for-each-ref', '--format=%(refname)', 'refs/openpixo/checkpoint-results/').split('\n');
    expect(results).not.toContain('refs/openpixo/checkpoint-results/legacy-checkpoint-0');
    expect(results).toContain('refs/openpixo/checkpoint-results/legacy-checkpoint-1');
    expect(results).toContain('refs/openpixo/checkpoint-results/other-worktree');
    expect(git(folder, 'for-each-ref', '--format=%(refname)', 'refs/openpixo/checkpoints/').split('\n')).toHaveLength(50);
    expect(git(folder, 'rev-list', '--count', '--glob=refs/openpixo/checkpoints/*')).toBe('50');
  }, 90_000);

  it('reports unavailable for non-git folders and enables protection with a local initial commit', async () => {
    const folder = await fixture(false);
    const checkpoints = new ProjectCheckpoints(folder);
    expect(await checkpoints.list()).toEqual({ status: 'unavailable', reason: 'not_git', checkpoints: [] });
    expect(await checkpoints.snapshot(input)).toBeNull();
    await checkpoints.enable();
    expect(git(folder, 'show', '-s', '--format=%an <%ae>', 'HEAD')).toBe('OpenPixo <openpixo@local.invalid>');
    expect(git(folder, 'show', '-s', '--format=%B', 'HEAD')).not.toContain('Co-authored-by');
    expect(git(folder, 'show', 'HEAD:game.txt')).toBe('original');
    expect((await checkpoints.list()).status).toBe('available');
  });

  it('supports a git folder without HEAD and never creates HEAD during snapshot/restore', async () => {
    const folder = await fixture(false);
    git(folder, 'init', '--quiet');
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    await writeFile(path.join(folder, 'game.txt'), 'changed\n');
    await checkpoints.restore(checkpoint.id);
    expect(await readFile(path.join(folder, 'game.txt'), 'utf8')).toBe('original\n');
    expect(() => git(folder, 'rev-parse', '--verify', 'HEAD')).toThrow();
    await expect(readFile(path.join(folder, '.git', 'index'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses arbitrary refs and nested project roots so restore cannot change files outside the project', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    await expect(checkpoints.restore('HEAD')).rejects.toMatchObject({ code: 'CHECKPOINT_NOT_FOUND' });
    await expect(checkpoints.restore('../../heads/main')).rejects.toMatchObject({ code: 'CHECKPOINT_NOT_FOUND' });
    const { mkdir } = await import('node:fs/promises');
    const nested = path.join(folder, 'nested');
    await mkdir(nested);
    expect(await new ProjectCheckpoints(nested).list()).toMatchObject({ status: 'unavailable', reason: 'not_project_root' });
  });

  it('refuses a restore while an agent is active, then permits it once the run settles', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    const release = await markCheckpointRunActive(folder);
    try {
      await writeFile(path.join(folder, 'game.txt'), 'running\n');
      await expect(checkpoints.restore(checkpoint.id)).rejects.toMatchObject({ code: 'CHECKPOINT_BUSY' });
      expect(await readFile(path.join(folder, 'game.txt'), 'utf8')).toBe('running\n');
    } finally { release(); }
    await checkpoints.restore(checkpoint.id);
    expect(await readFile(path.join(folder, 'game.txt'), 'utf8')).toBe('original\n');
  });

  it('keeps ignored files when a file/directory collision prevents restoration', async () => {
    const folder = await fixture();
    const checkpoints = new ProjectCheckpoints(folder);
    const checkpoint = (await checkpoints.snapshot(input))!;
    await rm(path.join(folder, 'game.txt'));
    const { mkdir } = await import('node:fs/promises');
    await mkdir(path.join(folder, 'game.txt'));
    await writeFile(path.join(folder, 'game.txt', 'private.txt'), 'do not remove\n');
    await writeFile(path.join(folder, '.gitignore'), 'game.txt/\n');
    await expect(checkpoints.restore(checkpoint.id)).rejects.toMatchObject({ code: 'CHECKPOINT_WORKTREE_CONFLICT' });
    expect(await readFile(path.join(folder, 'game.txt', 'private.txt'), 'utf8')).toBe('do not remove\n');
    expect((await checkpoints.list()).checkpoints.some(item => item.kind === 'before_restore')).toBe(true);
  });
});
