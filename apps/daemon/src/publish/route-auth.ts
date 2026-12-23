import type { Request, Response } from 'express';
import { AccountError, PublishCloudError } from '../account/errors.js';
import { authorizeProjectCaller } from '../http/project-caller.js';
import type { RouteDeps } from '../server-context.js';
import { PublishRequestError } from './service.js';

export type PublishRouteAuthDeps = RouteDeps<'db' | 'http' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'>;

/** `agent` tells the route to apply the limits a run-scoped token lives under. */
export interface PublishCaller { agent: boolean }

/** The creator's session or a run token for this exact project and operation. Sends the refusal itself. */
export async function authorizePublishCaller(ctx: PublishRouteAuthDeps, req: Request, res: Response,
  access: { write: boolean; operation: string }): Promise<PublishCaller | null> {
  const caller = await authorizeProjectCaller(ctx, req, res, String(req.params.id),
    { ...access, refusals: { planning: 'Sharing waits until the user approves the plan' } });
  return caller && { agent: caller.grant !== null };
}

export function sendPublishFailure(ctx: Pick<PublishRouteAuthDeps, 'http'>, res: Response, error: unknown): void {
  if (error instanceof AccountError || error instanceof PublishCloudError) { res.status(error.status).json(error.response()); return; }
  if (error instanceof PublishRequestError) { ctx.http.sendApiError(res, error.status, error.code, error.message); return; }
  console.error('[publish] request failed:', error);
  ctx.http.sendApiError(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Try again.');
}
