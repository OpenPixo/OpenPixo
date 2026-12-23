import { readFile } from 'node:fs/promises';
import type { Express, Request, Response } from 'express';
import type { AssetGrid, AssetListQuery, AssetProvenanceResponse, AssetTagsRequest, ProjectMetadata } from '@openpixo/contracts';
import { resolveProjectDir } from '../projects.js';
import { runImageEdit } from '../assets/image-edit.js';
import { ProjectAssetIndexer } from '../assets/indexer.js';
import { assetRelPath, resolveAssetFile } from '../assets/paths.js';
import { listAssetProvenance, recordAssetProvenance } from '../assets/provenance-store.js';
import { getAssetThumbnail, getAssetWaveform } from '../assets/thumbnails.js';
import { publicErrorMessage } from '../http/api-errors.js';
import { projectCallerRoute, type ProjectCaller } from '../http/project-caller.js';
import type { HttpDeps, PathDeps, RouteDeps } from '../server-context.js';

export interface RegisterProjectAssetRoutesDeps extends RouteDeps<'db' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  paths: Pick<PathDeps, 'PROJECTS_DIR' | 'RUNTIME_DATA_DIR'>;
  http: Pick<HttpDeps, 'requireLocalDaemonRequest' | 'sendApiError' | 'isLocalSameOrigin' | 'resolvedPortRef'>;
}

function parseList(req: Request): AssetListQuery {
  const query: AssetListQuery = {};
  for (const key of ['kind', 'tag', 'origin', 'semantic', 'query', 'cursor'] as const) {
    const value = req.query[key];
    if (value !== undefined && (typeof value !== 'string' || value.length > 4096)) throw new Error(`Invalid ${key}`);
    if (typeof value === 'string') Object.assign(query, { [key]: value });
  }
  if (query.kind && !['all', 'image', 'audio', 'video', 'model3d', 'font', 'data', 'other'].includes(query.kind)) throw new Error('Invalid asset kind');
  if (query.origin && !['generated', 'processed', 'imported'].includes(query.origin)) throw new Error('Invalid asset origin');
  if (query.semantic && !['sprite-sheet', 'atlas', 'grid', 'nine-slice', 'tileset', 'loop'].includes(query.semantic)) throw new Error('Invalid asset semantic');
  if (req.query.limit !== undefined) {
    if (typeof req.query.limit !== 'string' || !/^\d+$/.test(req.query.limit)) throw new Error('Invalid limit');
    query.limit = Number(req.query.limit);
  }
  return query;
}

function parseTags(value: unknown): AssetTagsRequest {
  const body = value as AssetTagsRequest;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['paths', 'add', 'remove'].includes(key))
    || !Array.isArray(body.paths) || body.paths.length < 1 || body.paths.length > 500) throw new Error('Expected 1–500 asset paths');
  const paths = body.paths.map(assetRelPath);
  const tags = (list: unknown): string[] => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || list.length > 64 || list.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 100)) throw new Error('Invalid asset tags');
    return [...new Set((list as string[]).map(tag => tag.trim()))];
  };
  const add = tags(body.add), remove = tags(body.remove);
  if (!add.length && !remove.length) throw new Error('Pass tags to add or remove');
  return { paths, add, remove };
}

function parseGrid(value: unknown): AssetGrid | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid asset grid');
  const grid = value as Record<string, unknown>;
  const keys = 'rows' in grid || 'cols' in grid ? ['rows', 'cols'] : ['cellWidth', 'cellHeight'];
  if (Object.keys(grid).length !== 2 || keys.some(key => !Number.isInteger(grid[key]) || Number(grid[key]) < 1 || Number(grid[key]) > 65536)) throw new Error('Grid requires positive rows/cols or cellWidth/cellHeight');
  return grid as AssetGrid;
}

