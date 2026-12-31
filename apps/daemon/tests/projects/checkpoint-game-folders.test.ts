// A Godot game made from a template is its own repository, holds gigabytes of art, and an
// export writes a 110 MB `.pck` through a temp file the engine keeps locked. Every checkpoint
// rebuilt its index from nothing, so `git add` read all of it again, ran past its timeout
// (SIGTERM), hit files other programs held open ("Permission denied"), and crashed outright
// (0xC0000005) while the agent kept writing (C23, 2026-11-21). No agent or model runs here.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointStore, type CheckpointStore } from '../../src/projects/checkpoint-store.js';
import { createRunCheckpointHook } from '../../src/projects/checkpoint-run.js';
import { CHECKPOINT_MAX_UNTRACKED_FILE_BYTES, ProjectCheckpoints } from '../../src/projects/checkpoints.js';

vi.setConfig({ testTimeout: 60_000 });

let root: string;
let folder: string;
let store: CheckpointStore;
const input = { runId: 'run-1', conversationId: 'conversation-1', summary: 'Export the game' };

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

async function write(relative: string, content: string | Buffer): Promise<void> {
  await mkdir(path.dirname(path.join(folder, relative)), { recursive: true });
  await writeFile(path.join(folder, relative), content);
}

async function read(relative: string): Promise<string> {
  return readFile(path.join(folder, relative), 'utf8');
}

function checkpoints(): ProjectCheckpoints {
  return new ProjectCheckpoints(folder, undefined, store);
}

