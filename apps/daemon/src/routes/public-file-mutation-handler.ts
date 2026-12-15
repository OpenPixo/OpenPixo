import type { Request, Response, RequestHandler } from 'express';
import { unlink } from 'node:fs/promises';
import { recheckUserApproval } from '../http/user-approval.js';
import type { ProjectMutations } from '../projects/mutations.js';

/** Serialize the entire handler, including authorization and post-request cleanup. */
export function publicFileMutationHandler(
  mutations: ProjectMutations | undefined,
  handler: (req: Request, res: Response) => Promise<unknown>,
): RequestHandler {
  return async (req, res) => {
    const projectId = String(req.params.id ?? req.params[0] ?? '');
    const execute = async () => {
      if (recheckUserApproval(req, res)) return handler(req, res);
      // Multer may already have staged a temporary file before we joined the queue.
      if (req.file?.path) await unlink(req.file.path).catch(() => {});
    };
    if (mutations) await mutations.run(projectId, execute);
    else await execute();
  };
}
