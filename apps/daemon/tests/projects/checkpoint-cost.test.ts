// What a checkpoint may cost the user: the wait before a message reaches the agent (each Git start
// takes Windows 65 to 90 ms, and one snapshot made 22 of them) and the disk (a game's `.git` kept
// 422 MB of half-finished pictures that only the Changes view's reads had stored). No agent runs here.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every Git start of the checkpoint code, and a hook to hold or fail one of them. */
const starts = vi.hoisted(() => ({ made: [] as string[][], before: null as ((args: string[]) => Promise<void> | void) | null }));
vi.mock('../../src/projects/git.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/projects/git.js')>();
  return {
    ...actual,
    runProjectGit: async (...args: Parameters<typeof actual.runProjectGit>) => {
      starts.made.push(args[1]);
      await starts.before?.(args[1]);
      return actual.runProjectGit(...args);
    },
  };
});

const { checkpointStore } = await import('../../src/projects/checkpoint-store.js');
const { createRunCheckpointHook } = await import('../../src/projects/checkpoint-run.js');
const { markCheckpointRunActive, ProjectCheckpoints, tidyCheckpoints } = await import('../../src/projects/checkpoints.js');

vi.setConfig({ testTimeout: 90_000 });

let root: string;
let folder: string;
let ownRepository: boolean;

