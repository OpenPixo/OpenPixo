import type { GameFirstScreenChange } from '@openpixo/contracts';
import type { useT } from '../../i18n';

/** What changed since the first screen's comparison, as a phrase for the next-stage line and the verify summary. */
export function firstScreenChangedText(t: ReturnType<typeof useT>, changed: readonly GameFirstScreenChange[] | undefined): string {
  if (!changed?.length) return t('gameVerify.firstScreenChanged.unknown');
  const names = { inventory: 'gameVerify.firstScreenChanged.inventory', target: 'gameVerify.firstScreenChanged.target',
    images: 'gameVerify.firstScreenChanged.images' } as const;
  return changed.map(part => t(names[part])).join(t('gameVerify.listSeparator'));
}
