import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import sharp from 'sharp';

import { startServer } from '../src/server.js';

const directoryOrder = vi.hoisted(() => ({
  reversed: false,
  calls: 0,
  secondReady: Promise.resolve(),
  releaseFirst: () => {},
}));

vi.mock('../src/projects.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/projects.js')>();
  return {
    ...actual,
    ensureProjectSubdir: async (...args: Parameters<typeof actual.ensureProjectSubdir>) => {
      const order = directoryOrder.reversed ? ++directoryOrder.calls : 0;
      const result = await actual.ensureProjectSubdir(...args);
      // Real filesystem preparation stays intact. Only resolve the second
      // multipart file's destination first, without sleeping or changing names.
      if (order === 1) await directoryOrder.secondReady;
      if (order === 2) directoryOrder.releaseFirst();
      return result;
    },
  };
});

describe('project upload filenames', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function createProject(metadata?: Record<string, unknown>): Promise<string> {
    const id = `upload-names-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: id, ...(metadata ? { metadata } : {}) }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { project: { id: string } };
    return body.project.id;
  }

  async function upload(projectId: string, files: Array<{ name: string; body: string }>) {
    const form = new FormData();
    for (const file of files) {
      form.append('files', new Blob([file.body], { type: 'text/plain' }), file.name);
    }
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/upload`, {
      method: 'POST',
      body: form,
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      files: Array<{ name: string; path: string; originalName: string }>;
    };
  }

  it('saves the screens inside a design page as files of a new game, and leaves other projects alone', async () => {
    const screen = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#a05020' } }).jpeg().toBuffer();
    const body = `<img alt="World map" src="data:image/jpeg;base64,${screen.toString('base64')}">`;
    const saved = (projectId: string) => fetch(`${baseUrl}/api/projects/${projectId}/raw/references/design/01.jpg`);
    const game = await createProject({ kind: 'other' });
    // What the user attached stays one file.
    expect((await upload(game, [{ name: 'design.html', body }])).files.map((file) => file.name)).toEqual(['design.html']);
    expect(Buffer.from(await (await saved(game)).arrayBuffer())).toEqual(screen);
    const other = await createProject();
    await upload(other, [{ name: 'design.html', body }]);
    expect((await saved(other)).status).toBe(404);
  });

  it('does the same for a design the new-game window puts into the game', async () => {
    const screen = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#a05020' } }).jpeg().toBuffer();
    const write = async (projectId: string) => {
      const form = new FormData();
      form.append('file', new Blob([`<img alt="Table" src="data:image/jpeg;base64,${screen.toString('base64')}">`]), 'game.html');
      form.append('name', 'references/mahjong/game.html');
      form.append('overwrite', 'false');
      const response = await fetch(`${baseUrl}/api/projects/${projectId}/files`, { method: 'POST', body: form });
      expect(response.status).toBe(200);
      expect(((await response.json()) as { file: { name: string } }).file.name).toBe('references/mahjong/game.html');
      return fetch(`${baseUrl}/api/projects/${projectId}/raw/references/mahjong/game/01.jpg`);
    };
    expect(Buffer.from(await (await write(await createProject({ kind: 'other' }))).arrayBuffer())).toEqual(screen);
    expect((await write(await createProject())).status).toBe(404);
  });

  it.each(['normal', 'reversed'] as const)('preserves source filenames and contents with %s directory completion', async (order) => {
    const projectId = await createProject();
    directoryOrder.calls = 0;
    directoryOrder.reversed = order === 'reversed';
    directoryOrder.secondReady = new Promise<void>((resolve) => { directoryOrder.releaseFirst = resolve; });

    try {
      const first = await upload(projectId, [
        { name: 'deck.html', body: 'first' },
        { name: 'deck.html', body: 'second' },
      ]);
      if (order === 'reversed') expect(directoryOrder.calls).toBe(2);
      directoryOrder.reversed = false;
      const stored = {
        names: first.files.map((file) => file.name),
        suffixedDeck: await fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-1.html`).then((res) => res.text()),
      };
      expect(stored, JSON.stringify(stored)).toEqual({ names: ['deck.html', 'deck-1.html'], suffixedDeck: 'second' });
      expect(first.files.map((file) => file.originalName)).toEqual(['deck.html', 'deck.html']);

      const second = await upload(projectId, [
        { name: 'deck.html', body: 'third' },
      ]);
      expect(second.files.map((file) => file.name)).toEqual(['deck-2.html']);

      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck.html`).then((res) => res.text()))
        .resolves.toBe('first');
      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-1.html`).then((res) => res.text()))
        .resolves.toBe('second');
      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-2.html`).then((res) => res.text()))
        .resolves.toBe('third');
    } finally {
      directoryOrder.releaseFirst();
      directoryOrder.reversed = false;
    }
  });
});
