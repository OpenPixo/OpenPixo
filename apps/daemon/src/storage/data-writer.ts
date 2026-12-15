import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Hold an OS-backed exclusive transaction on a dedicated, empty SQLite file.
 * Never unlink the file: an owner on the old inode would not fence a new one.
 * Crashes release the OS locks without stale PID heuristics or a force unlock.
 * The application's database remains available for normal readers and writes.
 */
export function acquireDataWriter(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true });
  let lock: Database.Database | undefined;
  try {
    lock = new Database(path.join(dataDir, 'daemon-writer.sqlite'), { timeout: 0 });
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    lock?.close();
    if (error instanceof Database.SqliteError && (error.code === 'SQLITE_BUSY' || error.code === 'SQLITE_LOCKED')) {
      throw new Error('The OpenPixo data directory is already in use. Stop the other daemon or select a separate data directory.');
    }
    throw error;
  }
  return () => {
    if (lock?.open) lock.close();
  };
}
