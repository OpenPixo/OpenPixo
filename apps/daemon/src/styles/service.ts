import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { projectHasUserArtDirection, type ArtStyle, type InstalledPluginRecord, type PluginExample, type PluginManifest, type ProjectArtStyleResponse } from '@openpixo/contracts';
import { getProject, updateProject } from '../db.js';
import { listInstalledPlugins, rowToInstalledPlugin } from '../plugins/registry.js';
import { automaticStyleReference, projectStyleReference, type StyleReferenceSelection } from './reference.js';
import { ArtStyleError } from './errors.js';

export { ArtStyleError };

/** The first requested language wins; English and absent translations use the original text. */
export function catalogLocale(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const language = value.split(',')[0]?.split(';')[0]?.trim();
  return language?.toLowerCase().startsWith('zh') ? 'zh-CN' : language;
}

export function localizedText(text: string, translations: Record<string, string> | undefined, locale?: string): string {
  return locale ? translations?.[locale] ?? text : text;
}

export function localizeExamples(examples: PluginExample[] | undefined, locale?: string): PluginExample[] | undefined {
  return examples?.map(example => ({
    ...example,
    title: localizedText(example.title, example.title_i18n, locale),
    prompt: localizedText(example.prompt, example.prompt_i18n, locale),
  }));
}

export function artStyleFromManifest(manifest: PluginManifest, locale?: string): ArtStyle | null {
  const definition = manifest.pixo?.kind === 'style' ? manifest.pixo.style : undefined;
  if (!definition) return null;
  return {
    ...definition,
    title: localizedText(manifest.title ?? manifest.name, manifest.title_i18n, locale),
    ...(manifest.title_i18n ? { title_i18n: manifest.title_i18n } : {}),
    description: localizedText(manifest.description ?? '', manifest.description_i18n, locale),
    ...(manifest.description_i18n ? { description_i18n: manifest.description_i18n } : {}),
    license: manifest.license ?? 'Apache-2.0',
    examples: localizeExamples(manifest.examples, locale) ?? [],
    previews: definition.previews.map((_, index) => `/api/styles/${encodeURIComponent(definition.id)}/previews/${index}`),
  };
}

/** Saved projects and preview URLs keep working when a style is folded into another family. */
const RETIRED_STYLE_ALIASES = new Map([['monochrome-1-bit', 'pixel-8-bit']]);

function installedStyle(db: Database.Database, id: string): InstalledPluginRecord | undefined {
  const canonicalId = RETIRED_STYLE_ALIASES.get(id) ?? id;
  // Style IDs are independent of plugin IDs. Keep the registry's first match
  // without materializing every installed plugin for each thumbnail.
  const row = db.prepare(`
    SELECT * FROM installed_plugins
    WHERE json_extract(manifest_json, '$.pixo.kind') = 'style'
      AND json_extract(manifest_json, '$.pixo.style.id') = ?
    ORDER BY title ASC LIMIT 1
  `).get(canonicalId) as Record<string, unknown> | undefined;
  return row ? rowToInstalledPlugin(row) : undefined;
}