export function registerProjectAssetRoutes(app: Express, ctx: RegisterProjectAssetRoutesDeps): {
  close(): Promise<void>;
  /** Closes what the asset index keeps open inside a project's folder. */
  release(projectId: string): Promise<void>;
  mediaAssetCount(projectId: string, metadata?: ProjectMetadata): Promise<number>;
} {
  const indexer = new ProjectAssetIndexer({ db: ctx.db, projectsRoot: ctx.paths.PROJECTS_DIR });
  const { requireLocalDaemonRequest, sendApiError } = ctx.http;
  const prefix = '/api/projects/:id/assets';
  const fail = (res: Response, error: unknown) => sendApiError(res, (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 400,
    (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'NOT_FOUND' : 'BAD_REQUEST', publicErrorMessage(error));
  /** One asset operation on the game in the path, for the user or that game's agent. */
  const route = (operation: 'asset:read' | 'asset:tag' | 'asset:grid' | 'asset:edit',
    handler: (req: Request, res: Response, caller: ProjectCaller) => Promise<void>) => projectCallerRoute(ctx, {
    operation, write: operation !== 'asset:read', allowNavigationQuery: true,
    refusals: { token: 'A valid asset token for this project is required' },
  }, async (req, res, caller) => { try { await handler(req, res, caller); } catch (error) { fail(res, error); } });

  app.get(prefix, requireLocalDaemonRequest, route('asset:read', async (req, res, { project }) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await indexer.list(project.id, parseList(req), project.metadata));
  }));
  app.post(`${prefix}/edit`, requireLocalDaemonRequest, route('asset:edit', async (req, res, { project, grant }) => {
    const root = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    const result = await runImageEdit(root, req.body);
    recordAssetProvenance(ctx.db, { projectId: project.id, relPath: result.output, contentHash: result.outputSha256,
      origin: 'processed', params: { op: 'edit', source: result.source, ops: result.ops }, parentHashes: [result.sourceSha256],
      ...(grant ? { runId: grant.runId } : {}) });
    // info eagerly refreshes this exact output and returns its complete indexed record.
    res.setHeader('Cache-Control', 'no-store');
    res.json(await indexer.info(project.id, result.output, project.metadata));
  }));
  app.get(`${prefix}/info`, requireLocalDaemonRequest, route('asset:read', async (req, res, { project }) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await indexer.info(project.id, assetRelPath(req.query.path), project.metadata));
  }));
  app.post(`${prefix}/tags`, requireLocalDaemonRequest, route('asset:tag', async (req, res, { project }) => {
    const body = parseTags(req.body);
    res.json({ assets: await indexer.tags(project.id, body.paths, body.add ?? [], body.remove ?? [], project.metadata), nextCursor: null });
  }));
  app.put(`${prefix}/grid`, requireLocalDaemonRequest, route('asset:grid', async (req, res, { project }) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || Object.keys(body).some(key => !['path', 'grid'].includes(key))) throw new Error('Invalid grid request');
    res.json(await indexer.grid(project.id, assetRelPath(body.path), parseGrid(body.grid), project.metadata));
  }));
  app.get(`${prefix}/provenance`, requireLocalDaemonRequest, route('asset:read', async (req, res, { project }) => {
    const asset = await indexer.info(project.id, assetRelPath(req.query.path), project.metadata);
    const body: AssetProvenanceResponse = { provenance: listAssetProvenance(ctx.db, project.id, {
      relPath: asset.relPath, ...(asset.contentHash ? { contentHash: asset.contentHash } : {}),
    }) };
    res.setHeader('Cache-Control', 'no-store'); res.json(body);
  }));
  app.get(`${prefix}/thumb`, requireLocalDaemonRequest, route('asset:read', async (req, res, { project }) => {
    const size = req.query.size ?? '256';
    if (size !== '256' && size !== '1024') throw new Error('Thumbnail size must be 256 or 1024');
    const rel = assetRelPath(req.query.path);
    const asset = await indexer.info(project.id, rel, project.metadata);
    const source = await resolveAssetFile(ctx.paths.PROJECTS_DIR, project.id, rel, project.metadata);
    if (!asset.contentHash) throw new Error('Asset changed while indexing; retry');
    const file = await getAssetThumbnail({ runtimeDataDir: ctx.paths.RUNTIME_DATA_DIR, filePath: source.filePath,
      contentHash: asset.contentHash, kind: asset.kind, size: Number(size) as 256 | 1024 });
    if (!file) { sendApiError(res, 404, 'NOT_FOUND', 'This asset has no thumbnail'); return; }
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.type('webp').send(await readFile(file));
  }));
  app.get(`${prefix}/waveform`, requireLocalDaemonRequest, route('asset:read', async (req, res, { project }) => {
    const rel = assetRelPath(req.query.path);
    const asset = await indexer.info(project.id, rel, project.metadata);
    if (asset.kind !== 'audio' || !asset.contentHash) throw new Error('Waveforms require an audio asset');
    const source = await resolveAssetFile(ctx.paths.PROJECTS_DIR, project.id, rel, project.metadata);
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    const waveform = await getAssetWaveform({ runtimeDataDir: ctx.paths.RUNTIME_DATA_DIR, filePath: source.filePath, contentHash: asset.contentHash });
    ctx.db.prepare('UPDATE project_assets SET duration_ms = ? WHERE project_id = ? AND rel_path = ? AND content_hash = ?')
      .run(waveform.durationMs, project.id, rel, asset.contentHash);
    res.json(waveform);
  }));
  return { close: () => indexer.close(), release: (id) => indexer.release(id), mediaAssetCount: (id, metadata) => indexer.mediaAssetCount(id, metadata) };
}
