import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { concurrentRunsFor, concurrentRunsWarning } from '../../src/projects/concurrent-runs.js';
import { clearRunFileWrites, createRunSteps, filesNamedInSteps, noteRunFileWrites, noteRunStep, projectRelativeWritePath, reportedRunFileWrites, reportedWriteKeys, writePathKey } from '../../src/projects/run-file-writes.js';
import { ownRunTouchedPaths } from '../../src/run-artifact-fs.js';

const root = path.resolve('/games/hebing');
afterEach(() => clearRunFileWrites());

describe('a run\'s own writes', () => {
  it('joins the agent\'s tool writes with what the daemon wrote for the run', () => {
    noteRunFileWrites('run-sound', [path.join(root, 'public', 'assets', 'audio', 'sfx', 'clash.mp3')]);
    noteRunFileWrites(null, [path.join(root, 'nobody.txt')]);
    expect(reportedRunFileWrites({ id: 'run-sound', sideEffectLedger: { writtenFilePaths: new Set([path.join(root, 'src', 'sound.ts')]) } }))
      .toEqual([path.join(root, 'src', 'sound.ts'), path.join(root, 'public', 'assets', 'audio', 'sfx', 'clash.mp3')]);
    expect(reportedRunFileWrites({ id: 'run-other' })).toEqual([]);
  });

  it('reads absolute and folder-relative paths as project files, and nothing outside the project', () => {
    expect(projectRelativeWritePath([root], path.join(root, 'src', 'ui', 'clash.ts'))).toBe('src/ui/clash.ts');
    expect(projectRelativeWritePath([root], 'src/ui/clash.ts')).toBe('src/ui/clash.ts');
    expect(projectRelativeWritePath([root], './src/a.ts')).toBe('src/a.ts');
    expect(projectRelativeWritePath([root], path.resolve('/elsewhere/a.ts'))).toBeNull();
    expect(projectRelativeWritePath([root], '../a.ts')).toBeNull();
    expect(reportedWriteKeys([root], [path.join(root, 'src', 'A.ts'), 'src/b.ts'])).toEqual(new Set([writePathKey('src/A.ts'), writePathKey('src/b.ts')]));
  });

  it('keeps only the run\'s own files of a folder diff it shared with another run', () => {
    const touched = [path.join(root, 'src', 'ui', 'attackFx.png'), path.join(root, 'src', 'ui', 'monster.png'), path.join(root, 'index.html')];
    expect(ownRunTouchedPaths(touched, root, [path.join(root, 'src', 'ui', 'attackFx.png'), 'index.html']))
      .toEqual([path.join(root, 'src', 'ui', 'attackFx.png'), path.join(root, 'index.html')]);
  });

  it('warns on `pixo run start` when another run of the project is going', () => {
    expect(concurrentRunsWarning([{ runId: 'run-sound', conversationId: 'conversation-2' }]))
      .toMatch(/^\[run\] warning: another run is already working in this project: run-sound \(conversation conversation-2\)\./u);
    expect(concurrentRunsWarning([{ runId: 'a', conversationId: null }, { runId: 'b', conversationId: null }])).toContain('2 other runs are');
  });

  it('lists the project\'s other active runs for the run-create answer', () => {
    const asked: unknown[] = [];
    const runs = { list: (filter: { projectId: string; status: string }) => {
      asked.push(filter);
      return [{ id: 'run-new', conversationId: 'c1' }, { id: 'run-sound', conversationId: 'c2' }, { id: 'run-motion' }];
    } };
    expect(concurrentRunsFor(runs, { id: 'run-new', projectId: 'hebing' })).toEqual([
      { runId: 'run-sound', conversationId: 'c2' }, { runId: 'run-motion', conversationId: null },
    ]);
    expect(asked).toEqual([{ projectId: 'hebing', status: 'active' }]);
    expect(concurrentRunsFor(runs, { id: 'run-new', projectId: null })).toEqual([]);
  });
});

