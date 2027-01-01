import type Database from 'better-sqlite3';

/** A file that `apply` wrote: what it says since then, what was there before (base64, null for a new file), and the folders made for it. */
export interface HudReceiptFile { file: string; hash: string; before: string | null; folders: string[] }
export interface HudReceipt { id: string; preset: string; atMs: number; files: HudReceiptFile[] }

/** Settings that were put into a game are recognised by these later on, also when a new version has other values. */
const REMEMBERED = 24;

/**
 * What the last `apply` did to each game, to take it back. Daemon data like the plan records, never a file in the game, and it
 * goes with the project.
 */
export class HudReceipts {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS game_hud_receipts (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      receipt_json TEXT,
      written_json TEXT NOT NULL
    )`);
  }

  read(projectId: string): { last: HudReceipt | null; written: string[] } {
    const row = this.db.prepare('SELECT receipt_json AS receipt, written_json AS written FROM game_hud_receipts WHERE project_id = ?').get(projectId) as { receipt: string | null; written: string } | undefined;
    return { last: row?.receipt ? JSON.parse(row.receipt) as HudReceipt : null, written: row ? JSON.parse(row.written) as string[] : [] };
  }

  keep(projectId: string, receipt: HudReceipt): void {
    const written = [...new Set([...receipt.files.map(one => one.hash), ...this.read(projectId).written])].slice(0, REMEMBERED);
    this.db.prepare(`INSERT INTO game_hud_receipts (project_id, receipt_json, written_json) VALUES (?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET receipt_json = excluded.receipt_json, written_json = excluded.written_json`).run(projectId, JSON.stringify(receipt), JSON.stringify(written));
  }

  /** It was taken back. What was written once is still known. */
  forget(projectId: string): void {
    this.db.prepare('UPDATE game_hud_receipts SET receipt_json = NULL WHERE project_id = ?').run(projectId);
  }
}
