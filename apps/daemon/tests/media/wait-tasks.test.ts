import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseMediaWaitSeconds, waitForMediaTasks } from '../../src/media/wait-tasks.js';

/**
 * 2026-12-27, two full Codex builds: about a quarter of everything the agent re-read went to
 * requests that only asked whether one picture was finished. One command now waits for all.
 */
type Snapshot = Record<string, unknown>;

let server: http.Server;
let url = '';
let tasks: Record<string, Snapshot[]> = {};
let ordered = 0;
let authorization: string | undefined;

beforeEach(async () => {
  tasks = {}; ordered = 0; authorization = undefined;
  server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      authorization = req.headers.authorization;
      const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url?.endsWith('/media/generate')) { ordered++; json(202, { taskId: 't1', status: 'queued' }); return; }
      const id = /\/tasks\/([^/]+)\/wait$/u.exec(req.url ?? '')?.[1];
      const states = id ? tasks[id] : undefined;
      if (!states) { json(404, { error: 'task not found' }); return; }
      json(200, states.length > 1 ? states.shift() : states[0]);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

const running = { status: 'running', progress: ['still drawing'], nextSince: 1 };
const done = (name: string, more: Snapshot = {}) => ({ status: 'done', file: { name, ...more } });

async function wait(taskIds: string[], waitMs = 5_000) {
  let out = '', err = '';
  const code = await waitForMediaTasks({ daemonUrl: url, taskIds, waitMs, platform: 'win32',
    headers: { authorization: 'Bearer tool' }, stdout: text => { out += text; }, stderr: text => { err += text; } });
  return { code, err, lines: out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Snapshot) };
}

describe('waiting for several pictures at once', () => {
  it('ends when the last one is written, with one line for each and no progress text', async () => {
    tasks = { a: [running, running, done('a.png')], b: [done('b.png')] };
    const { code, lines, err } = await wait(['a', 'b', 'a']);
    expect(code).toBe(0);
    expect(lines).toEqual([
      { taskId: 'b', status: 'done', file: { name: 'b.png' } },
      { taskId: 'a', status: 'done', file: { name: 'a.png' } },
    ]);
    expect(err).toBe('');
    expect(authorization).toBe('Bearer tool');
  });

  it('keeps waiting for the others when one fails, and says why it failed', async () => {
    const error = { code: 'safety_rejection', message: 'refused', nextStep: 'change-prompt' };
    tasks = { a: [running, done('a.png')], b: [{ status: 'failed', error }] };
    const { code, lines } = await wait(['a', 'b']);
    expect(code).toBe(5);
    expect(lines).toContainEqual({ taskId: 'b', status: 'failed', error });
    expect(lines).toContainEqual({ taskId: 'a', status: 'done', file: { name: 'a.png' } });
  });

  it('never counts a stand-in file or a forgotten task as a picture', async () => {
    tasks = { a: [done('a.png', { providerError: 'no provider' })] };
    expect((await wait(['a', 'gone'])).code).toBe(5);
    expect((await wait(['a', 'gone'])).lines).toContainEqual(expect.objectContaining({ taskId: 'gone', status: 'failed' }));
  });

  it('hands over only the unfinished ones, in one command PowerShell can run', async () => {
    tasks = { a: [done('a.png')], b: [running], c: [running] };
    const { code, lines, err } = await wait(['a', 'b', 'c'], 600);
    expect(code).toBe(2);
    expect(lines).toContainEqual({ taskId: 'b', status: 'running' });
    expect(err).toContain('& $env:PIXO_NODE_BIN $env:PIXO_BIN media wait b c`');
  });

  it('says so when the daemon is gone', async () => {
    const { code } = { code: await waitForMediaTasks({ daemonUrl: 'http://127.0.0.1:1', taskIds: ['a', 'b'], waitMs: 1_000, stdout: () => {}, stderr: () => {} }) };
    expect(code).toBe(3);
  });
});

describe('--wait', () => {
  it('takes whole or part seconds and refuses anything else', () => {
    expect(parseMediaWaitSeconds(undefined, 25)).toBe(25);
    expect(parseMediaWaitSeconds('0', 25)).toBe(0);
    expect(parseMediaWaitSeconds('110', 25)).toBe(110);
    for (const bad of ['-1', 'soon', '', '99999']) expect(() => parseMediaWaitSeconds(bad, 25)).toThrow('--wait');
    expect(() => parseMediaWaitSeconds('0', 120, 1)).toThrow('--wait');
  });

  const cli = (args: string[]) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../../src/cli.ts', import.meta.url)), 'media', ...args, '--daemon-url', url],
      { cwd: fileURLToPath(new URL('../..', import.meta.url)), env: { ...process.env, PIXO_PROJECT_ID: 'p1', PIXO_TOOL_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  const order = ['generate', '--surface', 'image', '--model', 'gpt-image-2', '--prompt', 'a slime'];

  it('orders a picture and comes straight back with its task', async () => {
    tasks = { t1: [running] };
    const { code, stdout, stderr } = await cli([...order, '--wait', '0']);
    expect(code).toBe(0);
    expect(JSON.parse(stdout.trim().split('\n').at(-1)!)).toMatchObject({ taskId: 't1', status: 'running' });
    expect(stderr).not.toContain('still running after');
  });

  it('orders nothing when the wait makes no sense', async () => {
    expect((await cli([...order, '--wait', 'later'])).code).toBe(2);
    expect(ordered).toBe(0);
  });

  it('waits for several tasks from the command line', async () => {
    tasks = { a: [done('a.png')], b: [done('b.png')] };
    const { code, stdout } = await cli(['wait', 'a', 'b', '--wait', '20']);
    expect(code).toBe(0);
    expect(stdout.trim().split('\n').map(line => JSON.parse(line).taskId).sort()).toEqual(['a', 'b']);
  });
});
