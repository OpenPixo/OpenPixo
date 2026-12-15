import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { maintainRunJournals } from '../../src/storage/run-journal-retention.js';

describe('run journal inventory', () => {
  let root: string;
  let db: Database.Database;
  const now = Date.now();
  const old = now - 120 * 86_400_000;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'pixo-journals-'));
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE messages(id TEXT PRIMARY KEY, run_id TEXT);
      INSERT INTO messages VALUES ('assistant', 'referenced');
      CREATE TABLE media_tasks(run_id TEXT);
      INSERT INTO media_tasks VALUES ('pending-media');
    `);
  });
  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  function seed(id: string, override: Record<string, unknown> = {}, timestamp = old) {
    const dir = path.join(root, id);
    mkdirSync(dir);
    const state = { schemaVersion: 1, id, status: 'succeeded', terminalAt: old, updatedAt: old, resumable: false, ...override };
    const events = path.join(dir, 'events.jsonl');
    writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state));
    writeFileSync(events, '{}\n');
    utimesSync(events, new Date(timestamp), new Date(timestamp));
    return events;
  }

  it('reports by default and only removes old, unreferenced terminal event bytes on explicit opt-in', async () => {
    const expired = seed('expired');
    const protectedFiles = [
      seed('live', { status: 'running' }), seed('new', { terminalAt: now }),
      seed('late-write', {}, now), seed('pending-media'), seed('referenced'),
      seed('older-reference', { assistantMessageId: 'assistant' }),
      seed('resume', { resumable: true }), seed('wrong-id', { id: 'other' }),
      seed('unknown', { schemaVersion: 2 }), seed('interrupted', { terminalAt: null }),
    ];
    const options = { runsDir: root, db, now };
    expect(await maintainRunJournals(options)).toMatchObject({ dryRun: true, eligible: 1, eligibleBytes: 3, removed: 0 });
    expect(existsSync(expired)).toBe(true);
    expect(await maintainRunJournals({ ...options, dryRun: false })).toMatchObject({ eligible: 1, removed: 1 });
    expect(existsSync(expired)).toBe(false);
    expect(existsSync(path.join(root, 'expired', 'state.json'))).toBe(true);
    expect(protectedFiles.every(file => existsSync(file))).toBe(true);
    expect(await maintainRunJournals({ ...options, dryRun: false })).toMatchObject({ eligible: 0, removed: 0 });
  });

  it('does not prune when references cannot be established', async () => {
    const expired = seed('expired');
    db.exec('DROP TABLE messages');
    await expect(maintainRunJournals({ runsDir: root, db, now, dryRun: false })).rejects.toThrow();
    expect(existsSync(expired)).toBe(true);
  });
});
