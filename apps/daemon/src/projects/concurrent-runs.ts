import type { ChatConcurrentRun } from '@openpixo/contracts';

/**
 * What `pixo run start` says when another run of the same project is already going (H16): both
 * agents work in one folder at the same time. Each run's changes and undo stay its own, but a file
 * both edit is shared, and undoing one run puts such a file back for both.
 */
export function concurrentRunsWarning(runs: readonly ChatConcurrentRun[]): string {
  const named = runs.map(run => run.conversationId ? `${run.runId} (conversation ${run.conversationId})` : run.runId).join(', ');
  return `[run] warning: ${runs.length === 1 ? 'another run is' : `${runs.length} other runs are`} already working in this project: ${named}. `
    + 'Each run keeps its own changes and undo, but a file both edit is shared; undoing either run puts that file back for both.';
}

/**
 * The other runs of a run's project that are going now, for `ChatRunCreateResponse.concurrentRuns`.
 * A run without a project shares no folder with anyone.
 */
export function concurrentRunsFor(
  runs: { list: (filter: { projectId: string; status: string }) => unknown[] },
  run: { id: string; projectId?: string | null },
): ChatConcurrentRun[] {
  if (!run.projectId) return [];
  return (runs.list({ projectId: run.projectId, status: 'active' }) as { id?: unknown; conversationId?: unknown }[])
    .filter(other => typeof other.id === 'string' && other.id !== run.id)
    .map(other => ({ runId: other.id as string, conversationId: typeof other.conversationId === 'string' ? other.conversationId : null }));
}
