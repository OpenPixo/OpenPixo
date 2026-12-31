import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import type { Express, Request, Response } from 'express';
import { authorizeProjectCaller } from '../http/project-caller.js';
import { recheckUserApproval } from '../http/user-approval.js';
import type { ProjectMutations } from '../projects/mutations.js';
import { followRestoredStarter } from './project/engine.js';
import { publicFileMutationHandler } from './public-file-mutation-handler.js';
import { recordRestoredProjectFileVersion } from '../project-file-versions.js';
import { resolveProjectDir } from '../projects.js';
import { warnCheckpointFailureOnce } from '../projects/checkpoint-failure-log.js';
import { checkpointStore } from '../projects/checkpoint-store.js';
import { CheckpointError, ProjectCheckpoints } from '../projects/checkpoints.js';
import type { HttpDeps, PathDeps, RouteDeps } from '../server-context.js';
import type { CheckpointFileChange, CheckpointRestoreScope, GetProjectCheckpointDiffResponse, GetProjectCheckpointFileDiffResponse, RestoreProjectCheckpointResponse } from '@openpixo/contracts';

export interface RegisterProjectCheckpointRoutesDeps extends RouteDeps<'db' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  http: Pick<HttpDeps, 'requireLocalDaemonRequest' | 'sendApiError' | 'isLocalSameOrigin' | 'resolvedPortRef'>;
  paths: Pick<PathDeps, 'PROJECTS_DIR' | 'RUNTIME_DATA_DIR'>;
  isProjectBusy: (projectId: string) => boolean;
  publicFileMutations?: ProjectMutations;
  planRestored?: PlanRestored;
  /** Whether the app keeps the plan of this game (`GamePlanKeeper.keeps`). */
  planKept?: (projectId: string) => boolean;
  /** Tells the project's open pages that its undo points changed: `pixo` restores them too. */
  onListChanged?: (projectId: string) => void;
  refreshGamePreview?: RefreshGamePreview;
}

/** Makes a running game serve changed files and reloads its view (`GameRunManager.refresh`). */
export type RefreshGamePreview = (projectId: string, files: readonly string[]) => Promise<boolean>;

/**
 * Shows an undo in the game that is running. A dev server says nothing about a picture or sound
 * that no module imports, so the game would keep the undone one. The undo does not wait for it.
 */
export function showRestoredFiles(refresh: RefreshGamePreview | undefined, projectId: string, restoredFiles: readonly CheckpointFileChange[]): void {
  void refresh?.(projectId, restoredFiles.map(change => change.path))
    .catch(error => console.warn('[checkpoints] the running game was not refreshed', { projectId, error }));
}

/** Takes the game's plan back with its files (`GamePlanKeeper.restored`). */
export type PlanRestored = (projectId: string, at: number, keepRunIds?: readonly string[]) => Promise<void>;

/** The game's plan and starter go back with its files. Those are back by now, so what cannot follow never fails the undo. */
export async function restoreGameStateWith(ctx: Pick<RegisterProjectCheckpointRoutesDeps, 'db' | 'paths' | 'planRestored'>, projectId: string, { checkpoint }: Pick<RestoreProjectCheckpointResponse, 'checkpoint'>, scope: CheckpointRestoreScope): Promise<void> {
  const keep = scope === 'run' ? checkpoint.overlap?.runs.map(run => run.runId) ?? [] : [];
  const at = Date.parse(checkpoint.createdAt);
  await ctx.planRestored?.(projectId, at, keep)
    .catch(error => console.warn('[game-plan] the plan did not go back with the files', { projectId, error }));
  await followRestoredStarter(ctx, projectId, at, keep);
}

