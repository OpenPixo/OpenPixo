import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireDataWriter } from '../../src/storage/data-writer.js';

describe('one daemon writer per data root', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'pixo-writer-'));
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('fences another process and recovers after the owner exits without cleanup', () => {
    const module = new URL('../../src/storage/data-writer.ts', import.meta.url).href;
    const probe = () => spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import { acquireDataWriter } from ${JSON.stringify(module)};
      const release = acquireDataWriter(process.argv[1]);
      process.exit(0);
    `, root], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    const release = acquireDataWriter(root);
    try {
      const second = probe();
      expect(second.status).toBe(1);
      expect(second.stderr).toMatch(/already in use/);
    } finally {
      release();
    }
    const first = probe();
    expect(first.status, first.stderr).toBe(0);
    acquireDataWriter(root)();
  });

  it('refuses a second owner before recovery and allows independent roots and clean restarts', () => {
    const writer = acquireDataWriter(root);
    try {
      expect(() => acquireDataWriter(path.join(root, '.'))).toThrow(/already in use/);
      acquireDataWriter(path.join(root, 'independent'))();
      expect(() => acquireDataWriter(root)).toThrow(/already in use/);
    } finally {
      writer();
      writer();
    }
    acquireDataWriter(root)();
  });
});
