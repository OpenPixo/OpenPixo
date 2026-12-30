import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GamePictureScene } from '@openpixo/contracts';
import { godotScene, wordRoom } from '../../../src/game/picture/godot-scene.js';
import { writeRgb } from '../../../src/game/picture/images.js';
import { peel, type PeeledPicture } from '../../../src/game/picture/peel.js';
import { missingPictureParts } from '../../../src/game/picture/presence.js';
import { saveGodotScene } from '../../../src/game/picture/save.js';
import { findCutScreen } from '../../../src/game/picture/screen.js';
import { block, BUTTON, COINS, draw, H, HERO, list, saved, source, W } from './painted.js';

let game: string, cut: PeeledPicture;
const read = (name: string) => readFile(path.join(game, 'art/cut/level', name), 'utf8');
/** One node of a scene file with its lines. */
const node = (text: string, name: string) => text.split('\n\n').find(part => part.startsWith(`[node name="${name}"`)) ?? '';
const lineOf = (text: string, name: string, key: string) => node(text, name).split('\n').find(line => line.startsWith(`${key} = `))?.slice(key.length + 3);
beforeAll(async () => {
  game = await mkdtemp(path.join(tmpdir(), 'pixo-godot-cut-'));
  await mkdir(path.join(game, 'art/target'), { recursive: true });
  await writeRgb(path.join(game, 'art/target/level.png'), saved.plate0!);
  await writeFile(path.join(game, 'project.godot'), `[display]\nwindow/size/viewport_width=${W * 2}\nwindow/size/viewport_height=${H * 2}\n`);
  cut = await peel(list, source);
});
afterAll(() => rm(game, { recursive: true, force: true }));

