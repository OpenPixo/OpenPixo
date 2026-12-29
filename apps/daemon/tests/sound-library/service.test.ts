import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SOUND_LIBRARY_TERMS_NOTE, type EngineProfile, type SoundLibraryRecord } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountError } from '../../src/account/errors.js';
import { resolveSafeReal } from '../../src/projects.js';
import { SoundLibraryError, SoundLibraryService, type SoundLibraryAccount } from '../../src/sound-library/service.js';
import { cloudCatalog, mp3Bytes } from './fixture.js';

let root: string;
let cacheDir: string;
let projectDir: string;
let signedIn: boolean;
let account: SoundLibraryAccount & { audioLibrary: ReturnType<typeof vi.fn> };
let download: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;

/** The waits between two tries, not really waited. */
const pause = vi.fn(async (_ms: number) => {});
const phaser = { engine: 'phaser', assetRoots: ['public/', 'assets/', 'src/assets/'] } as EngineProfile;
const resolvePath = (rel: string) => resolveSafeReal(projectDir, rel);
const service = (now = () => new Date('2026-12-17T10:00:00Z')) => new SoundLibraryService({ dir: cacheDir, account, fetch: download, now, pause });

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-sound-library-'));
  cacheDir = path.join(root, 'cache');
  projectDir = path.join(root, 'game');
  await mkdir(projectDir);
  signedIn = true;
  account = {
    hasSession: async () => signedIn,
    audioLibrary: vi.fn(async () => cloudCatalog()),
  };
  download = vi.fn(async (_url: string, _init: RequestInit) => new Response(mp3Bytes(), { headers: { 'content-type': 'audio/mpeg' } }));
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('search', () => {
  it('asks a signed-out user to sign in, without calling the cloud', async () => {
    signedIn = false;
    const result = await service().search({});
    expect(result).toMatchObject({ signedIn: false, notice: 'signed-out', total: 0, items: [], vocabulary: null, syncedAt: null });
    expect(result.message).toMatch(/sign in/iu);
    expect(account.audioLibrary).not.toHaveBeenCalled();
  });

  it('filters by kind, style, category, group, feel, length, loop and words in either language', async () => {
    const library = service();
    const ids = async (query: Parameters<SoundLibraryService['search']>[0]) => (await library.search(query)).items.map(item => item.id);
    expect(await ids({ kind: 'sfx', category: 'ui' })).toEqual(['ui-soft-tap']);
    expect(await ids({ kind: 'music', style: 'menu' })).toEqual(['menu-rain-on-the-save-screen']);
    expect(await ids({ genre: 'ambient' })).toEqual(['horror-the-house-remembers']);
    expect(await ids({ feel: 'dark' })).toEqual(['horror-the-house-remembers', 'ambience-rain-on-roof']);
    expect(await ids({ group: 'footsteps' })).toEqual(['character-step-grass-1']);
    expect(await ids({ kind: 'sfx', maxSeconds: 1 })).toEqual(['ui-soft-tap', 'character-step-grass-1']);
    expect(await ids({ minSeconds: 100 })).toEqual(['horror-the-house-remembers', 'menu-rain-on-the-save-screen']);
    expect(await ids({ loop: true })).toEqual(['ambience-rain-on-roof']);
    expect(await ids({ q: '雨' })).toEqual(['menu-rain-on-the-save-screen', 'ambience-rain-on-roof']);
    // A label matches as well as a key: "脚步" is the footsteps group, "weather" the rain's group.
    expect(await ids({ q: '脚步' })).toEqual(['character-step-grass-1']);
    expect(await ids({ q: 'rain weather' })).toEqual(['ambience-rain-on-roof']);
    expect(account.audioLibrary).toHaveBeenCalledTimes(1);
  });

  it('refuses a filter the library does not have and names the ones it does', async () => {
    const library = service();
    await expect(library.search({ kind: 'music', style: 'fantasy' })).rejects.toMatchObject({ status: 400,
      message: 'The library has no music style "fantasy". Choose from: horror, menu. Or search by words, without filters.' });
    await expect(library.search({ kind: 'music', feel: 'soft' })).rejects.toThrow('no music mood "soft". Choose from: calm, tense, dark.');
    await expect(library.search({ feel: 'epic' })).rejects.toThrow('Choose from: calm, tense, dark, light, soft.');
    await expect(library.search({ kind: 'sfx', genre: 'lofi' })).rejects.toThrow('Sound effects cannot be filtered by genre.');
  });

  it('pages the matches and reports the total', async () => {
    const result = await service().search({ limit: 2, offset: 1 });
    expect(result.total).toBe(5);
    expect(result.items.map(item => item.id)).toEqual(['menu-rain-on-the-save-screen', 'ui-soft-tap']);
    expect(result).toMatchObject({ signedIn: true, notice: null, message: null, syncedAt: '2026-12-17T10:00:00.000Z' });
    expect(result.vocabulary?.music.styles[0]).toEqual({ key: 'horror', en: 'Horror', zh: '恐怖' });
  });

  it('keeps the list on disk: a later daemon searches it while signed out, and refreshes it when old', async () => {
    await service().search({});
    signedIn = false;
    const offline = await service().search({ kind: 'sfx' });
    expect(offline).toMatchObject({ signedIn: false, notice: 'signed-out', total: 3 });
    expect(account.audioLibrary).toHaveBeenCalledTimes(1);
    signedIn = true;
    await service(() => new Date('2026-12-17T11:00:00Z')).search({});
    expect(account.audioLibrary).toHaveBeenCalledTimes(1);
    await service(() => new Date('2026-12-18T11:00:00Z')).search({});
    expect(account.audioLibrary).toHaveBeenCalledTimes(2);
  });

  it('says why there is nothing when the cloud is missing or does not answer', async () => {
    account.audioLibrary.mockRejectedValueOnce(new AccountError('ACCOUNT_NOT_CONFIGURED'));
    expect(await service().search({})).toMatchObject({ notice: 'not-configured', total: 0 });
    account.audioLibrary.mockRejectedValueOnce(new AccountError('CLOUD_UNAVAILABLE'));
    expect(await service().search({})).toMatchObject({ notice: 'unavailable', total: 0 });
    // A session the cloud no longer accepts is a sign-in request too.
    account.audioLibrary.mockRejectedValueOnce(new AccountError('ACCOUNT_SIGNED_OUT'));
    expect(await service().search({})).toMatchObject({ notice: 'signed-out', total: 0 });
  });

  it('serves the list it has when a refresh fails', async () => {
    await service().search({});
    account.audioLibrary.mockRejectedValueOnce(new AccountError('CLOUD_UNAVAILABLE'));
    const result = await service(() => new Date('2026-12-19T10:00:00Z')).search({});
    expect(result).toMatchObject({ notice: null, total: 5, syncedAt: '2026-12-17T10:00:00.000Z' });
  });
});

