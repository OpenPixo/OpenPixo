import type { GameTemplateSummary } from '@openpixo/contracts';
import { useCachedRead } from '../../state/read-cache';
import { useEntryCatalogs } from '../EntryCatalogs';
import { SAMPLE_TEMPLATE_ID } from '../new-game/quick-sample';

const COVERS: Record<string, string> = {
  [SAMPLE_TEMPLATE_ID]: 'pixel-16-bit', 'phaser3-vite': 'pixel-8-bit',
  'godot4-2d': 'isometric-pixel', 'godot4-3d': 'low-poly-3d', 'threejs-vite': 'toon-3d',
};

/** The template's own in-game screenshot when it ships one, else a matching art-style preview. */
export function templateCover(template: GameTemplateSummary): string {
  if (template.coverUrl) return template.coverUrl;
  return `/api/styles/${COVERS[template.id] ?? (template.engine === 'godot' ? 'isometric-pixel' : 'pixel-16-bit')}/previews/0`;
}

export function useHomeTemplates() {
  const { templates } = useEntryCatalogs();
  const { value } = useCachedRead(templates);
  return { templates: Array.isArray(value?.templates) ? value.templates : [] };
}
