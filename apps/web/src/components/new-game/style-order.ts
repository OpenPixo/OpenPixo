// Which installed looks the new-game popups offer, and in what order.
import type { ArtStyle, GamePerspective } from '@openpixo/contracts';
import type { GenrePreset } from './wizard-state';

/**
 * The looks in the order they are offered. 2D and 3D are mixed, and the first
 * nine are what a popup shows before "show all", so they differ clearly from one another.
 */
export const LOOK_ORDER = [
  'pixel-16-bit', 'cel-anime', 'low-poly-3d', 'painted-fantasy', 'cozy-pastel', 'toon-3d', 'watercolor-storybook',
  'isometric-pixel', 'flat-vector', 'voxel-3d', 'chibi-cute', 'dark-gothic', 'sprite-diorama', 'painted-cutout',
  'pixel-8-bit', 'retro-low-poly', 'crt-card-table',
] as const;

/**
 * Installed styles the popups do not offer. They are not deleted: older
 * projects and the Store still use them.
 */
export const HIDDEN_LOOKS = ['horde-topdown', 'vaporwave-crt', 'ink-woodcut'] as const;

/**
 * Styles made for one genre, offered first when the user picked it, even when
 * they are hidden otherwise. A survivors-like setup never saw `horde-topdown`,
 * the style built for crowded screens (2026-11-16).
 */
export const GENRE_LOOKS: Partial<Record<GenrePreset, readonly string[]>> = {
  survivors: ['horde-topdown'],
};

export interface LookContext {
  /** What the chosen view needs; a view that is both, or none yet, favours neither. */
  dimension?: '2d' | '3d' | 'both' | null;
  genre?: GenrePreset | 'custom' | '';
  perspective?: GamePerspective | '';
  /** Looks already picked. They are always offered, whatever else is answered. */
  picked?: readonly string[];
}

/**
 * Every look on offer, best fit first. The other answers only change the order:
 * a look that does not match the view stays pickable, because the look is a
 * starting point and the view can still change. Styles from other plugins follow
 * the known ones in the order the daemon listed them.
 */
export function orderLooks(styles: readonly ArtStyle[], { dimension = null, genre = '', perspective = '', picked = [] }: LookContext = {}): ArtStyle[] {
  const fits = (style: ArtStyle) => (dimension !== '2d' && dimension !== '3d') || style.dimension.includes(dimension);
  const special = perspective === 'isometric-2d' ? ['isometric-pixel']
    : (genre && genre !== 'custom' ? GENRE_LOOKS[genre] ?? [] : []).filter(id => id !== 'horde-topdown' || !perspective || perspective === 'top-down-2d');
  const rank = (style: ArtStyle) => {
    const place = (LOOK_ORDER as readonly string[]).indexOf(style.id);
    return (place < 0 ? LOOK_ORDER.length : place) + (fits(style) ? 0 : 1000) - (special.includes(style.id) && fits(style) ? 2000 : 0);
  };
  // Array.prototype.sort is stable, so styles outside the known list keep the daemon's order.
  return styles
    .filter(style => !(HIDDEN_LOOKS as readonly string[]).includes(style.id) || picked.includes(style.id) || (special.includes(style.id) && fits(style)))
    .sort((a, b) => rank(a) - rank(b));
}

/** The first `count` looks, with every picked one among them so a pick never drops out of sight. */
export function shownLooks(looks: readonly ArtStyle[], picked: readonly string[], count: number): ArtStyle[] {
  if (looks.length <= count) return [...looks];
  const beyond = looks.slice(count).filter(look => picked.includes(look.id));
  const first = looks.slice(0, count);
  const kept = first.filter(look => picked.includes(look.id)).length;
  let open = count - beyond.length - kept;
  return [...first.filter(look => picked.includes(look.id) || open-- > 0), ...beyond];
}
