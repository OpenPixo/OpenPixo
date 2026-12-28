import path from 'node:path';
import type { Express } from 'express';
import {
  FONT_LIBRARY_ID, FONT_LIBRARY_LANGUAGES, FONT_LIBRARY_LICENSE_NOTE, FONT_LIBRARY_MAX_ADD, FONT_LIBRARY_MAX_TEXT,
  type FontLibraryAddRequest, type FontLibraryAddResponse, type FontLibrarySearchQuery, type FontLibrarySearchResponse,
} from '@openpixo/contracts';
import { detectEngineProfile } from '../game/engine-detect.js';
import { publicErrorMessage } from '../http/api-errors.js';
import { authorizeProjectCaller } from '../http/project-caller.js';
import { resolveProjectDir, resolveProjectWritePath } from '../projects.js';
import { noteRunFileWrites } from '../projects/run-file-writes.js';
import type { RouteDeps } from '../server-context.js';
import { FontLibraryError, type FontLibraryService } from './service.js';

export interface RegisterFontLibraryRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  fontLibrary: Pick<FontLibraryService, 'search' | 'add'>;
}

/**
 * `GET /api/font-library` lists OpenPixo's free Chinese and English fonts and `POST /api/font-library/add` puts
 * chosen ones into one game with their licences. An agent may add fonts to its own game once the plan
 * is approved: they cost nothing and the daemon downloads them, so the user is asked for nothing.
 */
export function registerFontLibraryRoutes(app: Express, ctx: RegisterFontLibraryRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http;
  const refuse = (res: Parameters<typeof sendApiError>[0], error: unknown) => {
    if (!(error instanceof FontLibraryError)) return sendApiError(res, 500, 'INTERNAL_ERROR', publicErrorMessage(error));
    const code = error.status === 404 ? 'NOT_FOUND' : error.status === 400 ? 'BAD_REQUEST' : 'UPSTREAM_UNAVAILABLE';
    return sendApiError(res, error.status, code, error.message);
  };

  app.get('/api/font-library', requireLocalDaemonRequest, async (req, res) => {
    const query: FontLibrarySearchQuery = {};
    for (const name of ['q', 'style'] as const) {
      const value = req.query[name];
      if (value === undefined || value === '') continue;
      if (typeof value !== 'string' || value.length > 200) return sendApiError(res, 400, 'BAD_REQUEST', `${name} must be given once, in at most 200 characters`);
      query[name] = value.trim();
    }
    if (req.query.language !== undefined && req.query.language !== '') {
      const language = FONT_LIBRARY_LANGUAGES.find(known => known === req.query.language);
      if (!language) return sendApiError(res, 400, 'BAD_REQUEST', `language must be ${FONT_LIBRARY_LANGUAGES.join(' or ')}`);
      query.language = language;
    }
    try {
      return res.set('Cache-Control', 'no-store').json(await ctx.fontLibrary.search(query) satisfies FontLibrarySearchResponse);
    } catch (error) { return refuse(res, error); }
  });

  app.post('/api/font-library/add', requireLocalDaemonRequest, async (req, res) => {
    try {
      const body = req.body as Partial<FontLibraryAddRequest> | undefined;
      if (!body || typeof body.projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(body.projectId)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'projectId is required');
      }
      if (!Array.isArray(body.fonts) || !body.fonts.length || body.fonts.length > FONT_LIBRARY_MAX_ADD
        || !body.fonts.every(name => typeof name === 'string' && name.length <= 100 && FONT_LIBRARY_ID.test(name))) {
        return sendApiError(res, 400, 'BAD_REQUEST', `fonts must list 1 to ${FONT_LIBRARY_MAX_ADD} font ids or styles`);
      }
      if (body.folder !== undefined && (typeof body.folder !== 'string' || !body.folder.trim() || body.folder.length > 300)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'folder must be a project-relative folder');
      }
      if (body.text !== undefined && (typeof body.text !== 'string' || body.text.length > FONT_LIBRARY_MAX_TEXT)) {
        return sendApiError(res, 400, 'BAD_REQUEST', `text must be at most ${FONT_LIBRARY_MAX_TEXT} characters`);
      }
      const projectId = body.projectId;
      // Free files share the grant of the art tools, as the sound library's do.
      const caller = await authorizeProjectCaller(ctx, req, res, projectId, { operation: 'media:generate', endpoint: '/api/tools/media/generate', write: true,
        refusals: { planning: 'Adding fonts waits until the user approves the plan' } });
      if (!caller) return;
      const { project, grant } = caller;
      const engine = project.metadata?.engineProfile
        ?? detectEngineProfile(resolveProjectDir(ctx.paths.PROJECTS_DIR, projectId, project.metadata));
      const result = await ctx.fontLibrary.add({
        fonts: body.fonts, folder: body.folder?.trim(), text: body.text, engine,
        resolvePath: relative => resolveProjectWritePath(ctx.paths.PROJECTS_DIR, projectId, relative, project.metadata),
      });
      // An agent's `pixo font add` writes into its game: those files are its run's own (run-file-writes.ts).
      if (grant) {
        const folder = resolveProjectDir(ctx.paths.PROJECTS_DIR, projectId, project.metadata);
        noteRunFileWrites(grant.runId, result.added.filter(font => !font.alreadyPresent)
          .flatMap(font => [font.path, font.license, font.record]).map(relative => path.resolve(folder, relative)));
      }
      return res.json({ projectId, ...result, licenseNote: FONT_LIBRARY_LICENSE_NOTE } satisfies FontLibraryAddResponse);
    } catch (error) { return refuse(res, error); }
  });
}
