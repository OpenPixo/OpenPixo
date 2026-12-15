import { hostActionScope, USER_APPROVAL_HEADER } from '@openpixo/contracts';
import { canSignUserApprovals, userApprovalHeaders } from './user-approval';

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

/** Before the SPA starts, so all providers (including file uploads) use the same transport. */
export function installHostApprovals(): void {
  if (typeof window === 'undefined' || !canSignUserApprovals()) return;
  window.fetch = withHostApprovals(window.fetch.bind(window), new URL(window.location.href));
}
