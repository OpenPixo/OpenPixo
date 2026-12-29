import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { gameMapFaults, gameMapFindingText, type GameMap } from '@openpixo/contracts';
import { checkMap } from '../../../src/game/map/check.js';
import { drawMap } from '../../../src/game/map/draw.js';
import { piece, yard } from './places.js';

const problems = (map: GameMap) => checkMap(map).report.findings.filter(found => found.level === 'problem').map(({ at: _at, level: _level, ...found }) => found);

describe('checking a place', () => {
  it('passes a yard whose door, spawn point and exit can all be reached', () => {
    const { report } = checkMap(yard());
    expect(report).toMatchObject({ ok: true, faults: [], size: [12, 12], exits: [{ id: 'south', to: 'road' }] });
    expect(report.walkable).toBeGreaterThan(70);
  });

  it('names what cannot be reached, and says it once when there is no start', () => {
    // A row of walls across the yard shuts off everything south of it.
    const walls = [2, 4, 6, 8, 10].map(x => ({ id: `wall_${x}`, kind: 'wall', at: [x, 8.8] as [number, number], group: 'wall' }));
    expect(problems(yard({ objects: [...yard().objects, ...walls] }))).toEqual(expect.arrayContaining([
      { kind: 'unreachable', what: 'exit', id: 'south' }, { kind: 'unreachable', what: 'spawn', id: 'south (arrive)' }]));
    expect(problems(yard({ start: [4, 2.5] }))).toEqual([{ kind: 'blocked', what: 'start', id: 'start', by: 'hut' }]);
  });

  it('finds a door that something stands before, and things that stand in each other', () => {
    const before = yard({ objects: [...yard().objects, { id: 'cart', kind: 'wall', at: [4, 4.1] }] });
    expect(problems(before)).toEqual([{ kind: 'blocked', what: 'use', id: 'hut', by: 'cart' }]);
    const inside = yard({ objects: [...yard().objects, { id: 'fence', kind: 'wall', at: [6, 2.4] }] });
    expect(problems(inside)).toEqual([{ kind: 'overlap', ids: ['hut', 'fence'] }]);
    // Built as one: the same two are no mistake.
    expect(problems(yard({ objects: [{ id: 'hut', kind: 'hut', at: [4, 2.5], group: 'home' }, { id: 'fence', kind: 'wall', at: [6, 2.4], group: 'home' }] }))).toEqual([]);
  });

  it('finds an exit the player cannot see, and lets a bush or a banner be walked through', () => {
    const big = { ...yard().kinds, tower: { covers: [[-1, -1, 1, 1]] as [[number, number, number, number]], height: 5 } };
    expect(problems(yard({ kinds: big, objects: [{ id: 'tower', kind: 'tower', at: [8, 11] }], exits: [{ id: 'gate', at: [5.5, 8.5] }] }))).toEqual([{ kind: 'hidden', what: 'exit', id: 'gate', by: 'tower' }]);
    expect(problems(yard({ objects: [{ id: 'grass', kind: 'wall', at: [5.5, 6.5], solid: false }] }))).toEqual([]);
  });

  it('finds what lies outside of what the camera ever shows', () => {
    const camera = (at: [number, number], size: [number, number]) => yard({ camera: { at, size } });
    expect(problems(camera([6, 6], [1536, 768]))).toEqual([]);
    expect(problems(camera([5, 5], [900, 300]))).toEqual([{ kind: 'hidden', what: 'exit', id: 'south' }, { kind: 'hidden', what: 'spawn', id: 'south (arrive)' }]);
    expect(checkMap(camera([5, 5], [900, 300])).report.findings.map(gameMapFindingText)[0]).toBe('The player cannot see the exit south (5.5, 10.5): it lies outside the "camera" of this map');
    expect(problems(camera([9, 2.5], [500, 300]))).toContainEqual({ kind: 'hidden', what: 'start', id: 'start' });
    for (const wrong of [{ at: [5, 5] }, { at: [5, 5], size: [20, 20] }, { size: [900, 500] }, 'all', null]) expect(gameMapFaults(yard({ camera: wrong as never })).join()).toContain('"camera" must be');
    // Pieces are joined, so none of them has an end the camera could stop at.
    expect(gameMapFaults(piece('camp', ['-x'], { camera: { at: [4.5, 4.5], size: [900, 500] } })).join()).toContain('a place that stands alone');
  });

  it('mirrors a thing on screen by changing its x and z', () => {
    // The hut's door is 1.5 before it. Mirrored it opens to the side, where this wall stands.
    const objects = [{ id: 'hut', kind: 'hut', at: [4, 5] as [number, number], flip: true }, { id: 'wall', kind: 'wall', at: [5.8, 5] as [number, number], flip: true }];
    expect(problems(yard({ objects, start: [8.5, 8.5] }))).toEqual([{ kind: 'blocked', what: 'use', id: 'hut', by: 'wall' }]);
  });

  it('says in words what is wrong with a file that is no map', () => {
    expect(checkMap(yard({ start: undefined as never, ground: { ...yard().ground, rows: ['g.', 'g', 'g?'] } })).report).toMatchObject({ ok: false, findings: [], faults: [
      'Every row of the ground needs the same length: row 1 has 1, not 2', 'The ground uses "?", which ground.kinds does not name', '"start" must be the cell [x, z] where the hero begins'] });
    expect(checkMap(null).report.faults).toEqual(['A map is a JSON object']);
    expect(checkMap(yard({ kinds: { ...yard().kinds, hut: { ...yard().kinds.hut!, parts: [{ box: [1, 1, 0, 1, 0, 1] }] } } })).report.ok).toBe(false);
  });

  it('has room for the hero on the very spot they begin or come in', () => {
    // The hero is put there. A free spot half a cell away does not help somebody who stands in a wall.
    const fence = { id: 'fence', kind: 'wall', at: [5.5, 6.2] as [number, number] };
    expect(problems(yard({ objects: [fence], start: [5.5, 6.5] }))).toEqual([{ kind: 'blocked', what: 'start', id: 'start', by: 'fence' }]);
    expect(problems(yard({ objects: [{ ...fence, at: [5.5, 9.2] }] }))).toContainEqual({ kind: 'blocked', what: 'spawn', id: 'south (arrive)', by: 'fence' });
    expect(problems(yard({ start: [5.5, 1.1] }))).toEqual([{ kind: 'blocked', what: 'start', id: 'start' }]);
  });

  it('takes a door for a way through, because the game opens it', () => {
    const gate = { id: 'gate', kind: 'wall', at: [5.5, 10.4] as [number, number], covers: [[-1.5, -0.2, 1.5, 0.2]] as [[number, number, number, number]] };
    const map = (door: boolean) => yard({ objects: [...yard().objects, { ...gate, door }], exits: [{ id: 'south', at: [5.5, 11.5] }] });
    expect(problems(map(false))).toContainEqual({ kind: 'unreachable', what: 'exit', id: 'south' });
    expect(problems(map(true))).toEqual([]);
  });

  it('answers in a moment whatever a file says', () => {
    const fault = (change: Partial<GameMap>) => { const from = performance.now(), { report } = checkMap(yard(change)); expect(performance.now() - from).toBeLessThan(3000); return report.faults; };
    expect(fault({ exits: [{ id: 'south', at: [5.5, 10.5], side: '+z', width: 100_000_000 }] })).toEqual(['south: "width" must be a whole number of cells']);
    expect(fault({ people: [{ id: 'guard', at: [6.5, 6.5], walk: 'slow' as never }] })).toEqual(['guard: "walk" must hold two or more cells [x, z]']);
    expect(fault({ objects: [{ id: 'x', kind: '__proto__', at: [1, 1] }] })).toEqual(['x: "kinds" does not describe "__proto__"']);
    const huge = Array.from({ length: 100 }, () => [-9000, -9000, 9000, 9000] as [number, number, number, number]), many = Array.from({ length: 4000 }, (_, i) => ({ id: `o${i}`, kind: 'hut', at: [6, 6] as [number, number] }));
    expect(fault({ kinds: { hut: { covers: huge, height: 2 } }, objects: many })[0]).toContain('far more floor');
    expect(fault({ kinds: { hut: { covers: [[0, 0, 1, 1]], height: 2, parts: Array.from({ length: 100 }, () => ({ box: [-40, 40, 0, 40, -40, 40] as [number, number, number, number, number, number] })) } }, objects: many })[0]).toContain('far larger');
    // The same mistake a thousand times is told a few times.
    const { report } = checkMap(yard({ objects: many }));
    expect(report.ok).toBe(false);
    expect(report.findings.length).toBeLessThan(60);
  });

  it('names a field nobody reads, with the one it probably means', () => {
    const strays = (map: object) => { const { report } = checkMap(map); expect(report.ok).toBe(true); return report.findings.filter(found => found.kind === 'stray-field').map(({ at: _at, level, kind: _kind, ...rest }) => { expect(level).toBe('note'); return rest; }); };
    // A builder gave the rooms of 堕天 a "wallHeight" and drew the walls in its own code. The command never said that it has walls.
    expect(strays({ ...yard(), wallHeight: 4.6 })).toEqual([{ field: 'wallHeight', where: 'map', like: 'wall' }]);
    expect(checkMap({ ...yard(), wallHeight: 4.6 }).report.findings.map(gameMapFindingText).join()).toMatch(/"wallHeight".*nothing reads.*"wall" of the ground/u);
    for (const field of ['walls', 'wall_kind', 'indoors']) expect(strays({ ...yard(), [field]: true })).toEqual([{ field, where: 'map', like: 'wall' }]);
    const { kinds, objects, ground } = yard();
    expect(strays({ ...yard(), exit: [] })).toEqual([]);
    expect(strays({ ...yard({ exits: undefined as never }), exit: [] })).toEqual([{ field: 'exit', where: 'map', like: 'exits' }]);
    expect(strays(yard({ kinds: { ...kinds, tree: { ...kinds.tree!, colour: '#335533' } } }))).toEqual([{ field: 'colour', where: 'kinds.tree', like: 'color' }]);
    expect(strays(yard({ ground: { ...ground, kinds: { ...ground.kinds, '.': { ...ground.kinds['.']!, staright: true } as never } } }))).toEqual([{ field: 'staright', where: 'ground.kinds "."', like: 'straight' }]);
    // The same slip on a thousand things is one slip.
    expect(strays(yard({ objects: [...objects, ...Array.from({ length: 50 }, (_, i) => ({ id: `grass_${i}`, kind: 'tree', at: [8.5, 3.5] as [number, number], solid: false, flips: true }))] }))).toEqual([{ field: 'flips', where: 'grass_0', like: 'flip' }]);
  });

  it('keeps the fields of the game itself, and only lists them', () => {
    const { kinds, objects } = yard();
    const { report } = checkMap({ ...yard({ kinds: { ...kinds, tree: { ...kinds.tree!, key: 'world/tree', width: 120 } }, objects: [{ ...objects[0]!, opens: 'hut_inside', light: 3, near: true, name: '小屋', shadow: 1, label: 'x' }, objects[1]!] }), theme: 'crypt', rooms: [], decor: [], route: [], ways: [], lights: [], night: true, time: 20 });
    expect(report.findings.filter(found => found.kind === 'stray-field')).toEqual([]);
    expect(report.own).toEqual(['theme', 'rooms', 'decor', 'route', 'ways', 'lights', 'night', 'time', 'key', 'width', 'opens', 'light', 'near', 'name', 'shadow', 'label']);
    expect(checkMap(yard()).report.own).toBeUndefined();
  });

  it('draws the place, at the shape of its ground', async () => {
    const { floor, view, report } = checkMap(yard());
    const { width, height, format } = await sharp(await drawMap(yard(), floor!, view!, report.findings)).metadata();
    expect(format).toBe('png');
    expect(width! / height!).toBeGreaterThan(1.2);
  });
});

it('every map in the guide for agents is one the command takes', () => {
  const guide = readFileSync(path.resolve(import.meta.dirname, '../../../../../skills/game-art-set/references/isometric-map.md'), 'utf8');
  const blocks = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/gu)].map(([, text]) => text!).filter(text => text.trim().startsWith('{')).map(text => JSON.parse(text) as Record<string, unknown>);
  const maps = blocks.filter(block => 'ground' in block);
  expect(maps).toHaveLength(2);
  for (const map of maps) {
    expect(gameMapFaults(map)).toEqual([]);
    expect(checkMap(map).report.findings.filter(found => found.level === 'problem').map(gameMapFindingText)).toEqual([]);
  }
  expect(blocks.filter(block => 'pieces' in block)).toHaveLength(1);
});
