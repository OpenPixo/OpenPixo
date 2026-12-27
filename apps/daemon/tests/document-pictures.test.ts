import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { documentPictures, saveDocumentPictures } from '../src/projects/document-pictures.js';
import { formatProjectAttachmentHint } from '../src/runtimes/chat-prompt-inputs.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-document-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const image = (colour: string, format: 'jpeg' | 'png' = 'jpeg', width = 640, height = 360) => sharp({ create: { width, height, channels: 3, background: colour } })[format]().toBuffer();
const data = (bytes: Buffer, type = 'jpeg') => `data:image/${type};base64,${bytes.toString('base64')}`;

// 弹弓小巫师 run, 2026-12-26: the design held twelve finished screens as encoded text, and the planner asked which look the user wanted.
it('saves the screens of a design page as files, with what each shows, and names them to the agent', async () => {
  const title = await image('#a05020'), map = await image('#20a050', 'png');
  await writeFile(path.join(dir, '弹弓小巫师.html'), `<h1>Design</h1><img class="hero" alt="标题 &quot;画面&quot;" src="${data(title)}">
    <p>text</p><img src='${data(map, 'png')}' alt='世界
    地图'><img src="${data(title)}" alt="again"><img alt="icon" src="${data(await image('#fff', 'png', 48, 48), 'png')}">
    <img src="cover.png" alt="a file"><img alt="broken" src="data:image/png;base64,AAAA">`);
  const pictures = await saveDocumentPictures(dir, '弹弓小巫师.html');
  expect(pictures).toEqual([{ path: 'references/弹弓小巫师/01.jpg', shows: '标题 "画面"' }, { path: 'references/弹弓小巫师/02.png', shows: '世界 地图' }]);
  expect(await readFile(path.join(dir, pictures[0]!.path))).toEqual(title);
  expect(await documentPictures(dir, '弹弓小巫师.html')).toEqual(pictures);

  const hint = formatProjectAttachmentHint(['弹弓小巫师.html', 'notes.txt'], new Map([['弹弓小巫师.html', pictures]]));
  expect(hint).toContain('1. `弹弓小巫师.html`, with these pictures in it, saved as files:\n   - `references/弹弓小巫师/01.jpg`: 标题 "画面"\n   - `references/弹弓小巫师/02.png`: 世界 地图\n2. `notes.txt`\n');
  expect(hint).toContain('Look at the saved pictures themselves');
});

it('reads Markdown too, and does nothing for a document without pictures or of another kind', async () => {
  await writeFile(path.join(dir, 'gdd.md'), `# Game\n![the shop](${data(await image('#205080'))})\n![no](cover.png)`);
  expect(await saveDocumentPictures(dir, 'gdd.md')).toEqual([{ path: 'references/gdd/01.jpg', shows: 'the shop' }]);
  await writeFile(path.join(dir, 'plain.html'), '<h1>Only words</h1>');
  await writeFile(path.join(dir, 'game.js'), `const x = '<img src="${data(await image('#205080'))}">'`);
  expect(await saveDocumentPictures(dir, 'plain.html')).toEqual([]);
  expect(await saveDocumentPictures(dir, 'game.js')).toEqual([]);
  expect((await readdir(path.join(dir, 'references'))).sort()).toEqual(['gdd']);
});

it('keeps the pictures of a design that came in a folder beside it', async () => {
  await mkdir(path.join(dir, 'references', 'mahjong'), { recursive: true });
  await writeFile(path.join(dir, 'references', 'mahjong', 'mahjong.html'), `<img src="${data(await image('#205080'))}" alt="table">`);
  const pictures = [{ path: 'references/mahjong/mahjong/01.jpg', shows: 'table' }];
  expect(await saveDocumentPictures(dir, 'references/mahjong/mahjong.html')).toEqual(pictures);
  expect(await documentPictures(dir, 'references/mahjong/mahjong.html')).toEqual(pictures);
  await writeFile(path.join(dir, 'references', 'gdd.md'), `![shop](${data(await image('#205080'))})`);
  expect(await saveDocumentPictures(dir, 'references/gdd.md')).toEqual([{ path: 'references/gdd/01.jpg', shows: 'shop' }]);
});

it('never writes into a folder that is there already', async () => {
  await mkdir(path.join(dir, 'references', 'gdd'), { recursive: true });
  await writeFile(path.join(dir, 'references', 'gdd', '01.jpg'), 'mine');
  await writeFile(path.join(dir, 'gdd.html'), `<img src="${data(await image('#205080'))}">`);
  expect(await saveDocumentPictures(dir, 'gdd.html')).toEqual([]);
  expect(await readFile(path.join(dir, 'references', 'gdd', '01.jpg'), 'utf8')).toBe('mine');
  expect(await readdir(path.join(dir, 'references', 'gdd'))).toEqual(['01.jpg']);
  // Nor does it take another document's pictures for this one's.
  await writeFile(path.join(dir, 'shop.html'), `<img src="${data(await image('#205080'))}" alt="shop">`);
  expect(await saveDocumentPictures(dir, 'shop.html')).toHaveLength(1);
  expect(await documentPictures(dir, 'shop.md')).toEqual([]);
});
