import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { closeDatabase, getProject, insertProject, openDatabase } from '../../src/db.js';
import { resolveStyleImages } from '../../src/media/project-image-request.js';
import { gameLookFromMetadata } from '../../src/recipes/game-look.js';
import { validateStyleReference } from '../../src/styles/reference.js';
import { setProjectStyleReference } from '../../src/styles/service.js';

it('keeps automatic recipe images bound to the saved bytes until the user confirms a replacement', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpixo-style-selection-'));
  const db = openDatabase(root, { dataDir: root });
  try {
    const name = 'look.png';
    const file = path.join(root, name);
    const makeImage = (background: string) => sharp({ create: { width: 2, height: 2, channels: 3, background } }).png().toBuffer();
    const original = await makeImage('red');
    const replacement = await makeImage('blue');
    insertProject(db, { id: 'game', name: 'Game', metadata: { kind: 'prototype' }, createdAt: 1, updatedAt: 1 });
    const selection = () => gameLookFromMetadata(getProject(db, 'game')?.metadata).referenceImage;
    const save = async (automatic: boolean) => setProjectStyleReference(db, 'game', await validateStyleReference(root, name, automatic));
    await writeFile(file, original);
    await save(false);
    expect(selection()).toBeUndefined();
    await save(true);
    expect(selection()).toEqual({ path: name, digest: createHash('sha256').update(original).digest('hex') });
    const first = await resolveStyleImages(root, selection()!, [], 4);
    expect(first).toMatchObject({ ok: true, references: [{ dataUrl: 'data:image/png;base64,' + original.toString('base64') }] });
    await writeFile(file, replacement);
    await expect(resolveStyleImages(root, selection()!, [name], 4)).resolves.toMatchObject({ ok: false, message: expect.stringContaining('--no-reference') });
    await save(true);
    expect(selection()).toEqual({ path: name, digest: createHash('sha256').update(replacement).digest('hex') });
    await expect(resolveStyleImages(root, selection()!, [name], 4)).resolves.toMatchObject({ ok: true, references: [{ dataUrl: 'data:image/png;base64,' + replacement.toString('base64') }] });
    await save(false);
    expect(selection()).toBeUndefined();
    expect(getProject(db, 'game')?.metadata?.styleReferenceDigest).toBeUndefined();
  } finally {
    closeDatabase();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
