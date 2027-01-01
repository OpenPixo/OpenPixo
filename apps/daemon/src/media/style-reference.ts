import path from 'node:path';
import type { MediaModel } from './models.js';

/** Count only references actually forwarded by the image renderer. Some editing
 * adapters can use a subject but have no way to carry a separate style image. */
export function referenceLimit(model: MediaModel): number {
  if (!model.caps.includes('i2i')) return 0;
  switch (model.provider) {
    case 'openpixo': return model.id === 'openpixo-image-edit' ? 4 : 0;
    case 'openai': return model.id === 'gpt-image-2.5-flare' ? 5 : 0;
    case 'custom-image':
    case 'codex-cli':
    case 'stub': return 5;
    case 'senseaudio': return 1;
    default: return 0;
  }
}

export function referenceIndex(references: readonly string[], file: string): number {
  const key = (value: string) => {
    const relative = path.posix.normalize(value.trim().replaceAll('\\', '/'));
    return process.platform === 'win32' ? relative.toLowerCase() : relative;
  };
  const wanted = key(file);
  return references.findIndex(reference => key(reference) === wanted);
}

/** Refer to image positions, never local paths. Keep any explicitly requested subjects first. */
export function withStyleReference(prompt: string, index: number, count: number): string {
  const subject = count > 1 ? ' Preserve the identity and proportions of subjects in the other images.' : '';
  return `${prompt}\n\nGame style reference: image ${index + 1} of ${count}. Match its medium, palette, line weight, lighting and level of detail. Follow the requested subject, layout, viewpoint and background. Do not copy unrelated objects, scenery or text from the style image.${subject}`;
}
