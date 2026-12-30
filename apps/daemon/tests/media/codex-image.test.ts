import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateCodexImages, generateCodexImageFiles, removeCodexImageWorkdir, type CodexImageError, type CodexImageOptions } from '../../src/media/codex-image.js';
import { mediaTaskErrorFromFailure } from '../../src/media/task-error.js';

const fixture = fileURLToPath(new URL('../fixtures/codex-image-cli.ts', import.meta.url));
let root: string;
let executable: string;
let recordFile: string;
let mode: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'pixo-t6-codex-'));
  recordFile = path.join(root, 'record.json');
  mode = '';
  executable = path.join(root, process.platform === 'win32' ? 'fake codex.cmd' : 'fake-codex');
  await writeFile(executable, process.platform === 'win32'
    ? '@echo off\r\n"' + process.execPath + '" "' + fixture + '" %*\r\n'
    : '#!/bin/sh\nexec "' + process.execPath + '" "' + fixture + '" "$@"\n', { mode: 0o755 });
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});
function options(extra: Partial<CodexImageOptions> = {}): CodexImageOptions {
  return { dataRoot: path.join(root, 'data'), prompt: 'pixel art sword', resolveRuntime: async () => ({
    status: { available: true, keyless: true }, executable,
    env: { ...process.env, NODE_OPTIONS: '', CODEX_HOME: path.join(root, 'codex-home'),
      T6_CODEX_MODE: mode, T6_CODEX_RECORD: recordFile },
  }), ...extra };
}
const record = async () => JSON.parse(await readFile(recordFile, 'utf8'));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('Codex image CLI adapter (fake executable only)', () => {
  it('generates an image in a fresh read-only working directory under the resolved data root', async () => {
    const images = await generateCodexImages(options());
    expect(images).toHaveLength(1);
    expect(images[0]!.bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const invocation = await record();
    expect(invocation.args).toEqual(['exec', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--json', '--color', 'never',
      '-c', 'project_doc_max_bytes=0', '-c', 'skills.include_instructions=false', '-c', 'agents.enabled=false',
      '--disable', 'plugins', '--disable', 'apps', '-c', 'model_reasoning_effort="low"', '-C', invocation.cwd, '-']);
    expect(invocation.cwd.startsWith(path.join(root, 'data', 'tmp', 'codex-image') + path.sep)).toBe(true);
    expect(invocation.entries).toEqual([]);
    expect(invocation.dataRoot).toBe(path.join(root, 'data'));
    expect(await readdir(path.dirname(invocation.cwd))).toEqual([]);
  });
  // 2026-12-23: 73 picture jobs for three small games left 613 MB of session files in the user's Codex
  // folder. Each one kept the picture as text, and nothing ever opens them again.
  it('leaves no session file behind in the user\'s Codex folder', async () => {
    await generateCodexImages(options());
    expect((await record()).args.slice(0, 2)).toEqual(['exec', '--ephemeral']);
  });
  // Checked on codex-cli 0.177.4 only: should another version save no picture without a session, one
  // picture is lost, not every picture.
  it('lets Codex keep its session again after a job that said DONE but left no picture', async () => {
    vi.resetModules();
    const fresh = await import('../../src/media/codex-image.js');
    mode = 'none';
    await expect(fresh.generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_IMAGE_NO_OUTPUT' });
    expect((await record()).args).toContain('--ephemeral');
    mode = '';
    expect(await fresh.generateCodexImages(options())).toHaveLength(1);
    expect((await record()).args).not.toContain('--ephemeral');
  });
  // 2026-12-21: a busy working folder on Windows turned a finished image into a failed task.
  it('retries removing its working folder and never fails the job over it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const calls: unknown[] = [];
    const busy = Object.assign(new Error('EBUSY: resource busy or locked, rmdir'), { code: 'EBUSY' });
    await expect(removeCodexImageWorkdir('run-x', (async (...args: unknown[]) => { calls.push(args); throw busy; }) as never))
      .resolves.toBeUndefined();
    expect(calls).toEqual([['run-x', { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }]]);
    expect(warn).toHaveBeenCalledWith('[media] Codex image working folder was not removed', 'EBUSY');
    warn.mockRestore();
  });
  // 2026-11-19: image jobs ran on config.toml's default model, not the one picked in OpenPixo.
  it('runs on the Codex model picked in OpenPixo, at low reasoning', async () => {
    const base = options();
    await generateCodexImages({ ...base, resolveRuntime: async (dataRoot, opts) => ({
      ...(await base.resolveRuntime!(dataRoot, opts)), model: 'gpt-5.5' }) });
    const { args } = await record();
    expect(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2)).toEqual(['-m', 'gpt-5.5']);
    expect(args.filter((arg: string) => arg.startsWith('model_reasoning_effort='))).toEqual(['model_reasoning_effort="low"']);
    expect(args.indexOf('-m')).toBeLessThan(args.indexOf('-C'));
  });
  it('keeps low reasoning inside what the picked model accepts', async () => {
    const base = options();
    await generateCodexImages({ ...base, resolveRuntime: async (dataRoot, opts) => ({
      ...(await base.resolveRuntime!(dataRoot, opts)), model: 'gpt-5.1-codex-mini' }) });
    expect((await record()).args).toContain('model_reasoning_effort="medium"');
  });
  it('reports a model the sign-in cannot use as a settings fix, not a retry, and keeps the reason for the log only', async () => {
    mode = 'model';
    const failure = await generateCodexImages(options()).catch((error: unknown) => error) as CodexImageError;
    expect(failure).toMatchObject({ code: 'CODEX_IMAGE_MODEL_UNSUPPORTED', retryable: false });
    expect(failure.message).toMatch(/Codex model/);
    expect(failure.logDetail).toBe("The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account. (model_not_found)");
    const taskError = mediaTaskErrorFromFailure(failure, { model: 'codex-image' });
    expect(taskError).toMatchObject({ code: 'CODEX_IMAGE_MODEL_UNSUPPORTED', retryable: false, nextStep: 'open-settings' });
    expect(JSON.stringify(taskError)).not.toContain('gpt-6.2-sol');
  });
  it('supports multiple images, attachments, transparency, size, and a negative prompt', async () => {
    const ref = path.join(root, 'reference with spaces.png');
    await writeFile(ref, 'reference');
    expect(await generateCodexImages(options({ count: 3, images: [ref], background: 'transparent',
      aspect: '16:9', resolution: '1920x1080', negativePrompt: 'no text' }))).toHaveLength(3);
    const invocation = await record();
    expect(invocation.args).toContain('--image=' + ref);
    expect(invocation.input).toContain('exactly 3 image');
    expect(invocation.input).toContain('transparent background');
    expect(invocation.input).toContain('16:9');
    expect(invocation.input).toContain('Size hint: 1920x1080.');
    expect(invocation.input).toContain('Avoid:\nno text');
  });
  it('stages the selected subject and style bytes only for the lifetime of the image task', async () => {
    const projectsRoot = path.join(root, 'projects');
    const abs = path.join(projectsRoot, 'game', 'original.png');
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, 'different content at the same path');
    await generateCodexImageFiles({ ...options(), projectsRoot, projectId: 'game', output: 'generated.png',
      references: [
        { abs, dataUrl: 'data:image/png;base64,c25hcHNob3Q=' },
        { abs: path.join(projectsRoot, 'game', 'style.png'), dataUrl: 'data:image/png;base64,c3R5bGU=' },
      ] });
    const invocation = await record();
    const staged = path.join(invocation.cwd, 'reference-1.png');
    expect(invocation.args).toContain('--image=' + staged);
    expect(invocation.args).toContain('--image=' + path.join(invocation.cwd, 'reference-2.png'));
    expect(invocation.args).not.toContain('--image=' + abs);
    expect(invocation.entries.sort()).toEqual(['reference-1.png', 'reference-2.png']);
    expect(invocation.references).toEqual(['c25hcHNob3Q=', 'c3R5bGU=']);
    await expect(readFile(staged)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.each(['none', 'foreign'])('reports no output for %s and never steals another thread image', async value => {
    mode = value;
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_IMAGE_NO_OUTPUT' });
    // Codex said it was done, so an image may have been drawn and paid for: never draw it again.
    expect((await record()).calls).toBe(1);
  });
  // 2026-12-23: a rule in the user's own Codex instructions made the job ask for a file instead of
  // drawing. The style picture was lost and the agent was told to switch models.
  it('asks once more when Codex only answered in words', async () => {
    mode = 'asks-once';
    expect(await generateCodexImages(options())).toHaveLength(1);
    expect((await record()).calls).toBe(2);
  });
  it('stops after the second answer in words and keeps it for the log only', async () => {
    mode = 'asks';
    const failure = await generateCodexImages(options()).catch((error: unknown) => error) as CodexImageError;
    expect(failure).toMatchObject({ code: 'CODEX_IMAGE_NO_OUTPUT' });
    expect((await record()).calls).toBe(2);
    expect(failure.logDetail).toMatch(/^Please paste the \*\*Media preferences/);
    expect(JSON.stringify(mediaTaskErrorFromFailure(failure, { model: 'codex-image' }))).not.toContain('paste');
  });
  it('tells Codex that nobody can answer and that the tool is already chosen', async () => {
    await generateCodexImages(options());
    const { input } = await record();
    expect(input).toContain('Nobody can answer questions during this job');
    expect(input.indexOf('Nobody can answer')).toBeLessThan(input.indexOf('Image request:'));
  });
  it('reports a safety-system block as a content refusal, so the agent rewords instead of switching models', async () => {
    mode = 'safety';
    const failure = await generateCodexImages(options()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'CODEX_IMAGE_CONTENT_BLOCKED', retryable: false, message: expect.stringMatching(/^OpenAI's safety filter .* not OpenPixo/) });
    expect(mediaTaskErrorFromFailure(failure, { model: 'codex-image' }).nextStep).toBe('revise-request');
  });
  it.each([
    ['auth', 'CODEX_CLI_AUTH_REQUIRED'], ['quota', 'CODEX_IMAGE_QUOTA_EXCEEDED'], ['rate', 'CODEX_IMAGE_RATE_LIMITED'],
  ])('classifies the %s failure without exposing raw CLI diagnostics', async (value, code) => {
    mode = value;
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code });
  });
  // An ordinary log line of a tool server, stamped `10:39:03.401`, made a used-up plan read as a sign-out.
  it('goes by what Codex itself reports before the log lines of the user\'s tool servers', async () => {
    mode = 'stderr-noise';
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_IMAGE_FAILED' });
    mode = 'stderr-only';
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_CLI_AUTH_REQUIRED' });
  });
  // Codex ended its turn, so it was signed in, whatever a tool server logged meanwhile.
  it('does not send a signed-in user to sign in when Codex answered in words and a tool server logged a 401', async () => {
    mode = 'asks-noise';
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_IMAGE_NO_OUTPUT' });
    expect((await record()).calls).toBe(2);
  });
  it('reads the used-up plan and its reset time from an answer in words too', async () => {
    mode = 'quota-words';
    await expect(generateCodexImages(options())).rejects.toMatchObject({ code: 'CODEX_IMAGE_QUOTA_EXCEEDED',
      message: expect.stringContaining('It resets in 14 hours and 32 minutes.') });
    expect((await record()).calls).toBe(1);
  });
  it('does not ask to repeat a request the plan has no pictures left for, and says when it resets', async () => {
    mode = 'quota-time';
    const taskError = mediaTaskErrorFromFailure(await generateCodexImages(options()).catch((error: unknown) => error), { model: 'codex-image' });
    expect(taskError).toMatchObject({ code: 'CODEX_IMAGE_QUOTA_EXCEEDED', retryable: false, nextStep: 'add-credit' });
    expect(taskError.message).toContain('It resets at Dec 28th, 2026 3:45 PM.');
    expect(taskError.message).not.toContain('Upgrade');
  });
  // 2026-12-15: two of 102 pictures were saved and thrown away, because Codex never ended the turn after them.
  it('takes a saved picture from a Codex that stalls afterwards, and ends that Codex', async () => {
    mode = 'drawn-hang';
    expect(await generateCodexImages(options({ count: 2, stalledAfterPictureMs: 50, timeoutMs: 60_000 }))).toHaveLength(2);
    expect(alive((await record()).pid)).toBe(false);
  });
  it.each(['drawn-hang', 'drawn-fail'])('still takes the whole picture when the job runs out of time or fails (%s)', async value => {
    mode = value;
    expect(await generateCodexImages(options({ timeoutMs: 5_000 }))).toHaveLength(1);
  });
  it('never hands over half a picture', async () => {
    mode = 'half-hang';
    await expect(generateCodexImages(options({ stalledAfterPictureMs: 50, timeoutMs: 5_000 }))).rejects.toMatchObject({ code: 'CODEX_IMAGE_TIMEOUT' });
  });
  it('gives a finished picture up when the user cancelled', async () => {
    mode = 'drawn-hang';
    const controller = new AbortController();
    const pending = generateCodexImages(options({ signal: controller.signal, onProgress: () => setTimeout(() => controller.abort(), 1_500) }));
    await expect(pending).rejects.toMatchObject({ code: 'CODEX_IMAGE_CANCELLED' });
  });
  // 2026-12-13: Codex's own default model was not offered to the sign-in, so every picture failed the same way.
  it('draws with a model Codex lists when its own default is refused, and keeps to it', async () => {
    vi.resetModules();
    const fresh = await import('../../src/media/codex-image.js');
    mode = 'model-default';
    const base = options();
    const listed = { ...base, resolveRuntime: async (dataRoot: string, opts?: { generating?: boolean }) => ({
      ...(await base.resolveRuntime!(dataRoot, opts)), models: ['gpt-6.2-sol', 'gpt-6.1-sol'] }) };
    expect(await fresh.generateCodexImages(listed)).toHaveLength(1);
    const first = await record();
    // The refused default is on the list too.
    expect(first.args.slice(first.args.indexOf('-m'), first.args.indexOf('-m') + 2)).toEqual(['-m', 'gpt-6.1-sol']);
    expect(first.calls).toBe(2);
    // The fake always reports the same thread, and a thread that was there before is not this job's.
    await rm(path.join(root, 'codex-home', 'generated_images'), { recursive: true });
    expect(await fresh.generateCodexImages(listed)).toHaveLength(1);
    expect((await record()).calls).toBe(3);
  });
  it('leaves a model the user picked alone and reports it', async () => {
    mode = 'model';
    const base = options();
    await expect(generateCodexImages({ ...base, resolveRuntime: async (dataRoot, opts) => ({
      ...(await base.resolveRuntime!(dataRoot, opts)), model: 'gpt-6.2-sol', models: ['gpt-6.1-sol'] }) }))
      .rejects.toMatchObject({ code: 'CODEX_IMAGE_MODEL_UNSUPPORTED' });
    expect((await record()).calls).toBe(1);
  });
  it('refuses missing Codex and missing sign-in before starting a process', async () => {
    for (const code of ['CODEX_CLI_NOT_FOUND', 'CODEX_CLI_AUTH_REQUIRED'] as const) {
      await expect(generateCodexImages(options({ resolveRuntime: async () => ({
        status: { available: false, keyless: true, reasonCode: code },
      }) }))).rejects.toMatchObject({ code });
    }
    await expect(readFile(recordFile)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('returns every image as a project output with its own capture and provenance', async () => {
    const projectsRoot = path.join(root, 'projects');
    await mkdir(path.join(projectsRoot, 'game', 'files'), { recursive: true });
    const capture = vi.fn();
    const result = await generateCodexImageFiles({ ...options(), projectsRoot, projectId: 'game',
      output: 'assets/sword.png', count: 2, references: [], onBytesWritten: capture });
    expect(result.name).toBe('assets/sword-1.png');
    expect(result.files.map(file => file.name)).toEqual(['assets/sword-1.png', 'assets/sword-2.png']);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(result.files.every(file => file.assetProvenance.provider === 'codex-cli')).toBe(true);
  });
  // 548 pictures of December 2026 took 0.91 GB in the owner's Codex folder, a second time.
  it('removes only its own thread folder from the Codex folder, and only once the game has the picture', async () => {
    const generated = path.join(root, 'codex-home', 'generated_images');
    await mkdir(path.join(generated, 'users-own-thread'), { recursive: true });
    await writeFile(path.join(generated, 'users-own-thread', 'cat.png'), 'cat');
    const projectsRoot = path.join(root, 'projects');
    await mkdir(path.join(projectsRoot, 'game'), { recursive: true });
    const job = { ...options(), projectsRoot, projectId: 'game', output: 'sword.png', references: [] };
    await expect(generateCodexImageFiles({ ...job, discardCodexCopy: true, shape: async () => { throw new Error('cannot shape'); } })).rejects.toThrow('cannot shape');
    expect((await readdir(generated)).sort()).toEqual(['t6-thread', 'users-own-thread']);
    await rm(path.join(generated, 't6-thread'), { recursive: true });
    // Kept when the picture went somewhere other than the game, such as a recipe's candidates.
    await generateCodexImageFiles(job);
    expect((await readdir(generated)).sort()).toEqual(['t6-thread', 'users-own-thread']);
    await rm(path.join(generated, 't6-thread'), { recursive: true });
    await generateCodexImageFiles({ ...job, discardCodexCopy: true });
    expect(await readdir(generated)).toEqual(['users-own-thread']);
    expect(await readdir(path.join(generated, 'users-own-thread'))).toEqual(['cat.png']);
    expect((await readdir(path.join(projectsRoot, 'game'))).sort()).toEqual(['sword.png']);
  });
  it.each(['stopped', 'deleted'])('puts no picture into a game that is %s while the picture is being shaped', async how => {
    const projectsRoot = path.join(root, 'projects');
    const game = path.join(projectsRoot, 'game');
    await mkdir(game, { recursive: true });
    const stop = new AbortController();
    await expect(generateCodexImageFiles({ ...options({ signal: stop.signal }), projectsRoot, projectId: 'game', output: 'sword.png', references: [],
      shape: async bytes => {
        if (how === 'stopped') stop.abort(); else await rm(game, { recursive: true });
        return { bytes, ext: '.png', warnings: [] } as never;
      } })).rejects.toMatchObject({ code: how === 'stopped' ? 'CODEX_IMAGE_CANCELLED' : 'ENOENT' });
    expect(await readdir(how === 'stopped' ? game : projectsRoot)).toEqual([]);
  });
  // A Codex that hung before it drew anything held the game up for 15 minutes.
  it('gives one picture 8 minutes', async () => {
    mode = 'hang';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    let ended = false;
    const pending = generateCodexImages(options({ onProgress: started }));
    const rejected = expect(pending.finally(() => { ended = true; })).rejects.toMatchObject({ code: 'CODEX_IMAGE_TIMEOUT' });
    await ready;
    await vi.advanceTimersByTimeAsync(8 * 60_000 - 1_000);
    expect(ended).toBe(false);
    expect(alive((await record()).pid)).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    expect(alive((await record()).pid)).toBe(false);
  });
  it.each(['timeout', 'cancel'] as const)('kills the process tree on %s and removes the working directory', async action => {
    mode = 'hang';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const controller = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const pending = generateCodexImages(options({ signal: controller.signal, timeoutMs: 5_000, onProgress: started }));
    const rejected = expect(pending).rejects.toMatchObject({
      code: action === 'timeout' ? 'CODEX_IMAGE_TIMEOUT' : 'CODEX_IMAGE_CANCELLED',
    });
    await ready;
    const invocation = await record();
    expect(alive(invocation.pid)).toBe(true);
    expect(alive(invocation.childPid)).toBe(true);
    if (action === 'cancel') controller.abort();
    else await vi.advanceTimersByTimeAsync(5_000);
    await rejected;
    expect(alive(invocation.pid)).toBe(false);
    expect(alive(invocation.childPid)).toBe(false);
    expect(await readdir(path.dirname(invocation.cwd))).toEqual([]);
  });
});
