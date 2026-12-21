import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { concurrentRunsFor, concurrentRunsWarning } from '../../src/projects/concurrent-runs.js';
import { clearRunFileWrites, noteRunFileWrites, projectRelativeWritePath, reportedRunFileWrites, reportedWriteKeys, writePathKey } from '../../src/projects/run-file-writes.js';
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
