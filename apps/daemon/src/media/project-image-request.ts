import { createHash } from 'node:crypto';
import path from 'node:path';
import { readAutomaticStyleReference, type StyleReferenceSelection } from '../styles/reference.js';
import { hostedImageModelForReferences } from './hosted-image-service.js';
import { imageRefFromBytes, resolveProjectImageRefs, type ImageRef } from './index.js';
import { findMediaModel } from './models.js';
import { referenceIndex, referenceLimit, withStyleReference } from './style-reference.js';

/**
 * Compose direct image requests after expanding any sheet layout. Both pricing
 * and rendering need the same ordered images, service and final prompt.
 */
export async function prepareProjectImageReference(
  projectRoot: string,
  reference: StyleReferenceSelection,
  model: string,
  request: { prompt?: unknown; image?: unknown; images?: unknown },
  workDir?: string,
) {
  if (typeof request.prompt !== 'string' || !request.prompt.trim()) return { ok: false, message: 'A prompt is required.' } as const;
  const choice = hostedImageModelForReferences(model, 1);
  const target = findMediaModel(choice.model);
  const limit = target ? referenceLimit(target) : 0;
  if (!limit) return { ok: false, message: 'This model cannot use the game’s style image. Choose an image model with reference support or pass --no-reference for this request.' } as const;
  const prepared = await resolveStyleImages(projectRoot, reference,
    [request.image, ...(Array.isArray(request.images) ? request.images : [])], limit, workDir);
  if (!prepared.ok) return prepared;
  const { references, index } = prepared;
  const ordered = references.map(ref => ref.path);
  return {
    ok: true,
    choice,
    references,
    fields: { image: ordered[0]!, images: ordered, prompt: withStyleReference(request.prompt, index, ordered.length) },
  } as const;
}

/** Resolve one ordered snapshot for both direct requests and recipe work.
 * Keep the explicit subject positions, even when the style is already among them. */
export async function resolveStyleImages(
  projectRoot: string, selection: StyleReferenceSelection, subjects: readonly unknown[], limit: number, workDir?: string, staged?: ImageRef,
) {
  const overLimit = { ok: false, message: `This model takes at most ${limit} reference images including the game’s style image. Remove an input or pass --no-reference for this request.` } as const;
  const images: string[] = [];
  // The CLI sends the first input as both image and images[0]. An API caller
  // can also send a primary image followed by distinct additional subjects.
  for (const file of subjects) {
    if (typeof file === 'string' && file.trim() && referenceIndex(images, file) < 0) images.push(file.trim());
    if (images.length > limit) return overLimit;
  }
  const reference = selection.path;
  const supplied = referenceIndex(images, reference);
  if (supplied >= 0) images.splice(supplied, 1);
  let style: ImageRef;
  try {
    const { bytes } = await readAutomaticStyleReference(projectRoot, reference);
    // A different valid image at the same path is a new choice. Check the
    // bytes used below, without a second read between approval and dispatch.
    if (!selection.digest || createHash('sha256').update(bytes).digest('hex') !== selection.digest) {
      return { ok: false, message: 'The game’s style image changed or needs confirmation. Save it again or pass --no-reference for this request.' } as const;
    }
    style = imageRefFromBytes(reference, path.resolve(projectRoot, reference), bytes);
  } catch {
    return { ok: false, message: 'The game’s style image is missing or unreadable. Choose another image or pass --no-reference for this request.' } as const;
  }
  let references: ImageRef[];
  try {
    references = await resolveProjectImageRefs(undefined, images, projectRoot, workDir, staged);
  } catch (error) {
    return { ok: false, message: error instanceof Error && /--image/u.test(error.message) ? error.message : 'Could not read the supplied --image.' } as const;
  }
  // A copied reference may already be among the subjects under a different
  // filename. Keep that slot and charge for the same image only once.
  let index = references.findIndex(ref => ref.dataUrl === style.dataUrl);
  if (index < 0) {
    if (references.length >= limit) return overLimit;
    index = supplied < 0 ? references.length : Math.min(supplied, references.length);
    references.splice(index, 0, style);
  }
  return { ok: true, index, references } as const;
}
