import type { Express } from 'express';
import { MEDIA_OVERVIEW_MAX_TASKS, type MediaOverviewResponse, type ProjectMediaTaskFile } from '@openpixo/contracts';
import { gameVerifyArtifactDir } from '../game/verify-store.js';
import { projectCallerRoute } from '../http/project-caller.js';
import { overviewPictures, saveMediaOverview, type OverviewPicture } from '../media/overview.js';
import { resolveProjectFilePath } from '../projects.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterMediaOverviewRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  media: { getLiveMediaTask: (taskId: string) => { projectId: string; status: string; file: unknown } | null | undefined };
}

/**
 * What `media generate` and `media wait` end with. The pages lie with the project's test pictures: every
 * agent may read that folder, `pixo look` takes a picture from it, and what nothing names is deleted
 * after an hour (`pruneGameVerifyArtifacts`). No page of the app calls it, because the chat shows the pictures themselves.
 */
export function registerMediaOverviewRoutes(app: Express, ctx: RegisterMediaOverviewRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http;
  app.post('/api/projects/:id/media/overview', requireLocalDaemonRequest, projectCallerRoute(ctx, {
    operation: 'media:generate', endpoint: '/api/tools/media/generate', write: false,
  }, async (req, res, { project }) => {
    const taskIds: unknown = req.body?.taskIds;
    if (!Array.isArray(taskIds) || !taskIds.length || taskIds.length > MEDIA_OVERVIEW_MAX_TASKS || taskIds.some((id) => typeof id !== 'string')) {
      return sendApiError(res, 400, 'BAD_REQUEST', `taskIds must list 1 to ${MEDIA_OVERVIEW_MAX_TASKS} media tasks`);
    }
    try {
      const pictures: OverviewPicture[] = [];
      for (const id of new Set(taskIds as string[])) {
        const task = ctx.media.getLiveMediaTask(id);
        const file = task?.projectId === project.id && task.status === 'done' ? task.file as (ProjectMediaTaskFile & { providerError?: unknown }) | null : null;
        if (!file?.name || file.providerError) continue;
        pictures.push(...await overviewPictures(file, async (name) => (await resolveProjectFilePath(ctx.paths.PROJECTS_DIR, project.id, name, project.metadata)).filePath));
      }
      res.set('Cache-Control', 'no-store').json({ pictures: await saveMediaOverview(gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, project.id), pictures) } satisfies MediaOverviewResponse);
    } catch (error) { sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error)); }
  }));
}
