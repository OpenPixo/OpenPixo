import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { resolveSafeReal } from '../projects.js';
import path from 'node:path';
import sharp from 'sharp';
import { GENERATE_REFERENCE_MAX_BYTES, pictureType } from '../recipes/generate-area.js';
import { ArtStyleError } from './errors.js';

/** The project's style reference path (`metadata.styleReference`), or null; the file is not checked here. */
export function projectStyleReference(metadata: { styleReference?: unknown } | null | undefined): string | null {
  return typeof metadata?.styleReference === 'string' && metadata.styleReference ? metadata.styleReference : null;
}

export interface StyleReferenceSelection {
  path: string;
  /** Null for manual samples or legacy automatic choices that need confirmation. */
  digest: string | null;
}

/** Existing samples are advisory. Only a user's explicit opt-in attaches a picture. */
export function automaticStyleReference(metadata: unknown): StyleReferenceSelection | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const record = metadata as { styleReference?: unknown; styleReferenceAuto?: unknown; styleReferenceDigest?: unknown };
  const selected = record.styleReferenceAuto === true ? projectStyleReference(record) : null;
  // Keep unpinned choices visible so a run requires reselection or an explicit skip.
  return selected ? { path: selected, digest: typeof record.styleReferenceDigest === 'string' ? record.styleReferenceDigest : null } : null;
}

function relativeImagePath(reference: string): string {
  const relative = reference.trim().replace(/\\/gu, '/').replace(/^\.\//u, '');
  if (!relative || path.isAbsolute(relative) || /[:\0]/u.test(relative) || relative.split('/').includes('..')) {
    throw new ArtStyleError('The style reference must be a project-relative path');
  }
  if (!/\.(?:png|jpe?g|webp)$/iu.test(relative)) throw new ArtStyleError('The style reference must be a PNG, JPEG or WebP image');
  return relative;
}

const missingReference = () => new ArtStyleError('The style reference must be an existing image in the project', 404, 'NOT_FOUND');

async function resolveReference(projectRoot: string, relative: string) {
  const root = path.resolve(projectRoot);
  const file = await resolveSafeReal(root, relative, { baseDir: root }).catch(() => null);
  if (!file) throw missingReference();
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw missingReference();
  return { file, size: info.size };
}

/** Re-read and validate on every use. A project file may have changed since the user chose it. */
export async function readAutomaticStyleReference(projectRoot: string, reference: string): Promise<{ bytes: Buffer; ext: string }> {
  const relative = relativeImagePath(reference);
  const { file, size } = await resolveReference(projectRoot, relative);
  const tooLarge = () => new ArtStyleError('The style reference must be 16 MiB or smaller', 413, 'PAYLOAD_TOO_LARGE');
  if (size > GENERATE_REFERENCE_MAX_BYTES) throw tooLarge();
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) throw missingReference();
  if (bytes.length > GENERATE_REFERENCE_MAX_BYTES) throw tooLarge();
  const ext = path.extname(relative).toLowerCase();
  const type = pictureType(bytes);
  const invalid = () => new ArtStyleError('Choose a readable PNG, JPEG or WebP style reference with the correct file extension');
  if (!type || type.ext !== (ext === '.jpeg' ? 'jpg' : ext.slice(1))) throw invalid();
  try {
    await sharp(bytes, { limitInputPixels: 64 * 1024 * 1024 }).resize(1, 1).raw().toBuffer();
  } catch { throw invalid(); }
  return { bytes, ext };
}

/** Existing advisory samples only require a project image path. Automatic use also checks the bytes. */
export async function validateStyleReference(projectRoot: string, reference: string | null, automatic: boolean): Promise<StyleReferenceSelection | null> {
  if (reference === null) return null;
  const relative = relativeImagePath(reference);
  if (!automatic) {
    await resolveReference(projectRoot, relative);
    return { path: relative, digest: null };
  }
  const { bytes } = await readAutomaticStyleReference(projectRoot, relative);
  return { path: relative, digest: createHash('sha256').update(bytes).digest('hex') };
}
