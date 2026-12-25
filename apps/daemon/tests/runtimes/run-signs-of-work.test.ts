import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_SILENT_WORK_MS, projectFileChangedSince, silentRunMayWaitMs } from '../../src/runtimes/run-signs-of-work.js';
import { ToolTokenRegistry } from '../../src/tool-tokens.js';

const MINUTE = 60_000;
const now = 1_800_000_000_000;
const quiet = { runId: 'run', windowMs: 10 * MINUTE, lastOutputAt: now - 10 * MINUTE, mediaTasks: [], lastRequestAt: null, projectDir: null, now };

describe('a run that prints nothing', () => {
  it('is stopped when nothing shows that it works', () => {
    expect(silentRunMayWaitMs(quiet)).toBe(0);
    expect(silentRunMayWaitMs({ ...quiet, lastRequestAt: now - 10 * MINUTE })).toBe(0);
    expect(silentRunMayWaitMs({ ...quiet, mediaTasks: [{ runId: 'run', status: 'done', endedAt: now - 11 * MINUTE }] })).toBe(0);
  });

  it('goes on while its own pictures are being drawn', () => {
    expect(silentRunMayWaitMs({ ...quiet, mediaTasks: [{ runId: 'run', status: 'queued', endedAt: null }] })).toBe(10 * MINUTE);
    expect(silentRunMayWaitMs({ ...quiet, mediaTasks: [{ runId: 'run', status: 'running', endedAt: null }] })).toBe(10 * MINUTE);
    expect(silentRunMayWaitMs({ ...quiet, mediaTasks: [{ runId: 'other', status: 'running', endedAt: null }] })).toBe(0);
  });

  it('gets the full time from its last picture or request on', () => {
    expect(silentRunMayWaitMs({ ...quiet, mediaTasks: [{ runId: 'run', status: 'done', endedAt: now - 3 * MINUTE }] })).toBe(7 * MINUTE);
    expect(silentRunMayWaitMs({ ...quiet, lastRequestAt: now - MINUTE })).toBe(9 * MINUTE);
  });

  it('is stopped in the end even when a picture never finishes', () => {
    const stuck = { ...quiet, mediaTasks: [{ runId: 'run', status: 'running' as const, endedAt: null }] };
    expect(silentRunMayWaitMs({ ...stuck, lastOutputAt: now - MAX_SILENT_WORK_MS + MINUTE })).toBe(MINUTE);
    expect(silentRunMayWaitMs({ ...stuck, lastOutputAt: now - MAX_SILENT_WORK_MS })).toBe(0);
  });

  it('counts a request only when the token was accepted', () => {
    const registry = new ToolTokenRegistry();
    const { token } = registry.mint({ projectId: 'p', runId: 'run', nowMs: now });
    expect(registry.lastUsedAt(token)).toBeNull();
    registry.validate(token, { nowMs: now + 5 });
    expect(registry.lastUsedAt(token)).toBe(now + 5);
    registry.validate(token, { operation: 'not-allowed', nowMs: now + 9 });
    expect(registry.lastUsedAt(token)).toBe(now + 5);
    registry.revokeToken(token);
    expect(registry.lastUsedAt(token)).toBeNull();
  });
});

describe('changed project files', () => {
  let dir: string;
  const put = (name: string, at: number) => {
    const file = join(dir, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'x');
    utimesSync(file, at / 1000, at / 1000);
  };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'pixo-signs-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('keep the run open from the last change on', () => {
    put('src/scenes/ShopScene.ts', now - 2 * MINUTE);
    expect(silentRunMayWaitMs({ ...quiet, projectDir: dir })).toBe(8 * MINUTE);
  });

  it('ignore old files, installed packages and hidden folders', () => {
    put('src/main.ts', now - 20 * MINUTE);
    put('node_modules/x/index.js', now);
    put('.git/index', now);
    put('dist/bundle.js', now);
    expect(projectFileChangedSince(dir, now - 10 * MINUTE)).toBeNull();
    expect(silentRunMayWaitMs({ ...quiet, projectDir: dir })).toBe(0);
    expect(projectFileChangedSince(join(dir, 'gone'), 0)).toBeNull();
  });
});
