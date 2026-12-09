import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AssetProvenance } from '@openpixo/contracts';
import { migrateProjectAssets } from './store.js';

export type RecordAssetProvenanceInput = Omit<AssetProvenance, 'id' | 'createdAt' | 'modifiedSinceProvenance'> & {
  id?: string;
  createdAt?: number;
};

/**
 * Shared by media generation, asset ops and recipe adoption. Call with the daemon
 * DB and the SHA-256 of the bytes actually written; paths use POSIX separators.
 * Synchronous and append-only; no project-file or data-root discovery occurs here.
 */
export function recordAssetProvenance(db: Database.Database, input: RecordAssetProvenanceInput): AssetProvenance {
  migrateProjectAssets(db);
  const record: AssetProvenance = { ...input, id: input.id ?? randomUUID(), createdAt: input.createdAt ?? Date.now() };
  db.prepare(`INSERT INTO asset_provenance
    (id, project_id, rel_path, content_hash, origin, run_id, media_task_id, recipe_run_id,
     provider, model, prompt_text, params_json, reference_hashes_json, parent_hashes_json, seed, cost_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    record.id, record.projectId, record.relPath, record.contentHash, record.origin,
    record.runId ?? null, record.mediaTaskId ?? null, record.recipeRunId ?? null,
    record.provider ?? null, record.model ?? null, record.promptText ?? null,
    json(record.params), json(record.referenceHashes), json(record.parentHashes), record.seed ?? null,
    json(record.cost), record.createdAt,
  );
  return record;
}

/**
 * Matches the original path OR the current hash, preserving lineage on rename.
 *
 * The match is written as two index seeks joined by rowid rather than as
 * `rel_path = ? OR content_hash = ?`: without table statistics SQLite answers
 * the OR by walking every provenance row of the project, and the asset list
 * runs this once per asset. 1,000 assets against 2,000 provenance rows took
 * about 165 ms that way and about 5 ms this way (measured 2026-11-28).
 */
export function listAssetProvenance(
  db: Database.Database,
  projectId: string,
  filter: { relPath?: string; contentHash?: string } = {},
): AssetProvenance[] {
  migrateProjectAssets(db);
  const currentHash = filter.contentHash ?? (filter.relPath
    ? (db.prepare('SELECT content_hash FROM project_assets WHERE project_id = ? AND rel_path = ?')
      .get(projectId, filter.relPath) as { content_hash: string | null } | undefined)?.content_hash
    : undefined);
  const matchOne = Boolean(filter.relPath || currentHash);
  const rows = db.prepare(`SELECT id, project_id AS projectId, rel_path AS relPath, content_hash AS contentHash,
    origin, run_id AS runId, media_task_id AS mediaTaskId, recipe_run_id AS recipeRunId, provider, model,
    prompt_text AS promptText, params_json AS params, reference_hashes_json AS referenceHashes,
    parent_hashes_json AS parentHashes, seed, cost_json AS cost, created_at AS createdAt
    FROM asset_provenance WHERE ${matchOne
      ? `rowid IN (SELECT rowid FROM asset_provenance WHERE project_id = ? AND rel_path = ?
          UNION ALL SELECT rowid FROM asset_provenance WHERE project_id = ? AND content_hash = ?)`
      : 'project_id = ?'}
    ORDER BY created_at DESC, rowid DESC`).all(...(matchOne
      ? [projectId, filter.relPath ?? null, projectId, currentHash ?? null]
      : [projectId])) as Record<string, unknown>[];
  return rows.map(row => {
    const record = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as unknown as AssetProvenance;
    for (const key of ['params', 'referenceHashes', 'parentHashes', 'cost'] as const) {
      if (typeof row[key] === 'string') Object.assign(record, { [key]: JSON.parse(row[key]) });
    }
    if (currentHash) record.modifiedSinceProvenance = record.contentHash !== currentHash;
    return record;
  });
}

export interface LatestAssetProvenance {
  origin: AssetProvenance['origin'];
  /** The hash the newest record was written with; a different current hash means the file changed since. */
  contentHash: string;
}

/**
 * The newest record per asset, matched as `listAssetProvenance` matches (path OR current hash), for a
 * whole page in one query. A list shows only the newest origin and whether the file changed since,
 * so it neither loads each asset's history nor parses its params; the provenance route has those.
 */
export function latestAssetProvenance(
  db: Database.Database,
  projectId: string,
  assets: readonly { relPath: string; contentHash?: string | null }[],
): Map<string, LatestAssetProvenance> {
  migrateProjectAssets(db);
  const latest = new Map<string, LatestAssetProvenance>();
  if (!assets.length) return latest;
  const rows = db.prepare(`WITH page(rel_path, content_hash) AS (
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(@page)),
    newest AS (SELECT page.rel_path AS rel_path, (SELECT p.rowid FROM asset_provenance p WHERE p.rowid IN (
        SELECT rowid FROM asset_provenance WHERE project_id = @project AND rel_path = page.rel_path
        UNION ALL SELECT rowid FROM asset_provenance WHERE project_id = @project AND content_hash = page.content_hash)
      ORDER BY p.created_at DESC, p.rowid DESC LIMIT 1) AS provenance_rowid FROM page)
    SELECT newest.rel_path AS relPath, a.origin AS origin, a.content_hash AS contentHash
    FROM newest JOIN asset_provenance a ON a.rowid = newest.provenance_rowid`)
    .all({ project: projectId, page: JSON.stringify(assets.map(asset => [asset.relPath, asset.contentHash ?? null])) }) as
    { relPath: string; origin: AssetProvenance['origin']; contentHash: string }[];
  for (const row of rows) latest.set(row.relPath, { origin: row.origin, contentHash: row.contentHash });
  return latest;
}

function json(value: unknown): string | null { return value === undefined ? null : JSON.stringify(value); }
