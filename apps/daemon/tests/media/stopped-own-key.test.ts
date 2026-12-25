/**
 * Stop reaches the work made with the user's own key. Nothing in the adapter listened to it: requests
 * and polls ran on for up to half an hour, a provider that had said "busy" was even asked again, and
 * the file landed in the stopped game.
 *
 * `fetch` is a stub that obeys its signal as the real one does. No request leaves the test.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateMedia } from '../../src/media/index.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const B64 = PNG.toString('base64');
const GLB = Buffer.concat([Buffer.from('glTF', 'latin1'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(120, 1)]);
/** An answer the provider needs longer for than the user waits before pressing Stop. */
const late = (answer: () => Response) => sleep(500).then(answer);
const busy = () => new Response('busy', { status: 429, headers: { 'retry-after': '1' } });
const mp4 = () => new Response('mp4 bytes');

let root = '';
let project = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-stopped-own-key-'));
  project = path.join(root, 'projects', 'p1');
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, 'ref.png'), PNG);
  const providers = Object.fromEntries(['openai', 'nanobanana', 'openrouter', 'volcengine', 'leonardo', 'grok', 'aihubmix', 'elevenlabs']
    .map(id => [id, { apiKey: 'test-key-not-real' }]));
  await writeFile(path.join(root, 'media-config.json'), JSON.stringify({ providers: { ...providers,
    'custom-image': { apiKey: 'test-key-not-real', baseUrl: 'https://images.test/v1', model: 'my-image-model' },
    'media-gateway': { apiKey: 'test-key-not-real', baseUrl: 'https://gateway.test' } } }));
  vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', root);
  vi.stubEnv('PIXO_OPENROUTER_VIDEO_POLL_INTERVAL_MS', '400');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

interface Work {
  args: Pick<Parameters<typeof generateMedia>[0], 'surface' | 'model'> & Partial<Parameters<typeof generateMedia>[0]>;
  answer(url: string, method: string, nth: number): Response | Promise<Response>;
  /** The provider's answer cannot be interrupted, like a render on this computer. */
  deaf?: boolean;
}

/** Runs the work, stops it, and reports what it did from then on. */
async function stopped(work: Work, stopAfterMs: number) {
  const stop = new AbortController();
  const sent: string[] = [];
  let sentAfterStop = 0;
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const signal = work.deaf ? undefined : init?.signal;
    signal?.throwIfAborted();
    if (stop.signal.aborted) sentAfterStop += 1;
    const method = init?.method ?? 'GET';
    sent.push(method);
    return Promise.race([
      work.answer(String(input), method, sent.filter(other => other === method).length),
      new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })),
    ]);
  });
  let stoppedAt = 0;
  const press = () => { stoppedAt = Date.now(); stop.abort(); };
  if (stopAfterMs === 0) press(); else setTimeout(press, stopAfterMs);
  const outcome = await generateMedia({ projectRoot: root, projectsRoot: path.join(root, 'projects'), projectId: 'p1',
    prompt: 'a sword', output: 'made.bin', ...work.args, signal: stop.signal })
    .then(file => `made ${file.name}`, error => error.code ?? String(error));
  return { outcome, tookMs: Date.now() - stoppedAt, paid: sent.filter(method => method === 'POST').length, sentAfterStop,
    files: (await readdir(project)).filter(name => name !== 'ref.png') };
}

const openAiImage: Work = { args: { surface: 'image', model: 'gpt-image-2' }, answer: () => late(() => Response.json({ data: [{ b64_json: B64 }] })) };