/** The HTTP boundary authorizes the selected project before reading any Git data. */
export function registerProjectCheckpointRoutes(app: Express, ctx: RegisterProjectCheckpointRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http;
  type Action = 'list' | 'show' | 'restore' | 'enable' | 'diff' | 'file';
  async function respond(req: Request, res: Response, action: Action): Promise<void> {
    const projectId = String(req.params.id);
    const writes = action === 'restore' || action === 'enable';
    // A read nobody waits for any more stops: the Changes view drops its previous request after each
    // file event, and on a large game a read takes seconds. A restore or enable always finishes.
    const abandoned = new AbortController();
    if (!writes) res.once('close', () => { if (!res.writableFinished) abandoned.abort(); });
    try {
      const caller = await authorizeProjectCaller(ctx, req, res, projectId, { operation: writes ? 'checkpoint:write' : 'checkpoint:read', write: writes,
        refusals: { token: 'A checkpoint token for this project is required', origin: 'Local origin required' } });
      if (!caller) return;
      const { project } = caller;
      if (writes && req.body?.confirmed !== true) {
        sendApiError(res, 400, 'CHECKPOINT_CONFIRM_REQUIRED', 'Confirm this project change first'); return;
      }
      const folder = resolveProjectDir(ctx.paths.PROJECTS_DIR, projectId, project.metadata);
      const checkpoints = new ProjectCheckpoints(folder, writes ? undefined : abandoned.signal, checkpointStore(ctx.paths.RUNTIME_DATA_DIR, projectId), ctx.planKept?.(projectId));
      if (writes && !recheckUserApproval(req, res)) return;
      if (writes && ctx.isProjectBusy(projectId)) {
        sendApiError(res, 409, 'CHECKPOINT_BUSY', 'Wait for the project agent runs to finish'); return;
      }
      res.setHeader('Cache-Control', 'no-store');
      if (action === 'list') {
        const result = await checkpoints.list();
        if (result.status === 'available' && typeof req.query.runId === 'string') {
          result.checkpoints = result.checkpoints.filter(checkpoint => checkpoint.runId === req.query.runId);
        }
        if (result.status === 'available') result.busy ||= ctx.isProjectBusy(projectId);
        res.json(result);
      } else if (action === 'show') {
        const result = await checkpoints.show(String(req.params.checkpointId), { scope: restoreScope(req.query.scope), starters: project.metadata?.gamePlan?.starters });
        result.busy ||= ctx.isProjectBusy(projectId);
        res.json(result);
      }
      else if (action === 'diff') res.json(await checkpointDiff(checkpoints, String(req.params.checkpointId), req.query.path));
      else if (action === 'file') await sendCheckpointFile(res, checkpoints, String(req.params.checkpointId), req.query.path, req.query.side);
      else if (action === 'restore') {
        const scope = restoreScope(req.body?.scope);
        const restored = await checkpoints.restore(String(req.params.checkpointId), { scope, starters: project.metadata?.gamePlan?.starters, includeUnknown: typeof req.body?.includeUnknown === 'boolean' ? req.body.includeUnknown : undefined });
        await recordRestoredVersions(ctx.paths.PROJECTS_DIR, projectId, project.metadata, folder, restored.restoredFiles);
        await restoreGameStateWith(ctx, projectId, restored, scope);
        ctx.onListChanged?.(projectId);
        showRestoredFiles(ctx.refreshGamePreview, projectId, restored.restoredFiles);
        res.json(restored);
      }
      else {
        const enabled = await checkpoints.enable();
        ctx.onListChanged?.(projectId);
        res.json(enabled);
      }
    } catch (error) {
      if (abandoned.signal.aborted) return;
      if (error instanceof CheckpointError) {
        sendApiError(res, checkpointErrorStatus(error.code), error.code, error.message);
      } else {
        warnCheckpointFailureOnce((message, detail) => console.warn(message, detail), `${projectId}:${action}`,
          '[checkpoints] project operation failed', { projectId, action }, error);
        sendApiError(res, 500, 'CHECKPOINT_FAILED', 'Could not complete the checkpoint operation');
      }
    }
  }
  const base = '/api/projects/:id/checkpoints';
  app.get(base, requireLocalDaemonRequest, (req, res) => respond(req, res, 'list'));
  app.get(`${base}/:checkpointId`, requireLocalDaemonRequest, (req, res) => respond(req, res, 'show'));
  app.get(`${base}/:checkpointId/diff`, requireLocalDaemonRequest, (req, res) => respond(req, res, 'diff'));
  app.get(`${base}/:checkpointId/file`, requireLocalDaemonRequest, (req, res) => respond(req, res, 'file'));
  app.post(`${base}/:checkpointId/restore`, requireLocalDaemonRequest, publicFileMutationHandler(ctx.publicFileMutations, (req, res) => respond(req, res, 'restore')));
  app.post(`${base}/enable`, requireLocalDaemonRequest, publicFileMutationHandler(ctx.publicFileMutations, (req, res) => respond(req, res, 'enable')));
}

