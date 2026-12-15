/** The hosted text-to-image service: it takes no reference images. */
export const OPENPIXO_IMAGE_MODEL = 'openpixo-image';
/** The hosted image service that takes 1 to 4 reference images. */
export const OPENPIXO_IMAGE_EDIT_MODEL = 'openpixo-image-edit';

/** How many reference images a media request body carries (`image`, `images`, or both for the first). */
export function referenceImageCount(body: { image?: unknown; images?: unknown } | null | undefined): number {
  if (Array.isArray(body?.images) && body.images.length > 0) return body.images.length;
  return typeof body?.image === 'string' && body.image.trim() ? 1 : 0;
}

/**
 * An advisory reference still needs the agent to choose a picture or skip it.
 * An automatic reference is attached separately before pricing.
 */
export function styleReferenceRefusal(reference: string | null, referenceCount: number, noReference: unknown): string | null {
  if (!reference || referenceCount > 0 || noReference === true) return null;
  return `This game has a style reference, ${reference}. Send the request again with --image ${reference} so the new art matches the game, or with --no-reference when this art is meant to look different (a background, UI, a new style). Nothing was spent.`;
}

export interface HostedImageModelChoice {
  model: string;
  /** Said to the agent in the file's warnings when the model was changed. */
  note?: string;
}

/**
 * An agent's hosted image request goes to the hosted image service that can take
 * what it sent: with reference images, `openpixo-image-edit`; without, `openpixo-image`.
 *
 * The agent's image model list shows only `openpixo-image`, so a weaker model asked to
 * match a style reference passed it there, where it cannot be used, or left it out
 * (2026-11-11 skill test on DeepSeek V4.1 Flash). Choosing the service from the
 * references keeps the style reference in the request. For a user's automatic
 * reference the same choice is made at quote time and when sending the request.
 */
export function hostedImageModelForReferences(model: string, referenceCount: number): HostedImageModelChoice {
  if (model === OPENPIXO_IMAGE_MODEL && referenceCount > 0) {
    return { model: OPENPIXO_IMAGE_EDIT_MODEL, note: `made with ${OPENPIXO_IMAGE_EDIT_MODEL}, the hosted model that takes reference images` };
  }
  if (model === OPENPIXO_IMAGE_EDIT_MODEL && referenceCount === 0) {
    return { model: OPENPIXO_IMAGE_MODEL, note: `made with ${OPENPIXO_IMAGE_MODEL}: no reference image was passed (--image)` };
  }
  return { model };
}
