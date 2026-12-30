import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineProfile, GameLookReport, GameWebCaptureResult } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { burstStandsStill } from '../../src/game/playtest-look.js';
import { findUnplacedArt, unplacedArt } from '../../src/game/unplaced-art.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { runGameCli } from '../../src/game/verify-cli.js';

let root: string, projectDir: string, artifactDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-look-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); process.exitCode = undefined; await rm(root, { recursive: true, force: true }); });

const profile = (argv: string[], engine: EngineProfile['engine'], timeoutMs = 5000): EngineProfile => ({ detectorVersion: 1, engine, confidence: 'certain', evidence: ['package.json'], languages: [], assetRoots: [],
  importMetadata: 'none', commands: { run: { argv, cwd: '.', timeoutMs } }, tools: [], detectedAt: 0 });
const W = 640, H = 360;
/** Soft hills of light that get brighter towards the right end. With `around` they go on where they began. */
const wood = (x: number, y: number, wide: number, around: boolean) => { const turn = x / wide * Math.PI * 2; return 90 + 25 * Math.sin(turn * 3 + y / 40) + 18 * Math.sin(turn * 7 - y / 23) + (around ? 0 : 45 * x / wide); };
const picture = (at: (x: number, y: number) => number) => { const data = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const light = at(x, y); data.set([light * 0.4, light, light * 0.9], (y * W + x) * 3); } return sharp(data, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toBuffer(); };
const run = (moved: number, around = false) => picture((x, y) => wood((x + moved) % 500, y, 500, around));

const round = async (playtest: object, request: object = { fast: true, player: 'still', viewport: { width: W, height: H } }) => {
  const imageBase64 = (await picture(() => 90)).toString('base64');
  const captureWeb = vi.fn(async (_input: unknown): Promise<GameWebCaptureResult> => ({ status: 'passed', playtest: { completed: true, durationMs: 9000, played: true, fps: { min: 60, avg: 60, samples: 9 }, console: [], pageErrors: [],
    ...('fast' in request ? { states: [] } : {}), frames: [{ imageBase64, width: W, height: H, atMs: 5 }], ...playtest } }));
  return playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"], 'phaser'), projectDir, artifactDir, request, resolveTool: () => process.execPath, captureWeb });
};
const looks = async (around: boolean) => {
  const moved = [80, 150, 220, 290], frames = await Promise.all(moved.map(async (by, i) => ({ imageBase64: (await run(by, around)).toString('base64'), width: W, height: H, atMs: i * 1000, ...(i ? { label: `pixo-look#${i}` } : {}) })));
  return { frames, look: { notes: moved.map((by, i) => ({ atMs: i * 1000, lines: [{ kind: 'repeat', name: 'forest-bg', axis: 'x', at: 500 - by, tile: 500, open: [[0, H]] }] })), copies: [] } };
};

describe('a playtest whose background repeats', () => {
  it('says where the hard line stands, keeps it through registration, and does not keep the pictures it took for that', async () => {
    const result = await round(await looks(false)), { look } = result.playtest;
    expect(result.status).toBe('passed');
    expect(look).toMatchObject({ seams: [{ name: 'forest-bg', axis: 'x', seen: 4, of: 4 }], cuts: [], unplaced: [], still: [] });
    expect(result.playtest.frames).toHaveLength(1); expect(result.playtest).not.toHaveProperty('bursts');
    expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
    await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, look: { seams: 'many' } as unknown as GameLookReport } }, 'agent')).rejects.toThrow(/Invalid playtest/);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {}); vi.stubEnv('PIXO_TOOL_TOKEN', ''); vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json(result)));
    const cli = (...more: string[]) => runGameCli(['playtest', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456', '--fast', '--player', 'still', ...more]);
    await cli();
    expect(log.mock.calls.flat().join('\n')).toMatch(/Seen from outside:\n- forest-bg repeats and its ends do not meet: a hard line from top to bottom at x \d+/);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true); await cli('--json');
    const { notes } = JSON.parse(out.mock.calls.map(([text]) => String(text)).join('')) as { notes: string[] }; out.mockRestore();
    expect(notes[0]).toMatch(/^forest-bg repeats/);
  });
  it('says nothing when the ends meet, or when the page tells nonsense', async () => {
    expect((await round(await looks(true))).playtest).not.toHaveProperty('look');
    const wrong = await round({ look: { notes: [{ atMs: 5, lines: [{ kind: 'cut', copy: 1, side: 'left', place: [0, 1, 2, 3], name: 'a', axis: 'x', at: 100, tile: 5, open: [[0, 300]] }] }], copies: [[1, 'AAAA']] } });
    expect(wrong.status).toBe('passed'); expect(wrong.playtest).not.toHaveProperty('look');
  });
});

