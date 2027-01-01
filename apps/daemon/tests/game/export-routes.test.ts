/**
 * `/api/projects/:id/game/export`, the route behind the export menu and
 * `pixo game export`. See `export-playable.test.ts` for the file it makes.
 */
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import JSZip from 'jszip';
import sharp from 'sharp';
import type { PublicGameFile } from '@openpixo/contracts';
import { GAME_EXPORT_FILES_HEADER, GAME_EXPORT_LIMITS, GAME_EXPORT_ROOT_PATHS_HEADER, GAME_EXPORT_SAVED_HEADER, type GameExportStatusResponse } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, updateProject } from '../../src/db.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { PublishBuildError } from '../../src/publish/build.js';
import { collectBundle, PUBLISH_PRECHECK_CAPS } from '../../src/publish/bundle.js';
import { registerPublishRoutes, type RegisterPublishRoutesDeps } from '../../src/routes/publish.js';
import { registerGameExportRoutes } from '../../src/routes/game-export.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import type { PublishService } from '../../src/publish/service.js';

let root: string;
let projectDir: string;
let db: ReturnType<typeof openDatabase>;
let server: Server;
let base: string;
let service: PublishService;
let build: ReturnType<typeof vi.fn<NonNullable<RegisterPublishRoutesDeps['build']>>>;
const tokens: string[] = [];