export function listArtStyles(db: Database.Database, locale?: string): ArtStyle[] {
  return listInstalledPlugins(db).flatMap(plugin => {
    const style = artStyleFromManifest(plugin.manifest, locale);
    return style ? [style] : [];
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export function getArtStyle(db: Database.Database, id: string, locale?: string): ArtStyle | null {
  const plugin = installedStyle(db, id);
  return plugin ? artStyleFromManifest(plugin.manifest, locale) : null;
}

export function getProjectArtStyle(db: Database.Database, _projectRoot: string, projectId: string, locale?: string): ProjectArtStyleResponse {
  const project = getProject(db, projectId);
  if (!project) throw new ArtStyleError('project not found', 404, 'PROJECT_NOT_FOUND');
  const styleId = typeof project.metadata?.artStyleId === 'string' ? project.metadata.artStyleId : null;
  return { styleId, style: styleId ? getArtStyle(db, styleId, locale) : null, referenceImage: projectStyleReference(project.metadata),
    ...(automaticStyleReference(project.metadata) ? { autoReference: true } : {}) };
}

/** Commit a validated selection synchronously after the final approval check. */
export function setProjectStyleReference(db: Database.Database, projectId: string, reference: StyleReferenceSelection | null,
  locale?: string): ProjectArtStyleResponse {
  const project = getProject(db, projectId);
  if (!project) throw new ArtStyleError('project not found', 404, 'PROJECT_NOT_FOUND');
  const metadata = { ...project.metadata, styleReference: reference?.path ?? null };
  if (reference?.digest) {
    metadata.styleReferenceAuto = true;
    metadata.styleReferenceDigest = reference.digest;
  } else {
    delete metadata.styleReferenceAuto;
    delete metadata.styleReferenceDigest;
  }
  updateProject(db, projectId, { metadata });
  return getProjectArtStyle(db, '', projectId, locale);
}

export function setProjectArtStyle(db: Database.Database, projectRoot: string, projectId: string, styleId: string | null, locale?: string): ProjectArtStyleResponse {
  const project = getProject(db, projectId);
  if (!project) throw new ArtStyleError('project not found', 404, 'PROJECT_NOT_FOUND');
  if (styleId !== null && !getArtStyle(db, styleId)) throw new ArtStyleError('Art style is not installed', 404, 'STYLE_NOT_FOUND');
  updateProject(db, projectId, { metadata: { ...project.metadata, artStyleId: styleId } });
  return getProjectArtStyle(db, projectRoot, projectId, locale);
}

/**
 * The style an image request is merged with. Omission inherits the project
 * default, until the user has set the look themselves (`projectHasUserArtDirection`):
 * from then on the project's style is a starting point the prompt mentions, and
 * nothing is added to the request. An explicit id always applies; explicit null
 * disables it for this request.
 */
export async function resolveArtStyleForGeneration(db: Database.Database, projectRoot: string, projectId?: string, styleId?: string | null): Promise<ArtStyle | null> {
  if (styleId === null) return null;
  if (styleId !== undefined) {
    if (typeof styleId !== 'string' || !styleId.trim()) throw new ArtStyleError('styleId must be a style id or null');
    const style = getArtStyle(db, styleId);
    if (!style) throw new ArtStyleError('Art style is not installed', 400, 'STYLE_NOT_FOUND');
    return style;
  }
  if (!projectId) return null;
  if (projectHasUserArtDirection(getProject(db, projectId)?.metadata)) return null;
  return getProjectArtStyle(db, projectRoot, projectId).style;
}

/**
 * Whether a project's images are pixel art, for resampling with nearest-neighbour:
 * a pixel grid in Game setup or in the project's style. Unlike the prompt merge
 * this does not stop when the user sets the look, because scaling a pixel-art
 * sample smoothly blurs it whatever words made it.
 */
export function projectUsesPixelGrid(db: Database.Database, projectId: string | undefined): boolean {
  if (!projectId) return false;
  const project = getProject(db, projectId);
  const setupPixel = (project?.metadata as { gameSetup?: { art?: { pixelSize?: unknown } } } | undefined)?.gameSetup?.art?.pixelSize;
  if (typeof setupPixel === 'number') return true;
  const styleId = typeof project?.metadata?.artStyleId === 'string' ? project.metadata.artStyleId : null;
  return styleId ? getArtStyle(db, styleId)?.constraints?.pixelSize !== undefined : false;
}

/** Only manifest-listed raster images inside the real plugin folder can be served. */
export async function resolveArtStylePreview(db: Database.Database, id: string, index: number): Promise<string | null> {
  const plugin = installedStyle(db, id);
  const relative = plugin?.manifest.pixo?.style?.previews[index];
  if (!plugin || !relative || !Number.isSafeInteger(index) || index < 0
    || path.isAbsolute(relative) || /^[a-z]:/i.test(relative)
    || !/\.(?:png|jpe?g|webp|gif|avif)$/i.test(relative)) return null;
  try {
    const root = await realpath(plugin.fsPath);
    const target = await realpath(path.resolve(root, relative));
    const within = path.relative(root, target);
    if (!within || path.isAbsolute(within) || within === '..' || within.startsWith(`..${path.sep}`)) return null;
    return (await stat(target)).isFile() ? target : null;
  } catch { return null; }
}
