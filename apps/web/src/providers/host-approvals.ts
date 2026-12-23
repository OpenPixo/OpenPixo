import { FOLLOW_UP_PASS_HEADER, FOLLOW_UP_PASS_INVALID, hostActionScope, USER_APPROVAL_HEADER } from '@openpixo/contracts';
import { holdsFollowUpPasses, takeFollowUpPass } from './follow-up-passes';
import { canSignUserApprovals, userApprovalHeaders } from './user-approval';
import { canResend, confirmAsUser, isConfirming } from './user-confirmation';

/**
 * Sign only application requests to this origin. Custom schemes may have
 * opaque "null" origins, so compare the protocol and authority explicitly.
 * Do not let a redirect carry a signature to a different endpoint.
 */
export function withHostApprovals(send: typeof fetch, app: URL): typeof fetch {
  return async (input, init) => {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), app);
    if (url.protocol !== app.protocol || url.host !== app.host || !url.pathname.startsWith('/api/')) {
      return send(input, init);
    }
    const method = init?.method ?? request?.method ?? 'GET';
    const route = hostActionScope(method, url.pathname);
    if (!route || !canSignUserApprovals()) return send(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    if (!headers.has(USER_APPROVAL_HEADER)) {
      let body: unknown;
      if (route.projectId === null && (route.action === 'agent-start' || route.action === 'store-install' || route.action === 'motion-install' || route.action === 'game-adopt')) {
        try {
          if (typeof init?.body === 'string') body = JSON.parse(init.body);
          else if (request) body = await request.clone().json();
        } catch { /* The daemon validates malformed request bodies. */ }
      }
      const projectId = hostActionScope(method, url.pathname, body)?.projectId ?? null;
      const signed = await userApprovalHeaders(route.action, projectId);
      const token = signed[USER_APPROVAL_HEADER];
      if (!token) throw new Error('Could not authorize this action in the desktop app.');
      headers.set(USER_APPROVAL_HEADER, token);
    }
    return send(input, { ...init, headers, redirect: 'error' });
  };
}

/** A JSON body, which names the game for runs and installs; anything else reads as none. */
async function jsonBody(init: RequestInit | undefined, request: Request | undefined): Promise<unknown> {
  try {
    if (typeof init?.body === 'string') return JSON.parse(init.body);
    if (request && !init?.body && request.headers.get('content-type')?.includes('application/json')) return await request.clone().json();
  } catch { /* The daemon validates malformed request bodies. */ }
  return undefined;
}

async function isPassRefusal(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  const body = await response.clone().json().catch(() => null) as { error?: { code?: unknown } } | null;
  return body?.error?.code === FOLLOW_UP_PASS_INVALID;
}

/**
 * The browser's side of the same route policy. Without a desktop host nothing
 * signs, so the daemon asks in a system dialog before each protected request.
 * Route those requests through `confirmAsUser`, which tells the user to answer
 * that dialog and offers a retry when they did not. Reads and other origins pass.
 */
export function withUserConfirmations(send: typeof fetch, app: URL): typeof fetch {
  return async (input, init) => {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), app);
    const method = init?.method ?? request?.method ?? 'GET';
    const route = isConfirming(init) || url.protocol !== app.protocol || url.host !== app.host || !url.pathname.startsWith('/api/')
      ? null : hostActionScope(method, url.pathname);
    // The daemon answers a permission decision at once and opens no system dialog for it.
    if (!route || route.action === 'agent-permission'
      || new Headers(init?.headers ?? request?.headers).has(USER_APPROVAL_HEADER)) return send(input, init);
    // A Request is read once; keep an unread copy for every retry.
    const template = request?.clone();
    // A follow-up of a new game the user just confirmed carries its pass and asks
    // nothing. A refused pass (expired, say) falls back to the system dialog.
    // A body sent once cannot fall back, so such a request asks as before.
    const pass = holdsFollowUpPasses() && canResend(init?.body) ? takeFollowUpPass(method, url.pathname, await jsonBody(init, request)) : null;
    if (pass) {
      const headers = new Headers(init?.headers ?? request?.headers);
      headers.set(FOLLOW_UP_PASS_HEADER, pass);
      const response = await send(template ? template.clone() : input, { ...init, headers });
      if (!await isPassRefusal(response)) return response;
    }
    return confirmAsUser(() => send(template ? template.clone() : input, init), {
      signal: init?.signal ?? request?.signal,
      retryable: canResend(init?.body),
      action: route.action,
    });
  };
}

/** Before the SPA starts, so all providers (including file uploads) use the same transport. */
export function installHostApprovals(): void {
  if (typeof window === 'undefined') return;
  const app = new URL(window.location.href);
  window.fetch = canSignUserApprovals()
    ? withHostApprovals(window.fetch.bind(window), app)
    : withUserConfirmations(window.fetch.bind(window), app);
}
