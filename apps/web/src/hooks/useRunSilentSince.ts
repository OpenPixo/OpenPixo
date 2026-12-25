import { useEffect, useState } from 'react';
import { SLOW_UPSTREAM_AFTER_MS } from '../components/chat/ExecutionShell';
import { upstreamActivityAt } from '../runtime/chat/upstream-activity';

const CHECK_EVERY_MS = 10_000;

/**
 * When the agent of a running turn was last heard of, once that is a minute or more ago; null
 * while it talks. The value stays the same through one silence, so the chat is not drawn again.
 */
export function useRunSilentSince(runId: string | null | undefined, running: boolean, startedAt: number | undefined): number | null {
  const [silentSince, setSilentSince] = useState<number | null>(null);
  useEffect(() => {
    if (!runId || !running) { setSilentSince(null); return; }
    const check = () => {
      const lastHeard = upstreamActivityAt(runId) ?? startedAt;
      setSilentSince(lastHeard !== undefined && Date.now() - lastHeard >= SLOW_UPSTREAM_AFTER_MS ? lastHeard : null);
    };
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [runId, running, startedAt]);
  return silentSince;
}
