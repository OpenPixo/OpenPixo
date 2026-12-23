import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { gamePlanIsPending, type ApiError, type ApiErrorCode, type Project } from '@openpixo/contracts';
import { getProject } from '../db.js';
import type { HttpDeps, RouteDeps } from '../server-context.js';
import { toolTokenRegistry, type ToolOperation, type ToolTokenGrant, type ToolTokenValidationResult } from '../tool-tokens.js';
import { sendApiError } from './api-errors.js';
import { bearerTokenFromRequest, isAgentToken } from './tool-request-auth.js';

/** The code a request gets when it has to wait until the user approves the game's plan. */
export const GAME_PLAN_NOT_APPROVED = 'GAME_PLAN_NOT_APPROVED';

export interface ProjectCallerDeps extends RouteDeps<'db' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  http: Pick<HttpDeps, 'isLocalSameOrigin' | 'resolvedPortRef'>;
}

export interface Refusal { status: number; code: string; message: string; details?: NonNullable<ApiError['details']> }
export type InvalidToolToken = Extract<ToolTokenValidationResult, { ok: false }>;

/** What one route asks of whoever calls it. */
export interface ProjectCallerAccess {
  /** What an agent's token must have been granted. */
  operation: ToolOperation;
  /** The endpoint it must have been granted; the route's own path unless another route's grant covers this one. */
  endpoint?: string;
  /** Whether the request changes the game or anything kept for it. */
  write: boolean;
  /**
   * Lets an agent make this write before the user approves the plan. The daemon makes the change
   * itself, outside the read-only turn that holds a planning agent, so the default is no.
   */
  whilePlanning?: boolean;
  /** Asks for a token whatever the request carries, as sandbox mode does. */
  tokenOnly?: boolean;
  /** Lets a page load the answer by address; see `AuthorizeProjectRequestOptions`. */
  allowNavigationQuery?: boolean;
  /** The words, and where they differ the codes, that this route's callers already know. */
  refusals?: {
    /** For a token that does not work or belongs to another game. */
    token?: string;
    /** Answers a token that does not work with its own reason. */
    invalidToken?: (invalid: InvalidToolToken) => Refusal;
    planning?: string | Refusal;
    origin?: string;
  };
}

export interface ProjectCaller {
  project: Project;
  /** The agent's run; null when the caller is the user. */
  grant: ToolTokenGrant | null;
}

/** Tells the agent which part of its token failed, for routes whose CLI prints the code. */
export const namedTokenRefusal = ({ code, message }: InvalidToolToken): Refusal => ({ status: 403, code, message });

/**
 * The one check for a route that works on a single game: the user at this machine, or an agent
 * whose token works, names this operation, belongs to this game and is not waiting for plan
 * approval. Sends the refusal itself and returns null. A route that takes its game from the path
 * uses `projectCallerRoute`, which the write route test recognizes; one that learns the game from
 * the body or a run calls this and is a named exception there.
 */
export async function authorizeProjectCaller(ctx: ProjectCallerDeps, req: Request, res: Response, projectId: string,
  access: ProjectCallerAccess): Promise<ProjectCaller | null> {
  const { isLocalSameOrigin, resolvedPortRef } = ctx.http;
  const refuse = ({ status, code, message, details }: Refusal): null => {
    sendApiError(res, status, code as ApiErrorCode, message, details ? { details } : {});
    return null;
  };
  const { write, refusals = {} } = access;
  const storage = write ? { mode: 'write' as const, capability: 'writeFiles' as const }
    : { mode: 'read' as const, ...(access.allowNavigationQuery ? { allowNavigationQuery: true } : {}) };
  let grant: ToolTokenGrant | null = null;
  // A token that no longer works still marks an agent; it never falls back to the user's authority.
  if (isAgentToken(req) || access.tokenOnly) {
    const forbidden = { status: 403, code: 'FORBIDDEN', message: refusals.token ?? 'A tool token for this project is required' };
    const validation = toolTokenRegistry.validate(bearerTokenFromRequest(req), { operation: access.operation, endpoint: access.endpoint ?? req.route.path });
    if (!validation.ok) return refuse(refusals.invalidToken?.(validation) ?? forbidden);
    if (validation.grant.projectId !== projectId) return refuse(forbidden);
    grant = validation.grant;
    if (!await ctx.authorizeProjectToolRequest(res, projectId, storage)) return null;
  } else {
    if ((write || !['GET', 'HEAD'].includes(req.method)) && !isLocalSameOrigin(req, resolvedPortRef.current)) {
      return refuse({ status: 403, code: 'FORBIDDEN', message: refusals.origin ?? 'local origin required' });
    }
    if (!await ctx.authorizeProjectRequest(req, res, projectId, storage)) return null;
  }
  // Read after the awaits, so a plan reopened or a game deleted meanwhile counts.
  const project = getProject(ctx.db, projectId) as Project | null | undefined;
  if (!project) return refuse({ status: 404, code: 'PROJECT_NOT_FOUND', message: 'project not found' });
  if (grant && write && !access.whilePlanning && gamePlanIsPending(project.metadata)) {
    const planning = refusals.planning ?? 'Wait for plan approval before changing this game.';
    return refuse(typeof planning === 'string' ? { status: 409, code: GAME_PLAN_NOT_APPROVED, message: planning } : planning);
  }
  return { project, grant };
}

const checkedRoutes = new WeakSet<object>();

/** A handler for `/api/projects/:id/…` that runs only for a caller `authorizeProjectCaller` let through. */
export function projectCallerRoute(ctx: ProjectCallerDeps, access: ProjectCallerAccess,
  handler: (req: Request, res: Response, caller: ProjectCaller, next: NextFunction) => unknown): RequestHandler {
  const route: RequestHandler = async (req, res, next) => {
    const caller = await authorizeProjectCaller(ctx, req, res, String(req.params.id), access);
    if (caller) await handler(req, res, caller, next);
  };
  checkedRoutes.add(route);
  return route;
}

/** True only for what `projectCallerRoute` made, so the route list cannot claim a check that does not run. */
export function isProjectCallerRoute(handler: unknown): boolean {
  return typeof handler === 'function' && checkedRoutes.has(handler);
}
