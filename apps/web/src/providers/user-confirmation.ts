import { useSyncExternalStore } from 'react';
import {
  USER_APPROVAL_INVALID,
  USER_APPROVAL_TTL_MS,
  isUserConfirmationRefusal,
  type UserConfirmationRefusal,
} from '@openpixo/contracts';

/**
 * Outside the desktop app a protected request carries no signature, so the
 * daemon opens a native Yes/No box and holds the request until it is answered
 * (`requireUserApproval`). That box can open behind other windows. This module
 * is the one place the page learns about it, for every screen: while such a
 * request waits it says to answer the OpenPixo system dialog, and when the user
 * did not confirm it shows the daemon's reason and offers to send it again.
 * `UserConfirmationHost` draws both. Nothing here approves anything: a retry is
 * a new request the daemon asks about again.
 */

/** A refusal waiting for the user: retry, or hand the refusal to the screen that asked. */
export interface UserConfirmationRefusalPrompt {
  id: number;
  /** The daemon's case, or null when an older daemon sent none. */
  reason: UserConfirmationRefusal | null;
  /** The daemon's own words. */
  message: string;
  /** The action the request was for, as the system dialog names it; null when the caller did not say. */
  action: string | null;
}

export interface UserConfirmationState {
  /** A request is waiting on the system dialog now. */
  waiting: boolean;
  refusal: UserConfirmationRefusalPrompt | null;
}

const IDLE: UserConfirmationState = { waiting: false, refusal: null };

/**
 * The daemon shows one system dialog at a time and answers a second request at
 * once with reason `busy`, having shown nothing and done nothing. Such a request
 * is sent again every second until that dialog closes, for at most as long as
 * a dialog can stay open, without asking the user.
 */
export const BUSY_RETRY_MS = 1000;
const BUSY_GIVE_UP_MS = USER_APPROVAL_TTL_MS + 5000;

let state: UserConfirmationState = IDLE;
let inFlight = 0;
let nextId = 1;
/** Refusals waiting for the user, oldest first; the first one is on screen. */
let prompts: Array<{ prompt: UserConfirmationRefusalPrompt; settle: (retry: boolean) => void }> = [];
const listeners = new Set<() => void>();

function publish(next: UserConfirmationState): void {
  if (next.waiting === state.waiting && next.refusal === state.refusal) return;
  state = next;
  for (const listener of listeners) listener();
}

export function getUserConfirmationState(): UserConfirmationState {
  return state;
}

export function subscribeUserConfirmation(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useUserConfirmationState(): UserConfirmationState {
  return useSyncExternalStore(subscribeUserConfirmation, getUserConfirmationState, () => IDLE);
}

/**
 * The user's answer to the refusal on screen: send it again, or give the refusal
 * back. With `id`, it answers only that refusal, so a late click cannot answer a newer one.
 */
export function answerUserConfirmationRefusal(retry: boolean, id?: number): void {
  const current = prompts[0];
  if (!current || (id !== undefined && current.prompt.id !== id)) return;
  prompts = prompts.slice(1);
  publish({ ...state, refusal: prompts[0]?.prompt ?? null });
  current.settle(retry);
}

export function resetUserConfirmationsForTests(): void {
  const waiting = prompts;
  prompts = [];
  for (const entry of waiting) entry.settle(false);
  inFlight = 0;
  state = IDLE;
  for (const listener of listeners) listener();
}

/** The daemon's refusal of an unconfirmed request, or null for any other answer. */
async function readRefusal(response: Response): Promise<Omit<UserConfirmationRefusalPrompt, 'id' | 'action'> | null> {
  if (response.status !== 403) return null;
  const body = await response.clone().json().catch(() => null) as
    { error?: { code?: unknown; message?: unknown; details?: { reason?: unknown } | null } } | null;
  if (body?.error?.code !== USER_APPROVAL_INVALID) return null;
  const reason = body.error.details?.reason;
  return {
    reason: isUserConfirmationRefusal(reason) ? reason : null,
    message: typeof body.error.message === 'string' ? body.error.message : '',
  };
}

/** Queue the refusal behind any already on screen; resolves with the user's choice. */
function ask(refusal: Omit<UserConfirmationRefusalPrompt, 'id'>, signal: AbortSignal | null | undefined): Promise<boolean> {
  return new Promise(resolve => {
    const entry = {
      prompt: { id: nextId++, ...refusal },
      settle: (retry: boolean) => {
        signal?.removeEventListener('abort', giveUp);
        resolve(retry);
      },
    };
    // A caller that gives up takes its refusal off the queue, on screen or not.
    function giveUp() {
      if (!prompts.includes(entry)) return;
      prompts = prompts.filter(item => item !== entry);
      publish({ ...state, refusal: prompts[0]?.prompt ?? null });
      entry.settle(false);
    }
    prompts = [...prompts, entry];
    publish({ ...state, refusal: prompts[0]!.prompt });
    signal?.addEventListener('abort', giveUp, { once: true });
  });
}

function aborted(signal: AbortSignal | null | undefined): never {
  throw signal?.reason ?? new DOMException('The request was cancelled.', 'AbortError');
}

/** Until the daemon gives an answer other than "another dialog is open", or the wait runs out. */
async function sendPastBusy(send: () => Promise<Response>, signal: AbortSignal | null | undefined, retryable: boolean) {
  const started = Date.now();
  inFlight += 1;
  publish({ ...state, waiting: true });
  try {
    for (;;) {
      if (signal?.aborted) aborted(signal);
      const response = await send();
      const refusal = retryable && !signal?.aborted ? await readRefusal(response) : null;
      if (refusal?.reason !== 'busy' || Date.now() - started + BUSY_RETRY_MS > BUSY_GIVE_UP_MS) return { response, refusal };
      await new Promise(resolve => setTimeout(resolve, BUSY_RETRY_MS));
    }
  } finally {
    // A reset for tests may already have cleared the count.
    inFlight = Math.max(0, inFlight - 1);
    if (inFlight === 0) publish({ ...state, waiting: false });
  }
}

async function attempt(send: () => Promise<Response>, options: ConfirmOptions): Promise<Response> {
  for (;;) {
    const { response, refusal } = await sendPastBusy(send, options.signal, options.retryable ?? true);
    if (!refusal || !await ask({ ...refusal, action: options.action ?? null }, options.signal)) return response;
  }
}

/** Set on a request this module already tracks, so the browser transport does not track it twice. */
const CONFIRMING = Symbol('openpixo.user-confirmation');

export function markConfirming(init: RequestInit = {}): RequestInit {
  return { ...init, [CONFIRMING]: true } as RequestInit;
}

export function isConfirming(init: RequestInit | undefined): boolean {
  return Boolean(init && (init as Record<symbol, unknown>)[CONFIRMING]);
}

/** A body fetch can send twice. A stream is read once, so its request cannot be retried. */
export function canResend(body: BodyInit | null | undefined): boolean {
  return !(typeof ReadableStream !== 'undefined' && body instanceof ReadableStream);
}

/**
 * Send a request the daemon will ask the user about in a system dialog. `send`
 * must be safe to call again: a retry sends the same request anew. Resolves with
 * the daemon's last answer, a refusal included when the user gives up.
 */
export function confirmAsUser(send: () => Promise<Response>, options: ConfirmOptions = {}): Promise<Response> {
  return attempt(send, options);
}

export interface ConfirmOptions {
  signal?: AbortSignal | null;
  /** False for a request that cannot be sent twice; its refusal goes straight back. */
  retryable?: boolean;
  /** The action the daemon asks about, shown with a refusal so the user knows which request it was. */
  action?: string;
}
