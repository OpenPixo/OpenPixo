import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_PLAN_FILE } from '@openpixo/contracts';
import { closeDatabase, deleteConversation, deleteProject, insertConversation, insertProject, openDatabase } from '../../src/db.js';
import { markPlanStage, newPlanRecord, type GamePlanRecord } from '../../src/game/plan-record.js';
import { GamePlanStore, planFileHash, readPlanFile, writePlanFile } from '../../src/game/plan-store.js';

const KITE = 'Stage 1: Wind\n\nOne kite over one field.\n\nStage 2: Storm\n\nThe string can snap.';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-plan-store-')); });
afterEach(async () => { closeDatabase(); await rm(dir, { recursive: true, force: true }); });

describe('GamePlanStore', () => {
  let db: Database.Database, store: GamePlanStore;
  const first = newPlanRecord(KITE)!;
  /** A plan that reads differently each time. */
  const reading = (about: string): GamePlanRecord => ({ ...first, document: { ...first.document, about } });
  const versions = (projectId = 'kite') => (db.prepare('SELECT count(*) AS n FROM game_plan_versions WHERE project_id = ?').get(projectId) as { n: number }).n;

  beforeEach(() => {
    db = openDatabase(dir, { dataDir: dir });
    store = new GamePlanStore(db);
    for (const id of ['kite', 'other']) insertProject(db, { id, name: id, createdAt: 1, updatedAt: 1 });
    for (const [id, projectId] of [['chat', 'kite'], ['chat 2', 'kite'], ['elsewhere', 'other']]) insertConversation(db, { id, projectId, createdAt: 1, updatedAt: 1 });
  });

  it('gives back the record it was given, each game its own', () => {
    expect(store.read('kite')).toBeNull();
    const record = { ...markPlanStage(first, 's1', true)!, file: { hash: 'abc', folder: 'games/风筝' } };
    store.write('kite', record, 10);
    store.write('other', first, 10);
    expect(store.read('kite')).toEqual(record);
    expect(store.read('other')).toEqual(first);
  });

  it('adds a version only for something an undo can go back to', () => {
    store.write('kite', first, 10);
    const run = { runId: 'run', conversationId: 'chat', assistantMessageId: null, holds: true, editedOutside: false, told: [] };
    store.write('kite', { ...first, runs: [run] }, 20);
    store.write('kite', { ...first, file: { hash: 'abc', folder: 'kite' } }, 30);
    store.write('kite', { ...first, interrupted: true, unreadable: { problem: 'no-stages', hash: 'def' } }, 40);
    store.write('kite', { ...first, fileBehind: true, undoneEdit: { text: 'Two kites', runId: 'run' } }, 42);
    expect(versions()).toBe(1);
    expect(store.read('kite')).toMatchObject({ fileBehind: true, undoneEdit: { text: 'Two kites', runId: 'run' } });
    store.write('kite', markPlanStage(first, 's1', true)!, 50);
    expect(versions()).toBe(2);
    expect(store.versionAt('kite', 45)).toEqual(first);
    expect([store.beganAt('kite'), store.beganAt('other')]).toEqual([10, null]);
    expect(store.versionAt('kite', 50)?.marks).toEqual({ s1: { state: 'done', runId: null } });
  });

  it('finds the plan as it was at a moment', () => {
    expect(store.versionAt('kite', 10)).toBeNull();
    store.write('kite', reading('one'), 10);
    store.write('kite', reading('two'), 20);
    store.write('kite', reading('three'), 20);
    // Settled a little late: what was written before it still came first.
    store.write('kite', reading('four'), 15);
    const at = (time: number) => store.versionAt('kite', time)?.document.about;
    expect([at(0), at(10), at(19), at(20), at(99)]).toEqual(['one', 'one', 'one', 'four', 'four']);
  });

  it('keeps the approved plan and the newest eighty versions', () => {
    for (let i = 1; i <= 100; i += 1) store.write('kite', reading(`version ${i}`), i * 10);
    expect(versions()).toBe(81);
    const at = (time: number) => store.versionAt('kite', time)?.document.about;
    expect([at(5), at(10), at(210), at(215), at(1000)]).toEqual(['version 1', 'version 1', 'version 21', 'version 21', 'version 100']);
  });

  it('keeps the plan a chat was given for each chat and agent', () => {
    expect(store.snapshot('chat', 'codex')).toBeNull();
    store.saveSnapshot('chat', 'codex', reading('one').document);
    store.saveSnapshot('chat', 'claude', reading('two').document);
    store.saveSnapshot('chat 2', 'codex', reading('three').document);
    store.saveSnapshot('chat', 'codex', reading('four').document);
    expect(['chat', 'chat 2'].flatMap(chat => ['codex', 'claude'].map(agent => store.snapshot(chat, agent)?.about))).toEqual(['four', 'two', 'three', undefined]);
  });

  it('goes with its game and its chat', () => {
    const rows = () => ['game_plan_records', 'game_plan_versions', 'game_plan_snapshots'].map(table => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n);
    for (const id of ['kite', 'other']) { store.write(id, first, 10); store.write(id, markPlanStage(first, 's1', true)!, 20); }
    for (const id of ['chat', 'chat 2', 'elsewhere']) store.saveSnapshot(id, 'codex', first.document);
    expect(rows()).toEqual([2, 4, 3]);
    deleteConversation(db, 'chat 2');
    expect(rows()).toEqual([2, 4, 2]);
    deleteProject(db, 'kite');
    expect(rows()).toEqual([1, 2, 1]);
    expect(store.read('other')).not.toBeNull();
  });
});

