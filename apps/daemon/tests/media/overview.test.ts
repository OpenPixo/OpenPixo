import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MediaOverviewResponse } from '@openpixo/contracts';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { gameVerifyArtifactDir } from '../../src/game/verify-store.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { registerMediaOverviewRoutes, type RegisterMediaOverviewRoutesDeps } from '../../src/routes/media-overview.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

/**
 * Test round of 2026-12-29: art workers opened their sheets and pieces at full size, their agents sent
 * all of it again with each step, and at 50 MB a step took two minutes.
 */
let root: string, game: string, verify: string, base: string, server: Server;
const tasks = new Map<string, { projectId: string; status: string; file: unknown }>();

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'media-overview-'));
  game = path.join(root, 'imported');
  await mkdir(path.join(game, 'art'), { recursive: true });
  const db = openDatabase(root, { dataDir: path.join(root, 'runtime-data') });
  insertProject(db, { id: 'project', name: 'game', metadata: { baseDir: game }, createdAt: 0, updatedAt: 0 });
  const paths = { PROJECTS_DIR: path.join(root, 'managed'), ARTIFACTS_DIR: path.join(root, 'artifacts') };
  verify = gameVerifyArtifactDir(paths.ARTIFACTS_DIR, 'project');
  const app = express();
  app.use(express.json());
  registerMediaOverviewRoutes(app, { db, paths, media: { getLiveMediaTask: (id: string) => tasks.get(id) },
    http: { requireLocalDaemonRequest, sendApiError, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 } },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => ({ workspace: null }) } as unknown as RegisterMediaOverviewRoutesDeps);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => {
  tasks.clear();
  toolTokenRegistry.clear();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDatabase();
  await rm(root, { recursive: true, force: true });
});

/** Noise, which no format makes small: a painted picture's worst case. */
async function painted(name: string, width: number, height: number): Promise<number> {
  const file = path.join(game, name);
  await writeFile(file, await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).png().toBuffer());
  return (await stat(file)).size;
}
async function plain(name: string, colour: string, size = 64): Promise<void> {
  await writeFile(path.join(game, name), await sharp({ create: { width: size, height: size, channels: 4, background: colour } }).png().toBuffer());
}
const done = (id: string, file: Record<string, unknown>, more: { projectId?: string; status?: string } = {}) =>
  tasks.set(id, { projectId: 'project', status: 'done', file: { mime: 'image/png', ...file }, ...more });
const ask = async (taskIds: unknown, token?: string) => fetch(`${base}/api/projects/project/media/overview`, { method: 'POST',
  headers: { origin: base, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ taskIds }) });
const pagesOf = async (taskIds: string[]) => (await (await ask(taskIds)).json() as MediaOverviewResponse).pictures;
/** How much of a page looks like this. */
async function share(file: string, like: (r: number, g: number, b: number) => boolean): Promise<number> {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  let found = 0;
  for (let at = 0; at < data.length; at += info.channels) if (like(data[at]!, data[at + 1]!, data[at + 2]!)) found++;
  return found / (info.width * info.height);
}
const green = (r: number, g: number, b: number) => g > 200 && r < 60 && b < 60;
const blue = (r: number, g: number, b: number) => b > 200 && r < 60 && g < 60;
const red = (r: number, g: number, b: number) => r > 150 && g < 110 && b < 110;

describe('the overview of finished pictures', () => {
  it('shows many large pictures on a few small pages', async () => {
    let bytes = 0;
    for (let index = 0; index < 8; index++) {
      bytes += await painted(`art/${index}.png`, 768, 512);
      done(`t${index}`, { name: `art/${index}.png`, width: 768, height: 512 });
    }
    const pages = await pagesOf(Array.from({ length: 8 }, (_, index) => `t${index}`));
    // Two across, two down (the captions take the room for a third row).
    expect(pages).toHaveLength(2);
    let small = 0;
    for (const page of pages) {
      const { width, height, format } = await sharp(page).metadata();
      expect(format).toBe('jpeg');
      expect(Math.max(width!, height!)).toBeLessThanOrEqual(1536);
      small += (await stat(page)).size;
    }
    expect(small).toBeLessThan(bytes / 4);
    // Beside the test pictures: agents may read that folder, and what nothing names leaves it.
    expect((await readdir(verify)).map((name) => path.join(verify, name)).sort()).toEqual([...pages].sort());
  });

  it('shows a sheet by the pieces the game loads, and marks the bad one', async () => {
    await painted('art/set-sheet.png', 512, 256);
    await plain('art/coin.png', '#00ff00');
    await plain('art/key.png', '#0000ff');
    const sheet = { name: 'art/set-sheet.png', sheet: { columns: 2, rows: 1, frames: false }, pieces: [
      { cell: 1, name: 'art/coin.png', width: 64, height: 64 }, { cell: 2, name: 'art/key.png', width: 64, height: 64 }] };
    done('sheet', sheet);
    const [page] = await pagesOf(['sheet']);
    expect(await share(page!, green)).toBeGreaterThan(0.3);
    expect(await share(page!, blue)).toBeGreaterThan(0.3);
    expect(await share(page!, red)).toBe(0);
    done('sheet', { ...sheet, pieces: [sheet.pieces[0], { ...sheet.pieces[1], touchesEdge: true }] });
    expect(await share((await pagesOf(['sheet']))[0]!, red)).toBeGreaterThan(0.001);
  });

  it('leaves out what is not a finished picture of this game', async () => {
    await plain('art/ok.png', '#00ff00');
    done('ok', { name: 'art/ok.png' });
    done('song', { name: 'art/song.mp3', mime: 'audio/mpeg' });
    done('stand-in', { name: 'art/ok.png', providerError: 'no provider' });
    done('foreign', { name: 'art/ok.png' }, { projectId: 'another' });
    done('drawing', { name: 'art/ok.png' }, { status: 'running' });
    done('moved', { name: 'art/gone.png' });
    done('outside', { name: '../secret.png' });
    expect(await pagesOf(['song', 'stand-in', 'foreign', 'drawing', 'moved', 'outside', 'unknown'])).toEqual([]);
    expect(await pagesOf(['ok', 'song', 'moved'])).toHaveLength(1);
    expect((await ask([])).status).toBe(400);
    expect((await ask('ok')).status).toBe(400);
    const token = (projectId: string) => toolTokenRegistry.mint({ runId: `run-${projectId}`, projectId }).token;
    expect((await ask(['ok'], token('project'))).status).toBe(200);
    expect((await ask(['ok'], token('another'))).status).toBe(403);
  });
});
