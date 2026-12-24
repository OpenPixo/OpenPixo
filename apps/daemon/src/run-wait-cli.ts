import { isTurnCutShortReason, PRODUCT_CLI_NAME, type TurnCutShortReason } from '@openpixo/contracts';

/**
 * `pixo run wait`: block until a run ends and print one summary, for scripts that
 * would otherwise poll `run info` or parse the `run watch` stream. It follows the
 * run's event stream (`GET /api/runs/:id/events`, the stream the chat follows)
 * until `end`, then reads the final status from `GET /api/runs/:id`.
 */

export const RUN_WAIT_USAGE = `${PRODUCT_CLI_NAME} run wait <runId> [--timeout <seconds>] [--json]`;

export interface RunWaitResult {
  runId: string;
  status: string;
  waitedMs: number;
  /** Event counts by SSE event name; `agent` events are split by their `type`. */
  events: Record<string, number>;
  /** The final `GET /api/runs/:id` body. */
  run: Record<string, unknown>;
}

const LIMIT_NAME: Record<TurnCutShortReason, string> = { output_limit: 'output', step_limit: 'step' };

/** The text form of the result. A run that a limit cut short still says `succeeded`, so name the limit. */
export function runWaitSummary(result: RunWaitResult): string {
  const line = `[run] ${result.runId} ${result.status} after ${(result.waitedMs / 1000).toFixed(1)} s`;
  const { cutShort } = result.run;
  if (!isTurnCutShortReason(cutShort)) return line;
  return `${line}\n[run] stopped early at the ${LIMIT_NAME[cutShort]} limit, the work may not be finished`;
}

export class RunWaitTimeout extends Error {
  constructor(readonly runId: string, readonly waitedMs: number) {
    super(`Run ${runId} had not ended after ${Math.round(waitedMs / 1000)} s.`);
  }
}

async function readJson(response: Response, what: string): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    const error = body?.error as { message?: string } | string | undefined;
    const message = typeof error === 'string' ? error : error?.message;
    throw new Error(`${what} failed (${response.status})${message ? `: ${message}` : ''}`);
  }
  return body ?? {};
}

export async function waitForRunEnd(input: {
  base: string;
  runId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<RunWaitResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const started = Date.now();
  const url = `${input.base}/api/runs/${encodeURIComponent(input.runId)}`;
  const counts: Record<string, number> = {};
  const signal = input.timeoutMs ? AbortSignal.timeout(input.timeoutMs) : undefined;
  try {
    const response = await fetchImpl(`${url}/events`, { headers: { accept: 'text/event-stream' }, ...(signal ? { signal } : {}) });
    if (!response.ok || !response.body) await readJson(response, 'Following the run');
    const decoder = new TextDecoder();
    let buffer = '';
    let ended = false;
    const reader = response.body!.getReader();
    while (!ended) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split: number;
      while (!ended && (split = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const event = /^event: ?(.*)$/m.exec(frame)?.[1]?.trim() || 'message';
        let name = event;
        if (event === 'agent') {
          const data = /^data: ?(.*)$/m.exec(frame)?.[1];
          try { name = `agent:${String((JSON.parse(data ?? '') as { type?: unknown }).type)}`; } catch { /* keep the SSE name */ }
        }
        counts[name] = (counts[name] ?? 0) + 1;
        if (event === 'end') ended = true;
      }
    }
    await reader.cancel().catch(() => undefined);
  } catch (error) {
    if (signal?.aborted) throw new RunWaitTimeout(input.runId, Date.now() - started);
    throw error;
  }
  const run = await readJson(await fetchImpl(url), 'Reading the run');
  return { runId: input.runId, status: String(run.status ?? 'unknown'), waitedMs: Date.now() - started, events: counts, run };
}
