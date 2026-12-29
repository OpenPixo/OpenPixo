import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gameMapFindingText, type GameSideMap } from '@openpixo/contracts';
import sharp from 'sharp';
import { checkSide } from '../../../../src/game/map/side/check.js';
import { drawSide } from '../../../../src/game/map/side/draw.js';
import { hollow } from './places.js';

const found = (change: Parameters<typeof hollow>[0] = {}) => checkSide(hollow(change)).findings.map(({ level, kind, ...rest }) => [level, kind, 'id' in rest ? rest.id : '']);

describe('the check of a side-view place', () => {
  it('passes a place that is all right, and says how large it is', () => {
    expect(checkSide(hollow())).toMatchObject({ ok: true, faults: [], findings: [], side: true, size: [3840, 720], exits: [{ id: 'east', to: 'cave' }] });
  });

  it('names a prop that floats, one that is sunk and one over the gap, and lets a sign hang', () => {
    const things = [{ id: 'lamp', at: [1040, 430] }, { id: 'stone', at: [300, 590] }, { id: 'barrel', at: [1400, 500] }, { id: 'fern', at: [690, 516] }, { id: 'jar', at: [1700, 385] }, { id: 'sign', at: [600, 200], hangs: true }]
      .map(thing => ({ ...thing, size: [60, 80] })) as unknown as NonNullable<GameSideMap['things']>;
    const { findings, ok } = checkSide(hollow({ things }));
    expect(ok).toBe(false);
    expect(findings).toMatchObject([{ kind: 'off-floor', id: 'lamp', gap: 40 }, { kind: 'off-floor', id: 'stone', gap: -30 }, { kind: 'off-floor', id: 'barrel', gap: null }]);
    expect(found({ start: [120, 300] })).toEqual([['problem', 'off-floor', 'start']]);
  });

  it('minds what cannot be painted: a smearing slope, ground without room for its ends, a ledge that touches the ground', () => {
    expect(found({ ground: [[[0, 560], [500, 560], [600, 400], [3840, 400]]], start: [120, 560], ledges: [], exits: [] })).toEqual([['problem', 'steep', '']]);
    expect(found({ ground: [[[0, 560], [900, 560]], [[1000, 560], [1080, 560]], [[1200, 560], [3840, 560]]], ledges: [] })).toEqual([['problem', 'thin-ground', '']]);
    expect(found({ ledges: [{ id: 'low', at: [100, 530], width: 200 }] })).toEqual([['problem', 'low-ledge', 'low']]);
    // Two walls make a pillar, and that is ground of its own.
    expect(found({ ground: [[[0, 560], [900, 560], [900, 500], [960, 500], [960, 560], [3840, 560]]], ledges: [] })).toEqual([['problem', 'thin-ground', '']]);
  });

  it('jumps from the start with the hero\'s own jump', () => {
    // The gap is 270 wide and the far side 60 lower.
    expect(found({ hero: { size: [40, 74], jump: [180, 160] } })).toContainEqual(['problem', 'too-far', 'east']);
    // Up to the wall 90 high.
    expect(found({ hero: { size: [40, 74], jump: [420, 70] } })).toContainEqual(['problem', 'too-far', 'east']);
    // A ledge nobody reaches is only good to know, and so is a coin.
    expect(found({ ledges: [{ id: 'sky', at: [300, 100], width: 200 }], spawns: [{ id: 'coin', at: [400, 60] }, { id: 'seed', at: [640, 455] }] })).toEqual([['note', 'too-far', 'sky'], ['note', 'too-far', 'coin']]);
    // Nothing is said without a jump, and a wall does not stop who jumps over it.
    expect(found({ hero: undefined, ledges: [{ id: 'sky', at: [300, 100], width: 200 }] })).toEqual([]);
    // A thin tower is in the way although the ground behind it is near.
    const tower: GameSideMap['ground'] = [[[0, 560], [900, 560], [900, 200], [1040, 200], [1040, 560], [3840, 560]]];
    expect(found({ ground: tower, ledges: [] })).toEqual([['problem', 'too-far', 'east']]);
    expect(found({ ground: tower, ledges: [{ id: 'one', at: [660, 440], width: 200 }, { id: 'two', at: [560, 330], width: 160 }] })).toEqual([]);
  });

  it('says that the pictures are older than the place', () => {
    const pictures = { of: 'something else', ground: [], front: [] };
    expect(found({ pictures })).toEqual([['problem', 'old-pictures', '']]);
  });

  it('checks a very long place in a moment', () => {
    const ground: GameSideMap['ground'] = Array.from({ length: 60 }, (_, i) => [[i * 1000, 560], [i * 1000 + 400, 520], [i * 1000 + 800, 560]] as [number, number][]), before = performance.now();
    expect(checkSide(hollow({ size: [60_000, 720], ground, start: [10, 559], ledges: [], exits: [{ id: 'end', at: [59_700, 555] }] })).ok).toBe(true);
    expect(performance.now() - before).toBeLessThan(3000);
  });

  it('draws the place in rows that can be read, however long it is', async () => {
    const short = await sharp(await drawSide(hollow(), [])).metadata();
    expect(short.format).toBe('png');
    const long = await sharp(await drawSide(hollow({ size: [15_360, 720], ground: [[[0, 560], [15_360, 560]]], ledges: [], exits: [] }), [])).metadata();
    expect(long.width).toBe(short.width);
    expect(long.height!).toBeGreaterThan(short.height! * 3);
    expect(long.width!).toBeLessThanOrEqual(2048);
  });
});

it('the place in the guide for agents is one the command takes', () => {
  const guide = readFileSync(path.resolve(import.meta.dirname, '../../../../../../skills/game-art-set/references/side-view-map.md'), 'utf8'), [, text] = /```json\r?\n([\s\S]*?)```/u.exec(guide)!;
  const report = checkSide(JSON.parse(text!));
  expect(report.faults).toEqual([]);
  expect(report.findings.map(gameMapFindingText)).toEqual([]);
  expect(report.own).toEqual(['spawns.kind']);
});
