import type { ProjectMutations } from './projects/mutations.js';
import { pendingFileRetirements } from './projects/file-retirements.js';
import { checkpointStore } from './projects/checkpoint-store.js';
import { bindLegacyCheckpointStore } from './projects/checkpoints.js';
import { recheckUserApproval } from './http/user-approval.js';
import { createFolderImporter } from './services/folder-import.js';
import { containsPath, pathsOverlap } from './projects/path-policy.js';
import { folderHoldsExistingWork } from './game/plan.js';
import { godotInstallFolderExecutable } from './game/godot-locate.js';


import type { Express, Response } from 'express';
import { publicFileMutationHandler } from './routes/public-file-mutation-handler.js';
import { isAgentToken } from './http/tool-request-auth.js';

import { deleteProjectWorkspaceArtifacts } from './chat-artifacts/store.js';
import {
  PROJECT_EXPORT_MANIFEST_SCHEMA,
  isExportFormat,
  type StandaloneHtmlExportRequest,
} from '@openpixo/contracts';
import nodePath from 'node:path';
import os from 'node:os';
import { readFile, rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { isBlocked as isBlockedSystemDir } from './linked-dirs.js';
import type { RouteDeps } from './server-context.js';
import type {
  AuthorizedProjectToolRequest,
  AuthorizeProjectRequest,
  AuthorizeProjectToolRequest,
} from './projects/project-access.js';
import { PROJECT_EXPORT_TOOL_ENDPOINT } from './tool-tokens.js';
import {
  InlineAssetsLimitError,
  MAX_INLINE_OWNER_BYTES,
  inlineRelativeAssets,
  type InlineAssetReader,
} from './inline-assets.js';
import {
  MAX_STANDALONE_ENTRY_BYTES,
  StandaloneHtmlExportError,
  bundleStandaloneHtml,
  type StandaloneAssetReader,
} from './artifacts/standalone-html.js';
import {
  buildArtifactRenderInput,
  buildScreenshotPdf,
  decodeRenderedImageDataUrls,
  readRenderedImageFiles,
  type BuildArtifactRenderInputOptions,
} from './artifacts/html-render.js';
import { readProjectFileVersion } from './project-file-versions.js';
import { authorizeReasoningEgress, sendReasoningEgressDenial } from './reasoning-egress.js';
import { sandboxImportedProjectRootUnavailableReason } from './sandbox-mode.js';
import { parseOrchestratorWorkspace } from './workspace-contract.js';


export interface RegisterImportRoutesDeps extends RouteDeps<'db' | 'http' | 'uploads' | 'node' | 'ids' | 'paths' | 'imports' | 'auth' | 'projectStore' | 'conversations' | 'projectFiles' | 'validation'> {
  authorizeProjectRequest?: AuthorizeProjectRequest;
  publicFileMutations?: ProjectMutations;
  /** Lets go of what the daemon holds open in a project's folder, such as its asset index watcher. */
  releaseProjectFolder?: (projectId: string) => Promise<void>;
  /** True while a run of the project is active; it keeps working in the folder it started in. */
  isProjectBusy?: (projectId: string) => boolean;
}

export function registerImportRoutes(app: Express, ctx: RegisterImportRoutesDeps) {
  const { db } = ctx;
  const { sendApiError } = ctx.http;
  const { importUpload } = ctx.uploads;
  const { fs, path } = ctx.node;
  const { randomId } = ctx.ids;
  const { PROJECTS_DIR, RUNTIME_DATA_DIR_CANONICAL } = ctx.paths;

  // Folder imports and working-directory changes share this canonical root policy.
  // A normal subfolder of the home directory remains a valid game location.
  async function blockedProjectRootReason(normalizedPath: string): Promise<string | null> {
    let homeReal = os.homedir();
    try { homeReal = await fs.promises.realpath(homeReal); } catch { /* keep as-is */ }
    const hidden = normalizedPath.split(path.sep).some(segment => segment.startsWith('.'));
    if (isBlockedSystemDir(normalizedPath) || containsPath(normalizedPath, homeReal) || hidden) {
      return 'cannot use a system or credential directory as a project root';
    }
    return null;
  }
  const { projectDir, detectEntryFile } = ctx.imports;
  const {
    consumedImportNonces,
    desktopAuthSecret,
    isDesktopAuthGateActive,
    pruneExpiredImportNonces,
    verifyDesktopImportToken,
  } = ctx.auth;
  const {
    getProject,


    insertProject,
    updateProject,

  } = ctx.projectStore;
  const { insertConversation } = ctx.conversations;
  const { setTabs } = ctx.projectFiles;
  const {
    validateProjectSkillId,
  } = ctx.validation;

  // Import an existing local folder as a project. The user picks a folder
  // and OpenPixo works inside it directly: every write goes to metadata.baseDir.
  // No copy, no shadow tree — the user owns the workspace and is
  // responsible for their own version control (git, time machine, etc.),
  // mirroring how Cursor / Claude Code / Aider behave.
  // Replace an existing project's working directory in-place. Mirrors
  // the same trust-gate, realpath, and data-dir checks as folder import,
  // but updates metadata.baseDir on an existing project record.
  app.post('/api/projects/:id/working-dir', publicFileMutationHandler(ctx.publicFileMutations, async (req, res) => {
    try {
      const projectId = typeof req.params.id === 'string' ? req.params.id : '';
      const existing = getProject(db, projectId);
      if (!existing) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }
      // Moving the folder can end planning (a folder holding a game has nothing to plan)
      // and moves the project's artifacts, so it is the user's step, taken between runs.
      if (isAgentToken(req)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'Only the user can change the project folder');
      }
      if (ctx.isProjectBusy?.(projectId)) {
        return sendApiError(res, 409, 'RUN_ACTIVE', 'The project folder can be changed when the current run has ended');
      }
      if (ctx.authorizeProjectRequest && !await ctx.authorizeProjectRequest(req, res, projectId, { mode: 'write', capability: 'writeFiles' })) return;
      const { baseDir, orchestratorWorkspace } = req.body || {};
      if (typeof baseDir !== 'string' || !baseDir.trim()) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'baseDir required');
      }
      const parsedOrchestratorWorkspace =
        parseOrchestratorWorkspace(orchestratorWorkspace);
      if (!parsedOrchestratorWorkspace.ok) {
        return sendApiError(
          res,
          400,
          'BAD_REQUEST',
          parsedOrchestratorWorkspace.message,
        );
      }
      const normalizedOrchestratorWorkspace = parsedOrchestratorWorkspace.value;
      let trustedPickerImport = false;
      if (isDesktopAuthGateActive()) {
        const secret = desktopAuthSecret();
        if (secret == null) {
          return sendApiError(
            res,
            503,
            'DESKTOP_AUTH_PENDING',
            'desktop auth required but secret not yet registered',
            {
              details: { hint: 'restart desktop or wait for sidecar registration' },
              retryable: true,
            },
          );
        }
        const headerValue = req.get('x-pixo-desktop-import-token');
        const token = typeof headerValue === 'string' ? headerValue : '';
        const now = Date.now();
        pruneExpiredImportNonces(now);
        const verification = verifyDesktopImportToken(
          secret,
          baseDir,
          token,
          now,
          consumedImportNonces,
        );
        if (!verification.ok) {
          return sendApiError(
            res,
            403,
            'FORBIDDEN',
            'desktop import token rejected',
            { details: { reason: verification.reason } },
          );
        }
        consumedImportNonces.set(verification.nonce, verification.exp);
        trustedPickerImport = true;
      }

      const trimmedInput = baseDir.trim();
      if (!path.isAbsolute(path.normalize(trimmedInput))) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'baseDir must be absolute');
      }
      let normalizedPath: string;
      try {
        normalizedPath = await fs.promises.realpath(trimmedInput);
      } catch {
        return sendApiError(res, 400, 'BAD_REQUEST', 'folder not found');
      }
      let dirStat;
      try {
        dirStat = await fs.promises.lstat(normalizedPath);
      } catch {
        return sendApiError(res, 400, 'BAD_REQUEST', 'folder not found');
      }
      if (!dirStat.isDirectory()) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'path must be a directory');
      }
      if (path.parse(normalizedPath).root === normalizedPath) {
        return sendApiError(res, 400, 'PROTECTED_FOLDER', 'cannot point at the filesystem root');
      }
      if (pathsOverlap(normalizedPath, RUNTIME_DATA_DIR_CANONICAL)) {
        return sendApiError(res, 400, 'PROTECTED_FOLDER', 'cannot point at the data directory');
      }
      const workingDirBlockReason = await blockedProjectRootReason(normalizedPath);
      if (workingDirBlockReason) {
        return sendApiError(res, 400, 'PROTECTED_FOLDER', workingDirBlockReason);
      }
      const sandboxReason = normalizedOrchestratorWorkspace && trustedPickerImport
        ? null
        : sandboxImportedProjectRootUnavailableReason(normalizedPath);
      if (sandboxReason) {
        return sendApiError(res, 400, 'BAD_REQUEST', sandboxReason);
      }
      const engineExecutable = godotInstallFolderExecutable(normalizedPath);
      if (engineExecutable) {
        return sendApiError(res, 400, 'ENGINE_INSTALL_FOLDER', 'this is the Godot program folder, not a game; set it in Settings -> Game engines instead', { details: { executable: engineExecutable } });
      }

      const entryFile = await detectEntryFile(normalizedPath);
      const folderHoldsGame = await folderHoldsExistingWork(normalizedPath);
      // Validate the id before resolving a private store, including for an imported project.
      const managedRoot = projectDir(PROJECTS_DIR, projectId);
      const previousRoot = await fs.promises.realpath(existing.metadata?.baseDir ?? managedRoot).catch(() => null);
      const replacing = previousRoot !== normalizedPath;
      if (replacing) {
        const original = previousRoot ?? existing.metadata?.baseDir ?? managedRoot;
        await bindLegacyCheckpointStore(checkpointStore(RUNTIME_DATA_DIR_CANONICAL, projectId), original);
      }
      if (!recheckUserApproval(req, res)) return;
      if (ctx.isProjectBusy?.(projectId)) {
        return sendApiError(res, 409, 'RUN_ACTIVE', 'The project folder can be changed when the current run has ended');
      }
      const pendingRetirements = pendingFileRetirements(db, projectId);
      if (!replacing && pendingRetirements.some(row => !row.committed)) throw new Error('FILE_RETIREMENT_PENDING');
      let updated: ReturnType<typeof updateProject> = null;
      await (async () => {
        const existingMeta = getProject(db, projectId)?.metadata ?? {};
        const { orchestratorWorkspace: _existingOrchestratorWorkspace, gamePlan, ...preservedMeta } =
          existingMeta;
        // File consent, trust and observations apply only to the old folder.
        if (replacing) {
          delete preservedMeta.engineProfile;
          delete preservedMeta.gameRunSucceededAt;
          delete preservedMeta.projectLocationId;
          delete preservedMeta.fromTrustedPicker;
          delete preservedMeta.styleReferenceAuto;
          delete preservedMeta.styleReferenceDigest;
        }
        const nextMeta = {
          ...preservedMeta,
          // A folder that already holds a game has nothing left to plan.
          ...(gamePlan && !(gamePlan.status === 'planning' && folderHoldsGame) ? { gamePlan } : {}),
          kind: existingMeta.kind ?? 'prototype',
          baseDir: normalizedPath,
          importedFrom: 'folder' as const,
          entryFile,
          ...(normalizedOrchestratorWorkspace
            ? { orchestratorWorkspace: normalizedOrchestratorWorkspace }
            : {}),
          ...(trustedPickerImport ? { fromTrustedPicker: true as const } : {}),
        };
        // End every old local pointer with the root switch, including local-only
        // notes with no admitted fact. Remote retirement may fail afterward.
        return db.transaction((): void | false => {
          updated = updateProject(db, projectId, { metadata: nextMeta });
          if (!updated) throw new Error('PROJECT_NOT_FOUND');
          if (!replacing) return false;
          deleteProjectWorkspaceArtifacts(db, projectId);
        })();
      })();
      // The old folder is no longer the project's: nothing keeps it open (Windows
      // counts a watched folder as in use) and the asset index moves with the project.
      if (replacing) await ctx.releaseProjectFolder?.(projectId).catch(error => console.warn('[working-dir] could not let go of the old folder', error));
      // Retirement adopts reserved metadata after the root mutation commits.
      updated = getProject(db, projectId);
      if (!updated) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }
      // Folder imports should land on Design Files so users can choose from
      // the imported folder's artifacts. Persist an empty saved tab state so
      // ProjectView does not auto-open the detected primary file on hydration.
      setTabs(db, projectId, [], null);
      /** @type {import('@openpixo/contracts').ReplaceProjectWorkingDirResponse} */
      const body = { project: updated, baseDir: normalizedPath, entryFile };
      res.json(body);
    } catch (err: any) {
      sendApiError(res, 400, 'BAD_REQUEST', String(err?.message || err));
    }
  }));

  const folderImporter = createFolderImporter(ctx, blockedProjectRootReason);
  app.post('/api/import/folder', (req, res) => folderImporter.importFolder(req, res));
  return folderImporter;

}