describe('a playtest whose words cannot be read', () => {
  // Letters of three strokes up and three across, in cream on a dark ground.
  const letters = (left: number, top: number, wide: number) => (x: number, y: number) => x >= left && x < left + wide && y >= top && y < top + 18 && ((x - left) % 21 % 8 < 2 || (y - top) % 8 < 2) && (x - left) % 21 < 18;
  const words = async (top: number) => { const here = letters(200, top, 102); return { frames: [{ imageBase64: (await picture((x, y) => here(x, y) ? 230 : 40)).toString('base64'), width: W, height: H, atMs: 5000 }],
    look: { notes: [{ atMs: 5000, lines: [], texts: [{ words: 'DRAW1', rows: [[200, top, 302, top + 18] as [number, number, number, number]], colour: [92, 230, 207] as [number, number, number], rim: 0, stood: 900, fixed: true, open: true }] }], copies: [] } }; };
  it('says which the edge of the screen cuts off, and keeps that through registration', async () => {
    const result = await round(await words(H - 10)); expect(result.status).toBe('passed');
    expect(result.playtest.look).toEqual({ seams: [], cuts: [], unplaced: [], still: [], texts: [{ kind: 'edge', side: 'lower', words: 'DRAW1', at: [251, H - 1], atMs: 5000, seen: 1, of: 1 }] });
    expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  });
  it('says nothing about words that stand on the screen', async () => { expect((await round(await words(200))).playtest).not.toHaveProperty('look'); });
  it('says which lie on the painted frame of their plate, with the picture of that plate from the page', async () => {
    // A dark rim, a light line and a dark middle, 160 x 48, drawn at its own size with its left end at 190.
    const [wide, high] = [160, 48], paint = (x: number, y: number) => { const deep = Math.min(x, y, wide - 1 - x, high - 1 - y); return deep < 3 ? 15 : deep < 8 ? 160 : 40; };
    const art = Buffer.alloc(wide * high * 4); for (let i = 0; i < wide * high; i++) { const light = paint(i % wide, Math.floor(i / wide)); art.set([light * 0.4, light, light * 0.9, 255], i * 4); }
    const plate = (await sharp(art, { raw: { width: wide, height: high, channels: 4 } }).png().toBuffer()).toString('base64');
    const shown = async (left: number, copy = plate) => { const here = letters(left, 200, 102); return round({ frames: [{ imageBase64: (await picture((x, y) => here(x, y) ? 230 : x >= 190 && x < 190 + wide && y >= 185 && y < 185 + high ? paint(x - 190, y - 185) : 90)).toString('base64'), width: W, height: H, atMs: 5000 }],
      look: { notes: [{ atMs: 5000, lines: [], texts: [{ words: 'DRAW1', rows: [[left, 200, left + 102, 218] as [number, number, number, number]], colour: [92, 230, 207] as [number, number, number], rim: 0, stood: 900, fixed: true, open: true,
        plate: { name: 'hud_pill', copy: 1, x: [190, 190, 350, 350], y: [185, 185, 233, 233], slice: [0, 1, 0, 1], unit: 0.5, grows: [false, false], font: [48, 0.5], pin: [0.5, 0.5], wraps: false } }] }], copies: [[1, copy]] } }); };
    const result = await shown(246); expect(result.status).toBe('passed'); const told = result.playtest.look!.texts!;
    expect(told).toMatchObject([{ kind: 'plate', words: 'DRAW1', plate: { name: 'hud_pill', off: [{ side: 'right' }] } }]);
    expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
    expect((await shown(219)).playtest).not.toHaveProperty('look'); expect((await shown(246, 'AAAA')).playtest.look?.texts?.some(({ kind }) => kind === 'plate') ?? false).toBe(false);
  });
});

