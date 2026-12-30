import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { keepReadFilesFree } from '../src/read-files-free.js';

it('leaves a picture it looked at free to be replaced', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pixo-held-')), file = path.join(dir, 'ground.webp');
  const picture = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#345678' } }).webp().toBuffer();
  try {
    keepReadFilesFree();
    await writeFile(file, picture);
    await sharp(file).metadata();
    await sharp(file).raw().toBuffer();
    await writeFile(`${file}.tmp`, picture);
    // Without it: EPERM on Windows, however long one waits.
    await expect(rename(`${file}.tmp`, file)).resolves.toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
