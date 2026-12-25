import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { closeDatabase, insertConversation, insertProject, openDatabase, upsertMessage, userRequestBeforeAssistantMessage } from '../src/db.js';

let directory: string;
beforeEach(() => { directory = mkdtempSync(path.join(os.tmpdir(), 'pixo-user-request-')); });
afterEach(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

it('finds the request a reply answers, not a message passed into an earlier attempt', () => {
  const db = openDatabase(directory, { dataDir: directory });
  insertProject(db, { id: 'game', name: 'Game', createdAt: 1, updatedAt: 1 });
  insertConversation(db, { id: 'chat', projectId: 'game', createdAt: 1, updatedAt: 1 });
  const add = (id: string, role: 'user' | 'assistant', content: string, extra: Record<string, unknown> = {}) =>
    upsertMessage(db, 'chat', { id, role, content, ...extra });
  add('u1', 'user', 'make a lighthouse game');
  add('a1', 'assistant', 'Half of it', { runId: 'run-1', runStatus: 'failed' });
  add('s1', 'user', 'and add a boat', { steeredRunId: 'run-1' });
  add('a2', 'assistant', 'All of it', { runId: 'run-2', runStatus: 'succeeded' });
  add('u2', 'user', 'now a storm');
  add('a3', 'assistant', 'Stormy', { runId: 'run-3', runStatus: 'succeeded' });

  expect(['a1', 'a2', 'a3', 'gone'].map((id) => userRequestBeforeAssistantMessage(db, 'chat', id)))
    .toEqual(['make a lighthouse game', 'make a lighthouse game', 'now a storm', null]);
});
