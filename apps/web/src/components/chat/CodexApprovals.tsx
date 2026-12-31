import { useEffect, useRef, useState } from 'react';
import { Button } from '@openpixo/components';
import {
  RUN_APPROVAL_TIMEOUT_MS,
  installsGamePackages,
  type RunApprovalDecision,
  type RunApprovalListResponse,
  type RunApprovalRequest,
} from '@openpixo/contracts';
import { useT } from '../../i18n';
import { notifyRunsChanged } from '../../providers/daemon';
import styles from './CodexApprovals.module.css';

export function RunApprovals({ runId, streaming, onWaitingChange }: {
  runId: string | null | undefined;
  streaming?: boolean;
  /** Since when the run waits for the user (null once nothing does / unmounted): the chat then says so instead of "working". */
  onWaitingChange?: (since: number | null) => void;
}) {
  return runId ? <PendingRunApprovals key={runId} runId={runId} streaming={streaming} onWaitingChange={onWaitingChange} /> : null;
}

export const CodexApprovals = RunApprovals;

function ApprovalSummary({ approval }: { approval: RunApprovalRequest }) {
  const t = useT();
  const path = approval.paths?.[0];
  const mcp = /^mcp__(.+?)__(.+)$/u.exec(approval.tool);
  const summary = approval.tool === 'Write' && path ? t('chat.approval.summary.write', { path })
    : ['Edit', 'MultiEdit', 'NotebookEdit'].includes(approval.tool) && path ? t('chat.approval.summary.edit', { path })
    : approval.tool === 'Bash' && approval.command ? t('chat.approval.summary.command', { command: approval.command })
    : mcp ? t('chat.approval.summary.mcpTool', { server: mcp[1]!, tool: mcp[2]! })
    : approval.runtime === 'claude' ? t('chat.approval.summary.tool', { tool: approval.tool }) : approval.summary;
  return summary ? <p className={styles.summary} title={summary}>{summary}</p> : null;
}

/** What exactly would run, and where. */
function ApprovalFacts({ approval }: { approval: RunApprovalRequest }) {
  return <>
    {approval.command ? <pre><code>{approval.command}</code></pre> : null}
    {approval.details ? <pre><code>{approval.details}</code></pre> : null}
    {approval.cwd ? <code className={styles.path}>{approval.cwd}</code> : null}
    {approval.paths?.map((path) => <code className={styles.path} key={path}>{path}</code>)}
  </>;
}

/**
 * Only the decisions the runtime offers are drawn: a button that can never be used is no choice.
 * Most people cannot judge a command, so the card says which answer is safe and what happens without one.
 */
function ApprovalActions({ approval, submitting, onRespond }: {
  approval: RunApprovalRequest;
  submitting: boolean;
  onRespond: (decision: RunApprovalDecision) => void;
}) {
  const t = useT();
  const offered = (decision: RunApprovalDecision) => approval.availableDecisions?.includes(decision) ?? true;
  return <>
    {offered('decline') ? <p className={styles.note}>{t(installsGamePackages(approval.command) ? 'chat.approval.packages.later' : 'chat.approval.unsure', { minutes: RUN_APPROVAL_TIMEOUT_MS / 60_000 })}</p> : null}
    <div className={styles.actions}>
      {offered('accept') ? <Button size="sm" variant="primary" disabled={submitting} onClick={() => onRespond('accept')}>
        {t('chat.approval.accept')}
      </Button> : null}
      {offered('decline') ? <Button size="sm" variant="secondary" disabled={submitting} onClick={() => onRespond('decline')}>
        {t('chat.approval.decline')}
      </Button> : null}
      {offered('cancel') ? <Button size="sm" variant="ghost" disabled={submitting} onClick={() => onRespond('cancel')}>
        {t('chat.approval.cancel')}
      </Button> : null}
    </div>
  </>;
}

/** Nobody can answer these any more; the card only says what became of the request. */
const isClosed = (approval: RunApprovalRequest) => approval.status === 'timed-out' || approval.status === 'stopped';

