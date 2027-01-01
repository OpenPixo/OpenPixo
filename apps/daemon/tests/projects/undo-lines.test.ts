import { describe, expect, it } from 'vitest';
import { createRunSteps, knownEdits, noteRunStep, rewritesUnnamedFiles } from '../../src/projects/run-file-writes.js';
import { replayEdits, sameLines, withEndingsOf } from '../../src/projects/undo-lines.js';

describe('replaying what an agent said it edited', () => {
  const replace = (from: string, to: string, all = false) => ({ replace: [{ from, to, all }] });

  it('gives up where an edit does not fit exactly one place', () => {
    expect(replayEdits('a\r\nb\r\n', [replace('a\nb', 'c')])).toEqual({ text: 'c\n', sure: true });
    expect(replayEdits('a\na\n', [replace('a', 'b')])).toBeNull();
    expect(replayEdits('a\na\n', [replace('a', 'b', true)])).toEqual({ text: 'b\nb\n', sure: true });
    expect(replayEdits('a\n', [replace('by hand', 'b')])).toBeNull();
  });

  it('finds a patch by its lines, and is not sure where only its line number says which', () => {
    // The lines above it were there when the agent made the patch, not before the run.
    expect(replayEdits('x\none\ny\n', [{ patch: '@@ -5,2 +5,2 @@\n x\n-one\n+two\n' }])).toEqual({ text: 'x\ntwo\ny\n', sure: true });
    expect(replayEdits('one\none\n', [{ patch: '@@ -2 +2 @@\n-one\n+two\n' }])).toEqual({ text: 'one\ntwo\n', sure: false });
    expect(replayEdits('one\n', [{ patch: '@@ -1 +1 @@\n-other\n+two\n' }])).toBeNull();
    expect(replayEdits('one', [{ patch: '@@ -1 +1 @@\n-one\n\\ No newline at end of file\n+two\n' }])).toEqual({ text: 'two', sure: true });
  });

  it('compares the lines alone, and ends each as it was', () => {
    expect(sameLines('\xef\xbb\xbfa \r\nb\r\n', 'a\nb')).toBe(true);
    expect(sameLines('a\nb', 'a\nc')).toBe(false);
    expect(withEndingsOf('a\nb\nc\n', ['a\r\nb\n', 'b\r\nc\r\n'])).toBe('a\r\nb\nc\r\n');
  });

  it('knows a file only when every edit of it is spelled out', () => {
    const steps = createRunSteps();
    const edit = (id: string, input: Record<string, unknown>) => noteRunStep(steps, { type: 'tool_use', id, name: 'Edit', input });
    // Claude's and OpenCode's names for the same.
    edit('1', { file_path: 'a.gd', old_string: 'x', new_string: 'y' });
    edit('2', { filePath: 'a.gd', oldString: 'y', newString: 'z', replaceAll: true });
    edit('3', { file_path: 'b.gd', old_string: 'x', new_string: 'y' });
    edit('4', { file_path: 'b.gd' });
    edit('5', { file_path: 'a.gd', old_string: 'z', new_string: 'failed' });
    noteRunStep(steps, { type: 'tool_result', toolUseId: '5', isError: true });
    const folder = process.platform === 'win32' ? 'C:\\game' : '/game';
    expect([...knownEdits([folder], steps)]).toEqual([['a.gd', [replace('x', 'y'), replace('y', 'z', true)]]]);
  });

  it.each([
    ['npx prettier --write .', true], ['gdformat src', true], ['git checkout -- .', true], ['sed -i s/a/b/ src/*.gd', true], ['python -c "import os; os.walk(1)"', true],
    ['npm test', false], ['godot --headless --quit', false], ['git status', false], ['git log --format=%h', false],
  ])('tells a command that can rewrite files without naming them: %s', (command, rewrites) => {
    const steps = createRunSteps();
    noteRunStep(steps, { type: 'tool_use', id: '1', name: 'Bash', input: { command } });
    expect(rewritesUnnamedFiles(steps, 'src/menu.gd')).toBe(rewrites);
  });
});

it.each([
  ["$e = [Text.UTF8Encoding]::new($false); foreach ($p in (git ls-files -m -- 'art/*.import')) { [IO.File]::WriteAllText($p, 'x', $e) }", false],
  ["python -c \"import glob; [fix(p) for p in glob.glob('**/*.import')]\"", true],
  ['dos2unix art/**/*.import', false],
  ['dos2unix *.import src/*.gd', true],
  ['dos2unix src/*.gd*', true],
  ['dos2unix src/m*.gd', true],
  ['dos2unix src/*', true],
])('a pattern for another kind of file leaves this one out: %s', (command, rewrites) => {
  const steps = createRunSteps();
  noteRunStep(steps, { type: 'tool_use', id: '1', name: 'Bash', input: { command } });
  expect(rewritesUnnamedFiles(steps, 'src/menu.gd')).toBe(rewrites);
});
