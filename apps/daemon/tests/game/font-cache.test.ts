import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';

const run = promisify(execFile), daemon = path.resolve(import.meta.dirname, '../..');
let home: string;
beforeEach(async () => { home = await mkdtemp(path.join(tmpdir(), 'pixo-fonts-')); });
afterEach(() => rm(home, { recursive: true, force: true }));

/** Draws a word in a process of its own, whose user has this home. Fontconfig looks for it only once. */
async function draw(): Promise<string> {
  const code = `const { writeFontCache } = await import(${JSON.stringify(pathToFileURL(path.join(daemon, 'src/game/font-cache.ts')).href)}); await writeFontCache(); console.log('{}');`;
  const { stdout, stderr } = await run(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: daemon, windowsHide: true, env: { ...process.env, USERPROFILE: home, HOME: home, XDG_CACHE_HOME: '' } });
  expect(stdout.trim()).toBe('{}');
  return stderr;
}

it.runIf(process.platform === 'win32')('keeps the output of a sandboxed command clean once the cache was written', { timeout: 60_000 }, async () => {
  const local = path.join(home, 'AppData', 'Local'), cache = path.join(local, 'fontconfig');
  await mkdir(local, { recursive: true });
  // Files in the place of both cache folders: nothing can be written there, as in an agent's sandbox.
  await writeFile(cache, ''); await writeFile(path.join(home, '.cache'), '');
  expect(await draw()).toContain('No writable cache directories');
  await rm(cache);
  expect(await draw()).toBe('');
  const files = (await readdir(path.join(cache, 'cache'))).filter(file => file.includes('.cache-'));
  expect(files.length).toBeGreaterThan(0);
  // From now on it is only read.
  for (const file of files) await chmod(path.join(cache, 'cache', file), 0o444);
  await run('icacls', [cache, '/deny', `${process.env.USERNAME}:(OI)(CI)(W)`], { windowsHide: true });
  try { expect(await draw()).toBe(''); } finally { await run('icacls', [cache, '/remove:d', process.env.USERNAME!], { windowsHide: true }); for (const file of files) await chmod(path.join(cache, 'cache', file), 0o666); }
});
