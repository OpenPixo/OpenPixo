import type { Request, Response } from 'express';
import type { DesktopConfirmSpendInput, DesktopSpendKind } from '@openpixo/sidecar-proto';
import { AccountError } from '../account/errors.js';
import { isAgentToken } from '../http/tool-request-auth.js';

/**
 * Spending that may come from an agent's shell waits for the user's yes in the app.
 *
 * The daemon cannot tell the user from an agent's shell by a request alone: both are a
 * loopback peer with no token (review 2.5.2). An agent has a shell only while one of its
 * runs is active, so a spending request with no agent token that arrives then is held,
 * and the daemon asks the desktop app over its own IPC connection. The desktop answers
 * with a dialog of its main process, which no web page, renderer script or shell can
 * click, so the agent cannot approve its own request. Outside a run, and for requests
 * that carry an agent's token (paid from the art budget under its own rules), nothing
 * changes. With no desktop app to ask (a browser alone, a headless daemon), a spend
 * during a run is refused with `SPEND_NEEDS_APP`; it is never let through unasked.
 */

/** What the app's dialog says is being spent. */
export interface Spend {
  kind: DesktopSpendKind;
  /** Credits it costs, when the daemon knows them; otherwise the dialog says "the price you were shown". */
  credits?: number | null | undefined;
  /** What is bought: an item, a plan, a character. */
  item?: string | null | undefined;
  /** The game it is for. */
  projectId?: string | null | undefined;
}

export type SpendDecision = 'approved' | 'refused' | 'unavailable';
/** Asks the desktop app; `unavailable` when no app can show the dialog. */
export type SpendConfirmer = (input: DesktopConfirmSpendInput) => Promise<SpendDecision>;

export interface SpendGateDeps {
  /** True while any agent run is active on this daemon. */
  agentRunActive: () => boolean;
  confirm: SpendConfirmer | null;
  /** A request that carries the operator's API token (never given to agents) needs no dialog. */
  operatorRequest?: (req: Request) => boolean;
  projectName?: (projectId: string) => string | null;
  timeoutMs?: number;
}

function requestLocale(req: Request): string | null {
  const first = String(req.get('accept-language') ?? '').split(',')[0]?.split(';')[0]?.trim();
  return first && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(first) ? first : null;
}

export interface SpendGate {
  /**
   * Resolves true when the request may spend. Otherwise the refusal has been sent (or the
   * caller has gone away) and the route must stop: nothing may be spent.
   */
  allow(req: Request, res: Response, spend: Spend): Promise<boolean>;
  /** Whether a spend now would wait for the app, for the CLI's "confirm in the app" line. */
  holding(): boolean;
}

// Under the CLI fetch's own five-minute wait for an answer, so the CLI hears the refusal.
export const SPEND_CONFIRM_TIMEOUT_MS = 4 * 60_000;
/** More than this many waiting at once is not the user buying; the rest are refused at once. */
const MAX_WAITING = 3;

export function createSpendGate(deps: SpendGateDeps): SpendGate {
  const timeoutMs = deps.timeoutMs ?? SPEND_CONFIRM_TIMEOUT_MS;
  // One dialog at a time, in the order the requests came.
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  const refuse = (res: Response, code: 'SPEND_REFUSED' | 'SPEND_NEEDS_APP'): false => {
    if (!res.headersSent) {
      const error = new AccountError(code);
      res.status(error.status).json(error.response());
    }
    return false;
  };

  async function allow(req: Request, res: Response, spend: Spend): Promise<boolean> {
    if (isAgentToken(req)) return true;
    if (deps.operatorRequest?.(req)) return true;
    if (!deps.agentRunActive()) return true;
    if (!deps.confirm) return refuse(res, 'SPEND_NEEDS_APP');
    if (waiting >= MAX_WAITING) return refuse(res, 'SPEND_REFUSED');

    let gone = false;
    const onClose = () => { if (!res.writableEnded) gone = true; };
    res.once('close', onClose);
    waiting += 1;
    try {
      const input: DesktopConfirmSpendInput = {
        kind: spend.kind,
        credits: typeof spend.credits === 'number' && Number.isFinite(spend.credits) && spend.credits >= 0 ? spend.credits : null,
        item: spend.item ?? null,
        project: spend.projectId ? deps.projectName?.(spend.projectId) ?? null : null,
        // The app's own window sends the language it shows; the desktop falls back to the system's.
        locale: requestLocale(req),
        timeoutMs,
      };
      const confirm = deps.confirm;
      const asked = queue.then(async (): Promise<SpendDecision> => {
        if (gone) return 'refused';
        try { return await confirm(input); } catch { return 'unavailable'; }
      });
      queue = asked.catch(() => undefined);
      const decision = await asked;
      // The caller left while the dialog was open: nothing is spent, whatever the answer.
      if (gone) return false;
      if (decision === 'approved') return true;
      return refuse(res, decision === 'unavailable' ? 'SPEND_NEEDS_APP' : 'SPEND_REFUSED');
    } finally {
      waiting -= 1;
      res.off('close', onClose);
    }
  }

  return { allow, holding: () => deps.agentRunActive() };
}

/** A gate that never holds, for tests and callers built without one. */
export const OPEN_SPEND_GATE: SpendGate = { allow: async () => true, holding: () => false };
