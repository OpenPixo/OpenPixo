import path from 'node:path';
import type { Express } from 'express';
import type { AssetOpRequest } from '@openpixo/contracts';
import { runAssetOp } from '../assets/ops/index.js';
import { assetPath, hashFile } from '../assets/ops/files.js';
import { isoWorkDir } from '../assets/ops/iso/store.js';
import { recordAssetProvenance } from '../assets/provenance-store.js';
import { projectCallerRoute } from '../http/project-caller.js';
import { noteRunFileWrites } from '../projects/run-file-writes.js';
import { resolveProjectDir } from '../projects.js';
import { isSandboxModeEnabled } from '../sandbox-mode.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterAssetOpRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {}

export function registerAssetOpRoutes(app: Express, ctx: RegisterAssetOpRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http;
  // Deterministic processing shares the existing media-write capability.
  const grantedAs = { operation: 'media:generate', endpoint: '/api/tools/media/generate' };
  app.post('/api/projects/:id/asset-ops', requireLocalDaemonRequest, projectCallerRoute(ctx, {
    ...grantedAs, write: true, tokenOnly: isSandboxModeEnabled(process.env),
    refusals: {
      token: 'Tool token belongs to another project',
      invalidToken: ({ code, message }) => ({
        status: code === 'TOOL_ENDPOINT_DENIED' || code === 'TOOL_OPERATION_DENIED' ? 403 : 401, code, message, details: grantedAs,
      }),
    },
  }, async (req, res, { project: { id, metadata }, grant }) => {
    try {
      const root = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, metadata);
      // shortcut: synchronous bounded batches; long-task taskId/wait integration is deferred.
      const report = await runAssetOp({ projectRoot: root, workDir: isoWorkDir(ctx.paths.RUNTIME_DATA_DIR, id) }, req.body as AssetOpRequest);
      if (!report.dryRun) {
        const recorded = new Set<string>();
        // Most of these names stand in no command of the agent (run-file-writes.ts).
        noteRunFileWrites(grant?.runId, [report.reportPath, ...report.results.flatMap(result => result.status === 'succeeded' ? [result.output, ...result.extraOutputs ?? []] : [])]
          .flatMap(file => file ? [path.resolve(root, file)] : []));
        for (const result of report.results) {
          if (result.status !== 'succeeded' || !result.output) continue;
          for (const output of [result.output, ...result.extraOutputs ?? []]) {
            if (recorded.has(output)) continue;
            recorded.add(output);
            recordAssetProvenance(ctx.db, { projectId: id, relPath: output, contentHash: await hashFile(await assetPath(root, output)), origin: 'processed',
              params: { op: report.op, ...report.params }, parentHashes: result.parentHashes ?? (result.sourceSha256 ? [result.sourceSha256] : []), ...(grant ? { runId: grant.runId } : {}) });
          }
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (error) { sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : String(error)); }
  }));
}
