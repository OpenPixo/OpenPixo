import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { prepareGodotExecutable } from './godot-smoke.js';

it.runIf(process.platform === 'win32')('runs the .NET editor with its assemblies in scratch when Windows denies changing into the original API directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-godot-smoke-'));
  const install = path.join(root, 'install');
  const scratch = path.join(root, 'scratch');
  const api = path.join('GodotSharp', 'Api', 'Debug');
  const editor = path.join(install, 'Godot_v4.7.1-stable_mono_win64.exe');
  try {
    await mkdir(path.join(install, api), { recursive: true });
    await mkdir(scratch);
    await writeFile(editor, 'editor');
    await writeFile(path.join(install, api, 'GodotSharp.dll'), 'assemblies');
    const cwd = process.cwd();
    expect(await prepareGodotExecutable(editor, scratch)).toBe(editor);
    expect(process.cwd()).toBe(cwd);

    // Reading the DLL still works. Godot checks the directory with SetCurrentDirectoryW.
    const chdir = process.chdir.bind(process);
    vi.spyOn(process, 'chdir').mockImplementation(dir => {
      if (dir === path.join(install, api)) throw Object.assign(new Error('Access denied'), { code: 'EPERM' });
      chdir(dir);
    });
    const prepared = await prepareGodotExecutable(editor, scratch);
    expect(prepared.startsWith(scratch + path.sep)).toBe(true);
    expect(await readFile(prepared, 'utf8')).toBe('editor');
    expect(await readFile(path.join(path.dirname(prepared), api, 'GodotSharp.dll'), 'utf8')).toBe('assemblies');
    expect(process.cwd()).toBe(cwd);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

afterEach(() => { vi.restoreAllMocks(); });