/**
 * Strip anything host-shaped out of a diagnostic string: filesystem paths
 * (POSIX and Windows), loopback host:port pairs, and process ids.
 */
function stripHostDetail(value: string): string {
  return value
    .replace(/[A-Za-z]:\\[^\s"'<>|]+/g, '<path>')
    .replace(/(^|[\s:'"(=])\/(?:[A-Za-z0-9._@%+-]+\/)*[A-Za-z0-9._@%+-]+/g, '$1<path>')
    .replace(/\b(?:pid|PID)\s+\d+/g, 'pid <pid>')
    .replace(/\b(?:127\.0\.0\.1|localhost|0\.0\.0\.0)(?::\d{2,5})?/g, '<host>')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Turn a desktop-renderer IPC failure into the message we are willing to hand
 * back over HTTP, and put the unredacted one in the daemon log.
 *
 * This split is the point. The renderer is reached over a unix socket whose
 * path encodes the runtime namespace, so a failed connect arrives as
 * `connect ENOENT /tmp/openpixo/ipc/<namespace>/desktop.sock` and a timeout
 * as `IPC request timed out: <same path>`. That string does not stop here:
 * `pixo export` writes the daemon's `message` verbatim to its stderr, the agent
 * reads it, and from there it is one prompt-adherence failure away from the
 * user's reply. Redaction is the defence behind the prompt rule, not a
 * replacement for it.
 *
 * The log call is load-bearing rather than decorative: it is the ONLY copy.
 * `sendApiError` does not log, `recordApiFailure` keeps just
 * {method, route, status, code} and drops the message, and the sidecar's own
 * `traceJsonIpc` is gated behind PIXO_JSON_IPC_TRACE. Remove it and the socket
 * path stops being a leak by ceasing to exist anywhere.
 *
 * What survives redaction is deliberate. `apps/web/src/analytics/export-error-code.ts`
 * buckets export failures by matching this message — `unknown \w+ sidecar
 * message` is the daemon↔desktop version-skew signal, `renderer unavailable`
 * and `timed out` are the others — so this returns a redacted sentence rather
 * than a fixed one. Flattening it would silently empty those buckets.
 */
export function describeDesktopRendererFailure(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    console.error(`[pixo-export] desktop renderer ipc failed: ${raw}`);
  } catch {
    /* logging is best effort */
  }
  return `desktop renderer unavailable: ${stripHostDetail(raw)}`;
}

const DESKTOP_RENDERER_IPC_TIMEOUT_MS = 600_000;
const RENDERER_PREVIEW_SCOPE_SETUP_MARGIN_MS = 10_000;
const SCREENSHOT_RENDER_PREVIEW_SCOPE_TTL_MS =
  DESKTOP_RENDERER_IPC_TIMEOUT_MS + RENDERER_PREVIEW_SCOPE_SETUP_MARGIN_MS;

type AuthorizedExportRead = AuthorizedProjectToolRequest;

type ScreenshotExportBody = {
  readonly deck?: unknown;
  readonly editable?: unknown;
  readonly fileName?: unknown;
  readonly height?: unknown;
  readonly imageFormat?: unknown;
  readonly index?: unknown;
  readonly title?: unknown;
  readonly versionId?: unknown;
  readonly width?: unknown;
};

type ScreenshotExportRequest = {
  readonly authority: AuthorizedExportRead;
  readonly body: ScreenshotExportBody | null | undefined;
};

export interface RegisterProjectExportRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'node' | 'ids' | 'projectStore' | 'exports' | 'projectFiles' | 'validation' | 'auth' | 'projectPreviewScopes'> {
  authorizeProjectRequest: AuthorizeProjectRequest;
  authorizeProjectToolRequest: AuthorizeProjectToolRequest;
  isApiTokenAuthorization: (authorization: string | undefined) => boolean;
}

export function registerProjectExportRoutes(app: Express, ctx: RegisterProjectExportRoutesDeps) {
  const { db } = ctx;
  const { sendApiError } = ctx.http;
  const { PROJECTS_DIR, RUNTIME_DATA_DIR_CANONICAL } = ctx.paths;
  const { fs, path } = ctx.node;
  const { randomId } = ctx.ids;
  const { getProject } = ctx.projectStore;
  const { listFiles, readProjectFile, resolveProjectFilePath } = ctx.projectFiles;
  const { isSafeId } = ctx.validation;
  const {
    createProjectArchiveStream,
    createBatchArchiveStream,
    buildDesktopPdfExportInput,
    buildDesktopArtifactExportInput,
    desktopPdfExporter,
    desktopSlideRenderer,
    desktopArtifactExporter,
    daemonUrlRef,
    sanitizeArchiveFilename,
  } = ctx.exports;
  const pipeArchiveDownload = (res: Response, stream: Readable) => {
    stream.once('error', (error: unknown) => {
      if (!res.headersSent) {
        sendApiError(res, 400, 'BAD_REQUEST', String((error as Error)?.message || error));
      } else {
        res.destroy(error as Error);
      }
    });
    res.once('close', () => stream.destroy());
    stream.pipe(res);
  };
  async function authorizeExportRead(
    req: any,
    res: any,
    options: {
      allowNavigationQuery?: boolean;
      deriveWorkspaceFromProject?: boolean;
      toolEndpoint?: string;
    } = {},
  ): Promise<AuthorizedExportRead | null> {
    const authorization = req.get('authorization');
    // Only Bearer credentials can be run-scoped tool tokens: that is the sole
    // shape `bearerTokenFromRequest` parses. A reverse proxy that authenticates
    // browsers itself (Coolify/Traefik basic auth) forwards its own
    // `Authorization: Basic ...` header, and claiming those for the tool lane
    // fails every browser export with TOOL_TOKEN_MISSING. Foreign Bearer
    // tokens still fail closed inside the registry.
    // The scheme is classified independently of whether a token follows it: a
    // bare `Bearer` (or `Bearer ` trimmed to it) is still a caller reaching for
    // the tool-token lane and must keep failing closed with TOOL_TOKEN_MISSING
    // rather than downgrading to browser project authority.
    if (
      typeof authorization === 'string'
      && /^Bearer(?:\s|$)/i.test(authorization.trim())
      && !ctx.isApiTokenAuthorization(authorization)
    ) {
      const grant = ctx.auth.authorizeToolRequest(
        req,
        res,
        'project:export',
        { endpoint: options.toolEndpoint ?? req.path },
      );
      if (!grant) return null;
      if (ctx.auth.requestProjectOverride(req.params.id, grant.projectId)) {
        sendApiError(res, 403, 'FORBIDDEN', 'tool token belongs to a different project');
        return null;
      }
      const authority = await ctx.authorizeProjectToolRequest(
        res,
        grant.projectId,
        { mode: 'read' },
      );
      return authority;
    }
    if (options.deriveWorkspaceFromProject) {
      const authority = await ctx.authorizeProjectToolRequest(
        res,
        req.params.id,
        { mode: 'read' },
      );
      return authority;
    }
    const authorized = await ctx.authorizeProjectRequest(
      req,
      res,
      req.params.id,
      options.allowNavigationQuery
        ? { mode: 'read', allowNavigationQuery: true }
        : { mode: 'read' },
    );
    if (!authorized) return null;
    return { projectId: req.params.id };
  }

  function isNoSlideDeckRenderError(rendered: { ok: boolean; error?: string }): boolean {
    return !rendered.ok && typeof rendered.error === 'string' && /no slide surfaces found/i.test(rendered.error);
  }

  function scopedProjectPreviewBaseHref(
    projectId: string,
    fileName: string,
    scope: string,
  ): string {
    const previewDir = nodePath.posix.dirname(fileName.replace(/^\/+/, ''));
    const previewRoot = `${daemonUrlRef.current.replace(/\/+$/, '')}/api/projects/${encodeURIComponent(projectId)}/preview/${encodeURIComponent(scope)}/`;
    return !previewDir || previewDir === '.'
      ? previewRoot
      : `${previewRoot}${previewDir.split('/').filter(Boolean).map(encodeURIComponent).join('/')}/`;
  }

  function normalizeExportVersionId(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const value = raw.trim();
    return value.length > 0 ? value : undefined;
  }

  async function readExportVersionSource(
    projectId: string,
    fileName: string,
    versionId: string | undefined,
    metadata: unknown,
  ): Promise<string | undefined> {
    if (!versionId) return undefined;
    const result = await readProjectFileVersion(
      PROJECTS_DIR,
      projectId,
      fileName,
      versionId,
      metadata,
    );
    return result.content;
  }

  function screenshotRenderClientError(
    rendered: { ok: boolean; error?: string; errorCode?: string },
    format: 'pdf' | 'image',
  ): { message: string; status: 400 | 422 } | null {
    if (rendered.ok) return null;
    if (rendered.errorCode === 'NO_SLIDES') {
      return {
        status: 422,
        message: 'this artifact is not a slide deck — export it as PDF or an image instead',
      };
    }
    if (rendered.errorCode === 'SLIDE_INDEX_OUT_OF_RANGE') {
      return {
        status: 422,
        message: rendered.error || 'slide index is out of range',
      };
    }
    if (rendered.errorCode === 'PAGE_TOO_TALL') {
      return {
        status: 422,
        message: rendered.error || 'page is too tall to export as one image',
      };
    }
    return null;
  }

  async function handleStandaloneHtmlExport(
    res: Response,
    projectId: string,
    body: StandaloneHtmlExportRequest | null | undefined,
  ) {
    try {
      if (!isSafeId(projectId)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'invalid project id');
      }
      const fileName = typeof body?.fileName === 'string' ? body.fileName.trim() : '';
      if (!fileName) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'fileName required');
      }
      if (typeof body?.versionId === 'string' && body.versionId.trim()) {
        return sendApiError(
          res,
          409,
          'CONFLICT',
          'standalone HTML cannot export a historical entry with current project dependencies',
          { details: { kind: 'historical-dependency-snapshot-unavailable' } },
        );
      }

      const project = getProject(db, projectId);
      if (!project) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      let ownerMeta;
      try {
        ownerMeta = await resolveProjectFilePath(
          PROJECTS_DIR,
          projectId,
          fileName,
          project.metadata,
        );
      } catch (error: any) {
        const missing = error?.code === 'ENOENT';
        return sendApiError(
          res,
          missing ? 404 : 400,
          missing ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
          missing ? `HTML entry not found: ${fileName}` : String(error?.message || error),
        );
      }
      if (ownerMeta.size > MAX_STANDALONE_ENTRY_BYTES) {
        return sendApiError(
          res,
          413,
          'PAYLOAD_TOO_LARGE',
          `owner html ${ownerMeta.size} bytes exceeds ${MAX_STANDALONE_ENTRY_BYTES}`,
          { details: { kind: 'limit-exceeded', limit: 'entryBytes' } },
        );
      }
      if (!ownerMeta.mime.startsWith('text/html')) {
        return sendApiError(
          res,
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'standalone export only supports HTML entry files',
        );
      }

      const ownerFile = await readProjectFile(
        PROJECTS_DIR,
        projectId,
        fileName,
        project.metadata,
      );
      const exportSource = await resolveHtmlExportSource({
        projectId,
        projectsRoot: PROJECTS_DIR,
        relPath: fileName,
        html: ownerFile.buffer.toString('utf8'),
        metadata: project.metadata,
        readProjectFile,
        resolveProjectFilePath,
      });
      const assetReader: StandaloneAssetReader = async (projectPath) => {
        let meta;
        try {
          meta = await resolveProjectFilePath(
            PROJECTS_DIR,
            projectId,
            projectPath,
            project.metadata,
          );
        } catch (error: any) {
          if (error?.code === 'ENOENT') return null;
          throw error;
        }
        return {
          mime: meta.mime,
          size: meta.size,
          read: async () => {
            const file = await readProjectFile(
              PROJECTS_DIR,
              projectId,
              projectPath,
              project.metadata,
            );
            return file.buffer;
          },
        };
      };
      const bundled = await bundleStandaloneHtml({
        entryPath: exportSource.relPath,
        html: exportSource.html,
        readAsset: assetReader,
      });

      const titleBase = typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim()
        : path.basename(fileName, path.extname(fileName)) || 'artifact';
      const filename = `${sanitizeArchiveFilename(titleBase) || 'artifact'}.html`;
      const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      res.setHeader(
        'X-Pixo-External-Dependencies',
        String(bundled.externalDependencies.length),
      );
      return res.type('text/html').send(bundled.html);
    } catch (error: any) {
      if (error instanceof StandaloneHtmlExportError || error?.name === 'StandaloneHtmlExportError') {
        const standaloneError = error as StandaloneHtmlExportError;
        const details = {
          kind: standaloneError.kind,
          ...(standaloneError.dependency ? { dependency: standaloneError.dependency } : {}),
          ...(standaloneError.chain.length > 0 ? { chain: standaloneError.chain } : {}),
          ...(standaloneError.limit ? { limit: standaloneError.limit } : {}),
        };
        if (standaloneError.kind === 'limit-exceeded') {
          return sendApiError(res, 413, 'PAYLOAD_TOO_LARGE', standaloneError.message, { details });
        }
        const status = standaloneError.kind === 'missing-local-dependency'
          || standaloneError.kind === 'invalid-source'
          ? 422
          : 400;
        const code = status === 422 ? 'VALIDATION_FAILED' : 'BAD_REQUEST';
        return sendApiError(res, status, code, standaloneError.message, { details });
      }
      return sendApiError(res, 400, 'BAD_REQUEST', String(error?.message || error));
    }
  }

  // Shared screenshot-export flow: render the deck to one PNG per slide via the
  // desktop's Electron Chromium, then assemble the requested binary. Both the
  // requires the desktop runtime — there is no headless renderer in a bare
  // daemon yet, so a web-only deployment gets a clear 501.
  async function handleScreenshotExport(
    res: Response,
    format: 'pdf' | 'image',
    projectId: string,
    request: ScreenshotExportRequest,
  ) {
    const { authority, body } = request;
    let renderOutputDir: string | null = null;
    let renderPreviewScope: string | null = null;
    try {
      const { fileName, title, index, imageFormat, width, height } = body || {};
      if (typeof fileName !== 'string' || fileName.length === 0) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'fileName required');
      }
      const project = getProject(db, projectId);
      const metadata = project?.metadata ?? null;
      const versionId = normalizeExportVersionId(body?.versionId);
      const sourceHtml = await readExportVersionSource(projectId, fileName, versionId, metadata);
      if (format === 'image' && imageFormat != null && imageFormat !== 'png' && imageFormat !== 'jpeg') {
        return sendApiError(res, 400, 'BAD_REQUEST', 'imageFormat must be png or jpeg');
      }
      if (width != null && (typeof width !== 'number' || !Number.isFinite(width) || width <= 0)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'width must be a positive number');
      }
      if (height != null && (typeof height !== 'number' || !Number.isFinite(height) || height <= 0)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'height must be a positive number');
      }
      if (typeof desktopSlideRenderer !== 'function') {
        if (format === 'image' && typeof desktopArtifactExporter === 'function') {
          renderPreviewScope = ctx.projectPreviewScopes.mint(
            projectId,
            { ttlMs: SCREENSHOT_RENDER_PREVIEW_SCOPE_TTL_MS },
          );
          const input = await buildDesktopArtifactExportInput({
            baseHref: scopedProjectPreviewBaseHref(projectId, fileName, renderPreviewScope),
            daemonUrl: daemonUrlRef.current,
            fileName,
            format,
            metadata,
            projectId,
            projectsRoot: PROJECTS_DIR,
            ...(sourceHtml !== undefined ? { sourceHtml } : {}),
            ...(typeof title === 'string' ? { title } : {}),
            ...(typeof body?.deck === 'boolean' ? { deck: body.deck } : {}),
            ...(format === 'image' && imageFormat === 'jpeg' ? { imageFormat: 'jpeg' } : {}),
            ...(typeof width === 'number' ? { width } : {}),
            ...(typeof height === 'number' ? { height } : {}),
          });
          let result;
          try {
            result = await desktopArtifactExporter(input);
          } catch (err: any) {
            return sendApiError(
              res,
              502,
              'UPSTREAM_UNAVAILABLE',
              describeDesktopRendererFailure(err),
            );
          } finally {
            if (renderPreviewScope) {
              ctx.projectPreviewScopes.revoke(renderPreviewScope);
              renderPreviewScope = null;
            }
          }
          if (!result.ok || typeof result.path !== 'string') {
            return sendApiError(
              res,
              502,
              'UPSTREAM_UNAVAILABLE',
              result.error || 'desktop renderer returned no artifact',
            );
          }
          try {
            const buffer = await fs.promises.readFile(result.path);
            const contentType =
              result.mime || (imageFormat === 'jpeg' ? 'image/jpeg' : 'image/png');
            const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'png';
            const titleBase =
              typeof title === 'string' && title.trim().length > 0
                ? title.trim()
                : path.basename(fileName, path.extname(fileName)) || 'artifact';
            const filename = `${sanitizeArchiveFilename(titleBase) || 'artifact'}.${ext}`;
            const asciiFallback =
              filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_') || `artifact.${ext}`;
            res.setHeader('Content-Type', contentType);
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
            );
            return res.send(buffer);
          } finally {
            await fs.promises.rm(result.path, { force: true }).catch(() => {});
          }
        }
        return sendApiError(
          res,
          501,
          'UPSTREAM_UNAVAILABLE',
          'screenshot export is only available in the desktop runtime',
        );
      }
      // Scratch dir under the daemon data root: the desktop renderer writes the
      // rendered images here and returns their file paths, so large images never
      // cross the JSON IPC channel as base64. The daemon owns it and deletes it in
      // the finally below. Derived from RUNTIME_DATA_DIR per the data-dir contract.
      const outputDir = path.join(RUNTIME_DATA_DIR_CANONICAL, 'export-render', randomId());
      renderOutputDir = outputDir;
      const renderOptions: BuildArtifactRenderInputOptions = {
        daemonUrl: daemonUrlRef.current,
        fileName,
        // Imported-folder projects keep their workspace under metadata.baseDir;
        // thread it through so readProjectFile resolves the real file instead of
        // 404ing on <data>/projects/:id.
        metadata,
        outputDir,
        projectId,
        projectsRoot: PROJECTS_DIR,
      };
      renderPreviewScope = ctx.projectPreviewScopes.mint(
        projectId,
        { ttlMs: SCREENSHOT_RENDER_PREVIEW_SCOPE_TTL_MS },
      );
      renderOptions.baseHref = scopedProjectPreviewBaseHref(
        projectId,
        fileName,
        renderPreviewScope,
      );
      if (sourceHtml !== undefined) renderOptions.sourceHtml = sourceHtml;
      if (typeof title === 'string') renderOptions.title = title;
      if (typeof width === 'number') renderOptions.width = width;
      if (typeof height === 'number') renderOptions.height = height;
      // deck-only; image/PDF take the web's `effectiveDeck` signal so an ordinary
      // page that happens to contain `.slide` markup is still captured full-page.
      if (typeof body?.deck === 'boolean') {
        renderOptions.deck = body.deck;
      }
      // Image export = "the whole artifact as one picture": a deck becomes all
      // slides stitched into one tall image; an ordinary page is its full-page
      // capture. (A specific slide index is still honored if explicitly given.)
      if (format === 'image') {
        if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
          renderOptions.index = index;
        } else {
          renderOptions.stitch = true;
        }
      }
      // A non-deck page exported to PDF paginates into one PDF page per viewport
      // (a long scrolling site becomes a readable multi-page PDF instead of one
      // giant page). The desktop renderer uses JPEG only after it has decided
      // page mode; auto-detected decks stay PNG for crisp slide text.
      if (format === 'pdf' && body?.deck !== true) renderOptions.paginate = true;
      // Image export defaults to PNG unless the caller explicitly asks for JPEG
      // (CLI --image-format).
      if (format === 'image' && imageFormat === 'jpeg') renderOptions.pageImageFormat = 'jpeg';
      const tStart = Date.now();
      const { input, title: resolvedTitle, defaultFilename } =
        await buildArtifactRenderInput(renderOptions);
      // The renderer call crosses the sidecar client boundary (600s). A
      // missing desktop process, broken socket, or timeout is an upstream
      // renderer outage — surface it as 502 UPSTREAM_UNAVAILABLE (matching the
      // `!rendered.ok` branch below), not the outer 400 BAD_REQUEST which is for
      // genuine request-validation / assembly errors.
      let rendered;
      try {
        rendered = await desktopSlideRenderer(input);
      } catch (err: any) {
        return sendApiError(
          res,
          502,
          'UPSTREAM_UNAVAILABLE',
          describeDesktopRendererFailure(err),
        );
      } finally {
        if (renderPreviewScope) {
          ctx.projectPreviewScopes.revoke(renderPreviewScope);
          renderPreviewScope = null;
        }
      }
      const tRendered = Date.now();

      const clientError = screenshotRenderClientError(rendered, format);
      if (clientError) {
        return sendApiError(res, clientError.status, 'BAD_REQUEST', clientError.message);
      }


      const hasFiles = Array.isArray(rendered.slideFiles) && rendered.slideFiles.length > 0;
      const hasDataUrls = Array.isArray(rendered.slides) && rendered.slides.length > 0;
      if (!rendered.ok || (!hasFiles && !hasDataUrls)) {
        return sendApiError(
          res,
          502,
          'UPSTREAM_UNAVAILABLE',
          rendered.error || 'desktop renderer returned no slides',
        );
      }
      // slide model, so refuse rather than emit a one-giant-slide deck.

      // Prefer the on-disk file handoff; fall back to base64 data URLs for older
      // desktop builds that don't honor outputDir. Confine the handoff files to
      // the canonical scratch dir before reading — a malformed renderer response
      // must not make the daemon read & stream back arbitrary files (path
      // traversal / symlink escape), since cleanup only removes renderOutputDir.
      let images: Awaited<ReturnType<typeof readRenderedImageFiles>>;
      if (hasFiles) {
        const canonicalDir = await fs.promises.realpath(renderOutputDir).catch(() => renderOutputDir);
        const safeFiles: string[] = [];
        for (const candidate of rendered.slideFiles as string[]) {
          const real =
            typeof candidate === 'string'
              ? await fs.promises.realpath(candidate).catch(() => null)
              : null;
          if (!real || (real !== canonicalDir && !real.startsWith(canonicalDir + path.sep))) {
            return sendApiError(
              res,
              502,
              'UPSTREAM_UNAVAILABLE',
              'renderer returned a slide path outside the export scratch directory',
            );
          }
          safeFiles.push(real);
        }
        images = await readRenderedImageFiles(safeFiles);
      } else {
        images = decodeRenderedImageDataUrls(rendered.slides as string[]);
      }
      const tRead = Date.now();
      let buffer: Buffer;
      let contentType: string;
      let ext: string;
      if (format === 'pdf') {
        buffer = await buildScreenshotPdf(images);
        contentType = 'application/pdf';
        ext = 'pdf';
      } else {
        // image: exactly one image (the requested slide, stitched deck, or whole
        // page). A multi-image renderer result is a contract violation; never
        // silently stream images[0], which would truncate a too-tall JPEG page to
        // its first chunk.
        if (images.length !== 1) {
          return sendApiError(
            res,
            502,
            'UPSTREAM_UNAVAILABLE',
            `image renderer returned ${images.length} images for a single-image export`,
          );
        }
        const first = images[0]!;
        buffer = first.buffer;
        contentType = first.jpeg ? 'image/jpeg' : 'image/png';
        ext = first.jpeg ? 'jpg' : 'png';
      }
      // One-line export timing: renderer (desktop capture+encode+IPC) vs read
      // the desktop `[pixo-export] render` line for the full picture.
      // eslint-disable-next-line no-console
      console.info('[pixo-export] assemble', {
        format,
        via: hasFiles ? 'file' : 'dataurl',
        slides: images.length,
        bytes: buffer.length,
        rendererMs: tRendered - tStart,
        readMs: tRead - tRendered,
        assembleMs: Date.now() - tRead,
        totalMs: Date.now() - tStart,
      });
      const filename = `${defaultFilename}.${ext}`;
      const asciiFallback =
        filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_') || `deck.${ext}`;
      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      res.send(buffer);
    } catch (err: any) {
      const status = err && err.code === 'ENOENT' ? 404 : 400;
      sendApiError(
        res,
        status,
        status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
        String(err?.message || err),
      );
    } finally {
      if (renderPreviewScope) {
        ctx.projectPreviewScopes.revoke(renderPreviewScope);
        renderPreviewScope = null;
      }
      // Remove the scratch render dir regardless of success — these files are
      // pure transient handoff, never served or persisted.
      if (renderOutputDir) {
        await fs.promises.rm(renderOutputDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  // Streams a ZIP of the project's on-disk tree so the "Download as .zip"
  // share menu can hand the user the actual files they uploaded — e.g. the
  // imported `ui-design/` folder — instead of a one-file snapshot of the
  // rendered HTML. `root` scopes the archive to a subdirectory; without
  // it, the whole project is packed.
  app.get('/api/projects/:id/archive', async (req, res) => {
    try {
      const root = typeof req.query?.root === 'string' ? req.query.root : '';
      if (!await authorizeExportRead(req, res, { allowNavigationQuery: true })) return;
      const project = getProject(db, req.params.id);
      const { stream, baseName } = await createProjectArchiveStream(
        PROJECTS_DIR,
        req.params.id,
        root,
        project?.metadata,
      );
      const fallbackName = project?.name || req.params.id;
      const fileSlug = sanitizeArchiveFilename(baseName || fallbackName) || 'project';
      const filename = `${fileSlug}.zip`;
      // RFC 5987 dance: legacy `filename=` carries an ASCII fallback, while
      // `filename*=UTF-8''…` lets modern browsers pick up project names
      // with non-ASCII characters (accents, CJK, etc.) without mojibake.
      const asciiFallback =
        filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_') || 'project.zip';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      pipeArchiveDownload(res, stream);
    } catch (err: any) {
      const code = err && err.code;
      const status = code === 'ENOENT' || code === 'ENOTDIR' ? 404 : 400;
      sendApiError(
        res,
        status,
        status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
        String(err?.message || err),
      );
    }
  });

  // Batch archive: accepts a list of file names and returns a ZIP of just
  // those files. Used by the Design Files panel multi-select download.
  app.post('/api/projects/:id/archive/batch', async (req, res) => {
    try {
      const { files } = req.body || {};
      if (!Array.isArray(files) || files.length === 0) {
        sendApiError(res, 400, 'BAD_REQUEST', 'files must be a non-empty array');
        return;
      }
      if (!await authorizeExportRead(req, res)) return;
      const project = getProject(db, req.params.id);
      const { stream } = await createBatchArchiveStream(
        PROJECTS_DIR,
        req.params.id,
        files,
        project?.metadata,
      );
      const fileSlug = sanitizeArchiveFilename(project?.name || req.params.id) || 'project';
      const filename = `${fileSlug}.zip`;
      const asciiFallback =
        filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_') || 'project.zip';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      pipeArchiveDownload(res, stream);
    } catch (err: any) {
      const code = err && err.code;
      const status = code === 'ENOENT' ? 404 : 400;
      sendApiError(
        res,
        status,
        status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
        String(err?.message || err),
      );
    }
  });

  app.get('/api/projects/:id/export/manifest', async (req, res) => {
    try {
      if (!isSafeId(req.params.id)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'invalid project id');
      }
      const project = getProject(db, req.params.id);
      if (!project) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }
      if (!await ctx.authorizeProjectRequest(req, res, project.id, { mode: 'read' })) return;
      const files = await listFiles(PROJECTS_DIR, req.params.id, {
        metadata: project.metadata,
      });
      /** @type {import('@openpixo/contracts').ProjectExportManifestResponse} */
      const body = buildProjectExportManifestResponse({
        project,
        projectId: req.params.id,
        files,
      });
      res.json(body);
    } catch (err: any) {
      sendApiError(res, 400, 'BAD_REQUEST', String(err?.message || err));
    }
  });

  app.post('/api/projects/:id/export/pdf', async (req, res) => {
    if (typeof desktopPdfExporter !== 'function') {
      return sendApiError(
        res,
        501,
        'UPSTREAM_UNAVAILABLE',
        'desktop PDF export is only available in the desktop runtime',
      );
    }
    try {
      const { fileName, title, deck } = req.body || {};
      if (typeof fileName !== 'string' || fileName.length === 0) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'fileName required');
      }
      const project = getProject(db, req.params.id);
      if (!project) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }
      if (!await ctx.authorizeProjectRequest(req, res, project.id, { mode: 'read' })) return;
      const metadata = project?.metadata ?? null;
      const versionId = normalizeExportVersionId(req.body?.versionId);
      const sourceHtml = await readExportVersionSource(req.params.id, fileName, versionId, metadata);
      const input = await buildDesktopPdfExportInput({
        daemonUrl: daemonUrlRef.current,
        deck: deck === true,
        fileName,
        metadata,
        projectId: req.params.id,
        projectsRoot: PROJECTS_DIR,
        ...(sourceHtml !== undefined ? { sourceHtml } : {}),
        title: typeof title === 'string' ? title : undefined,
      });
      const result = await desktopPdfExporter(input);
      res.json(result);
    } catch (err: any) {
      const status = err && err.code === 'ENOENT' ? 404 : 400;
      sendApiError(
        res,
        status,
        status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
        String(err?.message || err),
      );
    }
  });


  // The print-ready vector PDF stays on POST /export/pdf; this is the "exactly
  app.post('/api/projects/:id/export/pdf-image', async (req, res) => {
    const authority = await authorizeExportRead(req, res, {
      deriveWorkspaceFromProject: true,
      toolEndpoint: PROJECT_EXPORT_TOOL_ENDPOINT,
    });
    if (!authority) return;
    await handleScreenshotExport(res, 'pdf', req.params.id, { authority, body: req.body });
  });

  // Programmatic image export: a single pixel-perfect PNG. For a deck it renders
  // the requested slide (`index`) at 1920x1080; for an ordinary page it renders
  // the whole document at natural size. Viewport-independent — unlike the
  // host-compositor snapshot, the size never depends on the preview pane.
  app.post('/api/projects/:id/export/image', async (req, res) => {
    const authority = await authorizeExportRead(req, res, {
      deriveWorkspaceFromProject: true,
      toolEndpoint: PROJECT_EXPORT_TOOL_ENDPOINT,
    });
    if (!authority) return;
    await handleScreenshotExport(res, 'image', req.params.id, { authority, body: req.body });
  });

  // A true one-file HTML export: every required same-project dependency is
  // embedded by the daemon. Remote HTTP(S) dependencies remain external and
  // are listed in a machine-readable manifest inside the output.
  app.post('/api/projects/:id/export/html', async (req, res) => {
    const authority = await authorizeExportRead(req, res, {
      deriveWorkspaceFromProject: true,
      toolEndpoint: PROJECT_EXPORT_TOOL_ENDPOINT,
    });
    if (!authority) return;
    await handleStandaloneHtmlExport(res, req.params.id, req.body);
  });

  // the shared `ExportRequest` contract. HTML uses the headless standalone
  // bundler above. Visual formats use the dedicated screenshot renderer paths;
  // there is deliberately no vector printToPDF fallback because it drops CJK
  // glyphs in the packaged runtime.
  app.post('/api/projects/:id/export', async (req, res) => {
    const { fileName, title, deck, format, imageFormat, width, height, versionId } = req.body || {};
    if (typeof fileName !== 'string' || fileName.length === 0) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'fileName required');
    }
    if (!isExportFormat(format)) {
      return sendApiError(res, 400, 'BAD_REQUEST', 'invalid export format');
    }
    const authority = await authorizeExportRead(req, res, {
      deriveWorkspaceFromProject: true,
      toolEndpoint: PROJECT_EXPORT_TOOL_ENDPOINT,
    });
    if (!authority) return;
    if (format === 'html') {
      return handleStandaloneHtmlExport(res, req.params.id, {
        fileName,
        ...(typeof title === 'string' ? { title } : {}),
        ...(typeof versionId === 'string' ? { versionId } : {}),
      });
    }
    await handleScreenshotExport(res, format, req.params.id, {
      authority,
      body: {
        fileName,
        // caller's deck flag when one is supplied. Omitted stays omitted so the
        // renderer can auto-detect deck artifacts.
        ...(typeof deck === 'boolean' ? { deck } : {}),
        ...(typeof imageFormat === 'string' ? { imageFormat } : {}),
        ...(width != null ? { width } : {}),
        ...(height != null ? { height } : {}),
        ...(typeof title === 'string' ? { title } : {}),
        ...(typeof versionId === 'string' ? { versionId } : {}),
      },
    });
  });

  // Export endpoint: serves an HTML body with every same-project
  // top-level `<link rel=stylesheet>` / `<script src>` inlined.
  // Counterpart to GET /api/projects/:id/raw/* — that route stays
  // URL-load (one request per asset; FileViewer's default since
  // PR #384). This route exists for explicit "Inline top-level
  // CSS/JS" exports + the screenshot path where the headless browser
  // fetches the response and renders it.
  //
  // Scope is intentionally narrow: only `<link rel=stylesheet>` and
  // `<script src>` are rewritten. `<img src>`, CSS `url(...)` refs,
  // `@import`, ES module imports, font sources, and similar remain
  // external in the response — see the docstring on
  // `apps/daemon/src/inline-assets.ts` for the full not-rewritten list
  // and rationale. A fully offline "self-contained" export with image
  // and font bundling would be a follow-up issue.
  //
  // Null-origin (sandboxed iframe srcdoc) callers are intentionally
  // NOT supported — the only consumers are the daemon UI (same-origin)
  // and server-side screenshot tooling (no Origin header). The
  // response also carries `Content-Security-Policy: sandbox
  // allow-scripts` so top-level browser navigation (no Origin header,
  // would otherwise pass the daemon middleware) cannot escalate to
  // daemon-origin privileges through script execution.
  //
  // See inherited issue #368 and the architecture lock at
  // inherited issue #368
  app.get('/api/projects/:id/export/*splat', async (req, res) => {
    try {
      if (!isSafeId(req.params.id)) {
        return sendApiError(res, 400, 'BAD_REQUEST', 'invalid project id');
      }

      const inlineRaw =
        typeof req.query.inline === 'string' ? req.query.inline.trim().toLowerCase() : '';
      if (!['1', 'true', 'yes', 'on'].includes(inlineRaw)) {
        return sendApiError(
          res,
          400,
          'BAD_REQUEST',
          "query parameter 'inline=1' is required",
        );
      }

      if (!await authorizeExportRead(req, res, { allowNavigationQuery: true })) return;
      const project = getProject(db, req.params.id);
      const splatParam = (req.params as { splat?: string | string[] }).splat;
      const relPath = Array.isArray(splatParam) ? splatParam.join('/') : String(splatParam ?? '');
      const versionId = normalizeExportVersionId(req.query.versionId);

      // PR #1312 round-5 (lefarcen P2): stat the owner file BEFORE
      // readProjectFile so a 100 MiB owner HTML is rejected after a
      // cheap stat() call, not after a 100 MiB readFile() into memory.
      // The size check + mime check both run pre-buffer here, mirroring
      // the sibling-asset stat-then-read contract round 4 already
      // applied via AssetHandle. Size fires before mime so an oversize
      // non-HTML file returns 413 (not 415) — that ordering is the
      // observable Red→Green for this round.
      //
      // The helper's ownerBytes check (inline-assets.ts:127-133) stays
      // as defense-in-depth: it still catches direct in-process callers
      // that skip the route and any future drift in the size reported
      // by stat vs the bytes actually returned by readFile.
      let ownerHtml: string;
      if (versionId) {
        try {
          ownerHtml = await readExportVersionSource(
            req.params.id,
            relPath,
            versionId,
            project?.metadata,
          ) ?? '';
        } catch (err: any) {
          const status = err && err.code === 'ENOENT' ? 404 : 400;
          return sendApiError(
            res,
            status,
            status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
            String(err),
          );
        }
        const ownerBytes = Buffer.byteLength(ownerHtml, 'utf8');
        if (ownerBytes > MAX_INLINE_OWNER_BYTES) {
          return sendApiError(
            res,
            413,
            'PAYLOAD_TOO_LARGE',
            `owner html ${ownerBytes} bytes exceeds MAX_INLINE_OWNER_BYTES ${MAX_INLINE_OWNER_BYTES}`,
          );
        }
      } else {
        let ownerMeta;
        try {
          ownerMeta = await resolveProjectFilePath(
            PROJECTS_DIR,
            req.params.id,
            relPath,
            project?.metadata,
          );
        } catch (err: any) {
          const status = err && err.code === 'ENOENT' ? 404 : 400;
          return sendApiError(
            res,
            status,
            status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
            String(err),
          );
        }

        if (ownerMeta.size > MAX_INLINE_OWNER_BYTES) {
          return sendApiError(
            res,
            413,
            'PAYLOAD_TOO_LARGE',
            `owner html ${ownerMeta.size} bytes exceeds MAX_INLINE_OWNER_BYTES ${MAX_INLINE_OWNER_BYTES}`,
          );
        }

        if (!ownerMeta.mime.startsWith('text/html')) {
          return sendApiError(
            res,
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'export endpoint only supports HTML files',
          );
        }

        try {
          const file = await readProjectFile(PROJECTS_DIR, req.params.id, relPath, project?.metadata);
          ownerHtml = file.buffer.toString('utf8');
        } catch (err: any) {
          const status = err && err.code === 'ENOENT' ? 404 : 400;
          return sendApiError(
            res,
            status,
            status === 404 ? 'FILE_NOT_FOUND' : 'BAD_REQUEST',
            String(err),
          );
        }
      }

      // PR #1312 round-4 (lefarcen P2): stat first, then read. This
      // lets the helper short-circuit on maxAssetBytes / maxTotalBytes
      // BEFORE the buffer is materialized into memory. A 100 MiB
      // sibling file is rejected after the cheap stat call, not after
      // a 100 MiB readFile.
      const fileReader: InlineAssetReader = async (sibling) => {
        let meta;
        try {
          meta = await resolveProjectFilePath(
            PROJECTS_DIR,
            req.params.id,
            sibling,
            project?.metadata,
          );
        } catch {
          return null;
        }
        return {
          size: meta.size,
          read: async () => {
            try {
              const siblingFile = await readProjectFile(
                PROJECTS_DIR,
                req.params.id,
                sibling,
                project?.metadata,
              );
              return siblingFile.buffer.toString('utf8');
            } catch {
              return null;
            }
          },
        };
      };

      const exportSource = await resolveHtmlExportSource({
        projectId: req.params.id,
        projectsRoot: PROJECTS_DIR,
        relPath,
        html: ownerHtml,
        metadata: project?.metadata,
        readProjectFile,
        resolveProjectFilePath,
      });
      const rendered = await inlineRelativeAssets(
        exportSource.html,
        exportSource.relPath,
        fileReader,
      );
      // PR #1312 round-2 (lefarcen P2): top-level browser navigation to
      // this URL sends no Origin header, so the /api middleware lets it
      // through. Without a CSP, any JS in the exported document would
      // run at daemon origin with access to /api/, cookies, localStorage,
      // etc. `sandbox allow-scripts` treats the response like a sandboxed
      // iframe with an opaque origin — scripts execute (that's the point
      // of inlining JS for screenshot tooling), but cannot read cookies,
      // hit /api/, or escalate to daemon-origin privileges.
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      res.type('text/html').send(rendered);
    } catch (err: any) {
      // PR #1312 round-3 (lefarcen P2): the inliner's cap-enforcement
      // throws InlineAssetsLimitError when the owner HTML, candidate
      // count, or assembled output exceeds the module-level limits.
      // Map every such throw to a 413 PAYLOAD_TOO_LARGE envelope so
      // callers see a structured error rather than a generic 400.
      if (err instanceof InlineAssetsLimitError || err?.name === 'InlineAssetsLimitError') {
        return sendApiError(res, 413, 'PAYLOAD_TOO_LARGE', String(err));
      }
      sendApiError(res, 400, 'BAD_REQUEST', String(err));
    }
  });

}

