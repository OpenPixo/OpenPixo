import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writePrivateFileAtomic } from '../../src/storage/private-file.js';

vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, rename: vi.fn(real.rename) };
});

const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });

describe('writePrivateFileAtomic', () => {
  let dir = '';
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'openpixo-private-file-')); });
  afterEach(async () => { vi.mocked(rename).mockClear(); await rm(dir, { recursive: true, force: true }); });

  // Two workers that finish a playtest at the same moment replace the same file, and Windows refuses one of them.
  it('tries again when Windows refuses the replacement for a moment', async () => {
    const file = path.join(dir, 'latest-playtest.json');
    await writeFile(file, 'old');
    vi.mocked(rename).mockRejectedValueOnce(refused('EPERM')).mockRejectedValueOnce(refused('EBUSY'));
    await writePrivateFileAtomic(file, 'new');
    expect(await readFile(file, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['latest-playtest.json']);
  });

  it('leaves the old file and nothing else when the replacement fails for another reason', async () => {
    const file = path.join(dir, 'config.json');
    await writeFile(file, 'old');
    vi.mocked(rename).mockRejectedValueOnce(refused('ENOSPC'));
    await expect(writePrivateFileAtomic(file, 'new')).rejects.toThrow('ENOSPC');
    expect(await readFile(file, 'utf8')).toBe('old');
    expect(await readdir(dir)).toEqual(['config.json']);
  });
});
