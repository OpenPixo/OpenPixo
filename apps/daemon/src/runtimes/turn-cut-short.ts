import { turnEndedByAskingUser, type TurnCutShortReason } from '@openpixo/contracts';

/** How OpenCode opens the assistant message it adds to the last request of a turn. */
const OPENCODE_STEP_LIMIT_NOTICE = 'CRITICAL - MAXIMUM STEPS REACHED';

/**
 * Whether this is the request OpenCode sends once `agent.build.steps` is used up: tools are off and
 * the model may only report. Its output does not say so, and counting its steps misses the ones a
 * compaction uses, so the request is the only exact sign. Recorded on 1.18.35 in
 * `tests/fixtures/opencode-cli-recordings`; re-check it when the pin in `tools/pack/package.json` moves.
 */
export function isOpenCodeStepLimitRequest(body: Buffer): boolean {
  // Bodies run to megabytes, and nearly none carries the notice.
  if (!body.includes(OPENCODE_STEP_LIMIT_NOTICE)) return false;
  try {
    const messages = (JSON.parse(body.toString('utf8')) as { messages?: unknown } | null)?.messages;
    const last = Array.isArray(messages) ? messages.at(-1) as { role?: unknown; content?: unknown } | null : null;
    // Only the host speaks last as the assistant; the same words in a file the agent read are not a limit.
    return last?.role === 'assistant' && typeof last.content === 'string'
      && last.content.startsWith(OPENCODE_STEP_LIMIT_NOTICE);
  } catch { return false; }
}

/**
 * Why a run whose agent exited normally still stopped early, or null for a turn that ended by itself.
 * A turn that changed no file is not a sign: plain answers change none. At the step limit a question
 * to the user is the next step, so that turn waits for the answer; a reply cut off mid-way never does.
 */
export function resolveTurnCutShort(run: {
  truncatedMidTurn?: boolean;
  atStepLimit: boolean;
  visibleText?: string;
}): TurnCutShortReason | null {
  if (run.atStepLimit && !turnEndedByAskingUser(run.visibleText ?? '')) return 'step_limit';
  return run.truncatedMidTurn ? 'output_limit' : null;
}
