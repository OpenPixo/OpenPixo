import { afterEach, expect, it, vi } from 'vitest';
import { resolveProjectCover } from '../../src/lib/project-cover-pipeline';
import type { Project } from '../../src/types';

afterEach(() => { vi.unstubAllGlobals(); });
const game = { id: 'g 1', name: '堕天', createdAt: 1, updatedAt: 2, skillId: null,
  metadata: { kind: 'prototype', engineProfile: { engine: 'godot' } } } as unknown as Project;
const answer = (latest: unknown, status = 200) => vi.fn(async (input: string | URL | Request) =>
  String(input).endsWith('/game/verify/latest') ? Response.json(latest, { status })
    : Response.json({ files: [{ name: 'notes.html', path: 'references/notes.html', kind: 'html', size: 1, mtime: 9 }] }));

// 堕天, 2026-12-29: 我的游戏 showed an empty page of the design notes the user had handed in.
it('takes the game\'s own newest picture before any file of the project', async () => {
  vi.stubGlobal('fetch', answer({ screenshots: [{ ref: 'a' }, { ref: 'b' }] }));
  expect(await resolveProjectCover(game, new AbortController().signal)).toEqual({ kind: 'image', name: '堕天', url: '/api/projects/g%201/game/verify/b' });
});

it.each([['never pictured', null, 200], ['unreadable', { error: {} }, 500]])('looks through the files when the game was %s', async (_case, latest, status) => {
  vi.stubGlobal('fetch', answer(latest, status));
  expect(await resolveProjectCover(game, new AbortController().signal)).toMatchObject({ kind: 'html', name: 'references/notes.html' });
});
