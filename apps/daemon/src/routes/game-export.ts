/**
 * `/api/projects/:id/game/export`: the web game as offline HTML or a hosting ZIP.
 * See `game/export-playable.ts` for why it has to be one file.
 *
 * GET says whether the project can be exported and which HTML file is the game, so
 * the export menu offers it there. POST builds (unless the caller already did),
 * reads the build output, packs its pictures (`game/export-pictures.ts`) and answers
 * with the file itself. The daemon never writes
 * the export anywhere: the UI saves it where the user picks, the CLI where it is told.
 * An agent builds inside its own CLI process first, like publishing.
 */
import JSZip from 'jszip';
import path from 'node:path';
import type { Express, Response } from 'express';
import {
  GAME_EXPORT_FILES_HEADER, GAME_EXPORT_LIMITS, GAME_EXPORT_ROOT_PATHS_HEADER, GAME_EXPORT_SAVED_HEADER, PRODUCT_CLI_NAME, gameExportFileName,
  type GameExportErrorCode, type GameExportRequest, type GameFileReview, type GameExportStatusResponse,
} from '@openpixo/contracts';
import { readPackedFiles } from '../game/export-pictures.js';
import { buildPlayableHtml, GameExportError } from '../game/export-playable.js';
import { recheckUserApproval, userApprovalForRequest } from '../http/user-approval.js';
import { PublishBuildError } from '../publish/build.js';
import { collectBundle, findBuildOutput, isPublicSelection, PublishBundleError, readPublicFile, reviewPublicFiles } from '../publish/bundle.js';
import { authorizePublishCaller, sendPublishFailure, type PublishRouteAuthDeps } from '../publish/route-auth.js';
import { PublishRequestError, type PublishService } from '../publish/service.js';
import { isWebProject, unsupportedEngineMessage, webProjectCwd } from '../publish/web-project.js';

export interface RegisterGameExportRoutesDeps extends PublishRouteAuthDeps {
  publish: PublishService;
}

function parseRequest(body: unknown): GameExportRequest | null {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) return null;
  const { skipBuild, publicFiles, format } = body as Record<string, unknown>;
  if (skipBuild !== undefined && typeof skipBuild !== 'boolean') return null;
  if (publicFiles !== undefined && !isPublicSelection(publicFiles, true)) return null;
  if (format !== undefined && format !== 'html' && format !== 'zip') return null;
  return { ...(skipBuild ? { skipBuild: true } : {}), ...(publicFiles ? { publicFiles } : {}), ...(format ? { format } : {}) };
}

function entryOf(cwd: string): string {
  return path.posix.join(cwd === '.' ? '' : cwd, 'index.html');
}

/**
 * Whether a built game asks for its files from the top of the site. Relative paths from the build
 * tool only reach what it bundles: a `'/assets/hero.png'` in the game's own code stays as it is.
 */