/** Windows lets only some accounts link a file. */
const canLinkFiles = (() => {
  const folder = mkdtempSync(path.join(tmpdir(), 'pixo-plan-link-'));
  try {
    writeFileSync(path.join(folder, 'a'), '');
    symlinkSync(path.join(folder, 'a'), path.join(folder, 'b'), 'file');
    return true;
  } catch { return false; } finally { rmSync(folder, { recursive: true, force: true }); }
})();

describe('the plan file in the game\'s folder', () => {
  const plan = () => path.join(dir, GAME_PLAN_FILE);

  it('is written, replaced and read with the same hash', async () => {
    expect(await readPlanFile(dir)).toBeNull();
    const text = '# 风筝\n\n## Stage 1: Wind\n';
    expect(await writePlanFile(dir, 'before')).toBe(planFileHash('before'));
    expect(await writePlanFile(dir, text)).toBe(planFileHash(text));
    expect(await readPlanFile(dir)).toEqual({ text, hash: planFileHash(text) });
    expect(await readdir(dir)).toEqual([GAME_PLAN_FILE]);
  });

  it('is there but not text when it is a folder or far too large, and says when it changed', async () => {
    await mkdir(plan());
    const first = await readPlanFile(dir);
    expect(first).toEqual({ text: null, problem: null, hash: expect.stringMatching(/^[0-9a-f]{64}$/u) });
    expect(await readPlanFile(dir)).toEqual(first);
    await rm(plan(), { recursive: true });
    await writeFile(plan(), 'x'.repeat(256 * 1024));
    expect((await readPlanFile(dir))?.text).toHaveLength(256 * 1024);
    await writeFile(plan(), 'x'.repeat(256 * 1024 + 1));
    const large = await readPlanFile(dir);
    expect(large).toMatchObject({ text: null, problem: 'too-long' });
    expect(large!.hash).not.toBe(first!.hash);
  });

  it('is read again while another program holds it, and is never called missing for that', async () => {
    await writePlanFile(dir, 'the plan');
    const refusals = (code: string, times: number) => {
      let left = times;
      return vi.fn(async (file: string) => {
        if (left-- > 0) throw Object.assign(new Error(code), { code });
        return readFile(file, 'utf8');
      });
    };
    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      const read = refusals(code, 2);
      expect((await readPlanFile(dir, { read, delays: [0, 0] }))?.text).toBe('the plan');
      expect(read).toHaveBeenCalledTimes(3);
      await expect(readPlanFile(dir, { read: refusals(code, 3), delays: [0, 0] })).rejects.toMatchObject({ code });
    }
    expect(await readPlanFile(dir, { read: refusals('ENOENT', 1), delays: [0] })).toBeNull();
    await expect(readPlanFile(dir, { read: refusals('EIO', 1), delays: [0] })).rejects.toMatchObject({ code: 'EIO' });
  });

  it('is not read or written through a link to a folder, and the link is kept beside it', async () => {
    await mkdir(path.join(dir, 'elsewhere'));
    await writeFile(path.join(dir, 'elsewhere', 'notes.txt'), 'mine');
    await symlink(path.join(dir, 'elsewhere'), plan(), process.platform === 'win32' ? 'junction' : 'dir');
    expect(await readPlanFile(dir)).toMatchObject({ text: null, problem: null });
    await writePlanFile(dir, 'the plan');
    expect((await readPlanFile(dir))?.text).toBe('the plan');
    expect(await readdir(path.join(dir, 'elsewhere'))).toEqual(['notes.txt']);
    expect(await readFile(path.join(dir, 'openpixo-plan.old.md', 'notes.txt'), 'utf8')).toBe('mine');
  });

  it.skipIf(!canLinkFiles)('is not read or written through a link to another file, and the link is kept beside it', async () => {
    const secret = path.join(dir, 'secret.txt');
    await writeFile(secret, 'private');
    await symlink(secret, plan(), 'file');
    expect(await readPlanFile(dir)).toMatchObject({ text: null, problem: null });
    await writePlanFile(dir, 'the plan');
    expect(await readFile(secret, 'utf8')).toBe('private');
    expect((await readPlanFile(dir))?.text).toBe('the plan');
    expect(await readFile(path.join(dir, 'openpixo-plan.old.md'), 'utf8')).toBe('private');
  });

  it('moves what is not the app\'s to a free name beside it, a folder always', async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x4d, 0x79, 0x0d, 0x0a, 0xff]);
    await writeFile(plan(), bytes);
    await writePlanFile(dir, 'the plan', { keepOld: true });
    expect(await readFile(path.join(dir, 'openpixo-plan.old.md'))).toEqual(bytes);
    await writePlanFile(dir, 'the next plan', { keepOld: true });
    expect(await readFile(path.join(dir, 'openpixo-plan.old-2.md'), 'utf8')).toBe('the plan');
    await rm(plan());
    await writePlanFile(dir, 'the plan', { keepOld: true });
    expect((await readdir(dir)).sort()).toEqual([GAME_PLAN_FILE, 'openpixo-plan.old-2.md', 'openpixo-plan.old.md'].sort());

    await rm(plan());
    await mkdir(plan());
    await writeFile(path.join(plan(), 'notes.txt'), 'mine');
    await writePlanFile(dir, 'the plan');
    expect(await readFile(path.join(dir, 'openpixo-plan.old-3.md', 'notes.txt'), 'utf8')).toBe('mine');
    expect((await readPlanFile(dir))?.text).toBe('the plan');
  });

  it('leaves nothing behind when it cannot be written', async () => {
    await expect(writePlanFile(path.join(dir, 'gone'), 'the plan')).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});