async function resolveHtmlExportSource({
  projectId,
  projectsRoot,
  relPath,
  html,
  metadata,
  readProjectFile,
  resolveProjectFilePath,
}: {
  projectId: string;
  projectsRoot: string;
  relPath: string;
  html: string;
  metadata: unknown;
  readProjectFile: (projectsRoot: string, projectId: string, relPath: string, metadata?: unknown) => Promise<{ buffer: Buffer }>;
  resolveProjectFilePath: (projectsRoot: string, projectId: string, relPath: string, metadata?: unknown) => Promise<{ size: number; mime: string }>;
}): Promise<{ html: string; relPath: string }> {
  if (!isViteDevHtmlEntry(html)) return { html, relPath };

  const ownerDir = nodePath.posix.dirname(relPath);
  const distRelPath = ownerDir === '.' ? 'dist/index.html' : `${ownerDir}/dist/index.html`;
  try {
    const distMeta = await resolveProjectFilePath(projectsRoot, projectId, distRelPath, metadata);
    if (distMeta.size > MAX_INLINE_OWNER_BYTES || !distMeta.mime.startsWith('text/html')) {
      return { html, relPath };
    }
    const distFile = await readProjectFile(projectsRoot, projectId, distRelPath, metadata);
    return {
      html: rewriteViteDistRootAssetUrls(distFile.buffer.toString('utf8')),
      relPath: distRelPath,
    };
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { html, relPath };
    throw error;
  }
}

