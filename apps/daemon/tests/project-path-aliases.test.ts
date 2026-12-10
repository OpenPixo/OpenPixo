import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isProjectFileVersionPath } from '../src/project-file-versions.js';
import { isReservedProjectFilePath } from '../src/project-reserved-paths.js';
import {
  readProjectFile,
  resolveProjectDeletePath,
  resolveProjectFilePath,
  resolveProjectWritePath,
  validateProjectPath,
} from '../src/projects.js';

/**
 * NTFS ignores case, and Windows gives most names an 8.3 short alias (`.git` → `GIT~1`).
 * A name that only differs from a hidden or reserved folder by spelling still reaches it,
 * so the rules must hold for the spelling the file system resolves, not just the one asked for.
 */

/** The 8.3 alias Windows gave `dir`'s last segment, or null where there is none. */
function shortName(dir: string): string | null {
  if (process.platform !== 'win32') return null;
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${dir}") do @echo %~snxI"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
  });
  const out = result.status === 0 ? result.stdout.trim() : '';
  return out && out.toLowerCase() !== path.basename(dir).toLowerCase() ? out : null;
}

describe('reserved folder names in any spelling', () => {
  it('treats a reserved segment as reserved whatever its case', () => {
    for (const name of ['.File-Versions/a.html/v1.json', '.FILE-VERSIONS/x', 'sub/.Live-Artifacts/x', '.file-versions./x']) {
      expect(isReservedProjectFilePath(name), name).toBe(true);
      expect(() => validateProjectPath(name), name).toThrow(/reserved/);
    }
    expect(isProjectFileVersionPath('.File-Versions/a.html/v1.json')).toBe(true);
    expect(isReservedProjectFilePath('file-versions/x')).toBe(false);
  });
});

describe('8.3 short names of hidden and reserved folders', () => {
  let root = '';
  const projectId = 'alias-project';

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'pixo-alias-')));
  });

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('refuses a hidden folder of an imported project reached by its short name', async (context) => {
    const baseDir = path.join(root, 'game');
    await mkdir(path.join(baseDir, '.git'), { recursive: true });
    await writeFile(path.join(baseDir, '.git', 'config'), '[remote] url=secret');
    const alias = shortName(path.join(baseDir, '.git'));
    if (!alias) return context.skip();
    const metadata = { baseDir };
    await expect(readProjectFile(root, projectId, `${alias}/config`, metadata)).rejects.toThrow(/hidden/);
    await expect(resolveProjectFilePath(root, projectId, `${alias}/config`, metadata)).rejects.toThrow(/hidden/);
    await expect(resolveProjectDeletePath(root, projectId, `${alias}/config`, metadata)).rejects.toThrow(/hidden/);
    await expect(resolveProjectWritePath(root, projectId, `${alias}/hooks/pre-commit`, metadata)).rejects.toThrow(/hidden/);
  });

  it('refuses the version store reached by its short name', async (context) => {
    const projectDir = path.join(root, projectId);
    const store = path.join(projectDir, '.file-versions');
    await mkdir(store, { recursive: true });
    await writeFile(path.join(store, 'manifest.json'), '{}');
    const alias = shortName(store);
    if (!alias) return context.skip();
    await expect(resolveProjectWritePath(root, projectId, `${alias}/manifest.json`)).rejects.toThrow(/reserved/);
    await expect(readProjectFile(root, projectId, `${alias}/manifest.json`)).rejects.toThrow(/reserved/);
    expect(await readFile(path.join(store, 'manifest.json'), 'utf8')).toBe('{}');
  });

  it('still serves an ordinary file of an imported project', async () => {
    const baseDir = path.join(root, 'game');
    await mkdir(path.join(baseDir, 'src'), { recursive: true });
    await writeFile(path.join(baseDir, 'src', 'main.js'), 'ok');
    const file = await readProjectFile(root, projectId, 'src/main.js', { baseDir });
    expect(file.buffer.toString()).toBe('ok');
  });
});
