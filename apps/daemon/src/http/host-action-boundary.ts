import type { Express, Request } from 'express';
import { hostActionScope, type ApiErrorCode, type UserApprovalAction } from '@openpixo/contracts';
import { isDesktopAuthGateActive } from '../desktop-auth.js';
import { toolTokenRegistry } from '../tool-tokens.js';
import { sendApiError } from './api-errors.js';
import { GAME_PLAN_NOT_APPROVED } from './project-caller.js';
import { bearerTokenFromRequest, isAgentToken } from './tool-request-auth.js';
import { requireUserApproval, type UserApprovalHttp } from './user-approval.js';

/**
 * Only project-scoped tool routes have a second authority. Verify the project
 * before dispatch, then let the handler enforce its narrower operation grant.
 * Expired tokens never fall back to the browser confirmation flow.
 */
function isScopedTool(req: Request, projectId: string | null, action: UserApprovalAction): boolean {
  if (!projectId) return false;
  const operation = action === 'game-media' ? 'media:scaffold' : action === 'store-install' ? 'media:generate' : undefined;
  const grant = toolTokenRegistry.validate(bearerTokenFromRequest(req), operation ? { operation } : {});
  return grant.ok && grant.grant.projectId === projectId;
}

export function registerHostActionBoundary(app: Express, http: UserApprovalHttp, isPlanning: (id: string) => boolean): void {
  app.use(async (req, res, next) => {
    const scope = hostActionScope(req.method, req.path, req.body);
    if (!scope) return next();
    if (isAgentToken(req)) {
      if (scope.tool && scope.projectId && isScopedTool(req, scope.projectId, scope.action)) {
        if (!isPlanning(scope.projectId)) return next();
        sendApiError(res, 409, GAME_PLAN_NOT_APPROVED as ApiErrorCode, 'Wait for plan approval before changing this game.');
        return;
      }
      sendApiError(res, 403, 'FORBIDDEN', 'This operation requires the user or a valid tool for this game.');
      return;
    }
    // A native picker signs exactly one directory. Do not replace its narrower
    // authority with a general action approval or double-prompt its owner.
    if (scope.action === 'project-import' && isDesktopAuthGateActive()) return next();
    // A permission prompt waits only while its agent runs, and that agent's shell can
    // send the same answer. The desktop app signs the user's. Without one, the browser
    // and pixo are the only places left to answer, so the prompt stays answerable there.
    if (scope.action === 'agent-permission' && !isDesktopAuthGateActive()) return next();
    if (await requireUserApproval(req, res, http, scope)) next();
  });
}
