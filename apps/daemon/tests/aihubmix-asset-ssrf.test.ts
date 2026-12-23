import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assertAndFetchExternalAsset } from '../src/connectionTest.js';
import { generateMedia } from '../src/media/index.js';

// Regression guard for the BLOCKING SSRF reviews on PR #3583: every AIHubMix
// asset download (media image / media video) routes
// the upstream-controlled URL through `assertAndFetchExternalAsset`, which
// validates the literal host AND pins `redirect: 'error'`. Without the pinned
// redirect, a validated public URL could 302 the daemon into 169.254.169.254 /
// RFC1918 space (and leak our Bearer/APP-Code to the hop target). These tests
// lock both halves of that invariant.

describe('assertAndFetchExternalAsset', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
  });

  it('throws on a literal internal/metadata host and never reaches fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      assertAndFetchExternalAsset('http://169.254.169.254/latest/meta-data', {}),
    ).rejects.toThrow();
    // The host is rejected at validation time — the download is never issued.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pins redirect:"error" and overrides any caller-supplied redirect', async () => {
    const fetchMock = vi.fn(
      async (_input: unknown, _init?: RequestInit) => new Response('ok', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    // 8.8.8.8 is a public literal IP, so it passes the SSRF host guard without
    // a DNS round-trip (keeps the test hermetic).
    await assertAndFetchExternalAsset('http://8.8.8.8/asset.png', {
      // A caller mistakenly asking to follow redirects must be overridden.
      redirect: 'follow',
      headers: { 'x-test': '1' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.redirect).toBe('error');
    // Other caller init is preserved.
    expect(init.headers).toMatchObject({ 'x-test': '1' });
  });
});

describe('AIHubMix asset downloads pin redirect:"error"', () => {
  let root: string;
  let projectsRoot: string;
  const realFetch = globalThis.fetch;
  const originalMediaConfigDir = process.env.PIXO_MEDIA_CONFIG_DIR;
  const originalDataDir = process.env.PIXO_DATA_DIR;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-aihubmix-ssrf-'));
    projectsRoot = path.join(root, '.pixo', 'projects');
    delete process.env.PIXO_MEDIA_CONFIG_DIR;
    delete process.env.PIXO_DATA_DIR;
    process.env.PIXO_AIHUBMIX_API_KEY = 'ahm-test-key';
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
    delete process.env.PIXO_AIHUBMIX_API_KEY;
    if (originalMediaConfigDir == null) delete process.env.PIXO_MEDIA_CONFIG_DIR;
    else process.env.PIXO_MEDIA_CONFIG_DIR = originalMediaConfigDir;
    if (originalDataDir == null) delete process.env.PIXO_DATA_DIR;
    else process.env.PIXO_DATA_DIR = originalDataDir;
    await rm(root, { recursive: true, force: true });
  });

  it('media video download sets redirect:"error" and keeps the key from a third-party host', async () => {
    const mp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18]);
    let downloadInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://aihubmix.com/v1/videos') {
        return new Response(JSON.stringify({ id: 'vid-ssrf' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://aihubmix.com/v1/videos/vid-ssrf') {
        return new Response(
          JSON.stringify({
            status: 'completed',
            video_url: 'https://93.184.216.34/video/done.mp4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://93.184.216.34/video/done.mp4') {
        downloadInit = init;
        return new Response(mp4Bytes, {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      surface: 'video',
      model: 'aihubmix-veo-3',
      prompt: 'clip',
      aspect: '16:9',
      output: 'clip.mp4',
      projectRoot: root,
      projectsRoot,
      projectId: 'test-project',
    });
    expect(result.providerId).toBe('aihubmix');
    expect(downloadInit?.redirect).toBe('error');
    expect(JSON.stringify(downloadInit?.headers ?? {})).not.toContain('ahm-test-key');
    // The renderer waits a fixed four seconds before its first status poll.
  }, 20_000);

  it('media image download sets redirect:"error"', async () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    let downloadInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://aihubmix.com/v1/images/generations') {
        return new Response(
          JSON.stringify({ data: [{ url: 'https://93.184.216.34/img/out.png' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://93.184.216.34/img/out.png') {
        downloadInit = init;
        return new Response(pngBytes, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    // An OpenAI-family model takes the /images/generations + url-download
    // branch (not the Gemini-native inline-bytes branch).
    const result = await generateMedia({
      surface: 'image',
      model: 'aihubmix-gpt-image-1',
      prompt: 'a cat',
      aspect: '1:1',
      output: 'cat.png',
      projectRoot: root,
      projectsRoot,
      projectId: 'test-project',
    });
    expect(result.providerId).toBe('aihubmix');
    expect(downloadInit?.redirect).toBe('error');
  });
});
