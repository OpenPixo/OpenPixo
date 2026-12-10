// A multipart upload to POST /api/projects/:id/files replaced any file of the
// same name. Game-setup reference pictures ask it not to (`overwrite=false`), so
// a second "image.png" can never silently replace the first one.

import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';

describe('multipart project file upload without overwrite', () => {
  let server: http.Server;
  let baseUrl: string;
  const projects: string[] = [];

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as { url: string; server: http.Server };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(async () => {
    for (const id of projects.splice(0)) await fetch(`${baseUrl}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function createProject(): Promise<string> {
    const id = `upload-no-overwrite-${randomUUID()}`;
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, name: id }),
    });
    expect(response.status).toBe(200);
    projects.push(id);
    return id;
  }

  function upload(projectId: string, body: string, fields: Record<string, string>) {
    const form = new FormData();
    form.append('file', new Blob([body], { type: 'image/png' }), 'image.png');
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    return fetch(`${baseUrl}/api/projects/${projectId}/files`, { method: 'POST', body: form });
  }

  async function read(projectId: string, name: string): Promise<string> {
    const dataDir = process.env.PIXO_DATA_DIR;
    if (!dataDir) throw new Error('PIXO_DATA_DIR is required for daemon route tests');
    return fs.readFile(path.join(dataDir, 'projects', projectId, ...name.split('/')), 'utf8');
  }

  it('refuses to replace an existing file when asked not to overwrite, and keeps the old bytes', async () => {
    const projectId = await createProject();
    const name = 'art/references/01-image.png';
    expect((await upload(projectId, 'first', { name, overwrite: 'false' })).status).toBe(200);

    const second = await upload(projectId, 'second', { name, overwrite: 'false' });
    expect(second.status).toBe(409);
    await expect(second.json()).resolves.toMatchObject({ error: { code: 'FILE_EXISTS' } });
    expect(await read(projectId, name)).toBe('first');
  });

  it('still overwrites by default', async () => {
    const projectId = await createProject();
    const name = 'art/references/01-image.png';
    expect((await upload(projectId, 'first', { name })).status).toBe(200);
    expect((await upload(projectId, 'second', { name })).status).toBe(200);
    expect(await read(projectId, name)).toBe('second');
  });
});