describe('add', () => {
  async function record(folder: string): Promise<SoundLibraryRecord> {
    return JSON.parse(await readFile(path.join(projectDir, folder, 'sound-library.json'), 'utf8')) as SoundLibraryRecord;
  }

  it('puts each kind in the engine\'s audio folder with a record of where it came from', async () => {
    const result = await service().add({ ids: ['ui-soft-tap', 'horror-the-house-remembers'], engine: phaser, resolvePath });
    expect(result).toMatchObject({ signedIn: true, notice: null });
    expect(result.added).toEqual([
      { id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', path: 'public/assets/audio/sfx/ui-soft-tap.mp3',
        record: 'public/assets/audio/sfx/sound-library.json', alreadyPresent: false, seconds: 0.5, loop: false },
      { id: 'horror-the-house-remembers', kind: 'music', title: 'The House Remembers',
        path: 'public/assets/audio/music/horror-the-house-remembers.mp3', record: 'public/assets/audio/music/sound-library.json',
        alreadyPresent: false, seconds: 180, loop: false },
    ]);
    expect(download.mock.calls.map(call => String(call[0]))).toEqual([
      'https://openpixo.example/assets/sfx/ui-soft-tap.mp3', 'https://openpixo.example/assets/music/horror-the-house-remembers.mp3',
    ]);
    expect((await stat(path.join(projectDir, 'public/assets/audio/sfx/ui-soft-tap.mp3'))).size).toBe(256);
    const sfx = await record('public/assets/audio/sfx');
    expect(sfx).toEqual({
      schema: 1, library: 'OpenPixo sound library', terms: SOUND_LIBRARY_TERMS_NOTE,
      files: [{ id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', titleZh: '轻触', file: 'ui-soft-tap.mp3',
        source: 'https://openpixo.example/assets/sfx/ui-soft-tap.mp3', addedAt: '2026-12-17T10:00:00.000Z' }],
    });
    // The terms note promises nothing.
    expect(SOUND_LIBRARY_TERMS_NOTE).not.toMatch(/commercial|royalty|free to use|licen[cs]ed/iu);
  });

  it('leaves a file it already added alone and keeps one record entry per sound', async () => {
    const library = service();
    await library.add({ ids: ['ui-soft-tap'], engine: phaser, resolvePath });
    await writeFile(path.join(projectDir, 'public/assets/audio/sfx/ui-soft-tap.mp3'), 'edited by the user');
    const again = await library.add({ ids: ['ui-soft-tap', 'character-step-grass-1'], engine: phaser, resolvePath });
    expect(again.added.map(file => [file.id, file.alreadyPresent])).toEqual([['ui-soft-tap', true], ['character-step-grass-1', false]]);
    expect(download).toHaveBeenCalledTimes(2);
    expect(await readFile(path.join(projectDir, 'public/assets/audio/sfx/ui-soft-tap.mp3'), 'utf8')).toBe('edited by the user');
    expect((await record('public/assets/audio/sfx')).files.map(entry => entry.id)).toEqual(['ui-soft-tap', 'character-step-grass-1']);
  });

  it('uses the folder it is given', async () => {
    const result = await service().add({ ids: ['ui-soft-tap'], folder: 'src/sounds/', engine: phaser, resolvePath });
    expect(result.added[0]?.path).toBe('src/sounds/ui-soft-tap.mp3');
    expect((await record('src/sounds')).files).toHaveLength(1);
  });

  it('adds nothing for a signed-out user and says how to sign in', async () => {
    signedIn = false;
    const result = await service().add({ ids: ['ui-soft-tap'], engine: phaser, resolvePath });
    expect(result).toMatchObject({ signedIn: false, notice: 'signed-out', added: [] });
    expect(result.message).toMatch(/sign in/iu);
    expect(download).not.toHaveBeenCalled();
    expect(await readdir(projectDir)).toEqual([]);
  });

  it('tries again after a hiccup of the network', async () => {
    pause.mockClear();
    download.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(new Response('busy', { status: 503 }));
    const result = await service().add({ ids: ['ui-soft-tap'], engine: phaser, resolvePath });
    expect(result).toMatchObject({ added: [{ id: 'ui-soft-tap', alreadyPresent: false }], failed: [] });
    expect(download).toHaveBeenCalledTimes(3);
    expect(pause.mock.calls.flat()).toEqual([1000, 4000]);
  });

  it('keeps what arrived and names only what did not', async () => {
    const answer = download.getMockImplementation()!;
    download.mockImplementation(async (url, init) => { if (url.includes('rain')) throw new TypeError('fetch failed'); return answer(url, init); });
    const result = await service().add({ ids: ['ui-soft-tap', 'ambience-rain-on-roof', 'character-step-grass-1'], engine: phaser, resolvePath });
    expect(result.added.map(file => file.id)).toEqual(['ui-soft-tap', 'character-step-grass-1']);
    expect(result.failed).toEqual([{ id: 'ambience-rain-on-roof', title: 'Rain on a Roof', message: 'the library did not answer.' }]);
    expect((await record('public/assets/audio/sfx')).files.map(entry => entry.id)).toEqual(['ui-soft-tap', 'character-step-grass-1']);
    expect((await readdir(path.join(projectDir, 'public/assets/audio/sfx'))).sort()).toEqual(['character-step-grass-1.mp3', 'sound-library.json', 'ui-soft-tap.mp3']);
  });

  it('refuses an unknown id, a folder outside the game or in build output, and anything that is not an MP3', async () => {
    const library = service();
    await expect(library.add({ ids: ['ui-missing'], engine: phaser, resolvePath })).rejects.toMatchObject({ status: 404 });
    for (const folder of ['../outside', 'C:/elsewhere', 'node_modules/sounds', 'dist', 'game/.godot/audio', 'Library/x']) {
      await expect(library.add({ ids: ['ui-soft-tap'], folder, engine: phaser, resolvePath })).rejects.toMatchObject({ status: 400 });
    }
    download.mockResolvedValueOnce(new Response('<html>Not found</html>', { headers: { 'content-type': 'text/html' } }));
    await expect(library.add({ ids: ['ui-soft-tap'], engine: phaser, resolvePath })).rejects.toBeInstanceOf(SoundLibraryError);
    download.mockClear();
    download.mockResolvedValueOnce(new Response('gone', { status: 404 }));
    await expect(library.add({ ids: ['ui-soft-tap'], engine: phaser, resolvePath })).rejects.toMatchObject({ status: 502 });
    // A file that is not there will not be there in a second either.
    expect(download).toHaveBeenCalledTimes(1);
    expect(await readdir(projectDir)).toEqual([]);
  });
});