function asksTopOfSite(files: ReadonlyMap<string, Buffer>): boolean {
  if (/\s(?:src|href)\s*=\s*["']?\/(?!\/)/iu.test(files.get('index.html')!.toString('utf8'))) return true;
  for (const [name, bytes] of files) {
    if (!/\.(?:m?js|css|json)$/iu.test(name)) continue;
    for (const [, file] of bytes.toString('utf8').matchAll(/["'`(]\/([^"'`()\s?#]+)/gu)) if (files.has(file!)) return true;
  }
  return false;
}

export function registerGameExportRoutes(app: Express, ctx: RegisterGameExportRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest } = ctx.http;
  const running = new Set<string>();
  const fail = (res: Response, status: number, code: GameExportErrorCode, message: string) => sendApiError(res, status, code, message);
  /** The collector speaks of public links and keeps refused files apart from its message. An export shows one message, so it names them there. */
  const refuse = (res: Response, { message, refusedFiles = [] }: PublishBundleError) => {
    const text = message.replace("can't go on a public link", "can't be exported");
    if (text === message) { sendApiError(res, 422, 'VALIDATION_FAILED', message); return; }
    sendApiError(res, 422, 'VALIDATION_FAILED', `${text.replace(/\.$/u, ':')} ${refusedFiles.join(', ')}`, { details: { refusedFiles } });
  };

  app.get('/api/projects/:id/game/export', requireLocalDaemonRequest, async (req, res) => {
    try {
      if (!await authorizePublishCaller(ctx, req, res, { write: false, operation: 'game:export' })) return;
      const context = await ctx.publish.context(String(req.params.id));
      res.setHeader('Cache-Control', 'no-store');
      if (req.query.review === '1' || req.query.review === 'export') {
        const files = context.profile.commands.build ? null :
          await reviewPublicFiles(await findBuildOutput(context.projectDir, webProjectCwd(context.profile), false), req.query.review === 'export');
        res.json({ files } satisfies GameFileReview);
        return;
      }
      const status: GameExportStatusResponse = isWebProject(context.profile, context.projectDir)
        ? { available: true, ...(!context.profile.commands.build ? { requiresFileReview: true } : {}), entry: entryOf(webProjectCwd(context.profile)) }
        : { available: false, message: unsupportedEngineMessage(context.profile, 'be exported as an offline web page') };
      res.json(status);
    } catch (error) {
      if (error instanceof PublishBundleError) { refuse(res, error); return; }
      sendPublishFailure(ctx, res, error);
    }
  });

  app.post('/api/projects/:id/game/export', requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    let locked = false;
    try {
      const caller = await authorizePublishCaller(ctx, req, res, { write: true, operation: 'game:export' });
      if (!caller) return;
      const request = parseRequest(req.body);
      if (!request) { sendApiError(res, 400, 'BAD_REQUEST', 'That export request could not be read.'); return; }
      // The daemon's build runs outside the agent's sandbox, so an agent builds in its own CLI process first.
      if (caller.agent && request.publicFiles) { sendApiError(res, 403, 'FORBIDDEN', 'Only the creator can select files for sharing.'); return; }
      if (caller.agent && !request.skipBuild) {
        sendApiError(res, 403, 'FORBIDDEN', `Agent exports must build inside the ${PRODUCT_CLI_NAME} CLI process; run ${PRODUCT_CLI_NAME} game export`);
        return;
      }
      if (running.has(id)) { fail(res, 409, 'GAME_EXPORT_BUSY', 'An export of this game is already running. Wait for it to finish.'); return; }
      running.add(id);
      locked = true;
      let context;
      try { context = await ctx.publish.webContext(id, 'be exported as an offline web page'); }
      catch (error) {
        if (error instanceof PublishRequestError && error.status === 422) { fail(res, 422, 'GAME_EXPORT_UNSUPPORTED', error.message); return; }
        throw error;
      }
      if (!recheckUserApproval(req, res)) return;
      if (request.publicFiles && context.profile.commands.build) {
        sendApiError(res, 409, 'CONFLICT', 'The game now has a build command. Review the game again.');
        return;
      }
      if (!request.skipBuild) {
        const approval = userApprovalForRequest(req);
        if (approval) context = { ...context, stillHolds: approval.stillHolds };
        try { await ctx.publish.build(context, { retry: 'export again', relativePaths: request.format === 'zip' }); }
        catch (error) {
          if (error instanceof PublishBuildError) { fail(res, 422, error.packagesMissing ? 'GAME_EXPORT_PACKAGES_MISSING' : 'GAME_EXPORT_BUILD_FAILED', error.message); return; }
          throw error;
        }
      }
      let output;
      try { output = await findBuildOutput(context.projectDir, webProjectCwd(context.profile), Boolean(context.profile.commands.build)); }
      catch (error) {
        if (error instanceof PublishBundleError) { fail(res, 422, 'GAME_EXPORT_NO_OUTPUT', error.message.replace(/publish/giu, 'export')); return; }
        throw error;
      }
      const bundle = await collectBundle(output, { local: true, ...(request.publicFiles ? { publicFiles: request.publicFiles } : {}) });
      const packed = bundle.files.length > GAME_EXPORT_LIMITS.files ? null
        : await readPackedFiles(bundle.files, file => readPublicFile(bundle.rootDir, file, true),
          { limit: GAME_EXPORT_LIMITS.totalBytes, clearStaysClear: context.profile.engine === 'phaser' });
      if (!packed) {
        fail(res, 422, 'GAME_EXPORT_TOO_LARGE', 'The game is too large to export. Remove unused assets and try again.');
        return;
      }
      const { files } = packed;
      res.setHeader(GAME_EXPORT_SAVED_HEADER, String(packed.savedBytes));
      if (request.format === 'zip') {
        const zip = new JSZip();
        for (const [key, bytes] of files) zip.file(key, bytes, { createFolders: false });
        const bytes = await zip.generateAsync({ type: 'nodebuffer' });
        const name = gameExportFileName(context.title).replace(/\.html$/u, '.zip');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="game.zip"; filename*=UTF-8''${encodeURIComponent(name)}`);
        res.setHeader(GAME_EXPORT_FILES_HEADER, String(files.size));
        if (asksTopOfSite(files)) res.setHeader(GAME_EXPORT_ROOT_PATHS_HEADER, '1');
        res.send(bytes);
        return;
      }
      const index = files.get('index.html');
      if (!index) { fail(res, 422, 'GAME_EXPORT_NO_OUTPUT', 'The build folder has no index.html at its root.'); return; }
      const { html, embedded } = buildPlayableHtml(index.toString('utf8'), files);
      const name = gameExportFileName(context.title);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="game.html"; filename*=UTF-8''${encodeURIComponent(name)}`);
      res.setHeader(GAME_EXPORT_FILES_HEADER, String(embedded));
      res.send(html);
    } catch (error) {
      if (error instanceof PublishBundleError) { refuse(res, error); return; }
      if (error instanceof GameExportError) { fail(res, 422, error.code, error.message); return; }
      sendPublishFailure(ctx, res, error);
    } finally {
      if (locked) running.delete(id);
    }
  });
}
