import { lstat } from 'node:fs/promises';
import path from 'node:path';
import {
  GAME_SAMPLE_TEMPLATE_ID,
  gameFolderNameProblem,
  gameSetupStyleIds,
  gameStarterKit,
  gameStarterModules,
  gameTemplateConflicts,
  gameTemplateMatchesGenre,
  planGameArt,
  planGameComposition,
  parseGameProjectSetup,
  parseNewGameFollowUps,
  type CheckGameTargetRequest,
  type CheckGameTargetResponse,
  type CreateGameFromTemplateRequest,
  type GameEngineOption,
  type GameTemplateSummary,
  type GameTemplatesResponse,
} from '@openpixo/contracts';
import type { Express } from 'express';
import { copyGameTemplate, defaultGameParentDir, GameTemplateError, gameTemplateErrorCode, initializeGameTemplateGit, listGameTemplates, requireGameTemplate, resolveGameTemplateCover, resolveGameTemplateParent } from '../game/templates.js';
import { mintNewGameFollowUpPasses } from '../http/follow-up-passes.js';
import { sendValidatedFile } from '../http/send-file.js';
import { userApprovalForRequest } from '../http/user-approval.js';
import type { FolderImporter } from '../services/folder-import.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterGameTemplateRoutesDeps extends RouteDeps<'http'> {
  templatesRoot: string;
  sdkRoot?: string;
  folderImporter: FolderImporter;
  /** Whether a wizard-chosen art style is installed; required only when a setup names one. */
  artStyleExists?: (styleId: string) => boolean;
  /** What this machine can run, so the setup dialog can say so before the user commits to an engine. */
  engineOptions?: (catalog: readonly GameTemplateSummary[]) => Promise<GameEngineOption[]>;
}

