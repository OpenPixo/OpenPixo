import { describe, expect, it } from 'vitest';
import { gameMapFindingText, gameSideFaults, gameSideFloor, gameSideGround, gameSideLight, isGameSideMap, type GameSideMap } from '../src/index.js';

const hollow = (change: Partial<GameSideMap> = {}): GameSideMap => ({
  side: 1, name: 'Mossy hollow', size: [3840, 720], view: [1280, 720], start: [120, 560],
  ground: [[[0, 560], [520, 560], [860, 470], [1240, 470]], [[1510, 530], [2060, 530], [2060, 440], [2640, 440], [3000, 560], [3840, 560]]],
  ledges: [{ id: 'root', at: [1660, 385], width: 270 }],
  ...change,
});

describe('a side-view place', () => {
  it('is told from an isometric map, and has no faults', () => {
    expect(isGameSideMap(hollow())).toBe(true);
    expect(isGameSideMap({ map: 1 })).toBe(false);
    expect(gameSideFaults(hollow({ things: [{ id: 'lamp', at: [1040, 470], size: [80, 230], glows: true }], lamps: [{ at: [1000, 300], reach: 400 }], mist: '#3e8c9e',
      back: [{ paintings: ['art/far-1.png', 'art/far 2.webp'], speed: 0.2, haze: '#345060', fade: 0.5 }], hero: { size: [40, 74], jump: [300, 130] } }))).toEqual([]);
  });

  it.each<[string, Partial<Record<keyof GameSideMap, unknown>>, string]>([
    ['a line that runs back', { ground: [[[0, 560], [500, 560], [400, 500]]] }, 'must run from left to right'],
    ['two lines on each other', { ground: [[[0, 560], [500, 560]], [[500, 500], [900, 500]]] }, 'Between them is a gap'],
    ['a line that begins with a wall', { ground: [[[0, 560], [0, 500], [500, 500]]] }, 'begins or ends with a wall'],
    ['ground outside of the place', { ground: [[[0, 560], [4000, 560]]] }, 'leaves the place'],
    ['a place smaller than the view', { size: [800, 720] }, 'at least as large as "view"'],
    ['a ledge without a width', { ledges: [{ id: 'a', at: [1, 1] }] }, 'a: "width"'],
    ['two ledges of one name', { ledges: [{ id: 'a', at: [1, 1], width: 90 }, { id: 'a', at: [1, 1], width: 90 }] }, 'Two ledges are called a'],
    ['an id that is no file name', { ledges: [{ id: '../a', at: [1, 1], width: 90 }] }, 'needs an "id"'],
    ['a painting outside of the project', { back: [{ paintings: ['../far.png'], speed: 0.2 }] }, 'pictures of the project'],
    ['a painting by its full path', { back: [{ paintings: ['C:/far.png'], speed: 0.2 }] }, 'pictures of the project'],
    ['a layer faster than the ground', { back: [{ paintings: ['far.png'], speed: 3 }] }, '"speed" must be 0 to 1'],
    ['no start', { start: undefined }, '"start" must be the point'],
  ])('names what is wrong: %s', (_what, change, says) => {
    expect(gameSideFaults({ ...hollow(), ...change }).join('\n')).toContain(says);
  });

  it('survives whatever a file may hold', () => {
    for (const value of [null, 1, 'x', [], {}, { side: 1, ground: 'x', ledges: 5, back: [null], hero: 3, lamps: [null], size: 'x' }, { side: 1, ground: [[]] }, { side: 1, ground: [null, [[0]]] }]) expect(gameSideFaults(value).length).toBeGreaterThan(0);
  });

  it('knows how high the ground is, on a slope, at a wall and over a gap', () => {
    expect(gameSideGround(hollow(), 100)).toBe(560);
    expect(gameSideGround(hollow(), 690)).toBe(515);
    expect(gameSideGround(hollow(), 2060)).toBe(440);
    expect(gameSideGround(hollow(), 1300)).toBeNull();
    expect(gameSideFloor(hollow(), [1700, 390])).toBe(385);
    expect(gameSideFloor(hollow(), [1700, 500])).toBe(530);
    expect(gameSideFloor(hollow(), [1300, 500])).toBeNull();
  });

  it('is lit the same at both ends, warmer beside a lamp, and never dark', () => {
    const map = hollow({ lamps: [{ at: [1000, 400], reach: 400, color: '#ff8000' }] });
    gameSideLight(map, 0, 700).forEach(light => expect(light).toBeCloseTo(1, 6));
    const [red, green, blue] = gameSideLight(map, 1000, 400), away = gameSideLight(hollow(), 1000, 400)[0];
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
    expect(blue).toBeCloseTo(away, 5);
    for (let x = 0; x <= 3840; x += 40) { const [light] = gameSideLight(hollow(), x, 0); expect(light).toBeGreaterThan(0.7); expect(light).toBeLessThan(1.2); }
  });

  it('says what to do about what was found', () => {
    expect(gameMapFindingText({ level: 'problem', kind: 'off-floor', id: 'lamp', gap: 40, at: [1040, 430] })).toContain('floats 40 pixels above the ground. Its "at" is the middle of its foot, at y 470');
    expect(gameMapFindingText({ level: 'problem', kind: 'old-pictures', at: [0, 0] })).toContain('--ground again');
  });
});