describe('a burst', () => {
  const film = async (at: (i: number) => (x: number, y: number) => number) => Promise.all(Array.from({ length: 12 }, (_, i) => picture(at(i))));
  const menu = (x: number, y: number) => x > 200 && x < 440 && y > 90 && y < 270 ? 200 : wood(x, y, 500, true) * 0.4;
  it('in which nothing changes is told, as when it films the pause menu', async () => {
    expect(await burstStandsStill(await film(() => menu))).toBe(true);
    const pictures = await film(() => menu), result = await round({ frames: [...pictures.map((image, i) => ({ imageBase64: image.toString('base64'), width: W, height: H, atMs: 3000 + i * 100, label: `big-hit#${i + 1}` })), { imageBase64: pictures[0]!.toString('base64'), width: W, height: H, atMs: 9000 }] },
      { script: [{ key: 'Escape', press: true }, { burst: 'big-hit' }, { wait: 1500 }] });
    expect(result.playtest).toMatchObject({ bursts: [{ name: 'big-hit' }], look: { seams: [], still: [{ burst: 'big-hit', pictures: 12, atMs: 3000 }] } });
  });
  it('with a small hero that walks, or one that breathes, is a moment', async () => {
    expect(await burstStandsStill(await film(i => (x, y) => Math.hypot(x - 100 - i * 6, y - 200) < 9 ? 250 : menu(x, y)))).toBe(false);
    expect(await burstStandsStill(await film(i => (x, y) => Math.abs(x - 320) < 20 && y > 200 - 3 * Math.sin(i / 2) && y < 290 ? 250 : wood(x, y, 500, true)))).toBe(false);
  });
});