export function registerGameTemplateRoutes(app: Express, ctx: RegisterGameTemplateRoutesDeps): void {
  const { sendApiError } = ctx.http;
  let defaultParent: Promise<string> | undefined;
  app.get('/api/game-templates', async (req, res) => {
    try {
      const { genre, perspective, world, combat, progression, modules } = req.query;
      if (modules !== undefined && typeof modules !== 'string') {
        return sendApiError(res, 400, 'BAD_REQUEST', 'Expected one comma-separated modules list', { details: { reasonCode: 'INVALID_REQUEST' } });
      }
      const parsed = parseGameProjectSetup({
        genre, perspective, architecture: { world, combat, progression },
        modules: modules ? modules.split(',').map(id => id.trim()) : undefined,
      });
      if (!parsed.ok) return sendApiError(res, 400, 'BAD_REQUEST', parsed.message, { details: { reasonCode: 'INVALID_REQUEST' } });
      const setup = parsed.setup;
      const preview = Boolean(setup.genre || setup.perspective || setup.architecture || setup.modules?.length);
      // The Windows Documents lookup can launch PowerShell. Overlap it with the catalog and tool checks.
      const listing = listGameTemplates(ctx.templatesRoot);
      const [catalog, defaultParentDir, detected] = await Promise.all([
        listing,
        defaultParent ??= defaultGameParentDir(),
        // A failed tool check must not take the template list down with it.
        listing.then(items => ctx.engineOptions?.(items)).catch(() => undefined),
      ]);
      const excluded: NonNullable<GameTemplatesResponse['excluded']> = [];
      const templates = !preview ? catalog : catalog.filter(template => {
        if (template.id === GAME_SAMPLE_TEMPLATE_ID || !gameTemplateMatchesGenre(template, setup.genre)) return false;
        const conflicts = gameTemplateConflicts(template, setup);
        if (conflicts.length) excluded.push({ id: template.id, conflicts });
        return conflicts.length === 0;
      }).map(template => ({ ...template, includedModules: gameStarterModules(template.id, setup) }));
      let engines = detected;
      if (preview) {
        // The CLI consumes this order directly. Keep the unfiltered catalogue
        // and the relative order of equally suitable starters unchanged.
        const priority = (template: GameTemplatesResponse['templates'][number]) => {
          if (setup.modules?.length && !template.includedModules?.length) return 3;
          if (engines?.some(engine => engine.engine === template.engine && !engine.available)) return 2;
          if (setup.genre && template.genres?.length) return 0;
          return gameStarterKit(template.id, setup) ? 1 : 2;
        };
        templates.sort((left, right) => priority(left) - priority(right));
      }
      if (engines && preview) {
        const included = new Set(templates.map(template => template.id));
        engines = engines.map(engine => ({ ...engine, templates: engine.templates.filter(item => included.has(item.id)) }));
      }
      const body: GameTemplatesResponse = {
        templates,
        ...(preview ? { excluded, artPlan: planGameArt(setup), playtestChecks: planGameComposition(setup).checks } : {}),
        ...(engines ? { engines } : {}),
        defaultParentDir,
      };
      res.json(body);
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });
  // Catalog cover for a listed template. The id must name a template in the
  // listing; anything else, including a listed template with no cover, is 404.
  app.get('/api/game-templates/:id/cover', async (req, res) => {
    try {
      const id = String(req.params.id);
      const cover = await resolveGameTemplateCover(ctx.templatesRoot, id);
      if (!cover) return sendApiError(res, 404, 'NOT_FOUND', 'Template cover not found');
      res.setHeader('Content-Type', cover.contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return sendValidatedFile(res, cover.file);
    } catch (error) {
      return sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });
  // Preflight for the create form. It applies the create route's own rules in
  // the same order, but never writes and never spends the picker token: the
  // authorization is inspected, so a parent the gate would refuse reports
  // `picker-required` before any filesystem fact about it is revealed.
  app.post('/api/projects/game-from-template/check', async (req, res) => {
    const input = req.body as CheckGameTargetRequest | undefined;
    if (!input || typeof input.parentDir !== 'string' || typeof input.name !== 'string' ||
      (input.createParent !== undefined && typeof input.createParent !== 'boolean')) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'parentDir and name required');
    }
    const send = (body: CheckGameTargetResponse) => res.json(body);
    const nameProblem = gameFolderNameProblem(input.name);
    if (nameProblem) return send({ status: 'invalid-name', nameProblem });
    const authorized = ctx.folderImporter.inspectAuthorization(req, input.parentDir);
    if (!authorized.ok) return send({ status: 'picker-required', message: authorized.reason });
    try {
      let parent: string;
      try {
        parent = await resolveGameTemplateParent(input.parentDir, input.createParent === true);
      } catch (error) {
        return send({ status: 'invalid-parent', reasonCode: gameTemplateErrorCode(error), message: error instanceof Error ? error.message : String(error) });
      }
      const target = path.join(parent, input.name);
      const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (existing) return send({ status: 'exists', target });
      const reason = await ctx.folderImporter.rootRejectionReason(target, authorized.trustedPickerImport);
      if (reason) return send({ status: 'rejected', target, reasonCode: 'TARGET_REJECTED', message: reason });
      return send({ status: 'available', target });
    } catch (error) {
      return sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });
  app.post('/api/projects/game-from-template', async (req, res) => {
    try {
      const input = req.body as CreateGameFromTemplateRequest | undefined;
      if (!input || typeof input.templateId !== 'string' || typeof input.parentDir !== 'string' ||
          typeof input.name !== 'string' || (input.projectName !== undefined && typeof input.projectName !== 'string') || (input.createParent !== undefined && typeof input.createParent !== 'boolean')) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'templateId, parentDir and name required');
      }
      // The setup is validated before authorization spends a picker token or anything is copied.
      const setup = input.setup === undefined ? undefined : parseGameProjectSetup(input.setup);
      if (setup && !setup.ok) return sendApiError(res, 400, 'BAD_REQUEST', setup.message, { details: { reasonCode: 'INVALID_REQUEST' } });
      const followUps = input.followUps === undefined ? undefined : parseNewGameFollowUps(input.followUps);
      if (followUps && !followUps.ok) return sendApiError(res, 400, 'BAD_REQUEST', followUps.message, { details: { reasonCode: 'INVALID_REQUEST' } });
      const styleId = setup?.ok ? setup.setup.art?.styleId : undefined;
      if (setup?.ok && gameSetupStyleIds(setup.setup).some(id => !ctx.artStyleExists?.(id))) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'Art style is not installed', { details: { reasonCode: 'INVALID_REQUEST' } });
      }
      const catalog = await listGameTemplates(ctx.templatesRoot);
      requireGameTemplate(catalog, input.templateId, setup?.setup);
      const authorized = await ctx.folderImporter.authorize(req, res, input.parentDir);
      if (!authorized) return;
      const baseDir = await copyGameTemplate(ctx.templatesRoot, input, async target => {
        const reason = await ctx.folderImporter.rootRejectionReason(target, authorized.trustedPickerImport);
        if (reason) throw new GameTemplateError('TARGET_REJECTED', reason);
      }, catalog, ctx.sdkRoot);
      const git = await initializeGameTemplateGit(baseDir, input.templateId);
      // Folder registration owns its response; this creation route adds only its own result.
      // Outside the desktop app the system dialog listed the declared follow-ups, and
      // the user's Yes covers them: one pass each (`http/follow-up-passes.ts`).
      const approval = userApprovalForRequest(req);
      const passesFor = (projectId: unknown) => followUps?.ok && approval && !approval.signed && approval.stillHolds() && typeof projectId === 'string'
        ? { followUpPasses: mintNewGameFollowUpPasses(projectId, followUps.followUps) } : {};
      const json = res.json;
      res.json = body => json.call(res, body && typeof body === 'object' && 'project' in body
        ? { ...body, git, ...passesFor((body as { project?: { id?: unknown } }).project?.id) } : body);
      const extraMetadata = { templateId: input.templateId,
        ...(setup?.ok ? { gameSetup: setup.setup, ...(styleId ? { artStyleId: styleId } : {}) } : {}) };
      try { return await ctx.folderImporter.importFolder(req, res, { baseDir, name: (setup?.ok && setup.setup.title) || input.projectName?.trim().slice(0, 80) || input.name }, authorized, extraMetadata); }
      finally { res.json = json; }
    } catch (error) {
      return sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : String(error), { details: { reasonCode: gameTemplateErrorCode(error) } });
    }
  });
}