function PendingRunApprovals({ runId, streaming, onWaitingChange }: {
  runId: string;
  streaming?: boolean;
  onWaitingChange?: (since: number | null) => void;
}) {
  const t = useT();
  const [approvals, setApprovals] = useState<RunApprovalRequest[]>([]);
  const open = approvals.filter((approval) => !isClosed(approval));
  const waitingSince = open.length > 0 ? Math.min(...open.map((approval) => approval.createdAt)) : null;
  const waitingChange = useRef(onWaitingChange);
  waitingChange.current = onWaitingChange;
  const reported = useRef<number | null>(null);
  useEffect(() => {
    if (Object.is(reported.current, waitingSince)) return;
    reported.current = waitingSince;
    waitingChange.current?.(waitingSince);
    // The notice, the sidebar and the taskbar follow at once instead of at their next poll.
    notifyRunsChanged();
  }, [waitingSince]);
  useEffect(() => () => {
    if (reported.current !== null) waitingChange.current?.(null);
  }, []);
  const [error, setError] = useState<'load' | 'response' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [revision, setRevision] = useState(0);
  const responseController = useRef<AbortController | null>(null);
  const endpoint = `/api/runs/${encodeURIComponent(runId)}/approvals`;

  useEffect(() => () => responseController.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    let nextPoll: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      let closed = false;
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (response.status === 404) {
          closed = true;
          if (!controller.signal.aborted) { setApprovals([]); setError(null); }
          return;
        }
        if (!response.ok) throw new Error(`approvals ${response.status}`);
        const result = await response.json() as RunApprovalListResponse;
        if (!Array.isArray(result.approvals)) throw new Error('Invalid approval list');
        if (controller.signal.aborted) return;
        closed = result.closed === true;
        setApprovals(result.approvals.map((approval) => ({
          ...approval, id: approval.id ?? approval.requestId ?? '', runtime: approval.runtime ?? 'codex',
        })));
        setError((current) => current === 'load' || result.approvals.length === 0 ? null : current);
      } catch {
        if (!controller.signal.aborted) setError('load');
      } finally {
        if (!controller.signal.aborted && !closed) nextPoll = setTimeout(() => void refresh(), 1_000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(nextPoll);
    };
  }, [endpoint, revision, streaming]);

  async function respond(requestId: string, decision: RunApprovalDecision) {
    if (responseController.current) return;
    const controller = new AbortController();
    responseController.current = controller;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(requestId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`approval response ${response.status}`);
      if (controller.signal.aborted) return;
      setApprovals((current) => current.filter((approval) => approval.id !== requestId));
    } catch {
      if (!controller.signal.aborted) setError('response');
    } finally {
      if (!controller.signal.aborted) {
        responseController.current = null;
        setSubmitting(false);
        setRevision((current) => current + 1);
      }
    }
  }

  if (approvals.length === 0 && !error) return null;

  return (
    <section className={styles.root} role="region" aria-label={t('chat.approval.title')}>
      {approvals.map((approval) => (
        <article
          className={styles.request}
          key={approval.id}
          aria-busy={submitting}
          // The chat's "show me" button brings the user here. The keyboard lands on the card, not on Allow.
          {...(isClosed(approval) ? {} : { 'data-awaits-approval': 'run', tabIndex: -1 })}
        >
          <strong>{installsGamePackages(approval.command) ? t('chat.approval.packages.title') : t('chat.approval.titleRuntime', { runtime: approval.runtime === 'claude' ? 'Claude Code' : approval.runtime === 'codex' ? 'Codex' : approval.runtime })}</strong>
          {approval.fromSubAgent ? <small>{t('chat.approval.fromSubAgent')}</small> : null}
          {installsGamePackages(approval.command) ? <>
            <p>{t('chat.approval.packages.body')}</p>
            <details><summary>{t('chat.approval.packages.command')}</summary><ApprovalFacts approval={approval} /></details>
          </> : <>
            {approval.reason ? <p>{approval.reason}</p> : null}
            {/* With the agent's own words above, the full command below is enough. */}
            {approval.reason && approval.command ? null : <ApprovalSummary approval={approval} />}
            <ApprovalFacts approval={approval} />
          </>}
          {isClosed(approval) ? (
            <p role="status">{t(approval.status === 'timed-out' ? 'chat.approval.timedOut' : 'chat.approval.stoppedDenied')}</p>
          ) : <ApprovalActions approval={approval} submitting={submitting} onRespond={(decision) => void respond(approval.id, decision)} />}
        </article>
      ))}
      {error ? <p className={styles.error} role="alert">{t(error === 'load' ? 'chat.approval.loadFailure' : 'chat.approval.responseFailure')}</p> : null}
    </section>
  );
}
