import { PRODUCT_NAME } from '@openpixo/contracts';
import { SPEND_CONFIRM_TIMEOUT_MS } from './spend-confirmation.js';
import { spendFor } from './spend-holds.js';

/**
 * The CLI half of the spend hold (`spend-confirmation.ts`): a spending `pixo` command run
 * while an agent is working waits for the user's yes in the app, and says so, on stderr so
 * `--json` output stays clean. It changes nothing else: the daemon decides.
 */
export const SPEND_WAIT_LINE = `The AI is working right now, so ${PRODUCT_NAME} asks you to confirm this in the app window. Waiting for your answer...`;

/** Long enough for the dialog to time out first, so the CLI hears the daemon's answer. */
export const SPEND_REQUEST_TIMEOUT_MS = SPEND_CONFIRM_TIMEOUT_MS + 30_000;

/** A spend that answers within this long was not held; only a slower one checks and says so. */
const SPEND_WAIT_NOTE_AFTER_MS = 1_500;

/** True when this request goes through the hold, by the same table the daemon uses. */
export function isSpendRequest(method: string, path: string, body: unknown): boolean {
  return method.toUpperCase() === 'POST' && spendFor({ path: path.split('?')[0]!, body }) !== null;
}

/**
 * Sends a request and, when it is a spend still waiting after a moment, asks the daemon
 * whether it is held for the app and prints the wait line once. Never fails the command.
 */
export async function withSpendWaitNote<T>(base: string, method: string, path: string, body: unknown, send: () => Promise<T>): Promise<T> {
  if (!isSpendRequest(method, path, body)) return await send();
  let settled = false;
  const timer = setTimeout(() => {
    void (async () => {
      try {
        const response = await fetch(`${base.replace(/\/$/u, '')}/api/spending/hold`, { signal: AbortSignal.timeout(3_000) });
        const answer = response.ok ? await response.json() as { holding?: unknown } : null;
        if (!settled && answer?.holding === true) process.stderr.write(`${SPEND_WAIT_LINE}\n`);
      } catch {
        // The daemon answers the spend itself; this line is only a courtesy.
      }
    })();
  }, SPEND_WAIT_NOTE_AFTER_MS);
  timer.unref?.();
  try {
    return await send();
  } finally {
    settled = true;
    clearTimeout(timer);
  }
}
