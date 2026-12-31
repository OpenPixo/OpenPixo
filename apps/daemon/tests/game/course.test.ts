import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GameCourse } from '@openpixo/contracts';
import { courseStrip } from '../../src/game/course-picture.js';
import { gameVersion, keepRound, roundPlayer } from '../../src/game/course-store.js';
import { saveGameFrame, saveGamePlaytestOverview } from '../../src/game/frame-store.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-course-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const easy: GameCourse = { ms: 40_000, presses: [6000, 7000, 9000, 26_000, 34_000], holds: [[26_000, 33_000]], phases: [{ atMs: 0, name: 'title' }, { atMs: 5000, name: '战斗 & more' }],
  numbers: [{ field: 'hp', points: [[0, 70], [20_000, 66]] }, { field: 'team.*.<b>', points: [[0, 1], [9000, 4]] }] };
const hard: GameCourse = { ...easy, ms: 30_000, presses: [1000, 2000, 3000], holds: [], numbers: [{ field: 'hp', points: [[0, 70], [4000, 31], [22_000, 0]] }] };

// The same round is only worth a look beside the one before the change, not beside its own twin.
it('gives back the last round of the same player in another version of the game', async () => {
  const player = roundPlayer({ player: 'checks/good.js', script: [], query: 'at=boss&seed=4' });
  expect(roundPlayer({ player: 'checks/good.js', script: [], query: 'seed=9&at=boss' })).toBe(player);
  expect(roundPlayer({ player: 'checks/good.js', script: [] })).not.toBe(player);
  expect(roundPlayer({ player: 'checks/lazy.js', script: [], query: 'at=boss' })).not.toBe(player);
  expect(await keepRound(dir, player, { version: 'a', at: 1, course: easy })).toBeNull();
  expect(await keepRound(dir, player, { version: 'a', at: 2, course: easy })).toBeNull();
  expect(await keepRound(dir, player, { version: 'b', at: 3, course: hard })).toEqual({ version: 'a', at: 2, course: easy });
  expect(await keepRound(dir, player, { version: 'b', at: 4, course: hard })).toEqual({ version: 'a', at: 2, course: easy });
  await writeFile(path.join(dir, `round-${player}.json`), '[{"version":"a","at":1,"course":{"ms":-4}}, 7');
  expect(await keepRound(dir, player, { version: 'c', at: 5, course: easy })).toBeNull();
  expect(await readdir(dir)).toEqual([`round-${player}.json`]);
});

it('knows another version by the game\'s own code, not by its checks', async () => {
  await mkdir(path.join(dir, 'src')); await mkdir(path.join(dir, 'checks'));
  await writeFile(path.join(dir, 'src', 'main.ts'), 'speed = 1'); await writeFile(path.join(dir, 'checks', 'good.js'), 'a');
  const first = await gameVersion(dir, false);
  await writeFile(path.join(dir, 'checks', 'good.js'), 'b');
  expect(await gameVersion(dir, false)).toBe(first);
  await writeFile(path.join(dir, 'src', 'main.ts'), 'speed = 2');
  expect(await gameVersion(dir, false)).not.toBe(first);
});

it('draws both rounds below the pictures', async () => {
  const strip = courseStrip(easy, [0, 13_000, 26_000, 40_000], 1280, { course: hard, at: 'version of 18:05' });
  for (const words of ['17.0 s nothing pressed', 'grey: version of 18:05', 'keys and clicks', 'before', 'hp', 'most 70', 'least 66', '战斗 &#38; more', 'team.*.&#60;b&#62;', '#4']) expect(strip.svg).toContain(words);
  // Ten seconds of holding one key look like a busy round otherwise.
  const held = courseStrip({ ...easy, holds: [[10_000, 24_000]], same: { atMs: 12_000, ms: 11_000 } }, [0], 1280).svg;
  expect(held).toContain('11.0 s the same keys held');
  expect(strip.svg).not.toContain('same keys');
  // Where the stretch is too narrow for the words, its length alone.
  const narrow = courseStrip({ ...easy, same: { atMs: 12_000, ms: 5000 } }, [0], 1280).svg;
  expect(narrow).toContain('>5.0 s<');
  expect(narrow).not.toContain('same keys');
  const alone = courseStrip(easy, [0], 1280).svg;
  expect(alone).not.toContain('before');
  // Four of seventy lost look like four of seventy: the line stays in the uppermost tenth of its row.
  const [, first, last] = /d="M190\.0 ([\d.]+)H[\d.]+V([\d.]+)/.exec(alone)!.map(Number);
  expect(last! - first!).toBeLessThan(3);
  const picture = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#446644' } }).png().toBuffer();
  const frame = { ...await saveGameFrame(dir, picture), atMs: 0 };
  const plain = await saveGamePlaytestOverview(dir, [frame, frame]), drawn = await saveGamePlaytestOverview(dir, [frame, frame], '', width => courseStrip(easy, [0, 40_000], width));
  expect(drawn!.width).toBe(plain!.width);
  expect(drawn!.height).toBe(plain!.height + courseStrip(easy, [0, 40_000], drawn!.width).height + 4);
  const pixels = await sharp(drawn!.path).extract({ left: 0, top: plain!.height, width: drawn!.width, height: drawn!.height - plain!.height }).stats();
  expect(pixels.channels[2]!.max).toBeGreaterThan(200);
});
