// Starting a program blocks the daemon for about 10 ms per megabyte on Windows, so a large agent
// program is started by cmd.exe instead. The agent must not notice: same arguments, stdin, output,
// exit code, and it still ends with the run.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { spawnAgentProcess, type SpawnAgentProcessRequest } from '../../src/runtimes/agent-process.js';
import { closeAgentProcessJob, resetWindowsJobHelperForTests } from '../../src/runtimes/windows-job.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const ECHO = `
let body = '';
process.stdin.on('data', (chunk) => { body += chunk; });
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({ pid: process.pid, args: process.argv.slice(2), body, cwd: process.cwd() }));
  process.exitCode = 7;
});
`;
const dirs: string[] = [];
function folder(name = 'pixo agent start & (one) '): string {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  dirs.push(dir);
  return dir;
}
/** node.exe itself is the large program: about 90 MB. */
function start(args: string[], over: Partial<SpawnAgentProcessRequest> = {}) {
  const dir = folder();
  const script = path.join(dir, 'echo.cjs');
  writeFileSync(script, ECHO);
  vi.mocked(spawn).mockClear();
  const { child } = spawnAgentProcess({
    command: process.execPath, args: [script, ...args], env: process.env, cwd: dir, stdin: 'pipe', runDir: path.join(dir, 'run'), runId: 'start-test', ...over,
  });
  return { child, dir, command: String(vi.mocked(spawn).mock.calls[0]?.[0]) };
}
async function outcome(child: ChildProcess): Promise<{ code: number | null; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  child.stdout!.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr!.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { code, stdout, stderr };
}
const throughCmd = (command: string) => /(?:^|[\\/])cmd\.exe$/iu.test(command);

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
afterAll(() => resetWindowsJobHelperForTests());

describe.skipIf(process.platform !== 'win32')('starting a large agent program on Windows', () => {
  it('lets cmd.exe do the slow part, and hands over everything unchanged', async () => {
    const args = [
      '', 'plain', 'two words', 'C:\\Games\\My Game\\', 'back\\\\slashes\\', 'say "hi"', '\\"', 'a\\\\"b c\\', '^caret^', 'a&b|c<d>e', '(x)', '!name!', "it's", '山海 游戏',
      '--settings', JSON.stringify({ permissions: { deny: ['write_file(*)', 'run_command(*)', 'mcp(*)'] } }),
      '-c', 'sandbox_mode="danger-full-access"', '-c', 'mcp_servers.x={command="C:\\\\a b\\\\n.exe",args=["-y"]}', 'tab\there', '*', '?', ';,=',
    ];
    const { child, command, dir } = start(args);
    expect(throughCmd(command)).toBe(true);
    child.stdin!.end('first line\r\nsecond "line" %PATH% 山海');
    const { code, stdout, stderr } = await outcome(child);
    expect(stderr).toBe('');
    expect(JSON.parse(stdout)).toMatchObject({ args, body: 'first line\r\nsecond "line" %PATH% 山海', cwd: dir });
    expect(code).toBe(7);
  }, 30_000);

  it('hands a whole prompt over as a file', async () => {
    const prompt = `${'context line\n'.repeat(20_000)}the request`;
    const { child, command } = start([], { stdin: { prompt } });
    expect(throughCmd(command)).toBe(true);
    expect(JSON.parse((await outcome(child)).stdout).body).toBe(prompt);
  }, 30_000);

  it('stops the agent itself when the run is stopped at once', async () => {
    const { child, command } = start([]);
    expect(throughCmd(command)).toBe(true);
    const done = outcome(child);
    // Before the agent wrote anything, most likely while cmd.exe is still starting it.
    expect(await closeAgentProcessJob(child)).toBe('closed');
    // Its pipes close only when every process holding them is gone.
    const { stdout } = await done;
    expect(stdout).toBe('');
  }, 30_000);

  it('starts the program itself where cmd.exe could change what arrives', async () => {
    for (const args of [['two\nlines'], ['100%PATH%'], ['x'.repeat(8_200)]]) {
      const { child, command } = start(args);
      expect(command).toBe(process.execPath);
      child.stdin!.end();
      expect(JSON.parse((await outcome(child)).stdout).args).toEqual(args);
    }
  }, 30_000);

  it('starts a program itself in a network folder, where cmd.exe would run it in the Windows folder', () => {
    vi.mocked(spawn).mockImplementationOnce(() => { throw new Error('not started in this test'); });
    expect(() => start([], { cwd: '\\\\server\\games\\one' })).toThrow('not started in this test');
    expect(vi.mocked(spawn).mock.calls[0]?.[0]).toBe(process.execPath);
  });

  it('starts a small program itself, and a missing one still says so', async () => {
    const dir = folder();
    mkdirSync(path.join(dir, 'bin'));
    const missing = start([], { command: path.join(dir, 'bin', 'agent.exe') });
    const error = await new Promise<NodeJS.ErrnoException>((resolve) => missing.child.once('error', resolve));
    expect(error.code).toBe('ENOENT');
    const small = start([], { command: path.join(process.env.SystemRoot!, 'System32', 'where.exe'), args: ['/?'], stdin: 'ignore' });
    expect(small.command).toMatch(/where\.exe$/iu);
    await outcome(small.child);
  }, 30_000);

  it('starts the program itself where the PC does not let cmd.exe run anything', async () => {
    // A program that answers nothing we asked stands in for a cmd.exe that a school switched off.
    vi.stubEnv('ComSpec', path.join(process.env.SystemRoot!, 'System32', 'where.exe'));
    try {
      const { child, command } = start(['one']);
      expect(command).toBe(process.execPath);
      child.stdin!.end();
      expect(JSON.parse((await outcome(child)).stdout).args).toEqual(['one']);
    } finally { vi.unstubAllEnvs(); }
  }, 30_000);

  it('starts the program itself once agent processes cannot be kept in a job', async () => {
    resetWindowsJobHelperForTests({ command: path.join(tmpdir(), 'pixo-no-such-dir', 'powershell.exe') });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const first = start([]);
      first.child.stdin!.end();
      await outcome(first.child);
      const second = start([]);
      expect(second.command).toBe(process.execPath);
      second.child.stdin!.end();
      await outcome(second.child);
    } finally {
      warn.mockRestore();
      resetWindowsJobHelperForTests();
    }
  }, 30_000);
});
