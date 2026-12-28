import path from 'node:path';

/**
 * What a run wrote into its project, as far as anyone said so. Two runs of one project can run at
 * the same time (H16, 2026-12-22), and a before/after look at the folder cannot tell their writes
 * apart, so a run's own changes start from what it reports:
 * - its agent's tool calls (Claude Write/Edit, Codex `fileChange`), folded into the run's side-effect
 *   ledger as they stream;
 * - what the daemon itself wrote into the project for it (`pixo sound add`, `pixo font add`, a finished media task),
 *   noted here, since the agent only ran a command for those.
 *
 * Kept in memory for the life of the daemon process, like the runs themselves.
 */

const MAX_RUNS = 500;
const journal = new Map<string, Set<string>>();

/** Note files the daemon wrote into a project on a run's behalf. Absolute paths. */
export function noteRunFileWrites(runId: string | null | undefined, absolutePaths: Iterable<string>): void {
  if (!runId) return;
  let files = journal.get(runId);
  if (!files) {
    if (journal.size >= MAX_RUNS) {
      const oldest = journal.keys().next().value;
      if (oldest !== undefined) journal.delete(oldest);
    }
    files = new Set();
    journal.set(runId, files);
  }
  for (const file of absolutePaths) if (file) files.add(file);
}

export function daemonFileWritesForRun(runId: string): readonly string[] {
  return [...(journal.get(runId) ?? [])];
}

/** Test-only. */
export function clearRunFileWrites(): void {
  journal.clear();
}

/** Every path a run reports writing: its tool calls' paths, then the daemon's writes for it. */
export function reportedRunFileWrites(run: { id: string; sideEffectLedger?: { writtenFilePaths?: Iterable<string> } | null }): string[] {
  return [...(run.sideEffectLedger?.writtenFilePaths ?? []), ...daemonFileWritesForRun(run.id)];
}

/**
 * The project-relative, slash-separated form of a reported path, or null when it is not inside the
 * project. A relative path is taken as relative to the project folder (the run's working folder).
 * `folders` are the project folder as given and as resolved, since a tool may report either.
 */
export function projectRelativeWritePath(folders: readonly string[], raw: string): string | null {
  if (!raw) return null;
  if (!path.isAbsolute(raw)) {
    const relative = path.normalize(raw).split(path.sep).join('/').replace(/^\.\//u, '');
    return relative && relative !== '.' && !relative.startsWith('../') && relative !== '..' ? relative : null;
  }
  for (const folder of folders) {
    const relative = path.relative(folder, raw);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) return relative.split(path.sep).join('/');
  }
  return null;
}

/** A path key that matches the file system's own idea of "the same file". */
export function writePathKey(relative: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? relative.normalize('NFC').toLowerCase() : relative;
}

/** The keys (see `writePathKey`) of the project files among `reported`. */
export function reportedWriteKeys(folders: readonly string[], reported: Iterable<string>): Set<string> {
  const keys = new Set<string>();
  for (const raw of reported) {
    const relative = projectRelativeWritePath(folders, raw);
    if (relative) keys.add(writePathKey(relative));
  }
  return keys;
}
