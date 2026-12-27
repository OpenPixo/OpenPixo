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
