import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FOLLOW_UP_PASS_HEADER } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatGameSetup, gameSetupFromCliFlags } from '../../src/game/setup-cli.js';
import { runGameTemplateProjectCli } from '../../src/game/templates-cli.js';

const deps = { base: 'http://127.0.0.1:4555', requestHeaders: {} };
const previousExit = process.exitCode;
let dir: string;
let taken: string[];
/** Names the fake game cannot store. */
let broken: string[];
let created: Record<string, any> | null;
let uploads: Array<{ name: string; text: string; pass: string | null }>;
let saved: Record<string, any> | null;
let errors: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'pixo-design-cli-'));
  taken = []; broken = []; created = null; uploads = []; saved = null; errors = '';
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const route = new URL(url).pathname;
    const headers = new Headers(init.headers);
    if (route === '/api/projects/game-from-template') {
      created = JSON.parse(String(init.body)) as Record<string, any>;
      const { documents = 0, references = 0, setup } = created.followUps ?? {};
      return Response.json({ project: { id: 'p1', metadata: { gameSetup: created.setup } }, conversationId: 'c1', ...(created.followUps ? { followUpPasses: {
        projectId: 'p1', expiresAt: '2099-01-01T00:00:00Z',
        passes: [...Array.from({ length: documents + references }, (_, i) => ({ action: 'project-write', token: `write-${i}` })), ...(setup ? [{ action: 'game-setup', token: 'setup' }] : [])],
      } } : {}) });
    }
    if (route === '/api/projects/p1/files') {
      const form = init.body as FormData, name = String(form.get('name'));
      expect(form.get('overwrite')).toBe('false');
      if (broken.includes(name)) return Response.json({ error: { message: 'disk full' } }, { status: 500 });
      if (taken.includes(name)) return Response.json({ error: { code: 'FILE_EXISTS' } }, { status: 409 });
      uploads.push({ name, text: await (form.get('file') as Blob).text(), pass: headers.get(FOLLOW_UP_PASS_HEADER) });
      return Response.json({ file: { name } });
    }
    if (route === '/api/projects/p1/game-setup' && init.method === 'PUT') {
      expect(headers.get(FOLLOW_UP_PASS_HEADER)).toBe('setup');
      saved = (JSON.parse(String(init.body)) as { setup: Record<string, any> }).setup;
      return Response.json({ setup: saved, missingSteps: [] });
    }
    throw new Error(`unexpected request ${init.method} ${route}`);
  }));
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(text => { errors += String(text); return true; });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.exitCode = undefined;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = previousExit;
  await rm(dir, { recursive: true, force: true });
});

const put = async (name: string, text = name) => {
  await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
  await writeFile(path.join(dir, name), text);
};
const create = (design: string, flags: Record<string, string | boolean> = {}) =>
  runGameTemplateProjectCli('create-game', { template: 'phaser3-vite', dir, name: 'game', json: true, design, ...flags }, deps);
const output = () => JSON.parse(String(vi.mocked(process.stdout.write).mock.calls[0]?.[0]));

it('puts a whole design folder into the new game, asked for once', async () => {
  await put('mahjong/game.html', '<h1>牌</h1>');
  await put('mahjong/img/1.png');
  await put('mahjong/img/2.png');
  await put('mahjong/.git/config');
  await put('mahjong/style.css');
  await create(path.join(dir, 'mahjong'), { pitch: 'A table game', reference: 'art/mood.png' });
  expect(created?.followUps).toEqual({ documents: 1, references: 2, setup: true });
  expect(uploads).toEqual([
    { name: 'references/mahjong/game.html', text: '<h1>牌</h1>', pass: 'write-0' },
    { name: 'references/mahjong/img/1.png', text: 'mahjong/img/1.png', pass: 'write-1' },
    { name: 'references/mahjong/img/2.png', text: 'mahjong/img/2.png', pass: 'write-2' },
  ]);
  expect(saved).toEqual({ pitch: 'A table game', documents: ['references/mahjong/game.html'],
    art: { references: ['art/mood.png', 'references/mahjong/img/1.png', 'references/mahjong/img/2.png'] } });
  expect(output()).toMatchObject({ project: { id: 'p1', metadata: { gameSetup: saved } }, design: {
    documents: ['references/mahjong/game.html'], references: ['references/mahjong/img/1.png', 'references/mahjong/img/2.png'],
    notAdded: [{ name: 'mahjong/style.css', reason: 'unsupported' }],
  } });
  expect(process.exitCode).toBeUndefined();
});

it('gives one line for each reason, however many files a folder has besides the design', async () => {
  await put('mahjong/game.html');
  for (let i = 1; i <= 9; i += 1) await put(`mahjong/step-${i}.py`);
  await create(path.join(dir, 'mahjong'), { json: false });
  expect(errors.trim().split('\n')).toEqual([
    'Not added, not a document or a picture: mahjong/step-1.py, mahjong/step-2.py, mahjong/step-3.py, mahjong/step-4.py, mahjong/step-5.py and 4 more',
  ]);
  expect(process.exitCode).toBeUndefined();
});

it('takes one document, and moves on to a free name', async () => {
  await put('design.md', '# Plan');
  taken = ['references/design.md'];
  await create(path.join(dir, 'design.md'));
  expect(uploads.map(upload => [upload.name, upload.text])).toEqual([['references/design-2.md', '# Plan']]);
  expect(saved).toEqual({ documents: ['references/design-2.md'] });
});

it('makes no game when there is nothing to read in it, and says what would work', async () => {
  await put('design.docx');
  await mkdir(path.join(dir, 'empty'));
  for (const [design, message] of [['design.docx', /\.html or \.txt/u], ['empty', /no design document or picture/iu], ['missing.md', /not found/iu]] as const) {
    process.exitCode = undefined;
    vi.mocked(process.stdout.write).mockClear();
    await create(path.join(dir, design));
    expect(output().error.message, design).toMatch(message);
    expect(process.exitCode).toBe(1);
  }
  expect(created).toBeNull();
});

it('says which file did not arrive, keeps the rest and reports failure', async () => {
  await put('mahjong/game.html');
  await put('mahjong/rules.md');
  broken = ['references/mahjong/game.html'];
  await create(path.join(dir, 'mahjong'), { json: false });
  expect(saved).toEqual({ documents: ['references/mahjong/rules.md'] });
  expect(errors).toContain('mahjong/game.html');
  expect(process.exitCode).toBe(1);
});

it('keeps documents already in a game through game-setup', async () => {
  const setup = await gameSetupFromCliFlags({ document: 'references/design.md, notes.txt' }, { pitch: 'A game' });
  expect(setup).toEqual({ pitch: 'A game', documents: ['references/design.md', 'notes.txt'] });
  expect(formatGameSetup({ setup: setup!, missingSteps: [] })).toContain('documents\treferences/design.md,notes.txt');
});
