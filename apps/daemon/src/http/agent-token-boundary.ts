import type { Express, NextFunction, Request, Response } from 'express';
import { sendApiError } from './api-errors.js';
import { isAgentToken } from './tool-request-auth.js';

/** A route family only the user may call: the web UI and the user's own `pixo` never carry an agent's token. */
interface UserOnlyRoute {
  path: RegExp;
  /** `write` leaves reads open to an agent; `all` refuses reads too. */
  methods: 'all' | 'write';
  refusal: string;
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Everything here hands an agent more than its run was given: a shell outside its sandbox,
 * settings that choose which programs future runs start, the user's files, chats and projects
 * behind the read-only planning turn, or the app itself. Each route's own handler does not look
 * at tokens, so the refusal is made once, ahead of all of them.
 */
export const USER_ONLY_ROUTES: readonly UserOnlyRoute[] = [
  { path: /^\/api\/projects\/[^/]+\/terminals(?:\/|$)/u, methods: 'all', refusal: 'Only the user can open or drive a terminal.' },
  { path: /^\/api\/app-config\/?$/u, methods: 'write', refusal: 'Only the user can change app settings.' },
  { path: /^\/api\/mcp\/(?:servers|install|oauth)(?:\/|$)/u, methods: 'write', refusal: 'Only the user can change MCP servers.' },
  { path: /^\/api\/project-locations(?:\/|$)/u, methods: 'write', refusal: 'Only the user can change project locations.' },
  { path: /^\/api\/projects\/[^/]+\/?$/u, methods: 'write', refusal: 'Only the user can rename or delete a project.' },
  {
    path: /^\/api\/projects\/[^/]+\/(?:files|raw|folders|upload|duplicate|tabs)(?:\/|$)/u,
    methods: 'write',
    refusal: 'An agent changes files with its own tools, not through the project file routes.',
  },
  // A chat holds the plan the user approves and every answer they gave.
  { path: /^\/api\/projects\/[^/]+\/conversations(?:\/|$)/u, methods: 'write', refusal: 'Only the user can start, change or delete a chat.' },
];

/**
 * The refusal for a request, or null when an agent's token may make it (or there is none).
 * Express matches routes without regard to case, so `/API/Projects/x/Terminals` reaches the
 * terminal handler; the path is compared in lower case to match the same requests.
 */
export function userOnlyRefusal(method: string, path: string, agentToken: boolean): string | null {
  if (!agentToken) return null;
  const read = READ_METHODS.has(method.toUpperCase());
  const lowered = path.toLowerCase();
  const route = USER_ONLY_ROUTES.find(entry => entry.path.test(lowered) && (entry.methods === 'all' || !read));
  return route?.refusal ?? null;
}

/** Registered ahead of the routes it covers. A `pixott_` token counts whether or not it still validates. */
export function registerAgentTokenBoundary(app: Express): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const refusal = userOnlyRefusal(req.method, req.path, isAgentToken(req));
    if (refusal) { sendApiError(res, 403, 'FORBIDDEN', refusal); return; }
    next();
  });
}
