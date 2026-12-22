import path from 'node:path';
import type { Express, Request } from 'express';
import {
  SOUND_LIBRARY_ID, SOUND_LIBRARY_KINDS, SOUND_LIBRARY_MAX_ADD, SOUND_LIBRARY_MAX_LIMIT, SOUND_LIBRARY_TERMS_NOTE,
  type SoundLibraryAddRequest, type SoundLibraryAddResponse, type SoundLibraryKind, type SoundLibrarySearchQuery, type SoundLibrarySearchResponse,
} from '@openpixo/contracts';
import { getProject } from '../db.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { publicErrorMessage } from '../http/api-errors.js';
import { resolveProjectDir, resolveProjectWritePath } from '../projects.js';
import { noteRunFileWrites } from '../projects/run-file-writes.js';
import { bearerTokenFromRequest } from '../http/tool-request-auth.js';
import { toolTokenRegistry } from '../tool-tokens.js';
import type { RouteDeps } from '../server-context.js';
import { SoundLibraryError, type SoundLibraryService } from './service.js';

export interface RegisterSoundLibraryRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest'> {
  soundLibrary: Pick<SoundLibraryService, 'search' | 'add'>;
}

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

class QueryError extends Error {}

function single(req: Request, name: string): string | undefined {
  const value = req.query[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new QueryError(`${name} must be given once`);
  return value;
}

function number(req: Request, name: string, check: (value: number) => boolean): number | undefined {
  const raw = single(req, name);
  if (raw === undefined || raw === '') return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || !check(value)) throw new QueryError(`${name} is out of range`);
  return value;
}

function searchQuery(req: Request): SoundLibrarySearchQuery {
  const query: SoundLibrarySearchQuery = {};
  const q = single(req, 'q')?.trim();
  if (q) {
    if (q.length > 200) throw new QueryError('q is too long');
    query.q = q;
  }
  const kind = single(req, 'kind');
  if (kind) {
    if (!SOUND_LIBRARY_KINDS.includes(kind as SoundLibraryKind)) throw new QueryError('kind must be music or sfx');
    query.kind = kind as SoundLibraryKind;
  }
  for (const name of ['style', 'genre', 'category', 'group', 'feel'] as const) {
    const value = single(req, name);
    if (!value) continue;
    if (!KEY.test(value) || value.length > 64) throw new QueryError(`${name} must be a filter key such as "cartoon"`);
    query[name] = value;
  }
  const min = number(req, 'minSeconds', value => value >= 0 && value <= 3_600);
  const max = number(req, 'maxSeconds', value => value > 0 && value <= 3_600);
  if (min !== undefined) query.minSeconds = min;
  if (max !== undefined) query.maxSeconds = max;
  const loop = single(req, 'loop');
  if (loop !== undefined && loop !== '') {
    if (loop !== 'true' && loop !== 'false') throw new QueryError('loop must be true or false');
    if (loop === 'true') query.loop = true;
  }
  const limit = number(req, 'limit', value => Number.isInteger(value) && value >= 1 && value <= SOUND_LIBRARY_MAX_LIMIT);
  const offset = number(req, 'offset', value => Number.isInteger(value) && value >= 0 && value <= 100_000);
  if (limit !== undefined) query.limit = limit;
  if (offset !== undefined) query.offset = offset;
  return query;
}

/**
 * `GET /api/sound-library` searches OpenPixo's free sound library and `POST /api/sound-library/add`
 * downloads chosen files into one game. Both serve the web picker on 生成 and `pixo sound`. An agent may
 * add files to its own game: they cost nothing, and the game's write permission decides, as for any file.
 */
export function registerSoundLibraryRoutes(app: Express, ctx: RegisterSoundLibraryRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError, isLocalSameOrigin, resolvedPortRef } = ctx.http;

  app.get('/api/sound-library', requireLocalDaemonRequest, async (req, res) => {
    let query: SoundLibrarySearchQuery;
    try { query = searchQuery(req); } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof QueryError ? error.message : 'Invalid search');
    }
    res.set('Cache-Control', 'no-store').json(await ctx.soundLibrary.search(query) satisfies SoundLibrarySearchResponse);
  });

  app.post('/api/sound-library/add', requireLocalDaemonRequest, async (req, res) => {
    try {
      if (!isLocalSameOrigin(req, resolvedPortRef.current)) return sendApiError(res, 403, 'FORBIDDEN', 'local origin required');
      const body = req.body as Partial<SoundLibraryAddRequest> | undefined;
      if (!body || typeof body.projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(body.projectId)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'projectId is required');
      }
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > SOUND_LIBRARY_MAX_ADD
        || !body.ids.every(id => typeof id === 'string' && id.length <= 100 && SOUND_LIBRARY_ID.test(id))) {
        return sendApiError(res, 400, 'BAD_REQUEST', `ids must list 1 to ${SOUND_LIBRARY_MAX_ADD} library ids`);
      }
      if (body.folder !== undefined && (typeof body.folder !== 'string' || !body.folder.trim() || body.folder.length > 300)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'folder must be a project-relative folder');
      }
      const projectId = body.projectId;
      if (!getProject(ctx.db, projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeProjectRequest(req, res, projectId, { mode: 'write', capability: 'writeFiles' })) return;
      const project = getProject(ctx.db, projectId);
      if (!project) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      const engine = project.metadata?.engineProfile
        ?? detectEngineProfile(resolveProjectDir(ctx.paths.PROJECTS_DIR, projectId, project.metadata));
      const result = await ctx.soundLibrary.add({
        ids: body.ids, folder: body.folder?.trim(), engine,
        resolvePath: relative => resolveProjectWritePath(ctx.paths.PROJECTS_DIR, projectId, relative, project.metadata),
      });
      // An agent's `pixo sound add` writes into its game: those files are its run's own (run-file-writes.ts).
      const token = bearerTokenFromRequest(req);
      const grant = token?.startsWith('pixott_') ? toolTokenRegistry.validate(token) : null;
      if (grant?.ok && grant.grant.projectId === projectId) {
        const folder = resolveProjectDir(ctx.paths.PROJECTS_DIR, projectId, project.metadata);
        noteRunFileWrites(grant.grant.runId, result.added.filter(file => !file.alreadyPresent)
          .flatMap(file => [file.path, file.record]).map(relative => path.resolve(folder, relative)));
      }
      return res.json({ projectId, ...result, termsNote: SOUND_LIBRARY_TERMS_NOTE } satisfies SoundLibraryAddResponse);
    } catch (error) {
      if (error instanceof SoundLibraryError) {
        const code = error.status === 404 ? 'NOT_FOUND' : error.status === 400 ? 'BAD_REQUEST' : 'UPSTREAM_UNAVAILABLE';
        return sendApiError(res, error.status, code, error.message);
      }
      return sendApiError(res, 500, 'INTERNAL_ERROR', publicErrorMessage(error));
    }
  });
}