/** The files are already back by now, so a history that cannot be updated never fails the undo. */
async function recordRestoredVersions(projectsRoot: string, projectId: string, metadata: unknown, folder: string, restoredFiles: readonly CheckpointFileChange[]): Promise<void> {
  for (const change of restoredFiles) {
    if (change.status === 'deleted' || !/\.html?$/i.test(change.path)) continue;
    try {
      const content = await readFile(nodePath.join(folder, change.path), 'utf8');
      await recordRestoredProjectFileVersion(projectsRoot, projectId, change.path, content, metadata);
    } catch (error) {
      console.warn('[checkpoints] could not update version history after undo', { projectId, path: change.path, error });
    }
  }
}

function checkpointErrorStatus(code: CheckpointError['code']): number {
  switch (code) {
    case 'CHECKPOINT_NOT_FOUND': case 'CHECKPOINT_FILE_NOT_CHANGED': case 'CHECKPOINT_FILE_ABSENT': return 404;
    case 'CHECKPOINT_PATH_INVALID': case 'CHECKPOINT_SCOPE_INVALID': return 400;
    case 'CHECKPOINT_FILE_TOO_LARGE': return 413;
    default: return 409;
  }
}

function invalidQuery(message: string): CheckpointError {
  return new CheckpointError('CHECKPOINT_PATH_INVALID', message);
}

/** `run` undoes one run and keeps what only runs overlapping it changed; `project` (default) restores everything. */
function restoreScope(raw: unknown): CheckpointRestoreScope {
  if (raw === undefined || raw === 'project') return 'project';
  if (raw === 'run') return 'run';
  throw new CheckpointError('CHECKPOINT_SCOPE_INVALID', 'scope must be project or run');
}

/** With `?path=`, that one file's diff; without it, every file the run changed. */
async function checkpointDiff(checkpoints: ProjectCheckpoints, checkpointId: string, path: unknown): Promise<GetProjectCheckpointDiffResponse | GetProjectCheckpointFileDiffResponse> {
  if (path !== undefined && typeof path !== 'string') throw invalidQuery('Pass one path');
  const result = await checkpoints.diff(checkpointId, path);
  if (path === undefined) return { checkpointId, ...result };
  return { checkpointId, target: result.target, ...result.files[0]! };
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml',
};

/** One file version as raw bytes. Never rendered as a document on the daemon origin. */
async function sendCheckpointFile(res: Response, checkpoints: ProjectCheckpoints, checkpointId: string, path: unknown, side: unknown): Promise<void> {
  if (typeof path !== 'string') throw invalidQuery('Pass the file path');
  if (side !== 'before' && side !== 'after') throw invalidQuery('Pass side=before or side=after');
  const version = await checkpoints.fileVersion(checkpointId, path, side);
  const extension = version.path.split('.').pop()?.toLowerCase() ?? '';
  const type = IMAGE_TYPES[extension];
  res.setHeader('Content-Type', type ?? 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Checkpoint-Diff-Target', version.target);
  if (!type) res.setHeader('Content-Disposition', 'attachment');
  res.send(version.bytes);
}
