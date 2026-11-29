import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { downloadVerifiedFolder, type DownloadFetch } from '../../src/store/verified-download.js';

const BASE = 'https://play.example/__pack/art/1.0.0';
const body = Buffer.from('png bytes');
const manifest = { files: [{ path: 'pieces/a.png', size: body.length, sha256: createHash('sha256').update(body).digest('hex') }] };
const fetchFile: DownloadFetch = async url => url.endsWith('/pack.json') ? new Response(JSON.stringify(manifest)) : new Response(body);

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pixo-verified-download-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function download(renameDir: (from: string, to: string) => Promise<void>) {
  return downloadVerifiedFolder({
    baseUrl: BASE, token: 't', manifestPath: 'pack.json', manifestBytes: 1024, parseManifest: value => value as typeof manifest,
    target: path.join(root, 'assets', 'packs', 'art'), label: 'The pack', fail: message => new Error(message),
    fetch: fetchFile, renameDir, heldRetryDelaysMs: [1, 1, 1],
  });
}

const heldOnce = (times: number) => {
  let left = times;
  return vi.fn(async (from: string, to: string) => {
    if (left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    await rename(from, to);
  });
};

it('waits for a folder another program holds for a moment, then puts the pack in place', async () => {
  const renameDir = heldOnce(2);
  await download(renameDir);
  const folder = path.join(root, 'assets', 'packs', 'art');
  expect(await readFile(path.join(folder, 'pieces', 'a.png'), 'utf8')).toBe('png bytes');
  expect((await readdir(path.join(root, 'assets', 'packs'))).sort()).toEqual(['art']);
});

it('says another program is using the folder when it stays held, and leaves nothing behind', async () => {
  await expect(download(heldOnce(99))).rejects.toThrow(
    'The pack could not be put in place because another program is using the folder (EPERM). Close the game or editor using it and try again.');
  expect(await readdir(path.join(root, 'assets', 'packs'))).toEqual([]);
});