describe('a cut picture in a Godot game', () => {
  it('becomes a scene in which everything stands where it was painted', async () => {
    expect(await saveGodotScene(game, cut)).toEqual({ scene: 'art/cut/level/level.tscn' });
    const text = await read('level.tscn');
    // Twice as large in a window twice as large. Things stand on their feet, the interface keeps to its corner of the window.
    expect(node(text, 'hero')).toContain('type="Sprite2D" parent="Things"');
    const hero = cut.scene.parts.find(part => part.id === 'hero')!, fire = cut.scene.parts.find(part => part.id === 'fire')!;
    expect(lineOf(text, 'hero', 'position')).toBe(`Vector2(${hero.x * 2 + hero.w}, ${(hero.y + hero.h) * 2})`);
    expect(lineOf(text, 'hero', 'scale')).toBe('Vector2(2, 2)');
    expect(node(text, 'fire')).toContain('type="TextureButton" parent="Interface/Page"');
    expect([lineOf(text, 'fire', 'anchor_left'), lineOf(text, 'fire', 'anchor_top')]).toEqual(['1', '1']);
    expect(lineOf(text, 'fire', 'offset_left')).toBe(String((fire.x - W) * 2));
    // The number is a label of its own, on the button and in its colour.
    expect(node(text, 'fire-words1')).toContain('type="Label" parent="Interface/Page/fire"');
    expect(lineOf(text, 'fire-words1', 'theme_override_colors/font_color')).toBe('Color(1, 1, 1, 1)');
    expect(lineOf(text, 'fire-words1', 'horizontal_alignment')).toBe('1');
    for (const [, file] of text.matchAll(/path="res:\/\/art\/cut\/level\/([^"]+)"/gu)) await expect(read(file!), file).resolves.toBeTruthy();
  });

  it('leaves a scene somebody changed alone and puts the new one beside it', async () => {
    await saveGodotScene(game, cut);
    const file = path.join(game, 'art/cut/level/level.tscn'), mine = `${await readFile(file, 'utf8')}\n[node name="Mine" type="Node2D" parent="."]\n`;
    await writeFile(file, mine);
    for (let i = 0; i < 2; i++) expect(await saveGodotScene(game, cut)).toMatchObject({ scene: 'art/cut/level/level.new.tscn', kept: expect.stringMatching(/stays as it is/) });
    expect(await readFile(file, 'utf8')).toBe(mine);
    await rm(file);
    expect(await saveGodotScene(game, cut)).toEqual({ scene: 'art/cut/level/level.tscn' });
  });

  it('takes away pictures of parts that are gone, and nothing else', async () => {
    await saveGodotScene(game, cut);
    const dir = path.join(game, 'art/cut/level');
    await writeFile(path.join(dir, 'coin2.png.import'), ''); await writeFile(path.join(dir, 'own.png'), '');
    const fewer = { ...cut, sprites: new Map([...cut.sprites].filter(([id]) => id !== 'coin2')), scene: { ...cut.scene, parts: cut.scene.parts.filter(part => part.id !== 'coin2') } };
    await saveGodotScene(game, fewer);
    expect(await readdir(dir)).toEqual(expect.arrayContaining(['coin1.png', 'own.png']));
    expect((await readdir(dir)).filter(name => name.startsWith('coin2'))).toEqual([]);
  });

  it('is looked at part by part, as in a web game', async () => {
    await saveGodotScene(game, cut);
    const shot = path.join(game, 'shot.png'), missing = async (shapes: Parameters<typeof draw>[0]) => {
      await writeRgb(shot, draw(shapes));
      return (await missingPictureParts((await findCutScreen(game, list.picture))!, path.join(game, list.picture), await sharp(await readFile(shot)).png().toBuffer())).map(fault => fault.name);
    };
    expect(await missing([HERO, ...COINS, BUTTON])).toEqual([]);
    expect(await missing([HERO, COINS[1]!, BUTTON])).toEqual(['coin2']);
  });

  it('opens a picture without a player as one page over the window', () => {
    const scene: GamePictureScene = { ...cut.scene, name: 'win', parts: cut.scene.parts.filter(part => part.does !== 'player') };
    const text = godotScene({ scene, empty: cut.again, window: { w: W, h: H }, root: 'res://art/cut' });
    expect(node(text, 'Win')).toContain('type="Control"');
    expect(text).not.toContain('CanvasLayer');
    expect(node(text, 'fire')).toContain('type="TextureButton" parent="."');
    // In a window of another shape it stays the one composition it is, with the picture going on around it.
    for (const name of ['Backdrop', 'fire', 'coin1']) expect([lineOf(text, name, 'anchor_left'), lineOf(text, name, 'anchor_top')], name).toEqual(['0.5', '0.5']);
    expect(lineOf(text, 'Around', 'stretch_mode')).toBe('6');
  });

  it('hangs plates that touch on one side of the window, and a bar on whoever it belongs to', () => {
    const part = (id: string, does: 'panel' | 'player', x: number, y: number, w: number, h: number, on?: string) => ({ id, kind: id, layer: 'a', z: 100, does, x, y, w, h, ...on ? { with: on } : {} });
    const text = godotScene({ empty: cut.again, window: { w: W, h: H }, root: 'res://art/cut', scene: { ...cut.scene, beyond: undefined as never, writing: [], parts: [part('purse', 'panel', 6, 6, 60, 24), part('hearts', 'panel', 68, 6, 60, 24),
      part('hint', 'panel', 200, 290, 80, 24), part('hero', 'player', 300, 150, 60, 100), part('health', 'panel', 300, 130, 60, 10, 'hero')] } });
    const sides = (name: string) => [lineOf(text, name, 'anchor_left') ?? '0', lineOf(text, name, 'anchor_top') ?? '0'];
    expect(sides('purse')).toEqual(['0', '0']);
    // Alone it would hang in the middle of the window and leave its neighbour.
    expect(sides('hearts')).toEqual(['0', '0']);
    expect(sides('hint')).toEqual(['0.5', '1']);
    expect(node(text, 'health')).toContain('parent="Above"');
    expect(lineOf(text, 'health', 'offset_left')).toBe('300');
    expect(node(text, 'Camera')).toContain(`Vector2(${W / 2}, ${H / 2})`);
  });

  it('nests what is painted on a plate, and sorts by feet only where that keeps the picture', () => {
    const part = (id: string, does: 'panel' | 'player' | 'solid', z: number, x: number, y: number, w: number, h: number) => ({ id, kind: id, layer: 'a', z, does, x, y, w, h });
    const scene = (tableFeet: number): GamePictureScene => ({ ...cut.scene, beyond: undefined as never, writing: [], parts: [part('plate', 'panel', 200, 10, 10, 200, 60), part('icon', 'panel', 300, 20, 20, 30, 30),
      part('hero', 'player', 110, 100, 100, 60, 100), part('table', 'solid', 120, 90, tableFeet - 60, 100, 60)] });
    const make = (feet: number) => godotScene({ scene: scene(feet), empty: cut.again, window: { w: W, h: H }, root: 'res://art/cut' });
    expect(node(make(230), 'icon')).toContain('parent="Interface/Page/plate"');
    expect(lineOf(make(230), 'icon', 'offset_left')).toBe('10');
    expect(lineOf(make(230), 'Things', 'y_sort_enabled')).toBe('true');
    // The table was painted over somebody whose feet are lower.
    expect(lineOf(make(190), 'Things', 'y_sort_enabled')).toBeUndefined();
  });
});

describe('the room for words', () => {
  const plate = { x: 100, y: 100, w: 200, h: 60 }, dark = [40, 30, 25] as const, words = { x: 170, y: 116, w: 60, h: 26, size: 22, color: '#ffffff' };
  const page = (...more: Parameters<typeof draw>[0]) => draw([block(100, 100, 200, 60, [230, 190, 90]), block(106, 106, 188, 48, dark), ...more]);
  it('goes to the frame on both sides of centred words', () => {
    const room = wordRoom(page(), words, plate);
    expect(room.align).toBe('center');
    expect(room.x).toBeGreaterThan(106); expect(room.x).toBeLessThan(118);
    expect(room.x + room.w).toBeGreaterThan(282); expect(room.x + room.w).toBeLessThan(294);
  });
  it('ends at an icon, and words right beside one start where they were painted', () => {
    const room = wordRoom(page(block(140, 116, 22, 22, [240, 120, 40])), words, plate);
    expect(room).toMatchObject({ align: 'left', x: words.x });
    expect(room.x + room.w).toBeGreaterThan(282);
  });
});
