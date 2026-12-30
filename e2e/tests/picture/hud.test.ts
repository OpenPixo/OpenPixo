import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The picture player is copied into games as it is, so it is loaded here from where it ships. */
const HUD = pathToFileURL(path.resolve(import.meta.dirname, '../../../game-sdk/openpixo-picture/phaser/hud.ts')).href;
type Place = { x: number; y: number; w: number; h: number };
type Part = Place & { id: string; does: string; z: number };
type Item = { x: number; y: number; setDepth(depth: number): Item };
type Hud = { dock(part: Part): void; layout(): void };

/** A picture of 1600 by 900 in a window that shows `roomX` and `roomY` more. Says how far each docked part has moved. */
async function docked(parts: Part[], roomX: number, roomY: number): Promise<Record<string, [number, number]>> {
  const { Hud } = await import(HUD) as { Hud: new (picture: unknown, stage: unknown, motion: unknown) => Hud };
  const images = new Map(parts.map(part => { const item: Item = { x: part.x, y: part.y, setDepth: () => item }; return [part.id, item] as const; }));
  const hud = new Hud({ data: { width: 1600, height: 900, parts }, image: (id: string) => images.get(id)! }, { aim: () => ({ roomX, roomY, shakeX: 0, shakeY: 0 }) }, {});
  for (const part of parts) if (part.does === 'panel') hud.dock(part);
  hud.layout();
  return Object.fromEntries(parts.map(part => [part.id, [images.get(part.id)!.x - part.x, images.get(part.id)!.y - part.y]]));
}
const player: Part = { id: 'player', does: 'player', x: 90, y: 320, w: 360, h: 315, z: 5 };

describe('panels of a picture in a window of another shape', () => {
  it('keeps a panel in the corner in its corner, with what lies on it, even when somebody stands below', async () => {
    const frame: Part = { id: 'frame', does: 'panel', x: 40, y: 8, w: 450, h: 136, z: 20 }, fill: Part = { id: 'fill', does: 'panel', x: 140, y: 54, w: 210, h: 42, z: 21 };
    const moved = await docked([player, frame, fill], 400, 300);
    expect(moved.frame).toEqual([-200, -150]);
    expect(moved.fill).toEqual([-200, -150]);
  });

  it('leaves a health bar over the head of its owner', async () => {
    const bar: Part = { id: 'bar', does: 'panel', x: 180, y: 270, w: 180, h: 30, z: 20 };
    expect((await docked([player, bar], 400, 300)).bar).toEqual([0, 0]);
  });
});

// A dessert van, 2026-12-30: its jars were docked in the small view, then pinned to the picture. In the large view they lay below the window.
describe('a thing the game pins after the picture has docked it', () => {
  async function jar() {
    const { Hud } = await import(HUD) as { Hud: new (picture: unknown, stage: unknown, motion: unknown) => Hud & { pin(item: { x: number; y: number }, ax: number, ay: number): void } };
    const part: Part = { id: 'jar', does: 'button', x: 1300, y: 700, w: 100, h: 120, z: 9 }, item: Item = { x: part.x, y: part.y, setDepth: () => item }, room = { roomX: 0, roomY: 1200, shakeX: 0, shakeY: 0 };
    const hud = new Hud({ data: { width: 1600, height: 900, parts: [part] }, image: () => item }, { aim: () => room }, {});
    hud.dock(part);
    return { hud, item, room };
  }

  it('stands where it was painted, in the small window and after it was enlarged', async () => {
    const { hud, item, room } = await jar();
    expect(item.y).toBe(1300);
    hud.pin(item, 0.5, 0.5);
    expect([item.x, item.y]).toEqual([1300, 700]);
    room.roomY = 0; room.roomX = 300; hud.layout();
    expect([item.x, item.y]).toEqual([1300, 700]);
  });

  it('goes to a new place the game has given it', async () => {
    const { hud, item, room } = await jar();
    item.x = 800; item.y = 400; hud.pin(item, 0.5, 1);
    expect([item.x, item.y]).toEqual([800, 1000]);
    room.roomY = 0; hud.layout();
    expect([item.x, item.y]).toEqual([800, 400]);
  });
});

describe('buttons of a picture', () => {
  /** A picture whose clock and undo list the test holds, as the real one does once a frame. */
  async function buttons(reduced = false) {
    const { Hud } = await import(HUD) as { Hud: new (picture: unknown, stage: unknown, motion: unknown) => { point(id: string, on: boolean): void; playAnswers(): void } };
    const image = { scaleX: 0.5, scaleY: 0.5, active: true }, undo: (() => void)[] = [], picture = { data: { width: 1600, height: 900, parts: [] }, image: () => image, seconds: 0, reduced };
    const offset = (item: Record<string, number>, key: string, by: number) => { const base = item[key]!; item[key] = base + by; undo.push(() => { item[key] = base; }); };
    const hud = new Hud(picture, {}, { offset });
    const play = (seconds: number) => { for (let i = 0; i < seconds * 60; i++) { for (const back of undo.splice(0)) back(); picture.seconds += 1 / 60; hud.playAnswers(); } return image.scaleX; };
    return { hud, play };
  }

  it('grow while they are pointed at and settle back to the size they were painted', async () => {
    const { hud, play } = await buttons();
    expect(play(0.1)).toBe(0.5);
    hud.point('start', true);
    const soon = play(0.03), there = play(0.5);
    expect(soon).toBeGreaterThan(0.5);
    expect(there).toBeGreaterThan(soon);
    expect(there).toBeCloseTo(0.53, 3);
    hud.point('start', false);
    expect(play(1)).toBe(0.5);
  });

  it('change size at once for a player who asked for less motion', async () => {
    const { hud, play } = await buttons(true);
    hud.point('start', true);
    expect(play(1 / 60)).toBeCloseTo(0.53, 6);
  });
});