function request(method = 'GET', body?: unknown, token?: string) {
  return fetch(`${base}/api/projects/game/game/export`, { method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-game-export-'));
  projectDir = path.join(root, 'folder');
  await mkdir(path.join(projectDir, 'src'), { recursive: true });
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: { build: 'vite build', dev: 'vite' }, dependencies: { phaser: '3.90.0' } }));
  await writeFile(path.join(projectDir, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
  await mkdir(path.join(projectDir, 'dist', 'assets'), { recursive: true });
  await mkdir(path.join(projectDir, 'dist', 'art'), { recursive: true });
  await writeFile(path.join(projectDir, 'dist', 'index.html'), '<html><head><script type="module" crossorigin src="/assets/index.js"></script></head><body></body></html>');
  await writeFile(path.join(projectDir, 'dist', 'assets', 'index.js'), 'this.load.image("hero","art/hero.png")');
  await writeFile(path.join(projectDir, 'dist', 'art', 'hero.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  db = openDatabase(root, { dataDir: root });
  db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('game', '火星农场', 1, 1);
  updateProject(db, 'game', { metadata: { kind: 'prototype', baseDir: projectDir } });
  build = vi.fn(async () => {});
  const app = express();
  app.use(express.json());
  const ctx = { db, paths: { PROJECTS_DIR: path.join(root, 'projects'), RUNTIME_DATA_DIR: root } as RegisterPublishRoutesDeps['paths'],
    http: { sendApiError, requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 7456 } } as unknown as RegisterPublishRoutesDeps['http'],
    authorizeProjectRequest: async () => true,
    authorizeProjectToolRequest: async (_res: express.Response, projectId: string) => ({ projectId }) };
  service = registerPublishRoutes(app, { ...ctx, build });
  registerGameExportRoutes(app, { ...ctx, publish: service });
  server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterEach(async () => {
  for (const token of tokens.splice(0)) toolTokenRegistry.revokeToken(token, 'manual');
  await service.dispose();
  server.closeAllConnections();
  await new Promise<void>(resolve => { server.close(() => resolve()); });
  closeDatabase();
  await rm(root, { recursive: true, force: true });
});

describe('exporting a web game as one offline file', () => {
  it('says the game can be exported and which file is the game', async () => {
    expect(await (await request()).json() as GameExportStatusResponse).toEqual({ available: true, entry: 'index.html' });
  });

  it('builds, then answers with the playable file named after the game', async () => {
    const response = await request('POST', {});
    expect(response.status).toBe(200);
    expect(build).toHaveBeenCalledTimes(1);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(decodeURIComponent(/filename\*=UTF-8''(.+)$/u.exec(response.headers.get('content-disposition')!)![1]!)).toBe('火星农场.html');
    expect(response.headers.get(GAME_EXPORT_FILES_HEADER)).toBe('1');
    const html = await response.text();
    expect(html).toContain('<script type="module">this.load.image("hero","art/hero.png")</script>');
    expect(html).toContain('"art/hero.png":["image/png"');
  });

  it('shares a sealed static selection between HTML and ZIP and refuses changed files', async () => {
    await rm(path.join(projectDir, 'package.json'));
    await rm(path.join(projectDir, 'dist'), { recursive: true });
    await writeFile(path.join(projectDir, 'index.html'), '<script>fetch("level.json")</script>');
    await writeFile(path.join(projectDir, 'level.json'), '[1]');
    await writeFile(path.join(projectDir, 'notes.json'), 'private marker');
    await writeFile(path.join(projectDir, 'credentials.json'), 'credential marker');
    expect(await (await request()).json()).toMatchObject({ requiresFileReview: true });
    expect((await request('POST', {})).status).toBe(422);
    const review = await (await fetch(`${base}/api/projects/game/game/export?review=1`)).json() as { files: PublicGameFile[] };
    expect(review.files.map(file => file.path)).toEqual(['index.html', 'level.json', 'notes.json']);
    const publicFiles = review.files.filter(file => file.path !== 'notes.json');
    const html = await (await request('POST', { publicFiles })).text();
    expect(html).toContain('"level.json":["application/json","WzFd"]');
    expect(html).not.toMatch(/notes\.json|credentials\.json/);
    const response = await request('POST', { publicFiles, format: 'zip' });
    expect(response.headers.get('content-type')).toContain('application/zip');
    const archive = await JSZip.loadAsync(await response.arrayBuffer());
    expect(Object.keys(archive.files)).toEqual(['index.html', 'level.json']);
    expect(await archive.file('level.json')!.async('text')).toBe('[1]');
    const grant = toolTokenRegistry.mint({ runId: 'run-review', projectId: 'game', allowedOperations: ['game:export'] });
    tokens.push(grant.token);
    expect((await request('POST', { skipBuild: true, publicFiles }, grant.token)).status).toBe(403);
    await writeFile(path.join(projectDir, 'level.json'), '[2]');
    const changed = await request('POST', { publicFiles, format: 'zip' });
    expect(changed.status).toBe(422);
    // A fresh review fixes this one, so it is not reported as a file the export cannot take.
    expect(await changed.json()).toEqual({ error: { code: 'VALIDATION_FAILED', message: 'Selected game files changed. Review the files again.' } });
  });

  it('names the files that stop an export', async () => {
    await writeFile(path.join(projectDir, 'dist', 'art', 'hero.psd'), 'layers');
    const response = await request('POST', {});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED',
      message: "1 file in this build can't be exported (file type not allowed): art/hero.psd", details: { refusedFiles: ['art/hero.psd'] } } });
  });

  // 2026-12-25: an export stays on the creator's disk, but it refused the file types and sizes that
  // only a public link has to forbid, so a 3D game with an .fbx model could not be saved at all.
  it('exports the game files that only a public link refuses', async () => {
    await writeFile(path.join(projectDir, 'dist', 'art', 'boat.fbx'), 'model');
    await writeFile(path.join(projectDir, 'dist', 'art', 'sea.glsl'), 'void main() {}');
    const film = await open(path.join(projectDir, 'dist', 'art', 'film.mp4'), 'w');
    await film.truncate(PUBLISH_PRECHECK_CAPS.fileBytes + 1); await film.close();
    const zip = await request('POST', { format: 'zip' });
    expect(zip.status).toBe(200);
    expect(Object.keys((await JSZip.loadAsync(await zip.arrayBuffer())).files)).toEqual(expect.arrayContaining(['art/boat.fbx', 'art/sea.glsl', 'art/film.mp4']));
    await expect(collectBundle({ rootDir: path.join(projectDir, 'dist'), staticRoot: false })).rejects.toMatchObject({ code: 'PUBLISH_REFUSED' });
  });

  // 2027-01-02: of a 536 MB game 513 MB were PNG pictures, and each export carried them at full size.
  it('sends the pictures packed smaller under their own names and leaves the project alone', async () => {
    const art = path.join(projectDir, 'dist', 'art', 'hero.png');
    const before = await sharp(Buffer.from(Array.from({ length: 120 * 90 * 4 }, (_, at) => at % 4 === 3 ? 255 : Math.floor(at / 7) % 256)),
      { raw: { width: 120, height: 90, channels: 4 } }).png().toBuffer();
    await writeFile(art, before);
    const zip = await request('POST', { format: 'zip' });
    const inside = await (await JSZip.loadAsync(await zip.arrayBuffer())).file('art/hero.png')!.async('nodebuffer');
    expect(inside.length).toBeLessThan(before.length);
    expect(zip.headers.get(GAME_EXPORT_SAVED_HEADER)).toBe(String(before.length - inside.length));
    const pixels = (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();
    expect((await pixels(inside)).equals(await pixels(before))).toBe(true);
    const html = await (await request('POST', {})).text();
    // The page hands the picture to the game with this type, so it has to be the real one.
    expect(html).toContain(`"art/hero.png":["image/webp","${inside.toString('base64')}"]`);
    expect((await readFile(art)).equals(before)).toBe(true);
  });

  it('packs by what the engine shows of a picture', async () => {
    const clear = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 40, b: 10, alpha: 0 } } }).png({ compressionLevel: 0 }).toBuffer();
    await writeFile(path.join(projectDir, 'dist', 'art', 'hero.png'), clear);
    expect(Number((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_SAVED_HEADER))).toBeGreaterThan(0);
    // The effects player draws with its own shader, also on top of Phaser.
    await mkdir(path.join(projectDir, 'dist', 'effects', 'art'), { recursive: true });
    await writeFile(path.join(projectDir, 'dist', 'effects', 'art', 'glow.png'), clear);
    const archive = await JSZip.loadAsync(await (await request('POST', { format: 'zip' })).arrayBuffer());
    expect((await archive.file('effects/art/glow.png')!.async('nodebuffer')).equals(clear)).toBe(true);
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { three: '0.180.0' } }));
    expect((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_SAVED_HEADER)).toBe('0');
  });

  it('counts a game by what it exports, not by what lies in the project', async () => {
    const flat = await sharp({ create: { width: 5400, height: 5000, channels: 3, background: 'teal' } }).png({ compressionLevel: 0 }).toBuffer();
    expect(flat.length * 2).toBeGreaterThan(GAME_EXPORT_LIMITS.totalBytes);
    for (const name of ['sky', 'sea']) await writeFile(path.join(projectDir, 'dist', 'art', `${name}.png`), flat);
    const zip = await request('POST', { format: 'zip' });
    expect(zip.status).toBe(200);
    expect(Number(zip.headers.get('content-length'))).toBeLessThan(1024 * 1024);
    // What cannot be packed still counts in full.
    const film = await open(path.join(projectDir, 'dist', 'art', 'film.mp4'), 'w');
    await film.truncate(GAME_EXPORT_LIMITS.totalBytes); await film.close();
    const refused = await request('POST', { format: 'zip' });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: 'GAME_EXPORT_TOO_LARGE' } });
  }, 30_000);

  it('offers those files for a static export and leaves them out of a public link', async () => {
    await rm(path.join(projectDir, 'package.json'));
    await rm(path.join(projectDir, 'dist'), { recursive: true });
    await writeFile(path.join(projectDir, 'index.html'), 'game');
    await writeFile(path.join(projectDir, 'boat.fbx'), 'model');
    const review = async (kind: string) => (await (await fetch(`${base}/api/projects/game/game/export?review=${kind}`)).json() as { files: PublicGameFile[] }).files;
    expect((await review('1')).map(file => file.path)).toEqual(['index.html']);
    const publicFiles = await review('export');
    expect(publicFiles.map(file => file.path)).toEqual(['boat.fbx', 'index.html']);
    expect((await request('POST', { publicFiles, format: 'zip' })).status).toBe(200);
  });

  it('says plainly when the build fails', async () => {
    build.mockRejectedValueOnce(new PublishBuildError('The game failed to build. Fix the errors below, then export again.\nsrc/main.ts(3): error'));
    const response = await request('POST', {});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: 'GAME_EXPORT_BUILD_FAILED', message: expect.stringContaining('then export again') } });
  });

  it('gives missing packages their own reason', async () => {
    build.mockRejectedValueOnce(new PublishBuildError("The game's packages are not installed.", true));
    const response = await request('POST', {});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: 'GAME_EXPORT_PACKAGES_MISSING' } });
  });

  it('warns that a ZIP with paths from the top of the site breaks in a subfolder', async () => {
    expect((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)).toBe('1');
    const index = path.join(projectDir, 'dist', 'index.html');
    await writeFile(index, (await readFile(index, 'utf8')).replace('src="/assets', 'src="./assets') + '<a href="//example.com">site</a>');
    expect((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)).toBeNull();
    expect((await request('POST', {})).headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)).toBeNull();
    // The build tool makes the page's own paths relative, but not a path written in the game's code.
    const script = path.join(projectDir, 'dist', 'assets', 'index.js');
    await writeFile(script, 'this.load.image("sea","/art/sea.png");fetch("/api/scores")');
    expect((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)).toBeNull();
    await writeFile(script, 'this.load.image("hero","/art/hero.png")');
    expect((await request('POST', { format: 'zip' })).headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)).toBe('1');
  });

  it('is not offered for an engine that has its own exporter', async () => {
    await rm(path.join(projectDir, 'package.json'));
    await rm(path.join(projectDir, 'index.html'));
    await writeFile(path.join(projectDir, 'project.godot'), '[application]\nconfig/name="x"\n');
    const status = await (await request()).json() as GameExportStatusResponse;
    expect(status.available).toBe(false);
    expect(status.message).toMatch(/Godot/u);
    expect(await (await request('POST', {})).json()).toMatchObject({ error: { code: 'GAME_EXPORT_UNSUPPORTED' } });
  });

  it('makes an agent build in its own process first', async () => {
    const grant = toolTokenRegistry.mint({ runId: 'run-1', projectId: 'game', allowedOperations: ['game:export'] });
    tokens.push(grant.token);
    expect((await request('POST', {}, grant.token)).status).toBe(403);
    expect(build).not.toHaveBeenCalled();
    const response = await request('POST', { skipBuild: true }, grant.token);
    expect(response.status).toBe(200);
    expect(build).not.toHaveBeenCalled();
  });
});
