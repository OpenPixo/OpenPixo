import { describe, expect, it } from 'vitest';
import type { GameMap, GameMapArea } from '@openpixo/contracts';
import { checkMap } from '../../../src/game/map/check.js';
import { layTrips } from '../../../src/game/map/trips.js';
import { piece } from './places.js';

const area: GameMapArea = { map: 1, name: 'Old road', pieces: ['bend', 'rise', 'cross', 'camp'], start: 'gate', end: 'graves', length: [3, 5], trips: 10 };
const pieces = (change: Record<string, GameMap> = {}) => new Map(Object.entries({
  gate: piece('gate', ['+x'], { exits: [...piece('gate', ['+x']).exits!, { id: 'town', to: 'town', at: [3.5, 4.5] }], start: [4.5, 4.5] }),
  bend: piece('bend', ['-x', '+z']), rise: piece('rise', ['-z', '+x']), cross: piece('cross', ['-x', '+x', '-z', '+z'], { spawns: [{ id: 'wolves', at: [4.5, 4.5] }] }),
  camp: piece('camp', ['-x', '+x'], { exits: [...piece('camp', ['-x', '+x']).exits!, { id: 'cave', to: 'cave', at: [4.5, 4.5] }] }), graves: piece('graves', ['-x']), ...change,
}));

describe('a wild area', () => {
  it('lays trips that all differ, lead from start to end and hold as maps', () => {
    const trips = layTrips(area, pieces());
    expect(trips).toHaveLength(10);
    expect(new Set(trips.map(trip => JSON.stringify(trip.joined))).size).toBe(10);
    for (const trip of trips) {
      const { report } = checkMap(trip);
      expect(report.faults).toEqual([]);
      expect(report.findings.filter(found => found.level === 'problem')).toEqual([]);
      expect(trip.joined![0]!.map).toBe('gate');
      expect(trip.joined!.at(-1)!.map).toBe('graves');
      expect(trip.joined!.length).toBeGreaterThanOrEqual(5);
      expect(trip.joined!.length).toBeLessThanOrEqual(7);
      expect(trip.exits![0]).toMatchObject({ id: 'town', to: 'town' });
      // A road that goes on has no log across it. One that ends has.
      const open = trip.joined!.length * 2 - 2, all = trip.joined!.reduce((sum, { map }) => sum + pieces().get(map)!.objects.length, 0);
      expect(trip.objects).toHaveLength(all - open);
    }
    // The same area gives the same trips on every computer.
    expect(layTrips(area, pieces())).toEqual(trips);
  });

  it('says so when a trip stops on the way', () => {
    // The log that shuts the south exit of the camp lies across its road as well. The camp alone never shows that.
    const camp = piece('camp', ['-x', '+x', '+z'], { objects: [{ id: 'log', kind: 'log', at: [4.5, 4.5], flip: true, covers: [[-1.5, -0.25, 4.5, 0.25]], shuts: '+z' }, ...piece('camp', ['-x', '+x']).objects] });
    expect(checkMap(camp).report.ok).toBe(true);
    const [trip] = layTrips({ ...area, pieces: ['camp'], length: [1, 1], trips: 1 }, pieces({ camp }));
    expect(checkMap(trip).report.findings.filter(found => found.level === 'problem')).toEqual([expect.objectContaining({ kind: 'unreachable', what: 'piece', id: '3-graves' }), expect.objectContaining({ what: 'piece', id: '3-graves' })]);
  });

  it('knows the same kind again when its keys come in another order', () => {
    const { log } = piece('camp', ['-x']).kinds;
    expect(layTrips(area, pieces({ camp: piece('camp', ['-x', '+x'], { kinds: { log: { height: log!.height, covers: log!.covers } } }) }))).toHaveLength(10);
  });

  it('gives up soon on pieces that make no more trips', () => {
    const from = performance.now();
    expect(layTrips({ ...area, pieces: ['camp'], length: [1, 2], trips: 100 }, pieces())).toHaveLength(2);
    expect(performance.now() - from).toBeLessThan(2000);
  });

  it('moves painted ground along with its piece', () => {
    const picture = { file: 'maps/graves-ground-1.webp', left: -576, top: 0, width: 1152, height: 576 };
    const [trip] = layTrips(area, pieces({ graves: piece('graves', ['-x'], { pictures: [picture] }) })), { at: [x, z] } = trip!.joined!.at(-1)!;
    expect(trip!.pictures).toEqual([{ ...picture, left: -576 + (x - z) * 64, top: (x + z) * 32 }]);
  });

  it('says what keeps pieces from being joined', () => {
    expect(() => layTrips(area, pieces({ graves: piece('graves', ['-z']), rise: piece('rise', ['-z', '-x']), cross: piece('cross', ['-x', '-z']), bend: piece('bend', ['-x', '-z']) }))).toThrow('cannot be joined from start to end');
    expect(() => layTrips(area, pieces({ cross: piece('cross', ['-x', '+x', '-z', '+z'], { objects: [] }) }))).toThrow('"shuts"');
    expect(() => layTrips(area, pieces({ camp: piece('camp', ['-x', '+x'], { kinds: { log: { covers: [[-1, -1, 1, 1]], height: 2 } } }) }))).toThrow('The kind "log" is one thing');
  });
});