function git(args: string[], input?: string): string {
  const location = ownRepository ? [] : [`--git-dir=${store().dir}`, `--work-tree=${folder}`];
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...location, ...args], { cwd: folder, encoding: 'utf8', input, windowsHide: true }).trim();
}
function store() { return checkpointStore(path.join(root, 'data'), 'project-1'); }
function checkpoints() { return new ProjectCheckpoints(folder, undefined, store()); }
async function gitStarts(work: () => Promise<unknown>): Promise<string[][]> {
  starts.made = [];
  await work();
  return starts.made;
}
/** Every object of the repository, whether anything still refers to it or not. */
function objects(): string[] {
  return git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).split('\n').filter(Boolean);
}
function blobOf(content: string | Buffer): string {
  return execFileSync('git', ['hash-object', '--stdin'], { cwd: root, input: content, encoding: 'utf8', windowsHide: true }).trim();
}
async function prepare(own: boolean): Promise<void> {
  ownRepository = own;
  if (!own) return;
  git(['init', '--quiet']);
  git(['add', '-A']);
  git(['commit', '-qm', 'Initial game']);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-checkpoint-cost-'));
  // A name with letters outside ASCII, as many projects have.
  folder = path.join(root, '毒茶');
  await mkdir(folder);
  const config = path.join(root, 'gitconfig');
  await writeFile(config, '[core]\n\tautocrlf = false\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', root);
  await writeFile(path.join(folder, 'game.js'), 'const speed = 1;\n');
  Object.assign(starts, { made: [], before: null });
});
afterEach(async () => {
  starts.before = null;
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const layouts = [['a game that is its own repository', true], ['a game kept in a store', false]] as const;

describe.each(layouts)('%s', (_name, own) => {
  beforeEach(() => prepare(own));

  it('asks Git the same thing only once per operation', async () => {
    await checkpoints().snapshot({ runId: 'warm-up', summary: 'Warm up' });
    let id = '';
    const snapshot = await gitStarts(async () => { id = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!.id; });
    expect(snapshot.length, snapshot.map(args => args.slice(0, 2).join(' ')).join('\n')).toBeLessThanOrEqual(12);
    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
    const finish = await gitStarts(() => checkpoints().finish(id));
    expect(finish.length, finish.map(args => args.slice(0, 2).join(' ')).join('\n')).toBeLessThanOrEqual(12);
    const list = await gitStarts(() => checkpoints().list());
    expect(list.length, list.map(args => args.slice(0, 2).join(' ')).join('\n')).toBeLessThanOrEqual(4);
  });

  it('stores nothing for reads that only compare, however often a picture changes', async () => {
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Paint' }))!;
    const before = objects();
    let picture = Buffer.alloc(0);
    for (let version = 0; version < 4; version += 1) {
      picture = randomBytes(200_000);
      await writeFile(path.join(folder, 'hero.png'), picture);
      await writeFile(path.join(folder, 'game.js'), `const speed = ${version + 10};\n`);
      const shown = await checkpoints().show(checkpoint.id);
      expect(shown.currentChanges).toEqual([{ path: 'game.js', status: 'modified' }, { path: 'hero.png', status: 'added' }]);
      const diff = await checkpoints().diff(checkpoint.id, 'game.js');
      expect(diff.target).toBe('working_tree');
      expect(diff.files[0]!.hunks[0]!.lines.map(line => `${line.kind}:${line.text}`)).toEqual(['del:const speed = 1;', `add:const speed = ${version + 10};`]);
      expect((await checkpoints().fileVersion(checkpoint.id, 'hero.png', 'after')).bytes.equals(picture)).toBe(true);
    }
    expect(objects()).toEqual(before);

    // What the reads left out is stored once, by the run's own record, and can be undone and redone.
    const finished = await checkpoints().finish(checkpoint.id);
    expect(finished.runChanges).toEqual([{ path: 'game.js', status: 'modified' }, { path: 'hero.png', status: 'added' }]);
    expect(objects()).toContain(blobOf(picture));
    const undone = await checkpoints().restore(checkpoint.id);
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\n');
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect((await readFile(path.join(folder, 'hero.png'))).equals(picture)).toBe(true);
  });

  it('undoes a stopped run whose end was never recorded, after the Changes view watched it', async () => {
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Stopped' }))!;
    await writeFile(path.join(folder, 'game.js'), 'half written');
    await writeFile(path.join(folder, 'half.png'), randomBytes(5_000));
    await checkpoints().show(checkpoint.id);
    const undone = await checkpoints().restore(checkpoint.id, { scope: 'run' });
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\n');
    await expect(readFile(path.join(folder, 'half.png'))).rejects.toMatchObject({ code: 'ENOENT' });
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('half written');
    expect((await readFile(path.join(folder, 'half.png'))).length).toBe(5_000);
  });

  it('reads the folder again when its reused index names a file the repository no longer has', async () => {
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!;
    await writeFile(path.join(folder, 'new.js'), 'only in a failed snapshot\n');
    // A snapshot that failed after its read left an index naming an object nothing refers to.
    starts.before = args => { if (args[0] === 'commit-tree') throw new Error('stopped'); };
    await expect(checkpoints().snapshot({ runId: 'run-2', summary: 'Stopped' })).rejects.toThrow('stopped');
    starts.before = null;
    git(['prune', '--expire=now']);
    expect(objects()).not.toContain(blobOf('only in a failed snapshot\n'));
    const next = (await checkpoints().snapshot({ runId: 'run-3', summary: 'Again' }))!;
    expect(git(['show', `refs/openpixo/checkpoints/${next.id}:new.js`])).toBe('only in a failed snapshot');
    await checkpoints().restore(checkpoint.id);
    await expect(readFile(path.join(folder, 'new.js'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

/** The checkpoint as an OpenPixo made it that did not yet note the line endings files had. */
function asOlder(id: string): void {
  const ref = `refs/openpixo/checkpoints/${id}`;
  const message = git(['log', '-1', '--format=%s', ref]);
  const older = message.replace(',"asWritten":"start"', '');
  expect(older).not.toBe(message);
  git(['update-ref', ref, git(['commit-tree', `${ref}^{tree}`, '-m', older])]);
}

describe('an undo in a repository whose settings turn LF into CRLF', () => {
  beforeEach(async () => {
    await prepare(true);
    git(['config', 'core.autocrlf', 'true']);
  });

  it('needs no Git to give the line endings back', async () => {
    await writeFile(path.join(folder, 'menu.js'), 'const menu = 1;\r\n');
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!;
    await writeFile(path.join(folder, 'menu.js'), 'const menu = 2;\n');
    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\r\n');
    const undo = await gitStarts(() => checkpoints().restore(checkpoint.id));
    expect(undo.some(args => args.includes('checkout-index') || args.includes('blob'))).toBe(false);
    expect(await readFile(path.join(folder, 'menu.js'), 'utf8')).toBe('const menu = 1;\r\n');
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\n');
  });

  it('starts Git again only for the files that came back with other line endings from an older checkpoint', async () => {
    await writeFile(path.join(folder, 'menu.js'), 'const menu = 1;\r\n');
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!;
    asOlder(checkpoint.id);
    await writeFile(path.join(folder, 'menu.js'), 'const menu = 2;\r\n');
    const undo = await gitStarts(() => checkpoints().restore(checkpoint.id));
    expect(undo.some(args => args.includes('checkout-index'))).toBe(false);

    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
    const corrected = await gitStarts(() => checkpoints().restore(checkpoint.id));
    expect(corrected.filter(args => args.includes('checkout-index'))).toHaveLength(1);
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\n');
  });

  it('is done although a file\'s line endings could not be put right', async () => {
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!;
    asOlder(checkpoint.id);
    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
    starts.before = args => { if (args.includes('checkout-index')) throw new Error('stopped'); };
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect((await checkpoints().restore(checkpoint.id)).restoredFiles).toEqual([{ path: 'game.js', status: 'modified' }]);
      expect(starts.made.some(args => args.includes('checkout-index'))).toBe(true);
      expect(warned).toHaveBeenCalledWith(expect.stringContaining('line endings'), expect.anything());
    } finally { warned.mockRestore(); }
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\r\n');
  });
});

/** Fifty finished undo points made directly as Git objects: taking them one by one costs a minute. */
async function seedCheckpoints(count: number): Promise<{ ids: string[]; pictures: Buffer[] }> {
  const ids: string[] = [];
  const pictures: Buffer[] = [];
  const refs: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const picture = randomBytes(3_000);
    const blob = execFileSync('git', [...(ownRepository ? [] : [`--git-dir=${store().dir}`]), 'hash-object', '-w', '--stdin'], { cwd: folder, input: picture, encoding: 'utf8', windowsHide: true }).trim();
    const tree = git(['mktree'], `100644 blob ${blob}\thero.png\n`);
    const id = `${(1_000 + index).toString(36)}-${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const message = { id, runId: `old-${index}`, conversationId: 'c', createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), summary: `Old ${index}`,
      kind: 'run', changedFileCount: 1, runChanges: [{ path: 'hero.png', status: 'modified' }], completedAt: new Date(Date.UTC(2026, 0, 1, 0, index, 30)).toISOString(), scope: 'main' };
    const commit = git(['commit-tree', tree, '-m', `OpenPixo checkpoint ${JSON.stringify(message)}`]);
    refs.push(`create refs/openpixo/checkpoints/${id} ${commit}`, `create refs/openpixo/checkpoint-results/${id} ${tree}`);
    ids.push(id);
    pictures.push(picture);
  }
  git(['update-ref', '--stdin'], `${refs.join('\n')}\n`);
  return { ids, pictures };
}

describe('dropping undo points past the fiftieth', () => {
  beforeEach(() => prepare(true));

  it('neither delays nor fails the snapshot it follows, and the run still records its changes', async () => {
    await checkpoints().snapshot({ runId: 'warm-up', summary: 'Warm up' });
    const { ids } = await seedCheckpoints(50);
    let dropping!: () => void;
    const begun = new Promise<void>(resolve => { dropping = resolve; });
    let fail!: (error: Error) => void;
    const held = new Promise<void>((_resolve, reject) => { fail = reject; });
    held.catch(() => {});
    starts.before = args => {
      if (args[0] !== 'update-ref' || !args.includes('--stdin') || starts.made.filter(made => made[0] === 'commit-tree').length !== 1) return undefined;
      dropping();
      return held;
    };
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const warn = vi.fn();
    let settle!: () => void;
    const terminal = new Promise<void>(resolve => { settle = resolve; });
    const hook = createRunCheckpointHook({ projectDirectory: async () => folder, store, runs: { wait: () => terminal, isTerminal: () => false }, warn });
    starts.made = [];
    const done = hook({ id: 'run-1', projectId: 'project-1', conversationId: 'c', status: 'running' }, { body: { message: 'Go' }, requestAnalyticsContext: null }, async () => {
      // The agent starts although the clean-up has not finished, and it fails a moment later.
      await begun;
      await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
      fail(new Error('git was stopped'));
      settle();
    });
    await done;
    starts.before = null;
    expect(warn).not.toHaveBeenCalled();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('old undo points'), expect.anything());
    const listed = await checkpoints().list();
    expect(listed.checkpoints).toHaveLength(50);
    expect(listed.checkpoints[0]).toMatchObject({ runId: 'run-1', runChanges: [{ path: 'game.js', status: 'modified' }] });
    // The next snapshot drops what the failed clean-up left.
    await checkpoints().snapshot({ runId: 'run-2', summary: 'Next' });
    await checkpoints().show(listed.checkpoints[0]!.id);
    const refs = git(['for-each-ref', '--format=%(refname)', 'refs/openpixo/checkpoints/']).split('\n');
    expect(refs).toHaveLength(50);
    expect(refs).not.toContain(`refs/openpixo/checkpoints/${ids[0]}`);
    warned.mockRestore();
  });
});

describe.each(layouts)('freeing the space of dropped undo points in %s', (_name, own) => {
  const readme = '# My game\n';
  beforeEach(async () => {
    await writeFile(path.join(folder, 'README.md'), readme);
    await prepare(own);
  });
  const tidied = () => path.join(own ? path.join(folder, '.git') : store().dir, 'openpixo-tidied');
  /** Makes everything the repository holds as old as an undo point dropped weeks ago. */
  async function age(days: number): Promise<void> {
    const dir = own ? path.join(folder, '.git') : store().dir;
    const then = new Date(Date.now() - days * 86_400_000);
    for (const oid of objects()) await utimes(path.join(dir, 'objects', oid.slice(0, 2), oid.slice(2)), then, then).catch(() => {});
  }

  it('drops only files no undo point, branch or stash needs, and every kept undo point still works', async () => {
    let stashed = '';
    let branch = '';
    if (own) {
      git(['checkout', '-q', '-b', 'idea']);
      await writeFile(path.join(folder, 'idea.js'), 'on a branch\n');
      git(['add', 'idea.js']);
      git(['commit', '-qm', 'Idea']);
      branch = git(['rev-parse', 'idea']);
      git(['checkout', '-q', '-']);
      await writeFile(path.join(folder, 'README.md'), 'stashed words\n');
      git(['stash', 'push', '-q']);
      stashed = git(['rev-parse', 'refs/stash']);
    }
    await checkpoints().snapshot({ runId: 'warm-up', summary: 'Warm up' });
    const { ids, pictures } = await seedCheckpoints(50);
    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
    const latest = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Newest' }))!;
    await writeFile(path.join(folder, 'game.js'), 'const speed = 3;\n');
    await checkpoints().finish(latest.id);
    const kept = (await checkpoints().list()).checkpoints.map(checkpoint => checkpoint.id);
    // The oldest undo point is gone from the list, and its picture from nowhere yet.
    expect(kept).toHaveLength(50);
    expect(kept).not.toContain(ids[0]);
    expect(objects()).toContain(blobOf(pictures[0]!));

    // Recent leftovers stay: another program may be about to use them.
    expect(await tidyCheckpoints(folder, store())).toBe(true);
    expect(objects()).toContain(blobOf(pictures[0]!));
    await age(15);
    // At most once a day.
    expect(await tidyCheckpoints(folder, store())).toBe(false);
    await rm(tidied());
    expect(await tidyCheckpoints(folder, store())).toBe(true);
    expect(objects()).not.toContain(blobOf(pictures[0]!));

    // Every kept undo point still has all its files; the oldest and the newest really restore.
    git(['rev-list', '--objects', '--quiet', '--glob=refs/openpixo/']);
    if (own) git(['fsck', '--connectivity-only']);
    const oldest = kept.at(-1)!;
    const undone = await checkpoints().restore(oldest);
    expect((await readFile(path.join(folder, 'hero.png'))).equals(pictures[ids.indexOf(oldest)]!)).toBe(true);
    await checkpoints().restore(undone.backupCheckpoint.id);
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 3;\n');
    expect(await readFile(path.join(folder, 'README.md'), 'utf8')).toBe(readme);
    await checkpoints().restore(latest.id);
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 2;\n');
    expect(await checkpoints().snapshot({ runId: 'run-2', summary: 'After the clean-up' })).toMatchObject({ runId: 'run-2' });
    if (own) {
      expect(git(['rev-parse', 'idea'])).toBe(branch);
      expect(git(['show', 'idea:idea.js'])).toBe('on a branch');
      expect(git(['rev-parse', 'refs/stash'])).toBe(stashed);
      expect(git(['show', 'refs/stash:README.md'])).toBe('stashed words');
    }
  }, 180_000);

  it('waits while a run is going, stops when one starts, and leaves a repository alone that says so', async () => {
    await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' });
    const release = await markCheckpointRunActive(folder);
    try { expect(await tidyCheckpoints(folder, store())).toBe(false); } finally { release(); }

    let begun!: () => void;
    const pruning = new Promise<void>(resolve => { begun = resolve; });
    let goOn!: () => void;
    const held = new Promise<void>(resolve => { goOn = resolve; });
    starts.before = args => { if (args[0] !== 'prune') return undefined; begun(); return held; };
    const tidying = tidyCheckpoints(folder, store());
    await pruning;
    const releaseNext = await markCheckpointRunActive(folder);
    goOn();
    expect(await tidying).toBe(false);
    releaseNext();
    starts.before = null;

    if (!own) return;
    for (const [key, value] of [['gc.auto', '0'], ['gc.pruneExpire', '3.months.ago']] as const) {
      await rm(tidied(), { force: true });
      git(['config', key, value]);
      starts.made = [];
      expect(await tidyCheckpoints(folder, store()), key).toBe(false);
      expect(starts.made.some(args => args[0] === 'prune'), key).toBe(false);
      git(['config', '--unset', key]);
    }
  });

  it('makes nobody wait: an undo stops the clean-up, which tries again another day', async () => {
    const checkpoint = (await checkpoints().snapshot({ runId: 'run-1', summary: 'Go' }))!;
    await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
    let begun!: () => void;
    const pruning = new Promise<void>(resolve => { begun = resolve; });
    let goOn!: () => void;
    const held = new Promise<void>(resolve => { goOn = resolve; });
    starts.before = args => { if (args[0] !== 'prune') return undefined; begun(); return held; };
    const tidying = tidyCheckpoints(folder, store());
    await pruning;
    const undoing = checkpoints().restore(checkpoint.id);
    await new Promise(resolve => setTimeout(resolve, 200)); // The undo has asked for its turn by now.
    goOn();
    expect(await tidying).toBe(false);
    starts.before = null;
    await undoing;
    expect(await readFile(path.join(folder, 'game.js'), 'utf8')).toBe('const speed = 1;\n');
    starts.made = [];
    expect(await tidyCheckpoints(folder, store())).toBe(false);
    expect(starts.made.some(args => args[0] === 'prune')).toBe(false);
  });
});

describe('the run hook', () => {
  beforeEach(() => prepare(false));

  it('records what a run changed at the second go when its new art outlasts the first', async () => {
    const warn = vi.fn();
    const hook = createRunCheckpointHook({ projectDirectory: async () => folder, store, runs: { wait: async () => undefined, isTerminal: () => false }, warn });
    const clocks = vi.spyOn(AbortSignal, 'timeout');
    try {
      await hook({ id: 'run-1', projectId: 'project-1', conversationId: 'c', status: 'running' }, { body: { message: 'Paint' }, requestAnalyticsContext: null }, async () => {
        await writeFile(path.join(folder, 'hero.png'), randomBytes(5_000));
        clocks.mockImplementationOnce(() => AbortSignal.abort(new DOMException('Out of time', 'TimeoutError')));
      });
    } finally { clocks.mockRestore(); }
    expect(warn).not.toHaveBeenCalled();
    expect((await checkpoints().list()).checkpoints[0]).toMatchObject({ runId: 'run-1', runChanges: [{ path: 'hero.png', status: 'added' }] });
  });

  it('gives a turn its undo point after a long wait for the end of the one before', async () => {
    const warn = vi.fn();
    const hook = createRunCheckpointHook({ projectDirectory: async () => folder, store, runs: { wait: async () => undefined, isTerminal: () => false }, warn });
    let goOn!: () => void;
    const recording = checkpoints().edit(() => new Promise<void>(resolve => { goOn = resolve; }));
    // Every clock started while the turn still waits has run out by the time it is its turn.
    const clocks = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('Out of time', 'TimeoutError')));
    try {
      const turn = hook({ id: 'run-1', projectId: 'project-1', conversationId: 'c', status: 'running' }, { body: { message: 'Go' }, requestAnalyticsContext: null }, async () => {
        await writeFile(path.join(folder, 'game.js'), 'const speed = 2;\n');
      });
      await new Promise(resolve => setTimeout(resolve, 300)); // The turn has asked for its place by now.
      clocks.mockRestore();
      goOn();
      await recording;
      await turn;
    } finally { clocks.mockRestore(); }
    expect(warn).not.toHaveBeenCalled();
    expect((await checkpoints().list()).checkpoints[0]).toMatchObject({ runId: 'run-1', runChanges: [{ path: 'game.js', status: 'modified' }] });
  });

  it('says that the list changed once the undo point is there and once the project is free again', async () => {
    const seen: { busy: boolean; runs: (string | null)[]; recorded: boolean }[] = [];
    const reads: Promise<void>[] = [];
    let settle!: () => void;
    const terminal = new Promise<void>(resolve => { settle = resolve; });
    const hook = createRunCheckpointHook({
      projectDirectory: async () => folder, store, runs: { wait: () => terminal, isTerminal: () => false }, warn: vi.fn(),
      onListChanged: projectId => {
        expect(projectId).toBe('project-1');
        reads.push(checkpoints().list().then(list => {
          if (list.status !== 'available') throw new Error('unavailable');
          seen.push({ busy: list.busy, runs: list.checkpoints.map(checkpoint => checkpoint.runId), recorded: Boolean(list.checkpoints[0]?.completedAt) });
        }));
      },
    });
    await hook({ id: 'run-1', projectId: 'project-1', conversationId: 'c', status: 'running' }, { body: { message: 'Go' }, requestAnalyticsContext: null }, async () => {
      await reads[0];
      settle();
    });
    await Promise.all(reads);
    expect(seen).toEqual([{ busy: true, runs: ['run-1'], recorded: false }, { busy: false, runs: ['run-1'], recorded: true }]);
  });
});
