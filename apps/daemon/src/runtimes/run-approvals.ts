import type { ChatRunStatusResponse, RunApprovalDecision, RunApprovalRequest } from '@openpixo/contracts';
import type { CodexAppServerSession } from '../agent-protocol/codex-app-server/session.js';

export interface RunApprovalSession {
  listApprovals(): RunApprovalRequest[];
  respondApproval(id: string, decision: RunApprovalDecision): boolean;
  stop?(): void;
}

/**
 * Since when a running turn stands still for the user's approval, or null when it does not.
 * A request that timed out or was stopped stays listed for its card, but nobody can answer it.
 */
export function runApprovalWait(run: { status?: string; cancelRequested?: boolean; approvalSession?: RunApprovalSession }): NonNullable<ChatRunStatusResponse['approvalWait']> | null {
  if (run.status !== 'running' || run.cancelRequested) return null;
  const askedAt = (run.approvalSession?.listApprovals() ?? [])
    .filter((request) => (request.status ?? 'pending') === 'pending')
    .map((request) => request.createdAt);
  return askedAt.length > 0 ? { since: Math.min(...askedAt), latest: Math.max(...askedAt) } : null;
}

export function codexRunApprovalSession(session: Pick<CodexAppServerSession, 'listApprovals' | 'respondApproval'>): RunApprovalSession {
  return {
    listApprovals: () => session.listApprovals().map((request) => ({
      ...request,
      id: request.requestId,
      runtime: 'codex',
      tool: request.method,
      summary: request.command ?? request.reason ?? request.method,
      createdAt: request.createdAt ?? Date.now(),
      ...(request.itemId ? { toolUseId: request.itemId } : {}),
    })),
    respondApproval: (id, decision) => session.respondApproval(id, decision),
  };
}
