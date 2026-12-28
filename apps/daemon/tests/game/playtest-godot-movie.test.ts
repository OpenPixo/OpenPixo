import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { godotMovieFile, godotMovieFrames, readGodotMovieFrame } from '../../src/game/playtest-godot-movie.js';
import { godotMovieBytes } from './fixtures/godot-movie.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-movie-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('gives each picture of a recording back in play order, whatever its length', async () => {
  const pictures = ['one', 'three', 'four'].map(text => Buffer.from(text));
  await writeFile(godotMovieFile(dir), godotMovieBytes(pictures));
  const frames = await godotMovieFrames(dir);
  expect(await Promise.all(frames.map(frame => readGodotMovieFrame(dir, frame)))).toEqual(pictures);
});

it('keeps the whole pictures of a recording that was cut short, and says when there is none', async () => {
  expect(await godotMovieFrames(dir)).toEqual([]);
  const bytes = godotMovieBytes([Buffer.from('first'), Buffer.from('second')]);
  await writeFile(godotMovieFile(dir), bytes);
  await truncate(godotMovieFile(dir), bytes.indexOf('second') + 3);
  expect(await godotMovieFrames(dir)).toHaveLength(1);
  await writeFile(godotMovieFile(dir), 'not a recording');
  expect(await godotMovieFrames(dir)).toEqual([]);
});
