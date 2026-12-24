import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { GAME_PLAN_FILE, type GamePlanDocument, type GamePlanFileProblem } from '@openpixo/contracts';
import { renameHeld, whileHeld } from '../held-rename.js';
import type { GamePlanRecord } from './plan-record.js';

/** Kept for undo. The first is always kept too: it is the plan the user approved. */
const MAX_VERSIONS = 80;
const MAX_FILE_BYTES = 256 * 1024;

export function migrateGamePlans(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_plan_records (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      record_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS game_plan_versions (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      at INTEGER NOT NULL,
      record_json TEXT NOT NULL,
      PRIMARY KEY (project_id, seq)
    );
    CREATE TABLE IF NOT EXISTS game_plan_snapshots (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL,
      document_json TEXT NOT NULL,
      PRIMARY KEY (conversation_id, agent_id)
    );
  `);
}

/** What an undo can go back to: not the open runs, how the last one ended, nor the file it left. */
const versionJson = (record: GamePlanRecord) => JSON.stringify({ ...record, runs: [], file: null, fileBehind: undefined, interrupted: undefined, unreadable: undefined, undoneEdit: undefined });

export class GamePlanStore {
  constructor(private readonly db: Database.Database) {}

  read(projectId: string): GamePlanRecord | null {
    const row = this.db.prepare('SELECT record_json AS json FROM game_plan_records WHERE project_id = ?').get(projectId) as { json: string } | undefined;
    return row ? JSON.parse(row.json) as GamePlanRecord : null;
  }

  /**
   * `at` is when the plan came to read this way. A run's result counts from the run's end, so
   * an undo to a moment after that end keeps it even when it was settled a little later.
   */
  write(projectId: string, record: GamePlanRecord, at: number): void {
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO game_plan_records (project_id, record_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET record_json = excluded.record_json, updated_at = excluded.updated_at`).run(projectId, JSON.stringify(record), at);
      const last = this.db.prepare('SELECT seq, at, record_json AS json FROM game_plan_versions WHERE project_id = ? ORDER BY seq DESC LIMIT 1')
        .get(projectId) as { seq: number; at: number; json: string } | undefined;
      const json = versionJson(record);
      if (last?.json === json) return;
      const seq = (last?.seq ?? 0) + 1;
      this.db.prepare('INSERT INTO game_plan_versions (project_id, seq, at, record_json) VALUES (?, ?, ?, ?)').run(projectId, seq, Math.max(at, last?.at ?? 0), json);
      this.db.prepare('DELETE FROM game_plan_versions WHERE project_id = ? AND seq > 1 AND seq <= ?').run(projectId, seq - MAX_VERSIONS);
    })();
  }

  /** The plan as it was at `at`, or the first one for a moment before it was approved. */
  versionAt(projectId: string, at: number): GamePlanRecord | null {
    const row = (this.db.prepare('SELECT record_json AS json FROM game_plan_versions WHERE project_id = ? AND at <= ? ORDER BY seq DESC LIMIT 1').get(projectId, at)
      ?? this.db.prepare('SELECT record_json AS json FROM game_plan_versions WHERE project_id = ? ORDER BY seq LIMIT 1').get(projectId)) as { json: string } | undefined;
    return row ? JSON.parse(row.json) as GamePlanRecord : null;
  }

  /** Since when there is a record. */
  beganAt(projectId: string): number | null {
    const row = this.db.prepare('SELECT at FROM game_plan_versions WHERE project_id = ? ORDER BY seq LIMIT 1').get(projectId) as { at: number } | undefined;
    return row?.at ?? null;
  }

  /** The plan a conversation's instructions carry, so later edits never change its cached prompt. */
  snapshot(conversationId: string, agentId: string): GamePlanDocument | null {
    const row = this.db.prepare('SELECT document_json AS json FROM game_plan_snapshots WHERE conversation_id = ? AND agent_id = ?')
      .get(conversationId, agentId) as { json: string } | undefined;
    return row ? JSON.parse(row.json) as GamePlanDocument : null;
  }

  saveSnapshot(conversationId: string, agentId: string, document: GamePlanDocument): void {
    this.db.prepare(`INSERT INTO game_plan_snapshots (conversation_id, agent_id, document_json) VALUES (?, ?, ?)
      ON CONFLICT(conversation_id, agent_id) DO UPDATE SET document_json = excluded.document_json`).run(conversationId, agentId, JSON.stringify(document));
  }
}

export const planFileHash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The plan file as it is in the folder. */
export type PlanFile = { text: string; hash: string }
  /** It is there and cannot be read as text: far too large, or a folder or link (`problem` is null). The hash says when it changed. */
  | { text: null; hash: string; problem: Extract<GamePlanFileProblem, 'too-long'> | null };

const absent = (error: unknown): null => {
  if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
  throw error;
};

/** Null when there is none. One that another program holds is an error, never a missing one: the caller would write over it. */
export async function readPlanFile(folder: string, { read = file => readFile(file, 'utf8'), delays }: {
  /** For tests. */
  read?: (file: string) => Promise<string>; delays?: readonly number[];
} = {}): Promise<PlanFile | null> {
  const file = path.join(folder, GAME_PLAN_FILE);
  return whileHeld(async (): Promise<PlanFile> => {
    const info = await lstat(file), plain = info.isFile();
    if (!plain || info.size > MAX_FILE_BYTES) return { text: null, hash: planFileHash(`${info.mode} ${info.size} ${info.mtimeMs}`), problem: plain ? 'too-long' : null };
    const text = await read(file);
    return { text, hash: planFileHash(text) };
  }, { delays }).catch(absent);
}

/** The first of openpixo-plan.old.md, openpixo-plan.old-2.md and so on that is not taken. */
async function freeName(folder: string): Promise<string> {
  const { name, ext } = path.parse(GAME_PLAN_FILE);
  for (let i = 1; ; i += 1) {
    const free = path.join(folder, `${name}.old${i > 1 ? `-${i}` : ''}${ext}`);
    if (!await lstat(free).catch(absent)) return free;
  }
}

/**
 * Replaces the file in one step, so a reader never sees half of it. With `keepOld` (what is there
 * is not the app's), and always for a folder or a link, what had the name moves to a free one beside it.
 */
export async function writePlanFile(folder: string, text: string, { keepOld = false } = {}): Promise<string> {
  const file = path.join(folder, GAME_PLAN_FILE);
  // The name checkpoints and the file list already leave out as a write in progress.
  const temp = `${file}.pixo-${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, { flag: 'wx' });
    const there = await lstat(file).catch(absent);
    if (there && (keepOld || !there.isFile())) await renameHeld(file, await freeName(folder));
    await renameHeld(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  return planFileHash(text);
}
