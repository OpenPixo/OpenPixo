import { afterEach, describe, expect, it, vi } from 'vitest';
import { runProjectCheckpointCli } from '../../src/projects/checkpoints-cli.js';

const previousExitCode = process.exitCode;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); process.exitCode = previousExitCode; });

describe('pixo project checkpoint', () => {
  it.each([
    { args: ['list', 'game'], path: '', method: 'GET' },
    { args: ['show', 'game', 'snapshot-1'], path: '/snapshot-1', method: 'GET' },
    { args: ['restore', 'game', 'snapshot-1', '--yes'], path: '/snapshot-1/restore', method: 'POST' },
    { args: ['enable', '--project', 'game', '--yes'], path: '/enable', method: 'POST' },
  ])('routes $args to the shared HTTP API with JSON output', async ({ args, path, method }) => {
    const result = { status: 'available', checkpoints: [], busy: false };
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => new Response(JSON.stringify(result), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli([...args, '--json', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher).toHaveBeenCalledWith(`http://127.0.0.1:19342/api/projects/game/checkpoints${path}`, expect.objectContaining({ method }));
    if (method === 'POST') expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ body: JSON.stringify({ confirmed: true }) });
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toEqual(result);
  });

  it('requires explicit confirmation before enabling or restoring', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['enable', 'game', '--json']);
    expect(fetcher).not.toHaveBeenCalled();
    expect(JSON.parse(String(output.mock.calls[0]?.[0])).error.code).toBe('CHECKPOINT_CONFIRM_REQUIRED');
    expect(process.exitCode).toBe(1);
  });
});

it('forwards an agent token to the same checkpoint API', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', 'pixott_checkpoint');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'available', checkpoints: [] })));
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  await runProjectCheckpointCli(['list', 'game', '--json', '--daemon-url', 'http://127.0.0.1:19342']);
  expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer pixott_checkpoint' }) }));
});

describe('pixo project checkpoint diff / file', () => {
  const fileDiff = { checkpointId: 'snapshot-1', target: 'run_end', path: 'scripts/player.gd', status: 'modified', binary: false, truncated: false,
    additions: 1, deletions: 1, hunks: [{ header: '@@ -1,2 +1,2 @@', lines: [{ kind: 'context', text: 'var a = 1' }, { kind: 'del', text: 'var b = 2' }, { kind: 'add', text: 'var b = 3' }] }] };

  it('calls the diff endpoint with the path and prints the same JSON payload', async () => {
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => Response.json(fileDiff));
    vi.stubGlobal('fetch', fetcher);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['diff', 'game', 'snapshot-1', '--path', 'scripts/player.gd', '--json', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:19342/api/projects/game/checkpoints/snapshot-1/diff?path=scripts%2Fplayer.gd', expect.objectContaining({ method: 'GET' }));
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toEqual(fileDiff);
  });

  it('prints unified diff text without --json', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ checkpointId: 'snapshot-1', target: 'working_tree', truncated: false,
      files: [fileDiff, { path: 'art/hero.png', status: 'added', binary: true, truncated: false, additions: null, deletions: null, hunks: [] }] })));
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['diff', 'game', 'snapshot-1', '--daemon-url', 'http://127.0.0.1:19342']);
    const text = String(output.mock.calls[0]?.[0]);
    expect(text).toContain('# Compared with the current files');
    expect(text).toContain('--- a/scripts/player.gd\n+++ b/scripts/player.gd\n@@ -1,2 +1,2 @@\n var a = 1\n-var b = 2\n+var b = 3\n');
    expect(text).toContain('--- /dev/null\n+++ b/art/hero.png\nBinary file changed');
  });

  it('writes one side of a file to --out', async () => {
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['file', 'game', 'snapshot-1', '--path', 'art/hero.png', '--side', 'before', '--out', '-', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:19342/api/projects/game/checkpoints/snapshot-1/file?path=art%2Fhero.png&side=before', expect.anything());
    expect(Buffer.from(output.mock.calls[0]?.[0] as Uint8Array)).toEqual(Buffer.from([1, 2, 3]));
  });

  it('refuses file without a side', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['file', 'game', 'snapshot-1', '--path', 'a.png', '--out', '-', '--json']);
    expect(fetcher).not.toHaveBeenCalled();
    expect(JSON.parse(String(output.mock.calls[0]?.[0])).error.code).toBe('CHECKPOINT_PATH_INVALID');
    expect(process.exitCode).toBe(1);
  });
});

