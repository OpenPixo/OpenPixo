import type Database from 'better-sqlite3';
import { lstat, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';

const RETENTION_DAYS = 30;
const TERMINAL = new Set(['succeeded', 'failed', 'canceled']);

interface MaintenanceOptions {
  db: Database.Database;
  runsDir: string;
  dryRun?: boolean;
  now?: number;
}

/**
 * Called at boot under the daemon writer lock, before accepting any new runs.
 * Retain state for idempotency, status and recovery. Only the event stream of
 * an unreferenced, non-resumable terminal run is eligible for removal.
 */
export async function maintainRunJournals({ db, runsDir, dryRun = true, now = Date.now() }: MaintenanceOptions) {
  const result = { dryRun, retentionDays: RETENTION_DAYS, journals: 0, bytes: 0, eligible: 0, eligibleBytes: 0, removed: 0, errors: 0 };
  const cutoff = now - RETENTION_DAYS * 86_400_000;
  const root = await lstat(runsDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!root?.isDirectory()) return result;
  const entries = await readdir(runsDir, { withFileTypes: true });
  if (!entries.length) return result;
  // Old messages can be linked only by assistantMessageId. Preserve both
  // forms, as well as all outstanding media task references.
  const message = db.prepare('SELECT 1 FROM messages WHERE id = ?');
  let referenced: Set<string> | undefined;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(runsDir, entry.name);
    const journal = path.join(directory, 'events.jsonl');
    const stateFile = path.join(directory, 'state.json');
    try {
      const info = await lstat(journal);
      if (!info.isFile() || info.nlink !== 1) continue;
      result.journals++;
      result.bytes += info.size;
      if (info.mtimeMs >= cutoff || info.size === 0) continue;
      const stateInfo = await lstat(stateFile);
      if (!stateInfo.isFile() || stateInfo.nlink !== 1 || stateInfo.size > 4 * 1024 * 1024) continue;
      const state = JSON.parse(await readFile(stateFile, 'utf8'));
      if (state?.schemaVersion !== 1 || state.id !== entry.name || !TERMINAL.has(state.status)
        || state.resumable !== false || state.terminalRecoveryReason
        || !Number.isSafeInteger(state.terminalAt) || state.terminalAt <= 0 || state.terminalAt >= cutoff
        || !Number.isSafeInteger(state.updatedAt) || state.updatedAt <= 0 || state.updatedAt >= cutoff) continue;
      referenced ??= new Set((db.prepare(`
        SELECT run_id FROM messages WHERE run_id IS NOT NULL
        UNION ALL SELECT run_id FROM media_tasks WHERE run_id IS NOT NULL
      `).pluck().all() as string[]));
      if (referenced.has(entry.name) || (state.assistantMessageId && message.get(state.assistantMessageId))) continue;
      result.eligible++;
      result.eligibleBytes += info.size;
      if (!dryRun) {
        await unlink(journal);
        result.removed++;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.errors++;
    }
  }
  return result;
}

/** A dry run only reads immutable boot records. A destructive pass finishes
 * before the daemon accepts any request that might replay an old journal. */
export async function inventoryRunJournals(options: MaintenanceOptions) {
  try {
    const report = await maintainRunJournals(options);
    if (report.journals || report.errors) console.info('[runs] event journal retention', report);
  } catch {
    console.warn('[runs] event journal retention skipped because storage could not be inspected');
  }
}