describe('art that is loaded and never shown', () => {
  const pictures = ['public/assets/props/fall-trunk-a.png', 'public/assets/props/lamp.png', 'public/assets/bg/forest.png'];
  const list = (rows: string) => ({ file: 'src/assets.ts', text: `export const IMAGES: Array<{ key: string; url: string }> = [\n${rows}\n];\n` });
  const trunk = "  { key: 'prop-fall-trunk-a', url: 'assets/props/fall-trunk-a.png' },", lamp = "  { key: 'prop-lamp', url: 'assets/props/lamp.png' },";
  const boot = { file: 'src/boot.ts', text: "import {\n  IMAGES,\n} from './assets';\nfor (const img of IMAGES) {\n  this.load.image(img.key, img.url);\n}\n" };
  const game = (text: string) => ({ file: 'src/game.ts', text });
  it('is named with the line that loads it', () => {
    // r2-escape-run, 2026-12-30: brown bars drawn in code stood where the two painted trunks belong.
    expect(findUnplacedArt([list(`${trunk}\n${lamp}`), boot, game("this.add.image(0, 0, 'prop-lamp'); g.fillRoundedRect(0, 0, 38, 200, 12);")], pictures))
      .toEqual([{ name: 'prop-fall-trunk-a', picture: pictures[0], file: 'src/assets.ts', line: 2 }]);
    expect(findUnplacedArt([{ file: 'src/boot.ts', text: "this.load.image('backdrop', 'assets/bg/forest.png');" }], pictures)).toMatchObject([{ name: 'backdrop', line: 1 }]);
    expect(findUnplacedArt([{ file: 'game/hud.gd', text: 'extends Control\nconst DIVIDER := preload("res://art/divider.png")\nconst FRAME := preload("res://art/frame.png")\nfunc _draw():\n    draw_texture(FRAME, Vector2.ZERO)\n' }], ['art/divider.png', 'art/frame.png'])).toMatchObject([{ name: 'DIVIDER', line: 2 }]);
    expect(findUnplacedArt([{ file: 'ui/pick.gd', text: 'func _load():\n    var paths := {\n        "divider": "res://art/divider.png",\n        "frame": "res://art/frame.png",\n    }\n    for k in paths:\n        _tex[k] = load(paths[k])\nfunc _build():\n    panel(_tex["frame"])\n' }], ['art/divider.png', 'art/frame.png'])).toMatchObject([{ name: 'divider', line: 3 }]);
  });
  it('is not named when the game could still show it', () => {
    for (const other of [
      game('this.add.image(0, 0, `prop-fall-trunk-${side}`);'), game("this.add.image(0, 0, 'prop-fall-trunk-' + side);"), game("this.add.image(0, 0, kind + '-' + side); const kinds = ['prop-fall-trunk'];"),
      game("for (const { key } of IMAGES) gallery.add(this.add.image(0, 0, key));"), { file: 'public/level.json', text: '{"things":[{"art":"prop-fall-trunk-a"}]}' }, game("const FALL_TRUNK_A = 1; show('PROP_FALL_TRUNK_A');"),
    ]) expect(findUnplacedArt([list(trunk), boot, other], pictures), other.text).toEqual([]);
    // A row with a place is read by the game itself, a file that is not there is another fault, and a list that nobody loads is no list of pictures.
    expect(findUnplacedArt([list("  { key: 'prop-fall-trunk-a', url: 'assets/props/fall-trunk-a.png', x: 40, y: 90 },"), boot], pictures)).toEqual([]);
    expect(findUnplacedArt([list(trunk), boot], [])).toEqual([]);
    expect(findUnplacedArt([list(trunk), game('for (const card of IMAGES) deal(card);')], pictures)).toEqual([]);
  });
  it('is looked for in the project, and not in its checks', async () => {
    const write = async (file: string, text: string | Buffer) => { await mkdir(path.dirname(path.join(projectDir, file)), { recursive: true }); await writeFile(path.join(projectDir, file), text); };
    await write('package.json', '{"dependencies":{"phaser":"3.90.0"}}'); await write(pictures[0]!, await picture(() => 90)); await write('src/assets.ts', list(trunk).text); await write('src/boot.ts', boot.text); await write('checks/view.ts', "expect('prop-fall-trunk-a')");
    expect(await unplacedArt(projectDir, profile(['pnpm', 'dev'], 'phaser'))).toEqual([{ name: 'prop-fall-trunk-a', picture: pictures[0], file: 'src/assets.ts', line: 2 }]);
  });
});

