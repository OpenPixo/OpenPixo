import { hostActionScope, USER_APPROVAL_HEADER } from '@openpixo/contracts';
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
    if (!route || new Headers(init?.headers ?? request?.headers).has(USER_APPROVAL_HEADER)) return send(input, init);
    // A Request is read once; keep an unread copy for every retry.
    const template = request?.clone();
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
