import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findGameShippingNotes, godotWindowNote } from '../../src/game/shipping/index.js';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../game-templates');
let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'op-shipping-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const put = async (file: string, contents: string | Buffer = '') => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), contents);
};
/** Noise does not compress, so a few of these pass the size below which nobody notices. */
const picture = (width: number, height = width) => sharp(Buffer.from(Array.from({ length: width * height * 3 }, () => Math.floor(Math.random() * 256))),
  { raw: { width, height, channels: 3 } }).png().toBuffer();
const project = (settings = '', features = '"4.7", "Forward Plus"') =>
  `config_version=5\n\n[application]\n\nconfig/name="t"\nconfig/features=PackedStringArray(${features})\n\n[display]\n\n${settings}\n`;
const notes = (engine: 'godot' | 'phaser' = 'godot') => findGameShippingNotes(root, engine);

it('finds nothing in the shipped starters', async () => {
  const starters = (await readdir(TEMPLATES, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  expect(starters.length).toBeGreaterThan(3);
  for (const starter of starters) {
    const files = path.join(TEMPLATES, starter, 'files');
    expect(await findGameShippingNotes(files, starter.startsWith('godot') ? 'godot' : 'phaser'), starter).toEqual([]);
  }
});

describe('the window of a Godot game', () => {
  const window = (width: number, height: number, rest: string) => godotWindowNote(project(`window/size/viewport_width=${width}\nwindow/size/viewport_height=${height}\n${rest}`));
  const INTEGER = 'window/stretch/mode="canvas_items"\nwindow/stretch/scale_mode="integer"';

  it('names the screens on which a game that grows in whole steps is cut off or small', () => {
    // 堕天, 2026-12-29. Its owner plays on 2560x1440.
    expect(window(1920, 1080, INTEGER)).toEqual({ kind: 'window', setting: 'integer',
      cutOff: { screen: [1366, 768], percent: 49 }, small: { screen: [2560, 1440], percent: 56 } });
    expect(window(1280, 720, INTEGER)).toMatchObject({ small: { screen: [1920, 1080], percent: 44 } });
  });

  it('leaves pixel art alone whose size fits the screens in whole steps', () => {
    expect(window(640, 360, INTEGER)).toBeNull();
    expect(window(320, 180, INTEGER.replace('canvas_items', 'viewport'))).toBeNull();
  });

  it('leaves a game alone that grows freely, and names one that does not grow at all', () => {
    expect(window(1920, 1080, 'window/stretch/mode="canvas_items"\nwindow/stretch/aspect="keep"')).toBeNull();
    expect(window(1280, 720, '')).toEqual({ kind: 'window', setting: 'off', small: { screen: [2560, 1440], percent: 50 } });
    // Without a size Godot takes 1152x648.
    expect(godotWindowNote(project())).toMatchObject({ setting: 'off', small: { percent: 45 } });
    expect(godotWindowNote('config_version=4\n')).toBeNull();
  });

  it('says nothing when the game sets the scale itself', async () => {
    await put('project.godot', project('window/size/viewport_width=1280\nwindow/size/viewport_height=720'));
    expect(await notes()).toMatchObject([{ kind: 'window' }]);
    await put('autoload/screen.gd', 'func _ready():\n\tget_window().content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS\n');
    expect(await notes()).toEqual([]);
  });
});

describe('sheets that ship beside the pictures cut from them', () => {
  const FIT = 'window/stretch/mode="canvas_items"';
  beforeEach(async () => {
    await put('project.godot', project(FIT));
    await put('game/hero.gd', 'func show(state, n):\n\ttexture = load("res://art/hero/%s-%d.png" % [state, n])\n');
    await put('art/hero/attack-1.png', await picture(1024));
    for (let i = 1; i <= 4; i++) await put(`art/hero/attack-1-${i}.png`, await picture(64));
  });

  it('names them with their size', async () => {
    expect(await notes()).toEqual([{ kind: 'uncut-sheets', count: 1, megabytes: 3, example: 'art/hero/attack-1.png', pieces: 4 }]);
  });

  it('knows those Godot already leaves out', async () => {
    await put('art/hero/attack-1.png.import', '[remap]\n\nimporter="skip"\n');
    expect(await notes()).toEqual([]);
    await put('art/hero/attack-1.png.import', '[remap]\n\nimporter="texture"\n');
    expect(await notes()).toHaveLength(1);
    await put('art/hero/.gdignore');
    expect(await notes()).toEqual([]);
  });

  it('takes a picture the game names for one it shows', async () => {
    await put('game/title.tscn', '[ext_resource type="Texture2D" path="res://art/hero/attack-1.png" id="1"]\n');
    expect(await notes()).toEqual([]);
  });

  it('leaves a portrait beside frames of its own size, and a few small files, alone', async () => {
    await put('art/hero/attack-1.png', await picture(64));
    expect(await notes()).toEqual([]);
    await put('art/hero/attack-1.png', await picture(200));
    expect(await notes()).toEqual([]);
  });

  it('looks at what a web game serves', async () => {
    await put('src/main.ts', 'this.load.image("hero", `assets/hero-${n}.png`);');
    await put('art/run.png', await picture(1024)); await put('art/run-1.png', await picture(64)); await put('art/run-2.png', await picture(64));
    expect(await notes('phaser')).toEqual([]);
    await put('public/assets/run.png', await picture(1024)); await put('public/assets/run-1.png', await picture(64)); await put('public/assets/run-2.png', await picture(64));
    expect(await notes('phaser')).toEqual([{ kind: 'uncut-sheets', count: 1, megabytes: 3, example: 'public/assets/run.png', pieces: 2 }]);
  });
});

describe('pictures a game loads from working folders', () => {
  beforeEach(async () => { await put('project.godot', project('window/stretch/mode="canvas_items"')); });

  it('names the places in the game', async () => {
    await put('references/堕天/img/town.png', 'x'); await put('derived/iso-cut/well.png', 'x'); await put('concept/pause.png', 'x');
    await put('game/town.gd', 'const TOWN = preload("res://references/堕天/img/town.png")\nfunc piece(id):\n\treturn load("res://derived/iso-cut/%s.png" % id)\n');
    await put('ui/pause.tscn', '[ext_resource type="Texture2D" path="res://concept/pause.png" id="1"]\n');
    expect(await notes()).toEqual([{ kind: 'working-files', count: 3, examples: [
      { file: 'game/town.gd', line: 1, path: 'references/堕天/img/town.png' }, { file: 'game/town.gd', line: 3, path: 'derived/iso-cut/' },
      { file: 'ui/pause.tscn', line: 1, path: 'concept/pause.png' }] }]);
  });

  it('finds names the game puts together, and the pieces of a map', async () => {
    await put('concept/screen-pause.png', 'x'); await put('derived/iso-cut/well/well.png', 'x');
    await put('ui/art.gd', 'func art(key):\n\treturn load("res://concept/screen-"+key+".png")\n');
    await put('maps/town.json', '{ "props": [\n  { "art": "derived/iso-cut/well/well.png",\n    "source": "derived/iso-cut/well/well.png" } ] }');
    expect(await notes()).toEqual([{ kind: 'working-files', count: 2, examples: [
      { file: 'maps/town.json', line: 2, path: 'derived/iso-cut/well/well.png' }, { file: 'ui/art.gd', line: 2, path: 'concept/' }] }]);
  });

  it('leaves checks, comments, notes and folders that are gone alone', async () => {
    await put('concept/shop.png', 'x');
    await put('checks/shop.gd', 'const WANTED = "res://concept/shop.png"\n');
    await put('README.md', 'The shop follows res://concept/shop.png\n');
    await put('game/shop.gd', '# Follows res://concept/shop.png\nconst OLD = "res://derived/shop.png"\n');
    expect(await notes()).toEqual([]);
  });

  it('finds what a web game would miss once it is built', async () => {
    await put('concept/pause.png', 'x'); await put('public/concept/title.png', 'x'); await put('concept/title.png', 'x');
    await put('src/visuals.json', '{"target": "concept/pause.png"}');
    await put('src/menu.ts', "this.load.image('title', 'concept/title.png');\nthis.load.image('pause', '/concept/pause.png');\n");
    expect(await notes('phaser')).toEqual([{ kind: 'working-files', count: 1, examples: [{ file: 'src/menu.ts', line: 2, path: 'concept/pause.png' }] }]);
  });
});

it('gives new Godot games a place for design pictures that never ships', async () => {
  for (const starter of (await readdir(TEMPLATES)).filter(name => name.startsWith('godot'))) {
    for (const folder of ['concept', 'references']) expect(await readFile(path.join(TEMPLATES, starter, 'files', folder, '.gdignore'), 'utf8'), starter).toBe('');
  }
});