// The real engine, on a hidden desktop. The paintings are made in the scene.
const SCENE = `extends Node2D
var way := 0.0
var layer: Node
func wood(wide: int, around: bool) -> ImageTexture:
    var picture := Image.create(wide, 720, false, Image.FORMAT_RGBA8)
    for x in wide:
        for y in 720:
            var turn := float(x) / wide * TAU
            var light := 0.35 + 0.1 * sin(turn * 3 + y / 80.0) + 0.07 * sin(turn * 7 - y / 46.0) + (0.0 if around else 0.18 * x / wide)
            picture.set_pixel(x, y, Color(light * 0.4, light, light * 0.9))
    return ImageTexture.create_from_image(picture)
func wave() -> ImageTexture:
    var picture := Image.create(300, 400, false, Image.FORMAT_RGBA8)
    for y in range(20, 400):
        for x in int(120 + 80 * sin(y / 18.0) + y * 0.2 + 15 * sin(y * 1.7)):
            picture.set_pixel(x, y, Color(0.2 + 0.2 * absf(sin(y / 14.0 + x / 60.0)), 0.3 + 0.4 * absf(sin(y / 14.0 + x / 60.0)), 0.6))
    return ImageTexture.create_from_image(picture)
func bust(feet := false) -> ImageTexture:
    var picture := Image.create(200, 200, false, Image.FORMAT_RGBA8)
    for y in range(10, 200):
        var half: float = sqrt(maxf(0, 1600 - (y - 50) ** 2)) if y < 90 else 40 + 45 * minf(1, (y - 90) / 60.0) + 4 * sin(y)
        for x in 200:
            if absf(x - 100) < half and not (feet and y > 150 + 45 * absf(sin(x / 13.0))):
                picture.set_pixel(x, y, Color(0.47 + 0.27 * sin(x / 7.0), 0.27 + 0.16 * sin(x / 11.0 + y / 40.0), 0.24 + 0.12 * sin(x / 5.0)))
    return ImageTexture.create_from_image(picture)
func ring() -> ImageTexture:
    var picture := Image.create(100, 100, false, Image.FORMAT_RGBA8)
    for y in 100:
        for x in 100:
            var away := Vector2(x - 50, y - 50).length()
            if away < 44:
                picture.set_pixel(x, y, Color(0.6, 0.4, 0.2) if away > 37 else Color(0.95, 0.85, 0.65))
    return ImageTexture.create_from_image(picture)
func portrait(id: String, texture: Texture2D, at: Vector2) -> void:
    var one := TextureRect.new()
    one.name = id
    one.texture = texture
    one.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
    one.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
    one.position = at
    one.size = Vector2(96, 72)
    add_child(one)
func wall(from: float, to: float, colour: Color) -> void:
    var one := Polygon2D.new()
    one.polygon = PackedVector2Array([Vector2(0, from), Vector2(1280, from), Vector2(1280, to), Vector2(0, to)])
    one.color = colour
    add_child(one)
func sprite(id: String, texture: Texture2D, at: Vector2, parent: Node = self) -> Sprite2D:
    var one := Sprite2D.new()
    one.name = id
    one.texture = texture
    one.centered = false
    one.position = at
    parent.add_child(one)
    return one
func _ready() -> void:
    SETUP
func _process(delta: float) -> void:
    way += delta * 90
    MOVE
func openpixo_state() -> Dictionary:
    return {"phase": "playing", "way": way}
`;
const godot = async (setup: string[], move: string, files: Record<string, string> = {}) => {
  const write = (name: string, text: string) => writeFile(path.join(projectDir, name), text);
  await write('project.godot', 'config_version=5\n[application]\nconfig/name="Wood"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await write('main.tscn', '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await write('main.gd', SCENE.replace('SETUP', setup.join('\n    ')).replace('MOVE', move));
  for (const [name, text] of Object.entries(files)) await write(name, text);
  const result = await playtestGame({ profile: profile(['godot', '--path', '.'], 'godot', 60_000), projectDir, artifactDir, request: { fast: true, durationMs: 12_000, player: 'onward' }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toBe(''); expect(result.playtest.pageErrors).toEqual([]);
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  expect((await readdir(projectDir)).filter(name => !name.startsWith('.')).sort()).toEqual(['main.gd', 'main.tscn', 'project.godot', ...Object.keys(files)].sort());
  expect(result.playtest.frames.every(frame => !frame.label?.startsWith('pixo-look'))).toBe(true);
  return result.playtest.look;
};
const parallax = (around: boolean) => ['layer = Parallax2D.new()', 'layer.repeat_size = Vector2(1000, 0)', 'layer.repeat_times = 3', 'add_child(layer)', `sprite("Wood", wood(1000, ${around}), Vector2.ZERO, layer)`];
const region = (around: boolean) => [`layer = sprite("Wood", wood(1000, ${around}), Vector2.ZERO)`, 'layer.texture_repeat = CanvasItem.TEXTURE_REPEAT_ENABLED', 'layer.region_enabled = true', 'layer.region_rect = Rect2(0, 0, 1280, 720)'];
// Paintings of one place, each 16 px over the one before it. Those that go round show the same there.
const parts = (around: boolean) => ['layer = Node2D.new()', 'add_child(layer)', `var once := wood(1264, ${around}).get_image()`, 'var wide := Image.create(1280, 720, false, Image.FORMAT_RGBA8)', 'wide.blit_rect(once, Rect2i(0, 0, 1264, 720), Vector2i.ZERO)', 'wide.blit_rect(once, Rect2i(0, 0, 16, 720), Vector2i(1264, 0))', 'if not ' + around + ':', '    wide.blit_rect(once, Rect2i(1248, 0, 16, 720), Vector2i(1264, 0))',
  'for i in 4:', '    sprite("Wood" + str(i + 1), ImageTexture.create_from_image(wide), Vector2(i * 1264, 0), layer)'];
const row = (around: boolean) => ['layer = Node2D.new()', 'add_child(layer)', `var art := wood(1000, ${around})`, 'for i in 4:', '    sprite("Wood" + str(i + 1), art, Vector2(i * 1000, 0), layer)'];
describe.runIf(process.env.PIXO_TEST_GODOT)('a Godot game whose background repeats', () => {
  it.each([['a Parallax2D', parallax, 'layer.scroll_offset.x = -way'], ['a region with texture_repeat', region, 'layer.region_rect.position.x = way'], ['sprites in a row', row, 'layer.position.x = -way']] as const)('as %s: the line is told, and nothing when the ends meet', { timeout: 120_000 }, async (_name, setup, move) => {
    const look = await godot(setup(false), move);
    expect(look?.seams).toMatchObject([{ axis: 'x' }]); expect(look!.seams[0]!.seen).toBeGreaterThanOrEqual(3); expect(look!.cuts).toEqual([]);
    await rm(path.join(projectDir, '.godot'), { recursive: true, force: true });
    expect(await godot(setup(true), move)).toBeUndefined();
  });
  it('tells words that the edge cuts off or that lie over each other, and none that scroll in a frame or lie under a page', { timeout: 120_000 }, async () => {
    const label = (id: string, words: string, x: number, y: number, more: string[] = []) => [`var ${id} := Label.new()`, `${id}.text = "${words}"`, `${id}.position = Vector2(${x}, ${y})`, `${id}.add_theme_font_size_override("font_size", 28)`, ...more, `${more.length ? 'frame' : 'self'}.add_child(${id})`];
    const calm = ['RenderingServer.set_default_clear_color(Color(0.1, 0.1, 0.12))', ...label('title', 'Forge', 80, 60), ...label('under', 'Settings', 700, 300), 'var page := Panel.new()', 'page.position = Vector2(680, 280)', 'page.size = Vector2(300, 100)', 'var paper := StyleBoxFlat.new()', 'paper.bg_color = Color(0.2, 0.2, 0.25)', 'page.add_theme_stylebox_override("panel", paper)', 'add_child(page)', ...label('above', 'Sound', 710, 306),
      'var frame := Control.new()', 'frame.position = Vector2(80, 200)', 'frame.size = Vector2(300, 60)', 'frame.clip_contents = true', 'add_child(frame)', ...label('row', 'A long list', 0, 44, ['row.z_index = 0'])];
    expect(await godot(calm, 'pass')).toBeUndefined();
    await rm(path.join(projectDir, '.godot'), { recursive: true, force: true });
    const look = await godot([...calm, 'var card := RichTextLabel.new()', 'card.bbcode_enabled = true', 'card.fit_content = true', 'card.text = "Draw one card"', 'card.add_theme_font_size_override("normal_font_size", 28)', 'card.position = Vector2(300, 696)', 'card.size = Vector2(400, 40)', 'add_child(card)', ...label('health', 'Health 240', 900, 500), ...label('blow', 'Block 18', 960, 510)], 'pass');
    expect(look?.texts).toHaveLength(2);
    expect(look!.texts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'edge', side: 'lower', words: 'Draw one card' }), expect.objectContaining({ kind: 'over', words: 'Health 240', other: 'Block 18' })]));
  });
  it('tells words on the painted frame of their plate, also when that is made while the game runs', { timeout: 120_000 }, async () => {
    const plate = ['var image := Image.create(120, 60, false, Image.FORMAT_RGBA8)', 'for x in 120:', '    for y in 60:', '        var deep := mini(mini(x, y), mini(119 - x, 59 - y))', '        image.set_pixel(x, y, Color(0.1, 0.05, 0.03) if deep < 4 else Color(0.95, 0.7, 0.2) if deep < 12 else Color(0.27, 0.16, 0.1))', 'var art := ImageTexture.create_from_image(image)', 'RenderingServer.set_default_clear_color(Color(0.2, 0.4, 0.25))'];
    const style = (id: string, inner: number) => [`var ${id} := StyleBoxTexture.new()`, `${id}.texture = art`, `${id}.set_texture_margin_all(16)`, `${id}.set_content_margin_all(${inner})`];
    const pill = (id: string, words: string, y: number, inner: number) => [...style(`${id}_style`, inner), `var ${id} := PanelContainer.new()`, `${id}.add_theme_stylebox_override("panel", ${id}_style)`, `${id}.position = Vector2(100, ${y})`, `var ${id}_words := Label.new()`, `${id}_words.text = "${words}"`, `${id}_words.add_theme_font_size_override("font_size", 28)`, `${id}.add_child(${id}_words)`, `add_child(${id})`];
    const sell = (id: string, words: string, y: number, inner: number) => [...style(`${id}_style`, inner), `var ${id} := Button.new()`, `${id}.add_theme_stylebox_override("normal", ${id}_style)`, `${id}.text = "${words}"`, `${id}.add_theme_font_size_override("font_size", 28)`, `${id}.position = Vector2(500, ${y})`, `add_child(${id})`];
    const sign = (id: string, words: string, y: number) => [`var ${id} := TextureRect.new()`, `${id}.name = "Sign"`, `${id}.texture = art`, `${id}.expand_mode = TextureRect.EXPAND_IGNORE_SIZE`, `${id}.position = Vector2(900, ${y})`, `${id}.size = Vector2(240, 120)`, `var ${id}_words := Label.new()`, `${id}_words.text = "${words}"`, `${id}_words.add_theme_font_size_override("font_size", 40)`, `${id}_words.size = ${id}.size`, `${id}_words.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER`, `${id}_words.vertical_alignment = VERTICAL_ALIGNMENT_CENTER`, `${id}.add_child(${id}_words)`, `add_child(${id})`];
    expect(await godot([...plate, ...pill('good', 'Build here', 100, 20), ...sell('fair', 'Sell now', 100, 20), ...sign('small', 'Evening', 100)], 'pass')).toBeUndefined();
    await rm(path.join(projectDir, '.godot'), { recursive: true, force: true });
    const look = await godot([...plate, ...pill('tight', 'Build here', 300, 5), ...sell('narrow', 'Sell now', 300, 5), ...sign('wide', 'Evening is near', 300)], 'pass'), told = look!.texts!.filter(({ kind }) => kind === 'plate').flatMap(({ words, plate }) => [{ words, ...plate! }, ...plate!.others ?? []]);
    expect(told.map(({ words }) => words).sort()).toEqual(['Build here', 'Evening is near', 'Sell now']); expect(look!.texts!.filter(({ kind }) => kind !== 'plate')).toEqual([]);
    for (const one of told) expect(one.off[0]!.side, one.words).toBe('wide');
  });
  it('is silent about the plates of the starter, which keep their size, and tells words that are pushed onto their frame', { timeout: 120_000 }, async () => {
    const files = { 'painted_frame.gd': (await readFile(path.join(import.meta.dirname, '../../../../game-templates/godot4-2d/files/ui/painted_frame.gd'), 'utf8')) };
    const scene = ['var image := Image.create(240, 120, false, Image.FORMAT_RGBA8)', 'for x in 240:', '    for y in 120:', '        var out := Vector2(maxf(maxf(60.0 - x, x - 179.0), 0), y - 59.5).length()', '        var deep := 60.0 - out', '        if deep > 0:', '            image.set_pixel(x, y, Color(0.1, 0.05, 0.03) if deep < 6 else Color(0.95, 0.7, 0.2) if deep < 14 else Color(0.27, 0.16, 0.1))', 'var art := ImageTexture.create_from_image(image)', 'RenderingServer.set_default_clear_color(Color(0.2, 0.4, 0.25))',
      'var frame := load("res://painted_frame.gd")', 'layer = frame.around(art, "Dark in 1:10", Vector2(180, 52))', 'layer.position = Vector2(100, 100)', 'add_child(layer)', 'var line := HBoxContainer.new()', 'for words in ["40", "2", "8", "100"]:', '    var one := Label.new()', '    one.text = words', '    one.add_theme_font_size_override("font_size", 28)', '    line.add_child(one)', 'var goods: Control = frame.around(art, line, Vector2(0, 40))', 'goods.position = Vector2(100, 300)', 'add_child(goods)', 'var page: Control = frame.around(art, "As large as its words")', 'page.position = Vector2(100, 500)', 'add_child(page)'];
    expect(await godot(scene, 'pass', files)).toBeUndefined();
    await rm(path.join(projectDir, '.godot'), { recursive: true, force: true });
    const look = await godot(scene, 'layer.content.position.x = 50', files);
    expect(look?.texts).toMatchObject([{ kind: 'plate', words: 'Dark in 1:10', plate: { off: [{ side: 'right' }] } }]); expect(look!.texts![0]!.plate).not.toHaveProperty('grows');
  });
  it('tells paintings of one place that lie over each other a little and do not meet, by both their names', { timeout: 120_000 }, async () => {
    const look = await godot(parts(false), 'layer.position.x = -way');
    expect(look?.seams).toMatchObject([{ name: 'Wood2', beside: 'Wood1', axis: 'x' }]);
    await rm(path.join(projectDir, '.godot'), { recursive: true, force: true });
    expect(await godot(parts(true), 'layer.position.x = -way')).toBeUndefined();
  });
  it('tells figures that end at the waist in the open, and none that end where the floor begins, stand on their feet or are small on a plain wall', { timeout: 120_000 }, async () => {
    const room = ['wall(0, 720, Color(0.25, 0.25, 0.55))', 'wall(420, 720, Color(0.9, 0.7, 0.45))'];
    const look = await godot([...room, 'sprite("Fox", bust(), Vector2(300, 260))', 'sprite("Owl", bust(), Vector2(700, 220))', 'sprite("Crab", bust(true), Vector2(1000, 300))', 'for i in 3:', '    sprite("Ring" + str(i + 1), ring(), Vector2(38 + i * 110, 594))', '    portrait("Follower" + str(i + 1), bust(), Vector2(40 + i * 110, 600))', 'portrait("Stamp", bust(), Vector2(700, 580))'], 'pass');
    expect(look?.cuts.map(({ name, side, x, at, others }) => [name, side, x, Math.round(at / 10), others])).toEqual(expect.arrayContaining([['Fox', 'bottom', 400, 46, undefined], ['Follower1', 'bottom', 88, 67, ['Follower2', 'Follower3']]])); expect(look?.cuts).toHaveLength(2);
  });
  it('tells a wave whose back was cut off, and no panel, letterbox or whole background', { timeout: 120_000 }, async () => {
    const calm = ['sprite("Sky", wood(1280, true), Vector2.ZERO)', 'var panel := Panel.new()', 'panel.position = Vector2(500, 200)', 'panel.size = Vector2(300, 300)', 'add_child(panel)', 'var bar := ColorRect.new()', 'bar.color = Color.BLACK', 'bar.size = Vector2(120, 720)', 'add_child(bar)'];
    expect(await godot(calm, 'pass')).toBeUndefined();
    const look = await godot([...calm, 'layer = sprite("Wave", wave(), Vector2(200, 300))'], 'layer.position.x = 200 + 20 * sin(way / 60)');
    expect(look).toMatchObject({ seams: [], cuts: [{ name: 'Wave', side: 'left' }] });
  });
});