it.each<[string, Work]>([
  ['an image request with a time limit of its own', openAiImage],
  ['an image in a chat answer with a time limit of its own', { args: { surface: 'image', model: 'openrouter/google/gemini-2.5-flash-image' },
    answer: () => late(() => Response.json({ choices: [{ message: { images: [{ image_url: { url: `data:image/png;base64,${B64}` } }] } }] })) }],
  ['a sound', { args: { surface: 'audio', model: 'elevenlabs-sfx', audioKind: 'sfx' }, answer: () => late(() => new Response('ID3 sound')) }],
  ['the wait before a busy image service is asked again', { args: { surface: 'image', model: 'gemini-3.1-flash-image-preview' },
    answer: (_url, _method, nth) => nth === 1 ? busy()
      : Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: B64 } }] } }] }) }],
  ['the wait before a busy custom endpoint is asked again', { args: { surface: 'image', model: 'custom-image' },
    answer: (_url, _method, nth) => nth === 1 ? busy() : Response.json({ data: [{ b64_json: B64 }] }) }],
  ['polling for a routed video', { args: { surface: 'video', model: 'openrouter/bytedance/seedance-2.0' },
    answer: (url, method) => method === 'POST' ? Response.json({ id: 'a', polling_url: 'https://openrouter.ai/poll/a' })
      : url.includes('/poll/') ? Response.json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/v.mp4'] }) : mp4() }],
  ['polling for a Seedance video', { args: { surface: 'video', model: 'doubao-seedance-2-0-260128' },
    answer: (url, method) => method === 'POST' ? Response.json({ id: 'a' })
      : url.includes('/tasks/') ? Response.json({ status: 'succeeded', content: { video_url: 'https://cdn.test/v.mp4' } }) : mp4() }],
  ['polling for a Grok video', { args: { surface: 'video', model: 'grok-imagine-video' },
    answer: (url, method) => method === 'POST' ? Response.json({ id: 'a' })
      : url.includes('/videos/') ? Response.json({ status: 'done', video: { url: 'https://cdn.test/v.mp4' } }) : mp4() }],
  ['polling for an AIHubMix video', { args: { surface: 'video', model: 'aihubmix-sora-2' },
    answer: (url, method) => method === 'POST' ? Response.json({ id: 'a' })
      : url.endsWith('/content') ? mp4() : Response.json({ status: 'completed' }) }],
  ['polling for a Leonardo image', { args: { surface: 'image', model: 'leonardo-phoenix' },
    answer: (url, method) => method === 'POST' ? Response.json({ sdGenerationJob: { generationId: 'g' } })
      : url.includes('/generations/') ? Response.json({ generations_by_pk: { status: 'COMPLETE', generated_images: [{ url: 'https://cdn.test/i.png' }] } }) : new Response(PNG) }],
  ['polling for a 3D model', { args: { surface: 'model3d', model: 'tripo-v2.5-gateway', image: 'ref.png' },
    answer: (url, method, nth) => method === 'POST'
      ? Response.json({ request_id: 'r', status_url: 'https://gateway.test/status/r', response_url: 'https://gateway.test/result/r' })
      : url.includes('/status/') ? Response.json({ status: nth === 1 ? 'IN_PROGRESS' : 'COMPLETED' })
        : url.includes('/result/') ? Response.json({ model_mesh: { url: 'https://cdn.test/m.glb' } }) : new Response(GLB) }],
])('ends %s at once and leaves no file', async (_what, work) => {
  const { tookMs, ...seen } = await stopped(work, 150);
  expect(seen).toEqual({ outcome: 'MEDIA_CANCELLED', paid: 1, sentAfterStop: 0, files: [] });
  expect(tookMs).toBeLessThan(300);
}, 20_000);

it('stops the download of a finished 3D model', async () => {
  const seen = await stopped({ args: { surface: 'model3d', model: 'tripo-v2.5-gateway', image: 'ref.png' },
    answer: (url, method) => method === 'POST'
      ? Response.json({ request_id: 'r', status_url: 'https://gateway.test/status/r', response_url: 'https://gateway.test/result/r' })
      : url.includes('/status/') ? Response.json({ status: 'COMPLETED' })
        : url.includes('/result/') ? Response.json({ model_mesh: { url: 'https://cdn.test/m.glb' } }) : late(() => new Response(GLB)) }, 150);
  expect(seen).toMatchObject({ outcome: 'MEDIA_CANCELLED', files: [] });
  expect(seen.tookMs).toBeLessThan(300);
});

it('writes nothing when the result arrives in spite of the stop', async () => {
  expect(await stopped({ ...openAiImage, deaf: true }, 150)).toMatchObject({ outcome: 'MEDIA_CANCELLED', files: [] });
});

it('writes no placeholder for it in a build that makes placeholders', async () => {
  vi.stubEnv('PIXO_MEDIA_ALLOW_STUBS', '1');
  expect(await stopped(openAiImage, 150)).toMatchObject({ outcome: 'MEDIA_CANCELLED', files: [] });
});

// A game that is being deleted loses its folder a moment before its pictures are stopped.
it('does not bring back the folder of a game deleted meanwhile', async () => {
  vi.stubGlobal('fetch', async () => {
    await rm(project, { recursive: true });
    return Response.json({ data: [{ b64_json: B64 }] });
  });
  await expect(generateMedia({ projectRoot: root, projectsRoot: path.join(root, 'projects'), projectId: 'p1',
    prompt: 'a sword', output: 'made.png', ...openAiImage.args })).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readdir(path.join(root, 'projects'))).toEqual([]);
});

it('cuts no pieces into the game when the stop comes after the sheet itself', async () => {
  const sheet = await sharp({ create: { width: 64, height: 32, channels: 3, background: 'red' } }).png().toBuffer();
  vi.stubGlobal('fetch', async () => Response.json({ data: [{ b64_json: sheet.toString('base64') }] }));
  const stop = new AbortController();
  await expect(generateMedia({ projectRoot: root, projectsRoot: path.join(root, 'projects'), projectId: 'p1',
    prompt: 'two swords', output: 'swords-sheet.png', ...openAiImage.args, signal: stop.signal, onBytesWritten: async () => stop.abort(),
    sheet: { columns: 2, rows: 1, frames: false, names: ['long', 'short'], pieceSize: null, transparent: false, pixelArt: false },
  })).rejects.toMatchObject({ code: 'MEDIA_CANCELLED' });
  expect((await readdir(project)).sort()).toEqual(['ref.png', 'swords-sheet.png']);
});

it('sends nothing when the stop came first', async () => {
  expect(await stopped(openAiImage, 0)).toMatchObject({ outcome: 'MEDIA_CANCELLED', paid: 0, files: [] });
});