describe('pixo project checkpoint --run (undo one run of several at once)', () => {
  it('asks for the run scope on show and restore, and says what the undo shares and keeps', async () => {
    const shown = {
      checkpoint: { id: 'snapshot-1', runId: 'run-attack', summary: 'Add attack effects', runChanges: [{ path: 'src/attackFx.ts', status: 'added' }],
        overlap: { runs: [{ runId: 'run-sound', conversationId: 'c2', summary: 'Add sound' }], shared: [], unattributed: [] } },
      currentChanges: [{ path: 'src/attackFx.ts', status: 'added' }, { path: 'src/clash.ts', status: 'modified' }], busy: false, scope: 'run',
      overlapFiles: [{ path: 'src/clash.ts', runIds: ['run-sound'], kind: 'shared' }],
      editedFiles: ['src/attackFx.ts'], mergedFiles: ['src/menu.ts'], mixedFiles: ['src/hud.ts'],
      keptFiles: [{ path: 'src/sound.ts', status: 'added', reason: 'other_run' }, { path: 'notes.txt', status: 'modified', reason: 'user' }, { path: 'art/tile.png', status: 'added', reason: 'unknown' }],
    };
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => Response.json(shown));
    vi.stubGlobal('fetch', fetcher);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const notes = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['show', 'game', 'snapshot-1', '--run', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher.mock.calls[0]?.[0]).toBe('http://127.0.0.1:19342/api/projects/game/checkpoints/snapshot-1?scope=run');
    const said = notes.mock.calls.map(call => String(call[0])).join('');
    expect(said).toContain('Also changed by "Add sound"');
    expect(said).toContain('src/clash.ts');
    expect(said).toContain('Kept as they are (only runs going at the same time changed them): src/sound.ts');
    expect(said).toContain('Kept as they are (changed while no run was going): notes.txt');
    expect(said).toMatch(/none of its steps names them; .*--include-unknown.*: art\/tile\.png/u);
    expect(said).toContain('undoing drops that change too: src/attackFx.ts');
    expect(said).toContain("Only the run's lines go; what else changed in these files stays: src/menu.ts");
    expect(said).toContain('perhaps by the user; undoing drops that change too: src/hud.ts');

    fetcher.mockClear();
    await runProjectCheckpointCli(['restore', 'game', 'snapshot-1', '--run', '--yes', '--json', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ confirmed: true, scope: 'run' }) });
    await runProjectCheckpointCli(['restore', 'game', 'snapshot-1', '--run', '--include-unknown', '--yes', '--json', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ body: JSON.stringify({ confirmed: true, scope: 'run', includeUnknown: true }) });
    await runProjectCheckpointCli(['restore', 'game', 'snapshot-1', '--run', '--keep-unknown', '--yes', '--json', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(fetcher.mock.calls[2]?.[1]).toMatchObject({ body: JSON.stringify({ confirmed: true, scope: 'run', includeUnknown: false }) });

    notes.mockClear();
    fetcher.mockImplementation(async () => Response.json({ checkpoint: shown.checkpoint, backupCheckpoint: { id: 'snapshot-2' }, restoredFiles: [], lostFiles: ['src/hud.ts'] }));
    await runProjectCheckpointCli(['restore', 'game', 'snapshot-1', '--run', '--yes', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(notes.mock.calls.map(call => String(call[0])).join('')).toContain("Changes that may be the user's could not be kept in: src/hud.ts. They are in checkpoint snapshot-2");

    notes.mockClear();
    fetcher.mockImplementation(async () => Response.json({ ...shown, keptFiles: [], unknownFiles: ['src/clash.ts'] }));
    await runProjectCheckpointCli(['show', 'game', 'snapshot-1', '--run', '--daemon-url', 'http://127.0.0.1:19342']);
    expect(notes.mock.calls.map(call => String(call[0])).join('')).toMatch(/none of its steps names them; undoing puts them back too unless restore --run --keep-unknown.*: src\/clash\.ts/u);
  });

  it('refuses --run where it means nothing', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await runProjectCheckpointCli(['list', 'game', '--run', '--json']);
    expect(fetcher).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });
});
