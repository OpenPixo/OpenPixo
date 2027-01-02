import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, insertConversation, insertProject, openDatabase, updateProject } from '../../src/db.js';
import { ChatTurns, type TurnRequest, type TurnRun } from '../../src/projects/chat-turns.js';

let root: string, db: Database.Database, turns: ChatTurns, began: string[];
const isTerminal = (status: string) => ['succeeded', 'failed', 'canceled'].includes(status);
const ends = new Map<TurnRun, () => void>(), waits = new Map<TurnRun, Promise<void>>();

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-turns-'));
  db = openDatabase(root, { dataDir: path.join(root, 'data') });
  insertProject(db, { id: 'game', name: 'Game', createdAt: 1, updatedAt: 1 });
  for (const title of ['Hero dash', 'Hero colour', '']) insertConversation(db, { id: title || 'untitled', projectId: 'game', title, createdAt: 1, updatedAt: 1 });
  turns = new ChatTurns({ db, runs: { isTerminal, wait: (run) => waits.get(run)! } }, 60);
  began = [];
});
afterEach(async () => { closeDatabase(); ends.clear(); waits.clear(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

/** Asks for a turn, as the run service does: its starter settles when the run is over. */
function ask(id: string, conversationId: string | null, asked: TurnRequest = {}, projectId: string | null = 'game'): TurnRun {
  const run: TurnRun = { id, projectId, conversationId, status: 'queued' };
  waits.set(run, new Promise<void>((resolve) => ends.set(run, resolve)));
  void turns.take(run, asked, async () => {
    if (isTerminal(run.status)) return;
    began.push(id);
    run.status = 'running';
    await waits.get(run);
  });
  return run;
}
async function end(run: TurnRun, status: TurnRun['status'] = 'succeeded', cancelOrigin: string | null = null) {
  Object.assign(run, { status, cancelOrigin, cancelRequested: status === 'canceled' });
  ends.get(run)!();
  await settled();
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 15));

describe('the chats of one game', () => {
  it('take turns in the order they were asked, and say who goes first', async () => {
    const dash = ask('dash', 'Hero dash');
    expect(began).toEqual(['dash']);
    expect(dash.turnBeganAt).toBeUndefined();
    const colour = ask('colour', 'Hero colour'), third = ask('third', 'untitled');
    await settled();
    expect(began).toEqual(['dash']);
    expect(colour).toMatchObject({ status: 'queued', waitsForTurn: true });
    expect(colour.turnBeganAt).toBeUndefined();
    expect(turns.waitsFor(dash)).toBeNull();
    expect(turns.waitsFor(colour)).toEqual({ runId: 'dash', conversationId: 'Hero dash', title: 'Hero dash' });
    // The last of those before it is the one that decides when it begins.
    expect(turns.waitsFor(third)).toEqual({ runId: 'colour', conversationId: 'Hero colour', title: 'Hero colour' });
    await end(dash);
    expect(began).toEqual(['dash', 'colour']);
    expect(colour.waitsForTurn).toBe(false);
    expect(colour.turnBeganAt).toBeGreaterThan(0);
    expect(turns.waitsFor(colour)).toBeNull();
    await end(colour);
    expect(began).toEqual(['dash', 'colour', 'third']);
    await end(third);
    expect(turns.waitsFor(ask('later', 'Hero dash'))).toBeNull();
  });

  it('go on when the one before failed or was stopped, and one stopped while it waits holds up nobody', async () => {
    const dash = ask('dash', 'Hero dash'), colour = ask('colour', 'Hero colour'), third = ask('third', 'untitled');
    await end(colour, 'canceled');
    expect(began).toEqual(['dash']);
    expect(colour.turnBeganAt).toBeUndefined();
    expect(turns.waitsFor(third)?.runId).toBe('dash');
    await end(dash, 'failed');
    expect(began).toEqual(['dash', 'third']);
  });

  it('do not wait when they change no file, and nobody waits for them', async () => {
    const plans = ask('plans', 'Hero dash', { sessionMode: 'plan' });
    const dash = ask('dash', 'Hero colour');
    ask('reviews', 'untitled', { sessionMode: 'plan' });
    ask('compacts', 'Hero dash', { purpose: 'compact' });
    expect(began).toEqual(['plans', 'dash', 'reviews', 'compacts']);
    expect([plans, dash].map((run) => turns.waitsFor(run))).toEqual([null, null]);
  });

  it('all plan side by side until the plan of a new game is approved', () => {
    updateProject(db, 'game', { metadata: { kind: 'prototype', gamePlan: { status: 'planning' } } });
    ask('a', 'Hero dash'); ask('b', 'Hero colour');
    expect(began).toEqual(['a', 'b']);
  });

  it('never wait for themselves, for another game, or without a game', () => {
    insertProject(db, { id: 'other', name: 'Other', createdAt: 1, updatedAt: 1 });
    ask('first', 'Hero dash'); ask('next', 'Hero dash'); ask('elsewhere', 'Hero colour', {}, 'other'); ask('loose', null, {}, null); ask('loose too', null, {}, null);
    expect(began).toEqual(['first', 'next', 'elsewhere', 'loose', 'loose too']);
  });

  it('can be told before a turn is in line whether it will wait', () => {
    ask('dash', 'Hero dash');
    const asked = (conversationId: string, request: TurnRequest) => turns.waitsFor({ id: 'new', projectId: 'game', conversationId, status: 'queued' }, request)?.runId;
    expect(asked('Hero colour', {})).toBe('dash');
    expect(asked('Hero colour', { sessionMode: 'plan' })).toBeUndefined();
    expect(asked('Hero dash', {})).toBeUndefined();
  });
});

describe('"Stop and send"', () => {
  it('keeps the place of the chat for the message it was stopped for', async () => {
    const dash = ask('dash', 'Hero dash');
    ask('colour', 'Hero colour');
    await end(dash, 'canceled', 'queued_send');
    expect(began).toEqual(['dash']);
    const instead = ask('instead', 'Hero dash');
    await settled();
    expect(began).toEqual(['dash', 'instead']);
    await end(instead);
    expect(began).toEqual(['dash', 'instead', 'colour']);
  });

  it('holds up the others only for a moment when that message never comes', async () => {
    const dash = ask('dash', 'Hero dash');
    ask('colour', 'Hero colour');
    await end(dash, 'canceled', 'queued_send');
    expect(began).toEqual(['dash']);
    await expect.poll(() => began, { timeout: 2_000 }).toEqual(['dash', 'colour']);
  });
});