/** Runs `work` while the game holds files named like Windows devices. Only a `\\?\` path makes one from here, or removes it. */
async function withDeviceFiles(names: readonly string[], work: () => Promise<void>): Promise<void> {
  const real = `\\\\?\\${folder}`;
  try {
    for (const name of names) {
      await mkdir(path.join(real, path.dirname(name)), { recursive: true });
      await writeFile(path.join(real, name), 'hi\n');
    }
    await work();
  } finally { await rm(real, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

/** Fail a fresh Git read without changing the recorded file's stat data. */
async function denyReading(relative: string): Promise<() => void> {
  const target = path.join(folder, relative);
  // chmod on POSIX changes ctime, so Git correctly invalidates the cached entry.
  // A required clean filter in this disposable repository catches any re-index,
  // including when the test runs as a user that can read mode-000 files.
  const gitDir = checkpointsGitDir();
  await mkdir(path.join(gitDir, 'info'), { recursive: true });
  await writeFile(path.join(gitDir, 'info', 'attributes'), `${relative} filter=locked\n`);
  const args = [`--git-dir=${gitDir}`, `--work-tree=${folder}`];
  git(folder, ...args, 'config', '--local', 'filter.locked.clean', 'git rev-parse --verify refs/heads/locked-fixture');
  git(folder, ...args, 'config', '--local', 'filter.locked.required', 'true');
  expect(() => execFileSync('git', [...args, 'hash-object', `--path=${relative}`, relative],
    { cwd: folder, windowsHide: true, env: { ...process.env, LC_ALL: 'C' }, stdio: 'pipe' })).toThrow(/clean filter 'locked' failed/);

  // Also exercise a real Windows read denial, as with a file held by an engine.
  if (process.platform === 'win32') {
    const user = process.env.USERNAME ?? '';
    execFileSync('icacls', [target, '/deny', `${user}:(RD)`], { windowsHide: true, stdio: 'ignore' });
    return () => execFileSync('icacls', [target, '/reset'], { windowsHide: true, stdio: 'ignore' });
  }
  return () => {};
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-game-folder-'));
  folder = path.join(root, '鸦堡');
  await mkdir(folder);
  const config = path.join(root, 'gitconfig');
  // The system Git for Windows default, which a game's own repository inherits.
  await writeFile(config, '[core]\n\tautocrlf = true\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', root);
  store = checkpointStore(path.join(root, 'data'), 'project-1');
  await write('project.godot', 'config_version=5\n');
  await write('scripts/main.gd', 'extends Node\n');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const layouts = [
  ['a game that is its own repository', async () => {
    git(folder, 'init', '--quiet');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'Initial project from godot4-2d');
  }],
  ['a game kept in a store', async () => {}],
] as const;

describe.each(layouts)('%s', (_name, prepare) => {
  beforeEach(async () => { await prepare(); });

  it('leaves engine caches, export temp files and large untracked binaries out of its checkpoints', async () => {
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('.godot/imported/hero.png-0f.ctex', 'cache');
    await write('export/Crowkeep.pck2774240.tmp', 'half an export');
    const export_ = Buffer.alloc(CHECKPOINT_MAX_UNTRACKED_FILE_BYTES + 1, 7);
    await write('export/Crowkeep.pck', export_);
    await write('export/README.md', '# How to run\n');
    await write('%SystemDrive%/ProgramData/Microsoft/Windows/Caches/cversions.2.db', 'icon cache');
    await write('scripts/player.gd', 'extends CharacterBody2D\n');

    const finished = await checkpoints().finish(checkpoint.id);
    expect(finished.runChanges).toEqual([
      { path: 'export/README.md', status: 'added' },
      { path: 'scripts/player.gd', status: 'added' },
    ]);
    // The export never entered the repository's objects: a game folder's .git must not grow by an export a run.
    const gitDir = checkpointsGitDir();
    const oid = execFileSync('git', ['hash-object', '--no-filters', path.join(folder, 'export/Crowkeep.pck')], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
    expect(() => execFileSync('git', [`--git-dir=${gitDir}`, 'cat-file', '-e', oid], { cwd: root, windowsHide: true, stdio: 'ignore' })).toThrow();
  });

  it('does not read a recorded file again when it has not changed, so a file held open by another program does not fail the checkpoint', async () => {
    await write('art/hero.png', Buffer.from('not really a png'));
    // Keep even coarse file timestamps older than the first snapshot's index.
    const earlier = new Date(Date.now() - 5_000);
    await utimes(path.join(folder, 'art/hero.png'), earlier, earlier);
    const checkpoint = (await checkpoints().snapshot(input))!;
    const allow = await denyReading('art/hero.png');
    try {
      await write('scripts/player.gd', 'extends CharacterBody2D\n');
      const finished = await checkpoints().finish(checkpoint.id);
      expect(finished.runChanges).toEqual([{ path: 'scripts/player.gd', status: 'added' }]);
      const shown = await checkpoints().show(checkpoint.id);
      expect(shown.currentChanges).toEqual([{ path: 'scripts/player.gd', status: 'added' }]);
    } finally { allow(); }
  });

  it('still sees what changed since the last checkpoint, including files that became ignored or large', async () => {
    await write('notes/todo.txt', 'one\n');
    await write('secret/key.txt', 'k\n');
    await write('derived/music.wav', 'small for now');
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('notes/todo.txt', 'two\n');
    await write('.gitignore', 'secret/\n');
    await write('derived/music.wav', Buffer.alloc(CHECKPOINT_MAX_UNTRACKED_FILE_BYTES + 1, 1));
    const finished = await checkpoints().finish(checkpoint.id);
    expect(finished.runChanges).toEqual([
      { path: '.gitignore', status: 'added' },
      { path: 'derived/music.wav', status: 'deleted' },
      { path: 'notes/todo.txt', status: 'modified' },
      { path: 'secret/key.txt', status: 'deleted' },
    ]);
  });

  it('gives a file back with LF endings where the game\'s .gitattributes lets Git choose them', async () => {
    await write('.gitattributes', '* text=auto\n');
    await write('scripts/player.gd', 'extends Node\nvar speed = 1\n');
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('scripts/player.gd', 'extends Node\nvar speed = 2\n');
    await checkpoints().finish(checkpoint.id);
    const undone = await checkpoints().restore(checkpoint.id);
    expect(undone.restoredFiles).toEqual([{ path: 'scripts/player.gd', status: 'modified' }]);
    expect(await read('scripts/player.gd')).toBe('extends Node\nvar speed = 1\n');
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await read('scripts/player.gd')).toBe('extends Node\nvar speed = 2\n');
  });

  it.each([['no settings of its own', null], ['a .gitattributes that lets Git choose', '* text=auto\n']])('gives every file the line endings it had, by an undo and by taking that back, with %s', async (_name, attributes) => {
    const old: Record<string, string> = { 'tools/windows.py': 'a = 1\r\nb = 1\r\n', 'tools/unix.py': 'a = 1\nb = 1\n', 'tools/mixed.py': 'a = 1\r\nb = 1\nc = 1\r\n', 'notes/gone.txt': 'one\r\ntwo\r\n' };
    const made: Record<string, string> = { 'tools/windows.py': 'a = 2\nb = 1\n', 'tools/unix.py': 'a = 2\r\nb = 1\r\n', 'tools/mixed.py': 'a = 2\nb = 1\r\nc = 1\r\n', 'notes/new.txt': 'three\r\nfour\n' };
    const now = async () => Object.fromEntries(await Promise.all([...new Set([...Object.keys(old), ...Object.keys(made)])]
      .map(async file => [file, await read(file).catch(() => undefined)] as const)));
    if (attributes) await write('.gitattributes', attributes);
    for (const [file, content] of Object.entries(old)) await write(file, content);
    if (existsSync(path.join(folder, '.git'))) {
      git(folder, 'config', 'core.autocrlf', 'true');
      git(folder, 'add', 'tools');
      git(folder, 'commit', '-qm', 'Add tools');
    }
    const checkpoint = (await checkpoints().snapshot(input))!;
    for (const [file, content] of Object.entries(made)) await write(file, content);
    await rm(path.join(folder, 'notes/gone.txt'));
    await checkpoints().finish(checkpoint.id);
    const undone = await checkpoints().restore(checkpoint.id, { scope: 'run' });
    expect(await now()).toEqual({ ...old, 'notes/new.txt': undefined });
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await now()).toEqual({ ...made, 'notes/gone.txt': undefined });
    // Only the line endings differ now: the snapshot is of every byte.
    await write('tools/unix.py', made['tools/unix.py']!.replaceAll('\r\n', '\n'));
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await now()).toEqual({ ...made, 'notes/gone.txt': undefined });
  });

  it.runIf(process.platform === 'win32')('goes on when a file is named like a Windows device, which Git cannot read', async () => {
    // `command > nul` in Git Bash makes a real file of that name.
    const devices = ['nul', 'art/AUX.png', 'scripts/com1.gd', 'lpt1/notes.txt'];
    await withDeviceFiles(devices, async () => {
      const checkpoint = (await checkpoints().snapshot(input))!;
      await write('scripts/main.gd', 'extends Node2D\n');
      await write('scripts/nullable.gd', 'extends Node\n');
      expect((await checkpoints().finish(checkpoint.id)).runChanges).toEqual([
        { path: 'scripts/main.gd', status: 'modified' },
        { path: 'scripts/nullable.gd', status: 'added' },
      ]);
      await checkpoints().restore(checkpoint.id);
      expect(await read('scripts/main.gd')).toBe('extends Node\n');
      const files = (await readdir(folder, { recursive: true })).map(file => file.split(path.sep).join('/'));
      expect(files).toEqual(expect.arrayContaining(devices));
      expect(files).not.toContain('scripts/nullable.gd');
    });
  });
});

describe('a game that is its own repository', () => {
  beforeEach(async () => { await layouts[0][1](); });

  it('keeps a large file the game itself tracks', async () => {
    await write('store/trailer.mp4', Buffer.alloc(CHECKPOINT_MAX_UNTRACKED_FILE_BYTES + 1, 2));
    git(folder, 'add', 'store/trailer.mp4');
    git(folder, 'commit', '-qm', 'Add the trailer');
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('store/trailer.mp4', Buffer.alloc(CHECKPOINT_MAX_UNTRACKED_FILE_BYTES + 1, 3));
    expect((await checkpoints().finish(checkpoint.id)).runChanges).toEqual([{ path: 'store/trailer.mp4', status: 'modified' }]);
  });

  it('gives each file back with the line endings it had, whatever Git for Windows turns them into', async () => {
    await write('scripts/unix.gd', 'extends Node\nvar speed = 1\n');
    await write('scripts/windows.gd', 'extends Node\r\nvar speed = 1\r\n');
    await write('scripts/export.gd', 'extends Node\r\nvar speed = 1\r\n');
    // The game asks Git for CRLF in the file above. Windows needs it in these two, which nothing says.
    await write('tools/build.bat', 'echo 1\r\n');
    await write('tools/run.cmd', 'echo 1\r\n');
    await write('.gitattributes', '*.gd text\nscripts/export.gd text eol=crlf\n');
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('scripts/unix.gd', 'extends Node\nvar speed = 2\n');
    await write('scripts/windows.gd', 'extends Node\r\nvar speed = 2\r\n');
    // Agents write LF.
    await write('scripts/export.gd', 'extends Node\nvar speed = 2\n');
    await write('tools/build.bat', 'echo 2\n');
    await write('tools/run.cmd', 'echo 2\n');
    await checkpoints().finish(checkpoint.id);
    await checkpoints().restore(checkpoint.id);
    expect(await read('scripts/unix.gd')).toBe('extends Node\nvar speed = 1\n');
    expect(await read('scripts/windows.gd')).toBe('extends Node\r\nvar speed = 1\r\n');
    expect(await read('scripts/export.gd')).toBe('extends Node\r\nvar speed = 1\r\n');
    expect(await read('tools/build.bat')).toBe('echo 1\r\n');
    expect(await read('tools/run.cmd')).toBe('echo 1\r\n');
  });

  it('gives a file stored with CRLF endings back as it was after a run rewrote it with LF', async () => {
    git(folder, 'config', 'core.autocrlf', 'false');
    await write('scripts/windows.gd', 'extends Node\r\nvar speed = 1\r\n');
    const checkpoint = (await checkpoints().snapshot(input))!;
    await write('scripts/windows.gd', 'extends Node\nvar speed = 2\n');
    await checkpoints().finish(checkpoint.id);
    await checkpoints().restore(checkpoint.id);
    expect(await read('scripts/windows.gd')).toBe('extends Node\r\nvar speed = 1\r\n');
  });

  it('follows the game\'s own commits between checkpoints', async () => {
    await write('scripts/enemy.gd', 'extends Node\n');
    git(folder, 'add', 'scripts/enemy.gd');
    git(folder, 'commit', '-qm', 'Add an enemy');
    const checkpoint = (await checkpoints().snapshot(input))!;
    // The user stops tracking a file and ignores it: it leaves the record, as before.
    git(folder, 'rm', '--cached', '-q', 'scripts/enemy.gd');
    await write('.gitignore', 'scripts/enemy.gd\n');
    expect((await checkpoints().finish(checkpoint.id)).runChanges).toEqual([
      { path: '.gitignore', status: 'added' },
      { path: 'scripts/enemy.gd', status: 'deleted' },
    ]);
  });
});

describe('a folder without a repository', () => {
  it.runIf(process.platform === 'win32')('gets version protection although a file is named like a Windows device', async () => {
    await withDeviceFiles(['nul'], async () => {
      expect(await new ProjectCheckpoints(folder).enable()).toMatchObject({ status: 'available' });
      expect(git(folder, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n')).toEqual(['project.godot', 'scripts/main.gd']);
    });
  });
});

describe('a checkpoint that keeps failing', () => {
  it('is logged once with its reason, not once per run', async () => {
    // A folder inside the game that is a repository of its own: checkpoints cannot cover it.
    await write('addons/plugin/plugin.cfg', '[plugin]\n');
    git(path.join(folder, 'addons/plugin'), 'init', '--quiet');
    const warn = vi.fn();
    const hook = createRunCheckpointHook({
      projectDirectory: async () => folder,
      store: () => store,
      runs: { wait: async () => {}, isTerminal: () => false },
      warn,
    });
    for (const id of ['run-1', 'run-2', 'run-3']) {
      await hook({ id, projectId: 'project-1', conversationId: 'c', status: 'running' }, { body: { message: 'Go' }, requestAnalyticsContext: null }, async () => {});
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![1]).toMatchObject({ runId: 'run-1', error: { code: 'CHECKPOINT_UNAVAILABLE', message: 'unsupported_repository' } });
  });
});

/** The game's own `.git`, or the store when the game has none. */
function checkpointsGitDir(): string {
  try { return path.resolve(folder, git(folder, 'rev-parse', '--git-dir')); }
  catch { return store.dir; }
}
