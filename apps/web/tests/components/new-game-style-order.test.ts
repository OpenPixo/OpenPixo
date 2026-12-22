import { describe, expect, it } from 'vitest';
import type { ArtStyle } from '@openpixo/contracts';

import { HIDDEN_LOOKS, LOOK_ORDER, orderLooks, shownLooks } from '../../src/components/new-game/style-order';

const style = (id: string, dimension: Array<'2d' | '3d'>): ArtStyle => ({ id, title: id, description: '', dimension, medium: [] }) as unknown as ArtStyle;

// Every official style, in the daemon's (alphabetical) order, plus one from a community plugin.
const installed: ArtStyle[] = [
  style('cel-anime', ['2d']), style('chibi-cute', ['2d']), style('community-ink', ['2d']), style('cozy-pastel', ['2d']),
  style('crt-card-table', ['2d']), style('dark-gothic', ['2d']), style('flat-vector', ['2d']), style('horde-topdown', ['2d']),
  style('ink-woodcut', ['2d']), style('isometric-pixel', ['2d']), style('low-poly-3d', ['3d']), style('painted-cutout', ['2d']),
  style('painted-fantasy', ['2d']), style('pixel-16-bit', ['2d']), style('pixel-8-bit', ['2d']), style('retro-low-poly', ['3d']),
  style('sprite-diorama', ['2d', '3d']), style('toon-3d', ['3d']), style('vaporwave-crt', ['2d']), style('voxel-3d', ['3d']), style('watercolor-storybook', ['2d']),
];
const ids = (list: readonly ArtStyle[]) => list.map(item => item.id);

describe('orderLooks', () => {
  it('mixes 2D and 3D in the curated order, then styles from other plugins, without the hidden ones', () => {
    expect(ids(orderLooks(installed))).toEqual([...LOOK_ORDER, 'community-ink']);
    expect(ids(orderLooks(installed, { dimension: 'both' }))).toEqual([...LOOK_ORDER, 'community-ink']);
  });

  it('puts looks that fit the view first and never removes the others', () => {
    for (const dimension of ['2d', '3d'] as const) {
      const offered = orderLooks(installed, { dimension });
      expect(new Set(ids(offered))).toEqual(new Set([...LOOK_ORDER, 'community-ink']));
      const fits = offered.map(item => item.dimension.includes(dimension));
      expect(fits.indexOf(false)).toBe(fits.filter(Boolean).length);
    }
    expect(ids(orderLooks(installed, { dimension: '3d' })).slice(0, 5)).toEqual(['low-poly-3d', 'toon-3d', 'voxel-3d', 'sprite-diorama', 'retro-low-poly']);
  });

  it('shows a hidden style only when it is picked', () => {
    expect(ids(orderLooks(installed, { picked: ['pixel-16-bit'] })).filter(id => (HIDDEN_LOOKS as readonly string[]).includes(id))).toEqual([]);
    const offered = ids(orderLooks(installed, { dimension: '2d', picked: ['vaporwave-crt'] }));
    expect(offered).toContain('vaporwave-crt');
    expect(offered).not.toContain('horde-topdown');
  });

  it('leads with the look made for the chosen genre or camera', () => {
    const first = (context: Parameters<typeof orderLooks>[1]) => ids(orderLooks(installed, context))[0];
    expect(first({ dimension: '2d', genre: 'survivors' })).toBe('horde-topdown');
    expect(first({ dimension: '2d', genre: 'survivors', perspective: 'top-down-2d' })).toBe('horde-topdown');
    expect(first({ dimension: '2d', genre: 'survivors', perspective: 'isometric-2d' })).toBe('isometric-pixel');
    for (const context of [{ dimension: '2d', genre: 'survivors', perspective: 'side-2d' }, { dimension: '3d', genre: 'survivors' }, { dimension: '2d', genre: 'platformer' }] as const) {
      expect(ids(orderLooks(installed, context))).not.toContain('horde-topdown');
    }
  });
});

describe('shownLooks', () => {
  const offered = orderLooks(installed);

  it('shows the first few, with every picked one among them', () => {
    expect(ids(shownLooks(offered, [], 9))).toEqual(LOOK_ORDER.slice(0, 9));
    const shown = ids(shownLooks(offered, ['pixel-8-bit', 'cel-anime'], 9));
    expect(shown).toHaveLength(9);
    expect(shown).toContain('pixel-8-bit');
    expect(shown.indexOf('cel-anime')).toBe(1);
  });

  it('never drops a pick for lack of room, and shows a short list whole', () => {
    expect(ids(shownLooks(offered, ['pixel-8-bit', 'retro-low-poly', 'crt-card-table'], 2))).toEqual(['pixel-8-bit', 'retro-low-poly', 'crt-card-table']);
    expect(shownLooks(offered.slice(0, 3), [], 9)).toHaveLength(3);
  });
});
