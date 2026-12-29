import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FONT_LIBRARY_LICENSE_NOTE, type EngineProfile, type FontLibraryRecord } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountError } from '../../src/account/errors.js';
import { missingCharacters } from '../../src/font-library/characters.js';
import { fontLibraryFolder } from '../../src/font-library/folders.js';
import { FontLibraryService, type FontLibraryAccount } from '../../src/font-library/service.js';
import { parseFontLibraryCatalog } from '../../src/font-library/wire.js';
import { resolveSafeReal } from '../../src/projects.js';
import { BRUSH, cloudCatalog, fontBytes, LICENSE, website } from './fixture.js';

let root: string;
let projectDir: string;
let signedIn: boolean;
let account: FontLibraryAccount & { fontLibrary: ReturnType<typeof vi.fn> };
let download: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;

const godot = { engine: 'godot', assetRoots: ['.'] } as unknown as EngineProfile;
const resolvePath = (relative: string) => resolveSafeReal(projectDir, relative);
const service = () => new FontLibraryService({ dir: path.join(root, 'cache'), account, fetch: download, now: () => new Date('2026-12-29T10:00:00Z'), pause: async () => {} });
const add = (fonts: string[], rest: { text?: string; folder?: string; engine?: EngineProfile } = {}) => service().add({ fonts, engine: godot, resolvePath, ...rest });
const files = async (folder = 'ui/fonts') => (await readdir(path.join(projectDir, folder)).catch(() => [] as string[])).sort();

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-font-library-'));
  projectDir = path.join(root, 'game');
  await mkdir(projectDir);
  signedIn = true;
  account = { hasSession: async () => signedIn, fontLibrary: vi.fn(async () => cloudCatalog()) };
  download = vi.fn(website);
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('search', () => {
  it('lists every font, and finds one by style or by words in either language', async () => {
    const library = service();
    const ids = async (query: Parameters<FontLibraryService['search']>[0]) => (await library.search(query)).fonts.map(font => font.id);
    expect(await ids({})).toEqual(['ma-shan-zheng', 'fusion-pixel-12px', 'press-start-2p', 'creepster']);
    expect(await ids({ style: 'pixel' })).toEqual(['fusion-pixel-12px', 'press-start-2p']);
    expect(await ids({ style: 'pixel', language: 'en' })).toEqual(['press-start-2p']);
    expect(await ids({ language: 'zh' })).toEqual(['ma-shan-zheng', 'fusion-pixel-12px']);
    expect(await ids({ q: 'english horror' })).toEqual(['creepster']);
    expect(await ids({ q: '英文 像素' })).toEqual(['press-start-2p']);
    expect(await ids({ q: '毛笔' })).toEqual(['ma-shan-zheng']);
    expect(await ids({ q: 'BRUSH zheng' })).toEqual(['ma-shan-zheng']);
    expect(await ids({ q: 'gothic' })).toEqual([]);
    await expect(library.search({ style: 'gothic' })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Choose from: brush, pixel, horror') });
    expect(account.fontLibrary).toHaveBeenCalledTimes(1);
    // Where the files are and what they hash to is the daemon's business.
    expect(JSON.stringify(await library.search({}))).not.toMatch(/https:|sha256/iu);
  });

  it('asks a signed-out user to sign in without calling the cloud, and says when the cloud does not answer', async () => {
    signedIn = false;
    expect(await service().search({})).toMatchObject({ signedIn: false, notice: 'signed-out', fonts: [], message: expect.stringMatching(/sign in/iu) });
    expect(account.fontLibrary).not.toHaveBeenCalled();
    signedIn = true;
    account.fontLibrary.mockRejectedValueOnce(new AccountError('CLOUD_UNAVAILABLE'));
    expect(await service().search({})).toMatchObject({ notice: 'unavailable', fonts: [] });
  });
});

describe('add', () => {
  it('puts the font, its licence and a record of both into the game', async () => {
    const result = await add(['ma-shan-zheng'], { text: '堕天' });
    expect(result).toEqual({ signedIn: true, notice: null, message: null, failed: [], added: [{ id: 'ma-shan-zheng', title: 'Ma Shan Zheng', family: 'Ma Shan Zheng',
      style: 'brush', language: 'zh', weight: 400, body: false, path: 'ui/fonts/ma-shan-zheng.ttf', license: 'ui/fonts/ma-shan-zheng-LICENSE.txt',
      record: 'ui/fonts/font-library.json', alreadyPresent: false, bytes: BRUSH.byteLength, missing: '', missingCount: 0 }] });
    expect(await files()).toEqual(['font-library.json', 'ma-shan-zheng-LICENSE.txt', 'ma-shan-zheng.ttf']);
    expect(new Uint8Array(await readFile(path.join(projectDir, 'ui/fonts/ma-shan-zheng.ttf')))).toEqual(BRUSH);
    expect(new Uint8Array(await readFile(path.join(projectDir, 'ui/fonts/ma-shan-zheng-LICENSE.txt')))).toEqual(LICENSE);
    const record = JSON.parse(await readFile(path.join(projectDir, 'ui/fonts/font-library.json'), 'utf8')) as FontLibraryRecord;
    expect(record).toMatchObject({ schema: 1, license: FONT_LIBRARY_LICENSE_NOTE, files: [{ id: 'ma-shan-zheng', file: 'ma-shan-zheng.ttf',
      licenseFile: 'ma-shan-zheng-LICENSE.txt', license: 'OFL-1.1', source: 'https://openpixo.example/assets/fonts/ma-shan-zheng.ttf' }] });
  });

  it('takes a style for its first font, and answers an unknown name with what there is', async () => {
    expect((await add(['brush', 'ma-shan-zheng'])).added.map(font => font.id)).toEqual(['ma-shan-zheng']);
    await expect(add(['gothic'])).rejects.toMatchObject({ status: 404, message: expect.stringContaining('ma-shan-zheng (brush), fusion-pixel-12px (pixel), press-start-2p (pixel, English only)') });
  });

  it('lets the text decide between the Chinese and the English font of a style', async () => {
    const chosen = async (style: string, text?: string) => (await add([style], text === undefined ? {} : { text })).added.map(font => [font.id, font.missing]);
    expect(await chosen('pixel', 'GAME OVER')).toEqual([['press-start-2p', '']]);
    expect(await chosen('pixel', 'GAME 天')).toEqual([['fusion-pixel-12px', 'GME']]);
    expect(await chosen('pixel')).toEqual([['fusion-pixel-12px', null]]);
    expect((await add(['pixel'], { text: '  ' })).added.map(font => font.id)).toEqual(['fusion-pixel-12px']);
    // A style with only one kind: a Chinese font draws English, but an English one cannot draw Chinese.
    expect(await chosen('brush', 'ABC')).toEqual([['ma-shan-zheng', '']]);
    await expect(add(['horror'], { text: 'GAME 天' })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/draw no Chinese.+Styles with Chinese: brush, pixel\./u) });
    // An id is what the caller chose: it is added, and says what it lacks.
    expect(await chosen('creepster', 'GAME 天')).toEqual([['creepster', '天']]);
  });

  it('names the characters of the game\'s text the font lacks', async () => {
    expect((await add(['brush'], { text: '堕天：魑魅\n 魑魅 ABC' })).added[0]).toMatchObject({ missing: '：魑魅', missingCount: 3 });
    expect((await add(['brush'])).added[0]).toMatchObject({ alreadyPresent: true, missing: null, missingCount: 0 });
    // A whole script the font does not cover is counted, not printed.
    const many = String.fromCodePoint(...Array.from({ length: 300 }, (_, index) => 0x5000 + index));
    const [font] = (await add(['brush'], { text: many })).added;
    expect([[...font!.missing!].length, font!.missingCount]).toEqual([100, 300]);
  });

  it('leaves a font that is there alone and puts back a licence that is gone', async () => {
    await add(['brush']);
    const own = fontBytes('天');
    await writeFile(path.join(projectDir, 'ui/fonts/ma-shan-zheng.ttf'), own);
    await rm(path.join(projectDir, 'ui/fonts/ma-shan-zheng-LICENSE.txt'));
    download.mockClear();
    expect((await add(['brush', 'pixel'], { text: '堕天' })).added.map(font => [font.id, font.alreadyPresent, font.missing]))
      .toEqual([['ma-shan-zheng', true, '堕'], ['fusion-pixel-12px', false, '堕']]);
    expect(new Uint8Array(await readFile(path.join(projectDir, 'ui/fonts/ma-shan-zheng.ttf')))).toEqual(own);
    expect(await files()).toContain('ma-shan-zheng-LICENSE.txt');
    expect(download.mock.calls.map(call => String(call[0]).split('/').at(-1)).sort())
      .toEqual(['fusion-pixel-12px-LICENSE.txt', 'fusion-pixel-12px.ttf', 'ma-shan-zheng-LICENSE.txt']);
    const record = JSON.parse(await readFile(path.join(projectDir, 'ui/fonts/font-library.json'), 'utf8')) as FontLibraryRecord;
    expect(record.files.map(entry => entry.id)).toEqual(['ma-shan-zheng', 'fusion-pixel-12px']);
  });

  it.each([
    ['the licence is missing', async (url: string) => url.endsWith('.txt') ? new Response('gone', { status: 404 }) : website(url)],
    ['the font is another file', async (url: string) => url.endsWith('.ttf') ? new Response(new Uint8Array(fontBytes('天'))) : website(url)],
    ['the site does not answer', async () => { throw new Error('offline'); }],
  ])('writes nothing when %s', async (_name, answer) => {
    download.mockImplementation(answer);
    await expect(add(['brush'])).rejects.toMatchObject({ status: 502 });
    expect(await readdir(projectDir)).toEqual([]);
  });

  it('keeps the font that arrived and names the one that did not', async () => {
    download.mockImplementation(async (url: string) => { if (url.includes('pixel')) throw new Error('offline'); return website(url); });
    const result = await add(['brush', 'fusion-pixel-12px']);
    expect(result.added.map(font => font.id)).toEqual(['ma-shan-zheng']);
    expect(result.failed).toEqual([{ id: 'fusion-pixel-12px', title: expect.any(String), message: 'the library did not answer.' }]);
    expect(await files()).toEqual(['font-library.json', 'ma-shan-zheng-LICENSE.txt', 'ma-shan-zheng.ttf']);
  });

  it('writes only inside the game and never into build output', async () => {
    expect((await add(['brush'], { folder: 'art/type/' })).added[0]!.path).toBe('art/type/ma-shan-zheng.ttf');
    for (const folder of ['../elsewhere', '.godot/fonts', 'dist']) await expect(add(['brush'], { folder })).rejects.toMatchObject({ status: 400 });
  });

  it('adds nothing while signed out', async () => {
    signedIn = false;
    expect(await add(['brush'])).toMatchObject({ signedIn: false, notice: 'signed-out', added: [] });
    expect(await readdir(projectDir)).toEqual([]);
  });
});

