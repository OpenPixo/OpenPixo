import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gameMapPlace, type EngineProfile, type GameMap, type GameOverPoint } from '@openpixo/contracts';
import { startOver } from '../../../src/game/map/over/start.js';
import { formatMap } from '../../../src/game/map/files.js';
import { layOver } from '../../../src/game/map/over/lay.js';
import { placePainting } from '../../../src/game/map/over/placed.js';
import { unusedMaps } from '../../../src/game/map/used.js';
import { mapWalk } from '../../../src/game/map/walked.js';
import { paintFloor } from './over/paint.js';
import { piece, yard } from './places.js';

let game: string;
beforeEach(async () => { game = await mkdtemp(path.join(tmpdir(), 'pixo-used-')); });
afterEach(async () => { await rm(game, { recursive: true, force: true, maxRetries: 3 }); });
const put = async (file: string, value: unknown) => { const full = path.join(game, file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); };
const profile = (engine: EngineProfile['engine']): EngineProfile => ({ detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', commands: {}, tools: [], detectedAt: 0 });
const unused = async (engine: EngineProfile['engine']) => (await unusedMaps(game, profile(engine))).map(({ file }) => file);

describe('a map the game does not use', () => {
  it('is found in a Godot game, and is not once a script or a scene names it', async () => {
    await put('project.godot', 'config_version=5\n');
    await put('maps/yard.json', yard());
    await put('maps/pixo_map.gd', 'class_name PixoMap\n# PixoMap.new("res://maps/yard.json")\n');
    await put('main.gd', 'extends Node2D\nvar tables = [Rect2(1, 2, 3, 4)]\n');
    expect(await unused('godot')).toEqual(['maps/yard.json']);
    await put('main.gd', 'var map = PixoMap.new("res://maps/yard.json")\n');
    expect(await unused('godot')).toEqual([]);
    await put('main.gd', 'extends Node2D\n');
    await put('main.tscn', '[gd_scene format=3]\n[node name="Main" type="Node2D"]\nplace = "res://maps/yard.json"\n');
    expect(await unused('godot')).toEqual([]);
  });

  it('is found in a web game, whatever its tests and its package file say', async () => {
    await put('package.json', { name: 'shop', scripts: { dev: 'vite', check: 'node check.js maps/shop.json' }, devDependencies: { vite: '1' } });
    await put('index.html', '<script type="module" src="/src/main.ts"></script>');
    await put('public/maps/shop.json', yard());
    await put('src/main.ts', 'const solid = [[1, 2, 3, 4]];');
    await put('src/shop.test.ts', "load('maps/shop.json')");
    expect(await unused('phaser')).toEqual(['public/maps/shop.json']);
    await put('src/main.ts', "this.load.json('shop', 'maps/shop.json');");
    expect(await unused('phaser')).toEqual([]);
  });

  it('is never claimed where the game puts names together, or where another file brings it in', async () => {
    await put('project.godot', 'config_version=5\n');
    await put('maps/one.json', yard());
    await put('maps/two.json', yard());
    await put('main.gd', 'func go(place): map = PixoMap.new("res://maps/%s.json" % place)\n');
    expect(await unused('godot')).toEqual([]);
    await rm(path.join(game, 'maps'), { recursive: true });
    await put('maps/west.json', piece('West', ['+x'])); await put('maps/east.json', piece('East', ['-x']));
    await put('maps/wood.json', { map: 1, name: 'Wood', start: 'west', end: 'east', pieces: [], length: 2, trips: 1 });
    await put('main.gd', 'var map = PixoMap.new("res://maps/wood/1.json")\n');
    expect(await unused('godot')).toEqual([]);
    // Nobody knows how other engines name a file.
    expect(await unused('unity')).toEqual([]);
  });
});

describe('a painting in a picture of the game', () => {
  const painted = () => paintFloor({ width: 900, height: 560, wide: 8, deep: 8, origin: [450, 60], x: [52, 26], z: [-52, 26], loose: 2, rows: ['........', '..#.....', '........', '.....~~~', '.....~~~', '........', 'ss......', 'ss......'] });
  /** The game shows a part of it, larger, with a hero and a bar on top. */
  const shown = async (image: Buffer) => sharp(await sharp(image).resize(1350).toBuffer()).extract({ left: 90, top: 60, width: 1200, height: 700 })
    .composite([{ input: { create: { width: 60, height: 110, channels: 3, background: '#a02040' } }, left: 520, top: 300 }, { input: { create: { width: 1200, height: 70, channels: 3, background: '#101010' } }, left: 0, top: 630 }]).png().toBuffer();

  it('is found at its size and place, and not in another picture', async () => {
    const { image } = await painted(), picture = await shown(image), found = (await placePainting(picture, image))!;
    expect(found.scale).toBeCloseTo(1.5, 1);
    expect(Math.abs(found.left + 90)).toBeLessThan(8);
    expect(Math.abs(found.top + 60)).toBeLessThan(8);
    const other = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#335"/><circle cx="300" cy="200" r="150" fill="#fc6"/><rect x="700" y="100" width="90" height="500" fill="#eee"/></svg>')).png().toBuffer();
    expect(await placePainting(other, image)).toBeNull();
  });

  it('tells from a walk that the hero went through water, and that nothing loads the map', async () => {
    const { image, nodes } = await painted(), picture = await shown(image);
    await put('project.godot', 'config_version=5\n');
    await put('art/hall.png', image);
    const started = await startOver(game, 'maps', 'hall', { file: 'art/hall.png', corners: [nodes[0]![0]!, nodes[0]![8]!, nodes[8]![8]!, nodes[8]![0]!].map(at => at.map(Math.round).join()).join(' '), cells: '8x8' }), laid = await layOver(game, 'maps', started);
    if ('faults' in laid) throw new Error(laid.faults.join());
    const map = laid.value as GameMap;
    await put('maps/hall.json', formatMap(map));
    await put('main.gd', 'extends Node2D\n');
    // The game's world is the picture itself, four units to a pixel.
    const world = (cell: [number, number]): GameOverPoint => { const [x, y] = gameMapPlace(map.over!, cell); return [(x * 1.5 - 90) * 4, (y * 1.5 - 60) * 4]; };
    const at: [number, number, number, number] = [1 / 4800, 0, 1 / 2800, 0], views = [{ picture: 'walk-1.jpg', at }] as never;
    const line = (from: [number, number], to: [number, number]) => Array.from({ length: 60 }, (_, n) => world([from[0] + (to[0] - from[0]) * n / 60, from[1] + (to[1] - from[1]) * n / 60]));
    const { lines, place } = await mapWalk(game, profile('godot'), { views, trail: [...line([1.5, 5.5], [4.5, 5.5]), null, ...line([4.5, 4.2], [7.8, 4.2])], stops: [] }, () => picture);
    expect(place).toEqual({ name: 'hall', file: 'maps/hall.json', wrong: ['hero-through'] });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('maps/hall.json is not named anywhere');
    expect(lines[1]).toMatch(/^hall: The hero walked through what the map calls solid: .* at 5,4 6,4 7,4\./u);
    await put('main.gd', 'var map = PixoMap.new("res://maps/hall.json")\n');
    expect(await mapWalk(game, profile('godot'), { views, trail: line([1.5, 5.5], [4.5, 5.5]), stops: [] }, () => picture)).toEqual({ lines: [], place: { name: 'hall', file: 'maps/hall.json', wrong: [] } });
    // Nobody has to be a hero for this: in a tower defence there is none.
    const guest = { name: 'guest', count: 3, through: [], ways: [line([4.5, 4.2], [7.8, 4.2]) as Array<[number, number]>] };
    expect((await mapWalk(game, profile('godot'), { views, trail: [], stops: [], others: [guest] }, () => picture)).lines).toEqual([expect.stringMatching(/^hall: Others walked through what the map calls solid: guest \(3\) for \d\d% of their way \(.+\)\./u)]);
    // No picture, nothing to say.
    expect(await mapWalk(game, profile('godot'), { views, trail: line([4.5, 4.2], [7.8, 4.2]), stops: [] }, () => null)).toEqual({ lines: [] });
    expect(JSON.parse(await readFile(path.join(game, 'maps/hall.json'), 'utf8'))).toEqual(map);
  });
});
