import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const from = (file: string): string => pathToFileURL(path.resolve(import.meta.dirname, '../../../game-sdk/openpixo-picture/phaser', file)).href;

/**
 * Phaser keeps its textures while a scene starts again. As soon as a piece was cut out of a texture, that piece is what an
 * image gets that names no frame: a cellar wall became one stretched beam in the second round (2026-12-31).
 */
class Textures {
  private readonly all = new Map<string, { first: string; frames: Set<string> }>();
  exists(key: string): boolean { return this.all.has(key); }
  createCanvas(key: string) { this.all.set(key, { first: '__BASE', frames: new Set() }); return { ...this.get(key), context: { drawImage() {} }, refresh() {} }; }
  get(key: string) {
    const texture = this.all.get(key)!;
    return { has: (name: string) => texture.frames.has(name), add: (name: string) => { texture.frames.add(name); if (texture.first === '__BASE') texture.first = name; } };
  }
  getFrame(_key: string, name: string) { return { name, width: 100, height: 20, cutX: 0, cutY: 0, source: { image: {} } }; }
  shown(key: string, frame?: string): string { return frame ?? this.all.get(key)!.first; }
}

describe('a picture whose scene starts again', () => {
  const textures = new Textures();
  textures.createCanvas('cave:back');

  it('shows a widened floor whole, also when it was cut into shards before', async () => {
    const { Builder } = await import(from('build.ts')) as { Builder: new (picture: unknown) => { repeat(id: string, width: number): void } };
    const round = () => {
      const shown: string[] = [], floor = { id: 'floor', does: 'solid', x: 0, y: 0, w: 100, h: 20, z: 1, bits: [{ x: 0, y: 0, w: 100, h: 20 }] };
      const image = { setTexture: (key: string, frame?: string) => { shown.push(textures.shown(key, frame)); return image; }, setPosition: () => image };
      new Builder({ key: 'cave', data: { width: 640, height: 360, parts: [floor] }, scene: { textures }, part: () => floor, image: () => image }).repeat('floor', 300);
      return shown;
    };
    expect(round()).toEqual(['__BASE']);
    expect(round()).toEqual(['__BASE']);
  });

  it('shows its background whole, also when the game cut a piece out of it', async () => {
    const { Stage } = await import(from('stage.ts')) as { Stage: new (picture: unknown) => unknown };
    const shown: string[] = [], image = { setOrigin: () => image, setDepth: () => image };
    const start = () => new Stage({ key: 'cave', scene: { textures, add: { image: (_x: number, _y: number, key: string, frame?: string) => { shown.push(textures.shown(key, frame)); return image; } } } });
    start();
    textures.get('cave:back').add('beam');
    start();
    expect(shown).toEqual(['__BASE', '__BASE']);
  });
});
