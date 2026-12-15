import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { PROJECT_MANIFEST_RELATIVE_PATH, readProjectManifest, writeProjectManifest } from '../../src/project-locations.js';

const { fail } = vi.hoisted(() => ({ fail: { nextRename: false } }));
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: async (...args: Parameters<typeof fs.rename>) => {
    if (fail.nextRename) throw new Error('locked');
    return fs.rename(...args);
  } };
});

it('keeps the prior manifest readable and removes staging when replacement fails', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'project-manifest-'));
  const manifest = { schemaVersion: 1, id: 'sample', name: 'Original', createdAt: 1, updatedAt: 1, skillId: null } as const;
  try {
    await writeProjectManifest(dir, manifest);
    fail.nextRename = true;
    await expect(writeProjectManifest(dir, { ...manifest, name: 'New' })).rejects.toThrow('locked');
    expect(await readProjectManifest(dir)).toEqual(manifest);
    expect(await readdir(path.dirname(path.join(dir, PROJECT_MANIFEST_RELATIVE_PATH)))).toEqual(['project.json']);
  } finally {
    fail.nextRename = false;
    await rm(dir, { recursive: true, force: true });
  }
});
