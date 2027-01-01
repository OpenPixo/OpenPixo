import type { Request, Response, RequestHandler } from 'express';
import { unlink } from 'node:fs/promises';
import type { GameMidChange } from '../game/mid-change.js';
import { isAgentToken } from '../http/tool-request-auth.js';
import { recheckUserApproval } from '../http/user-approval.js';
import type { ProjectMutations } from '../projects/mutations.js';

/** Serialize the entire handler, including authorization and post-request cleanup. With `midChange`, what the user saves while an AI works is no change of the AI's. */
export function publicFileMutationHandler(
  mutations: ProjectMutations | undefined,
  handler: (req: Request, res: Response) => Promise<unknown>,
  midChange?: GameMidChange,
): RequestHandler {
  return async (req, res) => {
    const projectId = String(req.params.id ?? req.params[0] ?? '');
    const execute = async () => {
      if (recheckUserApproval(req, res)) return midChange && !isAgentToken(req) ? midChange.byUser(projectId, () => handler(req, res)) : handler(req, res);
      // Multer may already have staged a temporary file before we joined the queue.
      if (req.file?.path) await unlink(req.file.path).catch(() => {});
    };
    if (mutations) await mutations.run(projectId, execute);
    else await execute();
  };
}
