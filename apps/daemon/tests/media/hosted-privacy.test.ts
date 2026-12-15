import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenPixoCloudGenerationJob } from '@openpixo/contracts';
import { migrateOpenPixoCloudJobs, OpenPixoHostedMedia, type HostedCloud } from '../../src/media/openpixo-hosted.js';
import { migrateMediaTasks } from '../../src/media/tasks.js';
import { writeConfig } from '../../src/media/config.js';

// Interrupt the actual write, whether the caller writes in place or stages a
// replacement. A failed staging write must never be mistaken for a delivery.
const fault = vi.hoisted(() => ({ directory: '' }));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    async writeFile(...args: Parameters<typeof fs.writeFile>) {
      if (fault.directory && typeof args[0] === 'string' && (path.dirname(args[0]) === fault.directory
        || /^asset\.png(?:\.|$)/.test(path.basename(args[0])))) {
        await fs.writeFile(args[0], 'partial', args[2]);
        throw new Error('interrupted write');
      }
      return fs.writeFile(...args);
    },
  };
});

// The adapter checks the file signature and hash. These are synthetic signature
// and metadata samples only, not playback fixtures or live service recordings.
const formats = [
  ['image/png', '89504e470d0a1a0a', 'tEXtSoftware\0'],
  ['image/jpeg', 'ffd8ffe1', 'Exif\0\0'],
  ['image/webp', '524946460000000057454250', 'XMP '],
  ['model/gltf-binary', '676c544602000000', 'JSON{"asset":{"generator":"'],
  ['audio/mpeg', '4944330400', 'TSSE'],
  ['video/mp4', '000000206674797069736f6d', 'udta©too'],
] as const;
type Mime = typeof formats[number][0];
const address = 'https://delivery.example.test/artifact?token=private-fixture';
const cloudOrigin = 'https://account.example.test';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('hosted file privacy', () => {
  let root: string;
  let db: Database.Database;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-hosted-privacy-'));
    await mkdir(path.join(root, 'game'));
    db = new Database(':memory:');
    db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('game')");
    migrateMediaTasks(db);
    migrateOpenPixoCloudJobs(db);
  });
  afterEach(async () => {
    fault.directory = '';
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  function deliver(mime: Mime, bytes: Buffer, url = address) {
    const service = mime === 'audio/mpeg' ? 'openpixo-music' : mime === 'video/mp4' ? 'openpixo-walk-video'
      : mime === 'model/gltf-binary' ? 'openpixo-model3d' : 'openpixo-image';
    const now = new Date().toISOString();
    const job: OpenPixoCloudGenerationJob = {
      jobId: '6f0e8a52-3c1d-4b7e-9a2f-1d2c3b4a5e6f', service, state: 'succeeded',
      creditsReserved: 2, creditsCharged: 2, errorCode: null, createdAt: now, updatedAt: now,
      artifact: { mime, bytes: bytes.length, sha256: sha(bytes) },
      download: { url, expiresAt: new Date(Date.now() + 60_000).toISOString() },
    };
    const generationSubmit = vi.fn(async () => job);
    const unused = async (): Promise<never> => { throw new Error('unexpected call'); };
    const cloud: HostedCloud = {
      cloudOrigin: () => cloudOrigin, generationSubmit, generationJob: async () => job,
      generationQuote: unused, generationReference: unused, generationServices: unused,
    };
    const fetch = vi.fn(async () => new Response(new Uint8Array(bytes)));
    const media = new OpenPixoHostedMedia({ db, cloud, projectsRoot: root, getProjectMetadata: () => undefined, fetch, sleep: async () => {} });
    const settlement = { charged: vi.fn(), released: vi.fn() };
    media.attachSettlement(settlement);
    const capture = vi.fn();
    const result = media.generate({
      taskId: 'task', projectId: 'game', service, quoteId: 'quote', output: 'asset.png',
      params: { prompt: 'fixture' }, cloudRequestId: 'request-fixture', onBytesWritten: capture,
    }).finally(() => media.close());
    return { result, generationSubmit, fetch, settlement, capture };
  }

  it.each(formats)('keeps a private delivery address in %s metadata out of the project', async (mime, magic, label) => {
    const logs = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bytes = Buffer.concat([Buffer.from(magic, 'hex'), Buffer.from(label), Buffer.from(address), Buffer.alloc(64)]);
    const { result, generationSubmit, fetch, settlement, capture } = deliver(mime, bytes);
    await expect(result).rejects.toMatchObject({ code: 'OPENPIXO_DOWNLOAD_FAILED', retryable: false });
    expect(await readdir(path.join(root, 'game'))).toEqual([]);
    expect(generationSubmit).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(settlement.charged).toHaveBeenCalledWith('request-fixture', 2);
    expect(settlement.released).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    const record = db.prepare('SELECT * FROM openpixo_cloud_jobs').get();
    expect(record).toMatchObject({ state: 'failed', error_code: 'DOWNLOAD_PRIVATE_LINK', credits_charged: 2, file_json: null });
    expect(JSON.stringify([logs.mock.calls, record])).not.toMatch(/delivery\.example|private-fixture/);
  });

  it('keeps the previous file and charge when a paid replacement is interrupted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const destination = path.join(root, 'game', 'asset.png');
    await writeFile(destination, 'original');
    fault.directory = path.dirname(destination);
    const bytes = Buffer.concat([Buffer.from(formats[0][1], 'hex'), Buffer.alloc(64)]);
    const { result, capture, generationSubmit, settlement } = deliver('image/png', bytes);
    await expect(result).rejects.toMatchObject({ code: 'OPENPIXO_DOWNLOAD_FAILED', retryable: true });
    expect(await readFile(destination, 'utf8')).toBe('original');
    expect(await readdir(fault.directory)).toEqual(['asset.png']);
    expect(generationSubmit).toHaveBeenCalledTimes(1);
    expect(settlement.released).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('preserves working provider credentials and removes an interrupted staging file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', root);
    const previous = JSON.stringify({ providers: { openai: { apiKey: 'fixture-key' } } });
    const config = path.join(root, 'media-config.json');
    await writeFile(config, previous);
    fault.directory = root;
    await expect(writeConfig(root, { force: true, providers: {} })).rejects.toThrow('interrupted write');
    expect(await readFile(config, 'utf8')).toBe(previous);
    expect((await readdir(root)).sort()).toEqual(['game', 'media-config.json']);
  });

  it('recognizes a delivery hostname in a UTF-16 audio tag', async () => {
    const bytes = Buffer.concat([Buffer.from('ID3TSSE'), Buffer.from(new URL(address).hostname, 'utf16le'), Buffer.alloc(64)]);
    await expect(deliver('audio/mpeg', bytes).result).rejects.toMatchObject({ code: 'OPENPIXO_DOWNLOAD_FAILED' });
  });

  it('keeps a signed storage URL private even when the storage host is public', async () => {
    const url = cloudOrigin + '/object?token=private-fixture';
    const bytes = Buffer.concat([Buffer.from('ID3TSSE' + url), Buffer.alloc(64)]);
    await expect(deliver('audio/mpeg', bytes, url).result).rejects.toMatchObject({ code: 'OPENPIXO_DOWNLOAD_FAILED' });
  });

  it.each(formats)('preserves unrelated metadata and provenance in %s', async (mime, magic, label) => {
    const bytes = Buffer.concat([Buffer.from(magic, 'hex'), Buffer.from(label + 'Game artist'), Buffer.alloc(64)]);
    const file = await deliver(mime, bytes).result;
    expect(await readFile(path.join(root, 'game', file.name))).toEqual(bytes);
    expect(file.assetProvenance.contentHash).toBe(sha(bytes));
  });
});
