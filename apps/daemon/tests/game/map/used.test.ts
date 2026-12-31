import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { unusedMaps } from '../../../src/game/map/used.js';
import { piece, yard } from './places.js';

let game: string;
beforeEach(async () => { game = await mkdtemp(path.join(tmpdir(), 'pixo-used-')); });
afterEach(async () => { await rm(game, { recursive: true, force: true, maxRetries: 3 }); });
const put = async (file: string, value: unknown) => { const full = path.join(game, file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, typeof value === 'string' ? value : JSON.stringify(value)); };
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
