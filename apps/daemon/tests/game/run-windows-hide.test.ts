import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';

const spawnSpy = vi.fn();

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) => {
      spawnSpy(...args);
      const child = new EventEmitter() as ChildProcess;
      child.stdout = new EventEmitter() as ChildProcess['stdout'];
      child.stderr = new EventEmitter() as ChildProcess['stderr'];
      Object.defineProperty(child, 'pid', { value: 42424, configurable: true });
      child.kill = vi.fn(() => true) as ChildProcess['kill'];
      queueMicrotask(() => {
        child.emit('spawn');
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
      return child;
    },
  };
});

import { GameRunManager, type GameRunContext } from '../../src/game/run.js';

let root: string, projectDir: string, dataDir: string;

beforeEach(async () => {
  spawnSpy.mockReset();
  root = await mkdtemp(path.join(tmpdir(), 'op-run-winhide-'));
  projectDir = path.join(root, 'project');
  dataDir = path.join(root, 'data');
  await Promise.all([mkdir(projectDir), mkdir(dataDir)]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function makeContext(engine: 'godot' | 'phaser'): GameRunContext {
  const tool = engine === 'godot' ? 'godot' : 'npm';
  const profile: EngineProfile = {
    detectorVersion: 4,
    engine,
    confidence: 'certain',
    evidence: [],
    languages: [],
    assetRoots: [],
    importMetadata: 'none',
    tools: [],
    detectedAt: 0,
    commands: {
      run: {
        argv: engine === 'godot' ? ['godot', '--path', '.'] : ['npm', 'run', 'dev'],
        cwd: '.',
        timeoutMs: 30_000,
      },
    },
  };
  return {
    profile,
    projectDir,
    resolveTool: (id) => (id === tool || id === 'node' ? process.execPath : null),
  };
}

it('keeps native desktop engines (Godot) visible while hiding web dev-server console windows', async () => {
  const manager = new GameRunManager(dataDir);
  try {
    await manager.start('godot-game', async () => makeContext('godot'));
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const godotOpts = spawnSpy.mock.calls[0]?.[2] as SpawnOptions;
    expect(godotOpts.windowsHide).toBe(false);

    await mkdir(path.join(projectDir, 'node_modules'));
    await manager.start('web-game', async () => makeContext('phaser'));
    expect(spawnSpy).toHaveBeenCalledTimes(2);
    const webOpts = spawnSpy.mock.calls[1]?.[2] as SpawnOptions;
    expect(webOpts.windowsHide).toBe(true);
  } finally {
    await manager.dispose();
  }
});