it('drops a font the app must not put into a game', () => {
  const [good, other] = cloudCatalog().fonts as [ReturnType<typeof cloudCatalog>['fonts'][number], ReturnType<typeof cloudCatalog>['fonts'][number]];
  const read = (font: Record<string, unknown>) => parseFontLibraryCatalog({ ...cloudCatalog(), fonts: [font, other] }).fonts.map(entry => entry.id);
  expect(read({ ...good })).toEqual(['ma-shan-zheng', 'fusion-pixel-12px']);
  for (const wrong of [{ license: 'All rights reserved' }, { licenseFile: undefined }, { file: '../secret.ttf' }, { file: 'https://elsewhere.example/a.ttf' },
    { sha256: 'abc' }, { licenseSha256: undefined }, { bytes: 60_000_000 }, { body: 'yes' }, { weight: 'bold' }, { language: 'ja' }]) expect(read({ ...good, ...wrong })).toEqual(['fusion-pixel-12px']);
  expect(() => parseFontLibraryCatalog({ ...cloudCatalog(), baseUrl: 'http://openpixo.example/' })).toThrow(/does not download from/u);
  expect(() => parseFontLibraryCatalog({ version: 'v1' })).toThrow(/not a list of fonts/u);
});

it('reads both kinds of character table and refuses what is not a font', () => {
  expect(missingCharacters(fontBytes('堕天'), '堕天骨\t\u200d\ufe0f')).toEqual(['骨']);
  expect(missingCharacters(fontBytes('天𠮷'), '天𠮷𠮶地')).toEqual(['𠮶', '地']);
  expect(missingCharacters(new TextEncoder().encode('<!doctype html><p>not a font</p>'), '天')).toBeNull();
  expect(missingCharacters(fontBytes('堕天').slice(0, 44), '天')).toBeNull();
});

it('uses each engine\'s own font folder', () => {
  const folder = (engine: string, ...assetRoots: string[]) => fontLibraryFolder({ engine, assetRoots } as unknown as EngineProfile);
  expect(folder('phaser', 'public/', 'assets/')).toBe('public/assets/fonts');
  expect(folder('phaser', 'game/public/')).toBe('game/public/assets/fonts');
  expect(folder('godot', '.')).toBe('ui/fonts');
  expect(folder('unity', 'Assets/')).toBe('Assets/Fonts');
  expect(folder('rpg-maker', 'img/')).toBe('fonts');
  expect(fontLibraryFolder(null)).toBe('assets/fonts');
});