describe('the files a run\'s steps name', () => {
  type Status = 'added' | 'modified' | 'deleted';
  async function named(calls: [name: string, input: unknown][], files: Record<string, Status>, folder = root, written: string[] = []): Promise<string[]> {
    const steps = createRunSteps();
    calls.forEach(([name, input], index) => noteRunStep(steps, { type: 'tool_use', id: `call-${index}`, name, input }));
    const changes = Object.entries(files).map(([file, status]) => ({ path: file, status }));
    return [...await filesNamedInSteps([folder], changes, reportedWriteKeys([folder], written), steps)];
  }
  const inCommand = (command: string, files: Record<string, Status>) => named([['Bash', { command }]], files);
  /** As Codex reports a command on Windows. */
  const codex = (script: string) => `"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command '${script.replaceAll("'", `'"'"'`)}'`;

  it.each([
    ['a command with its path', 'magick logo.svg art/icon.png', 'art/icon.png'],
    ['a command with its name in another folder', 'cd art && magick logo.svg icon.png', 'art/icon.png'],
    ['a redirected output', 'cat a.txt b.txt > notes/all.txt', 'notes/all.txt'],
    ['PowerShell that writes', codex(`$p = Join-Path (Get-Location) 'src\\menu.ts'; $s = [IO.File]::ReadAllText($p); [IO.File]::WriteAllText($p, $s.Replace('a', 'b'))`), 'src/menu.ts'],
    ['PowerShell through a pipe', codex(`(Get-Content src/menu.ts) -replace 'a','b' | Set-Content src/menu.ts`), 'src/menu.ts'],
    ['an edit in place', `sed -i 's/a/b/' src/menu.ts`, 'src/menu.ts'],
    ['a script given to an interpreter', `python - <<'EOF'\nopen('data/level.json', 'w').write('1')\nEOF`, 'data/level.json'],
    ['a program behind a variable', '& $env:PIXO_NODE_BIN $env:PIXO_BIN asset resize art/hero.png --out art/hero-small.png', 'art/hero-small.png'],
    ['an install', 'pnpm add phaser', 'package.json'],
  ])('finds a file in %s', async (_what, command, file) => {
    expect(await inCommand(command, { [file]: 'modified' })).toEqual([writePathKey(file)]);
  });

  it.each([
    ['prints it', codex(`Get-Content src/menu.ts | Select-Object -First 20; git diff --stat src/menu.ts`)],
    ['searches it', `rg -n "start" src/menu.ts || grep -n start src/menu.ts 2>/dev/null`],
    ['prints part of it', `sed -n '1,80p' src/menu.ts && git status --short src/menu.ts`],
    ['reads it beside other work', `cat src/menu.ts; npm test`],
    ['names one of the same name elsewhere', 'node tools/build.mjs src/title/menu.ts'],
    ['names a longer file', 'node tools/build.mjs old-menu.ts menu.ts.bak'],
    ['only writes about it', `cat > docs/plan.md <<'EOF'\nChange src/menu.ts next.\nEOF`],
  ])('does not take a file for the run\'s when a command %s', async (_what, command) => {
    expect(await inCommand(command, { 'src/menu.ts': 'modified' })).toEqual([]);
  });

  it('takes a deleted or moved folder or pattern for the files in it, not for an edit of one', async () => {
    const files = { 'old/a.png': 'deleted', 'old/deep/b.png': 'deleted', 'old/kept.txt': 'modified', 'other/c.png': 'deleted' } as const;
    expect(await inCommand('rm -rf old', files)).toEqual(['old/a.png', 'old/deep/b.png']);
    expect(await inCommand(codex(`Remove-Item old/*.png`), files)).toEqual(['old/a.png']);
    expect(await inCommand('ls old', files)).toEqual([]);
  });

  it('reads the script that the run wrote and ran, and counts what the engine keeps beside a file', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'openpixo-steps-'));
    try {
      await mkdir(path.join(folder, 'tools'));
      await writeFile(path.join(folder, 'tools', 'draw.py'), `for name in ('sun', 'moon'):\n    save('art/sky.png')\n`);
      const files = { 'tools/draw.py': 'added', 'art/sky.png': 'added', 'art/sky.png.import': 'added', 'art/tile-1.png': 'added' } as const;
      expect(await named([['Bash', { command: 'python tools/draw.py' }]], files, folder, ['tools/draw.py'])).toEqual(['tools/draw.py', 'art/sky.png', 'art/sky.png.import']);
      // Written, but never run.
      expect(await named([['Bash', { command: 'npm test' }]], files, folder, ['tools/draw.py'])).toEqual([]);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });

  it('counts an edit until it fails, and never what an edit or a reading tool says', async () => {
    const steps = createRunSteps();
    const call = (id: string, name: string, input: unknown) => noteRunStep(steps, { type: 'tool_use', id, name, input });
    call('1', 'Edit', { file_path: 'src/a.ts', old_string: `load('art/hero.png')`, new_string: `load('art/hero-2.png')` });
    call('2', 'write', { filePath: 'src/b.ts', content: 'art/hero.png' });
    call('3', 'apply_patch', { patchText: '*** Begin Patch\n*** Update File: src/c.ts\n@@\n-art/hero.png\n*** Delete File: src/d.ts\n*** End Patch' });
    call('4', 'Read', { file_path: 'art/hero.png' });
    noteRunStep(steps, { type: 'tool_in_flight', id: '5', name: 'Edit', input: { file_path: 'src/e.ts' } });
    noteRunStep(steps, { type: 'tool_result', toolUseId: '1', content: 'not found', isError: true });
    expect([...steps.edits.values()].flat()).toEqual(['src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
    expect(await filesNamedInSteps([root], [{ path: 'art/hero.png', status: 'modified' }], new Set(), steps)).toEqual(new Set());
  });
});