function isViteDevHtmlEntry(html: string): boolean {
  return /<script\b[^>]*\btype\s*=\s*["']module["'][^>]*\bsrc\s*=\s*["']\/src\/[^"']+["'][^>]*>\s*<\/script>/i.test(html);
}

function rewriteViteDistRootAssetUrls(html: string): string {
  return html.replace(
    /\b(href|src)\s*=\s*(["'])\/assets\//gi,
    (_match, attr: string, quote: string) => `${attr}=${quote}assets/`,
  );
}

function buildProjectExportManifestResponse({
  project,
  projectId,
  files,
}: {
  project: any;
  projectId: string;
  files: any[];
}) {
  const sortedFiles = [...files].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const filesByName = new Map(sortedFiles.map((file) => [file.name, file]));
  const reasons = new Map<string, Set<string>>();
  const supportingNames = new Set<string>();
  const artifactNames = new Set<string>();
  const artifacts = [];

  const note = (name: unknown, reason: string) => {
    if (typeof name !== 'string' || !filesByName.has(name)) return;
    if (!reasons.has(name)) reasons.set(name, new Set());
    reasons.get(name)?.add(reason);
  };

  for (const file of sortedFiles) {
    const manifest = file.artifactManifest && typeof file.artifactManifest === 'object'
      ? file.artifactManifest
      : null;
    if (!manifest) continue;
    if (isInferredArtifactManifest(manifest)) continue;
    artifactNames.add(file.name);
    note(file.name, 'artifact-manifest');

    const artifactSupporting = new Set<string>();
    const addManifestRef = (
      ref: unknown,
      reason: string,
      options: { allowProjectRootFallback?: boolean; preferProjectRoot?: boolean } = {},
    ) => {
      const ownerRelative = normalizeManifestProjectRef(ref, file.name);
      const projectRoot = normalizeManifestProjectRootRef(ref);
      const candidates = options.preferProjectRoot
        ? [projectRoot, ownerRelative]
        : [
            ownerRelative,
            ...(options.allowProjectRootFallback ? [projectRoot] : []),
          ];
      const normalized = candidates.find((candidate) => candidate && filesByName.has(candidate));
      if (!normalized) return;
      if (normalized === file.name) return;
      supportingNames.add(normalized);
      artifactSupporting.add(normalized);
      note(normalized, reason);
    };
    addManifestRef(manifest.entry, 'artifact-entry', { preferProjectRoot: true });
    if (typeof manifest.primary === 'string') {
      addManifestRef(manifest.primary, 'artifact-primary', { preferProjectRoot: true });
    }
    if (Array.isArray(manifest.supportingFiles)) {
      for (const ref of manifest.supportingFiles) {
        addManifestRef(ref, 'artifact-supporting-file', { allowProjectRootFallback: true });
      }
    }

    artifacts.push({
      file: file.name,
      title: typeof manifest.title === 'string' && manifest.title.trim()
        ? manifest.title
        : file.name,
      kind: typeof manifest.kind === 'string' ? manifest.kind : (file.artifactKind ?? null),
      renderer: typeof manifest.renderer === 'string' ? manifest.renderer : null,
      status: typeof manifest.status === 'string' ? manifest.status : null,
      exports: Array.isArray(manifest.exports)
        ? manifest.exports.filter((value: unknown): value is string => typeof value === 'string')
        : [],
      supportingFiles: Array.from(artifactSupporting).sort((a, b) => a.localeCompare(b)),
      updatedAt: typeof manifest.updatedAt === 'string' ? manifest.updatedAt : null,
    });
  }

  const entryFile = chooseExportManifestEntryFile(project, sortedFiles, filesByName);
  note(entryFile, 'project-entry-file');

  return {
    schema: PROJECT_EXPORT_MANIFEST_SCHEMA,
    projectId,
    projectName: typeof project?.name === 'string' ? project.name : null,
    generatedAt: new Date().toISOString(),
    entryFile,
    files: sortedFiles.map((file) => ({
      ...file,
      included: true,
      role: roleForExportManifestFile(file, {
        entryFile,
        artifactNames,
        supportingNames,
      }),
      reasons: Array.from(reasons.get(file.name) ?? ['visible-project-file']).sort((a, b) => a.localeCompare(b)),
    })),
    artifacts,
  };
}

function isInferredArtifactManifest(manifest: any): boolean {
  return manifest?.metadata &&
    typeof manifest.metadata === 'object' &&
    manifest.metadata.inferred === true;
}

function chooseExportManifestEntryFile(
  project: any,
  files: any[],
  filesByName: Map<string, any>,
): string | null {
  const metadataEntry = typeof project?.metadata?.entryFile === 'string'
    ? project.metadata.entryFile
    : null;
  if (metadataEntry && filesByName.has(metadataEntry)) return metadataEntry;
  for (const file of files) {
    const manifest = file.artifactManifest;
    if (!manifest || typeof manifest !== 'object') continue;
    if (isInferredArtifactManifest(manifest)) continue;
    if (manifest.primary === true) return file.name;
    if (typeof manifest.primary === 'string') {
      const rootPrimary = normalizeManifestProjectRootRef(manifest.primary);
      if (rootPrimary && filesByName.has(rootPrimary)) return rootPrimary;
      const ownerRelativePrimary = normalizeManifestProjectRef(manifest.primary, file.name);
      if (ownerRelativePrimary && filesByName.has(ownerRelativePrimary)) return ownerRelativePrimary;
    }
    const rootEntry = normalizeManifestProjectRootRef(manifest.entry);
    if (rootEntry && filesByName.has(rootEntry)) return rootEntry;
    const ownerRelativeEntry = normalizeManifestProjectRef(manifest.entry, file.name);
    if (ownerRelativeEntry && filesByName.has(ownerRelativeEntry)) return ownerRelativeEntry;
  }
  return files.find((file) => /(^|\/)index\.html?$/i.test(file.name))?.name
    ?? files.find((file) => file.kind === 'html')?.name
    ?? files[0]?.name
    ?? null;
}

function normalizeManifestProjectRootRef(ref: unknown): string | null {
  return normalizeManifestProjectRef(ref, '');
}

function normalizeManifestProjectRef(ref: unknown, ownerFile: string): string | null {
  if (typeof ref !== 'string' || !ref.trim()) return null;
  const value = ref.trim();
  if (value.includes('\0') || value.startsWith('/')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  const ownerDir = nodePath.posix.dirname(ownerFile);
  const joined = ownerDir === '.' ? value : `${ownerDir}/${value}`;
  const normalized = nodePath.posix.normalize(joined).replace(/^\.\//, '');
  if (!normalized || normalized === '.' || normalized.startsWith('../')) return null;
  if (normalized.split('/').some((segment) => segment === '..' || segment === '.')) return null;
  return normalized;
}

function roleForExportManifestFile(
  file: any,
  refs: {
    entryFile: string | null;
    artifactNames: Set<string>;
    supportingNames: Set<string>;
  },
) {
  if (file.name === refs.entryFile) return 'entry';
  if (refs.artifactNames.has(file.name)) return 'artifact';
  if (refs.supportingNames.has(file.name)) return 'supporting';
  if (file.kind === 'image' || file.kind === 'video' || file.kind === 'audio') return 'asset';
  if (file.kind === 'code' || file.kind === 'text') return 'source';
  return 'other';
}
