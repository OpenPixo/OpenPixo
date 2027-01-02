import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { renderNextStageKickoff } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, insertConversation, insertProject, openDatabase, upsertMessage } from '../../src/db.js';
import { otherChatsWork, type OtherChatRun } from '../../src/projects/other-chats.js';
import { clearRunFileWrites, createRunSteps, noteRunFileWrites } from '../../src/projects/run-file-writes.js';

let root: string, db: Database.Database, runs: OtherChatRun[];
const isTerminal = (status: string) => ['succeeded', 'failed', 'canceled'].includes(status);
const at = (file: string) => path.join(root, 'game', file);
const run = (id: string, files: string[] = [], extra: Partial<OtherChatRun> = {}): OtherChatRun => {
  const made: OtherChatRun = { id, projectId: 'game', conversationId: `chat-${id}`, assistantMessageId: `reply-${id}`, status: 'succeeded', createdAt: 100, terminalAt: 200, sideEffectLedger: { writtenFilePaths: files.map(at) }, ...extra };
  runs.push(made);
  return made;
};
const me = (extra: Partial<OtherChatRun> = {}) => run('me', [], { status: 'running', createdAt: 150, terminalAt: null, ...extra });
const work = (of: OtherChatRun) => otherChatsWork({ db, projectsRoot: root, runs: { isTerminal, list: ({ projectId }) => runs.filter((one) => one.projectId === projectId) } }, of);
const asked = (id: string, content: string, title = '') => {
  insertConversation(db, { id: `chat-${id}`, projectId: 'game', title, createdAt: 1, updatedAt: 1 });
  upsertMessage(db, `chat-${id}`, { id: `ask-${id}`, role: 'user', content, createdAt: 1 });
  upsertMessage(db, `chat-${id}`, { id: `reply-${id}`, role: 'assistant', content: '', createdAt: 2 });
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openpixo-others-'));
  await mkdir(at('src'), { recursive: true });
  db = openDatabase(root, { dataDir: path.join(root, 'data') });
  insertProject(db, { id: 'game', name: 'Game', createdAt: 1, updatedAt: 1 });
  runs = [];
});
afterEach(async () => { clearRunFileWrites(); closeDatabase(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

describe('what other chats did to the game', () => {
  it('comes with the title, the words of the user and the files, without the plan and what OpenPixo keeps for itself', () => {
    asked('sound', `Make the\n  sword louder ${'x'.repeat(300)}`, ' Sound ');
    const steps = createRunSteps();
    steps.edits.set('patch', ['src/mix.ts']);
    run('sound', [], { sideEffectLedger: { writtenFilePaths: ['src/sound.ts', 'openpixo-plan.md', '.pixo/work/a.json', '../other/b.ts'].map(at), steps } });
    noteRunFileWrites('sound', [at('public/clash.mp3')]);
    const [other] = work(me());
    expect(other).toMatchObject({ title: 'Sound', files: ['src/sound.ts', 'public/clash.mp3', 'src/mix.ts'] });
    expect(other).not.toHaveProperty('underWay');
    expect(other!.request).toMatch(/^Make the sword louder x+…$/u);
    expect(other!.request.length).toBe(241);
  });

  it('says which stage a turn built, and the answer to a question without the question', () => {
    asked('stage', `${renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })}\n\nand more rain`);
    asked('answer', '[form answers — look]\n- Which look?: Pixel art [value: pixel]');
    run('stage', ['a.ts']); run('answer', ['b.ts'], { terminalAt: 300 });
    expect(work(me()).map(({ request }) => request)).toEqual(['Stage 1 is built and confirmed. Build stage 2 of 3 of the approved plan. and more rain', 'Pixel art']);
  });

  it('is news only since this chat last had a turn', () => {
    run('long ago', ['a.ts'], { terminalAt: 40 });
    run('my last', ['mine.ts'], { conversationId: 'chat-me', terminalAt: 50 });
    run('since', ['b.ts'], { terminalAt: 60 });
    expect(work(me()).map(({ files }) => files)).toEqual([['b.ts']]);
  });

  it('is, in a new chat, what changed while its first message waited', () => {
    run('before', ['a.ts'], { terminalAt: 140 });
    run('meanwhile', ['b.ts'], { terminalAt: 160 });
    expect(work(me()).map(({ files }) => files)).toEqual([['b.ts']]);
  });

  it('leaves out turns that changed nothing, only planned or still wait, and names the one at work', () => {
    run('answered', []);
    run('planned', ['a.ts'], { readOnlyTurn: true });
    run('waits', [], { status: 'queued', waitsForTurn: true, terminalAt: null });
    expect(work(me())).toEqual([]);
    run('works', [], { status: 'running', terminalAt: null, conversationId: null, assistantMessageId: null });
    expect(work(me({ id: 'reviews', readOnlyTurn: true }))).toContainEqual({ title: null, request: '', files: [], underWay: true });
  });

  it('is the latest five, and nothing without a game', () => {
    for (let index = 0; index < 7; index += 1) run(`r${index}`, [`${index}.ts`], { terminalAt: 300 - index });
    expect(work(me()).flatMap(({ files }) => files)).toEqual(['4.ts', '3.ts', '2.ts', '1.ts', '0.ts']);
    expect(work(me({ projectId: null }))).toEqual([]);
  });
});
