import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { gameDrawingFaults, parseGamePlaytestRequest, type EngineProfile, type GameDrawing, type GameDrawingFault } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { godotFastArgs } from '../../src/game/playtest-godot-fast.js';
import { godotMovieArgs } from '../../src/game/playtest-godot.js';
import { godotMovieSamples, prepareGodotPlayback } from '../../src/game/playtest-godot-input.js';
import { godotMovieFile, godotMovieFrames, readGodotMovieFrame } from '../../src/game/playtest-godot-movie.js';
import { verifyGame } from '../../src/game/verify.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { godotSmokeRunner } from './godot-smoke.js';

const GODOT = process.env.PIXO_TEST_GODOT;
const TARGET = 'concept/screen-camp.png';
const svg = (inside: string, width: number, height: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`);
const HERO = `<path d="M60 296 L48 190 L10 206 L20 120 L70 96 L64 44 L104 8 L150 30 L158 92 L214 60 L232 74 L176 150 L190 296 Z" fill="#3d5a8c" stroke="#0e1420" stroke-width="7"/>
  <circle cx="108" cy="58" r="30" fill="#e8b48a" stroke="#0e1420" stroke-width="5"/><path d="M72 120 L166 112 L172 176 L66 184 Z" fill="#b33a2e" stroke="#0e1420" stroke-width="5"/>
  <path d="M78 200 L112 290 M150 196 L146 290" stroke="#e6d27a" stroke-width="9"/><path d="M168 92 L226 64" stroke="#d8dee8" stroke-width="12"/>`;
const CHEST = `<rect x="6" y="50" width="180" height="130" rx="14" fill="#8a5527" stroke="#24140a" stroke-width="8"/><path d="M10 92 H182 M52 54 V176 M140 54 V176" stroke="#e2b64a" stroke-width="10"/>
  <circle cx="96" cy="104" r="17" fill="#f7e08a" stroke="#24140a" stroke-width="6"/>`;
const FIELD = Array.from({ length: 240 }, (_, i) => { const x = i % 20 * 66 + (Math.floor(i / 20) % 2) * 30, y = Math.floor(i / 20) * 62;
  return `<ellipse cx="${x}" cy="${y}" rx="${18 + i % 7 * 3}" ry="${10 + i % 5 * 2}" fill="${['#4a5c3a', '#5d6e44', '#6b6250'][i % 3]}" stroke="#2c3524" stroke-width="3"/>`; }).join('');

/** A camp with a hero, a chest and a line of text. 1 shows it as its picture has it, 2 as an agent handed it over, 3 paints it by hand. */
const MAIN = `extends Node2D

var screen := 0

func _ready() -> void:
    show_screen(int(FileAccess.get_file_as_string("res://screen.txt")))

func _input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and event.keycode >= KEY_1 and event.keycode <= KEY_3:
        show_screen(event.keycode - KEY_0)

func show_screen(number: int) -> void:
    screen = number
    var wrong := number == 2
    for child in get_children():
        child.visible = number != 3
    $Hero.scale = Vector2.ONE * (2.0 / 3.0 if wrong else 1.0)
    $Chest.texture = load("res://art/chest-small.png" if wrong else "res://art/chest.png")
    $Hint.add_theme_font_size_override("font_size", 11 if wrong else 26)
    queue_redraw()

func _draw() -> void:
    if screen == 3:
        draw_texture(load("res://art/field.png"), Vector2.ZERO)
        draw_texture_rect(load("res://art/hero.png"), Rect2(420, 300, 80, 100), false)
        draw_string(ThemeDB.fallback_font, Vector2(700, 600), "Press E to open", HORIZONTAL_ALIGNMENT_LEFT, -1, 9)
`;
const SCENE = `[gd_scene load_steps=5 format=3]
[ext_resource type="Script" path="res://main.gd" id="1"]
[ext_resource type="Texture2D" path="res://art/field.png" id="2"]
[ext_resource type="Texture2D" path="res://art/hero.png" id="3"]
[ext_resource type="Texture2D" path="res://art/chest.png" id="4"]
[node name="Main" type="Node2D"]
script = ExtResource("1")
[node name="Field" type="Sprite2D" parent="."]
texture = ExtResource("2")
centered = false
[node name="Hero" type="Sprite2D" parent="."]
position = Vector2(460, 380)
texture = ExtResource("3")
[node name="Chest" type="TextureRect" parent="."]
offset_left = 800.0
offset_top = 300.0
offset_right = 992.0
offset_bottom = 492.0
texture = ExtResource("4")
expand_mode = 1
[node name="Hint" type="Label" parent="."]
offset_left = 800.0
offset_top = 520.0
offset_right = 1100.0
offset_bottom = 560.0
text = "Press E to open"
`;
const PROJECT = 'config_version=5\n[application]\nconfig/name="Camp"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n';

let root = '', game = '', artifactDir = '';
const profile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none',
  commands: { run: { argv: ['godot', '--path', '.'], cwd: '.', timeoutMs: 60_000 } }, tools: [], detectedAt: 0 };
beforeAll(async () => {
  if (!GODOT) return;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-godot-drawing-'));
  game = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  for (const dir of [path.join(game, 'art'), path.join(game, 'concept'), artifactDir]) await mkdir(dir, { recursive: true });
  const paint = (inside: string, width: number, height: number) => sharp(svg(inside, width, height)).png().toBuffer();
  const [field, hero, chest] = [await paint(`<rect width="1280" height="720" fill="#39482d"/>${FIELD}`, 1280, 720), await paint(HERO, 240, 300), await paint(CHEST, 192, 192)];
  await writeFile(path.join(game, 'art', 'field.png'), field);
  await writeFile(path.join(game, 'art', 'hero.png'), hero);
  await writeFile(path.join(game, 'art', 'chest.png'), chest);
  await writeFile(path.join(game, 'art', 'chest-small.png'), await sharp(chest).resize(64, 64).png().toBuffer());
  // The design picture is painted apart from the game, with other letters.
  await writeFile(path.join(game, TARGET), await sharp(field).composite([{ input: hero, left: 340, top: 230 }, { input: chest, left: 800, top: 300 },
    { input: svg('<text x="800" y="546" font-size="26" fill="#ffffff" font-family="Arial">Press E to open</text>', 1280, 720) }]).png().toBuffer());
  await writeFile(path.join(game, 'project.godot'), PROJECT);
  await writeFile(path.join(game, 'main.gd'), MAIN);
  await writeFile(path.join(game, 'main.tscn'), SCENE);
  await writeFile(path.join(game, 'screen.txt'), '1');
  await (await godotSmokeRunner(GODOT, root, game))(['--import']);
}, 120_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 3 }); });

const FAULTS = [
  { kind: 'size', name: 'art/hero.png', shown: [expect.any(Number), expect.any(Number)], wanted: [expect.any(Number), expect.any(Number)] },
  { kind: 'enlarged', name: 'art/chest-small.png', source: [64, 64], shown: [192, 192], scale: [3, 3] },
  { kind: 'small-text', name: 'Press E to open', size: 11, least: 16 },
];

// 堕天, 2026-12-29: 14 screens were put beside their pictures, and none of the comparisons said that a figure was two
// thirds of its size or that words were too small to read.
it.runIf(GODOT)('names what is smaller, enlarged or too small to read on a Godot screen beside its picture', { timeout: 180_000 }, async () => {
  const verify = async (screen: number, compare?: string) => {
    await writeFile(path.join(game, 'screen.txt'), String(screen));
    return registerGameVerifyResult(artifactDir, await verifyGame({ profile, projectDir: game, artifactDir, resolveTool: () => GODOT!, request: { steps: ['run'], screenshot: true, waitMs: 300, ...(compare ? { compare } : {}) } }));
  };
  const before = await readdir(game, { recursive: true });
  const wrong = await verify(2, TARGET);
  expect(wrong).toMatchObject({ status: 'failed', drawing: FAULTS });
  expect(wrong.drawing).toHaveLength(FAULTS.length);
  const { shown, wanted } = wrong.drawing![0] as Extract<GameDrawingFault, { kind: 'size' }>;
  expect(wanted[0] / shown[0]).toBeCloseTo(1.5, 1);
  expect(wrong.steps[0]!.message).toMatch(/art\/hero\.png is shown at .* in the picture/);
  // As its picture has it, and with nothing that could be measured.
  expect(await verify(1, TARGET)).toMatchObject({ status: 'passed', drawing: [], comparison: { target: TARGET } });
  const painted = await verify(3, TARGET);
  expect(painted).toMatchObject({ status: 'passed', comparison: { target: TARGET, closeups: { ref: expect.any(String) } } });
  expect(painted).not.toHaveProperty('drawing');
  // Nothing is left in the game.
  await writeFile(path.join(game, 'screen.txt'), '1');
  expect(await readdir(game, { recursive: true })).toEqual(before);
});

it.runIf(GODOT).each([false, true])('measures every compared moment of a replay and leaves its pictures alone (fast clock: %s)', { timeout: 180_000 }, async (fast) => {
  await writeFile(path.join(game, 'screen.txt'), '1');
  const play = async (compared: boolean) => {
    const beside = compared ? { compare: TARGET } : {};
    const result = await playtestGame({ profile, projectDir: game, artifactDir, resolveTool: () => GODOT!, request: { durationMs: 2500, ...(fast ? { fast } : {}), script: [
      { wait: 300 }, { capture: 'faithful', ...beside }, { key: '2', press: true }, { wait: 200 }, { capture: 'handed-over', ...beside }, { key: '3', press: true }, { wait: 200 }, { capture: 'painted', ...beside }] } });
    const pictures = await Promise.all(result.playtest.frames.filter(({ label }) => label).map(async ({ path: file }) => (await readFile(file!)).toString('base64')));
    return { result, pictures };
  };
  const { result, pictures } = await play(true);
  // The faults are for the agent to weigh. The replay itself went well.
  expect(result.steps[0]!.message).toBeUndefined();
  expect(result.status).toBe('passed');
  const [faithful, handedOver, painted] = result.playtest.comparisons!;
  expect(faithful).toMatchObject({ step: 'faithful', drawing: [] });
  expect(handedOver).toMatchObject({ step: 'handed-over', drawing: FAULTS });
  expect(painted).toMatchObject({ step: 'painted' });
  expect(painted).not.toHaveProperty('drawing');
  expect((await registerGameVerifyResult(artifactDir, result)).playtest!.comparisons).toEqual(result.playtest.comparisons);
  expect((await play(false)).pictures).toEqual(pictures);
  expect(pictures).toHaveLength(3);
});

it.runIf(GODOT)('leaves alone what a player does not see as wrong', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(path.join(root, 'traps-'));
  const traps = path.join(scratch, 'game'), movie = path.join(scratch, 'movie');
  await Promise.all([mkdir(traps), mkdir(movie)]);
  await writeFile(path.join(traps, 'project.godot'), PROJECT.replace('gl_compatibility', 'forward_plus'));
  await writeFile(path.join(traps, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Control"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(traps, 'main.gd'), `extends Control
var chest: Texture2D
func _ready() -> void:
    size = Vector2(1280, 720)
    chest = ImageTexture.create_from_image(Image.load_from_file("res://chest.png"))
    # A frame cut into nine parts keeps its edges, as a node and as a style.
    var frame := NinePatchRect.new()
    frame.texture = chest
    for side in 4:
        frame.set_patch_margin(side, 20)
    put(frame, "NineParts", Rect2(20, 20, 500, 300))
    var style := StyleBoxTexture.new()
    style.texture = chest
    style.set_texture_margin_all(20)
    var styled := Panel.new()
    styled.add_theme_stylebox_override("panel", style)
    put(styled, "NineStyle", Rect2(540, 20, 500, 300))
    picture("Tiles", Rect2(20, 340, 500, 300), TextureRect.STRETCH_TILE)
    picture("Fitted", Rect2(1060, 20, 200, 64), TextureRect.STRETCH_KEEP_ASPECT_CENTERED)
    # Nobody sees these: behind a panel, switched off, faded out, off the screen.
    picture("Behind", Rect2(560, 360, 300, 200), TextureRect.STRETCH_SCALE)
    text("BehindText", Rect2(700, 440, 60, 20))
    picture("Off", Rect2(1060, 100, 200, 200), TextureRect.STRETCH_SCALE).visible = false
    picture("Faded", Rect2(1060, 100, 200, 200), TextureRect.STRETCH_SCALE).modulate.a = 0.1
    picture("Outside", Rect2(1300, 100, 200, 200), TextureRect.STRETCH_SCALE)
    var layer := CanvasLayer.new()
    add_child(layer)
    var panel := ColorRect.new()
    panel.color = Color.DARK_SLATE_GRAY
    panel.position = Vector2(540, 340)
    panel.size = Vector2(500, 300)
    layer.add_child(panel)
    # And one of each that is wrong, above the panel or inside of another node.
    var pulled := picture("Pulled", Rect2(20, 20, 400, 130), TextureRect.STRETCH_SCALE)
    pulled.reparent(panel, false)
    var small := text("Small", Rect2(20, 160, 200, 30))
    small.reparent(panel, false)
    # Its own size stands in the text and not in the theme.
    var rich := RichTextLabel.new()
    rich.bbcode_enabled = true
    rich.text = "[font_size=30]Large[/font_size]"
    rich.add_theme_font_size_override("normal_font_size", 9)
    put(rich, "Rich", Rect2(1060, 340, 200, 60))
func _exit_tree() -> void:
    print("chest is ", chest.get_image().get_size())
func put(node: Control, title: String, area: Rect2) -> Control:
    node.name = title
    add_child(node)
    node.position = area.position
    node.size = area.size
    return node
func picture(title: String, area: Rect2, mode: int) -> TextureRect:
    var node := TextureRect.new()
    node.texture = chest
    node.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
    node.stretch_mode = mode
    return put(node, title, area)
func text(title: String, area: Rect2) -> Label:
    var node := Label.new()
    node.text = title
    node.add_theme_font_size_override("font_size", 9)
    return put(node, title, area)
`);
  await writeFile(path.join(traps, 'chest.png'), await readFile(path.join(game, 'art', 'chest.png')));
  const request = parseGamePlaytestRequest({ durationMs: 500, script: [{ wait: 200 }, { capture: 'seen', compare: 'x.png' }] });
  const playback = await prepareGodotPlayback(traps, movie, request);
  const { stdout, stderr } = await promisify(execFile)(GODOT!, godotMovieArgs(['--path', playback.projectDir], godotMovieFile(movie), request.durationMs),
    { env: { ...process.env, APPDATA: path.join(scratch, 'user') }, windowsHide: true });
  expect(stdout + stderr).not.toContain('SCRIPT ERROR');
  // The game still reads its own picture and not the small one that was looked at.
  expect(stdout).toContain('chest is (192, 192)');
  const drawing = (await playback.drawings()).get('seen')!;
  expect(drawing.items.map(({ name }) => name).sort()).toEqual(['Fitted', 'NineParts', 'NineStyle', 'Pulled', 'Small', 'Tiles']);
  expect(gameDrawingFaults(drawing).map(({ kind, name }) => `${kind} ${name}`)).toEqual(['enlarged Pulled', 'small-text Small']);
});

// The pictures the owner of 堕天 saw pulled out of shape (2026-12-29), at the scales they had there.
it.runIf(GODOT)('names every picture of an interface that is pulled out of shape, and no light, ground or frame that is meant to be', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(path.join(root, 'pulled-'));
  const pulled = path.join(scratch, 'game'), movie = path.join(scratch, 'movie');
  await Promise.all([mkdir(pulled), mkdir(movie)]);
  await writeFile(path.join(pulled, 'project.godot'), PROJECT);
  await writeFile(path.join(pulled, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(pulled, 'main.gd'), `extends Node2D
var chest := Image.load_from_file("res://chest.png")
func _ready() -> void:
    # The ground repeats, and the small map shows it flat.
    var soil := texture("soil", 256, 256)
    var ground := Sprite2D.new()
    ground.texture = soil
    ground.centered = false
    ground.texture_repeat = CanvasItem.TEXTURE_REPEAT_ENABLED
    ground.region_enabled = true
    ground.region_rect = Rect2(0, 0, 1280, 720)
    add_child(ground)
    fill(TextureRect.new(), soil, Rect2(1090, 20, 180, 80))
    # Light and shadow lie flat under a figure. A plank is cut to length.
    var glow := GradientTexture2D.new()
    glow.fill = GradientTexture2D.FILL_RADIAL
    glow.resource_path = "res://light.tres"
    sprite(glow, Vector2(900, 600), Vector2(4, 2))
    var lamp := sprite(texture("lamp", 120, 120), Vector2(1100, 600), Vector2(2, 1))
    lamp.material = CanvasItemMaterial.new()
    lamp.material.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD
    sprite(texture("plank", 60, 60), Vector2(1230, 680), Vector2(1, 0.4))
    # Rows and tabs are cut from one sheet.
    var sheet := texture("rows", 400, 200)
    var part := AtlasTexture.new()
    part.atlas = sheet
    part.region = Rect2(10, 20, 160, 50)
    var row := TextureButton.new()
    row.texture_normal = part
    row.ignore_texture_size = true
    row.stretch_mode = TextureButton.STRETCH_SCALE
    put(row, Rect2(20, 20, 138, 97))
    fill(TextureRect.new(), texture("wings", 157, 67), Rect2(200, 20, 127, 20))
    fill(TextureRect.new(), texture("potion", 46, 59), Rect2(360, 20, 53, 53))
    # One frame at two sizes, neither of them its own.
    var panel := texture("panel", 329, 427)
    fill(TextureRect.new(), panel, Rect2(440, 20, 200, 136))
    fill(TextureRect.new(), panel, Rect2(660, 20, 414, 380))
    # Bars: pulled as a whole, with edges of their own, at their own size, and an empty one.
    bar("xp", Rect2(20, 200, 400, 24), true, 0, 50)
    bar("mana", Rect2(20, 240, 400, 60), true, 20, 50)
    bar("target", Rect2(20, 320, 400, 60), false, 0, 50)
    bar("rage", Rect2(440, 200, 120, 60), true, 20, 0)
    # A character cut into polygons is no ground, so its picture on a panel is judged.
    var puppet := Polygon2D.new()
    puppet.texture = texture("puppet", 100, 100)
    puppet.polygon = PackedVector2Array([Vector2.ZERO, Vector2(100, 0), Vector2(100, 100), Vector2(0, 100)])
    puppet.position = Vector2(1100, 150)
    add_child(puppet)
    fill(TextureRect.new(), puppet.texture, Rect2(1100, 280, 100, 60))
    # Frames in nine parts: one without its margins, one with less room than they need, and two that are right.
    nine("bare", Rect2(20, 420, 300, 60), 0)
    nine("edges", Rect2(340, 420, 300, 60), 20)
    style("cramped", Rect2(20, 520, 300, 40), 40)
    style("roomy", Rect2(340, 520, 300, 100), 40)
func texture(title: String, width: int, height: int) -> Texture2D:
    var image: Image = chest.duplicate()
    image.resize(width, height)
    var made := ImageTexture.create_from_image(image)
    made.resource_path = "res://ui/" + title + ".png"
    return made
func sprite(what: Texture2D, at: Vector2, stretch: Vector2) -> Sprite2D:
    var node := Sprite2D.new()
    node.texture = what
    node.position = at
    node.scale = stretch
    add_child(node)
    return node
func put(node: Control, area: Rect2) -> void:
    add_child(node)
    node.position = area.position
    node.size = area.size
func fill(node: TextureRect, what: Texture2D, area: Rect2) -> void:
    node.texture = what
    node.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
    node.stretch_mode = TextureRect.STRETCH_SCALE
    put(node, area)
func bar(title: String, area: Rect2, pull: bool, margin: int, value: int) -> void:
    var node := TextureProgressBar.new()
    node.texture_under = texture(title + "-back", 200, 60)
    node.texture_progress = texture(title, 200, 60)
    node.nine_patch_stretch = pull
    node.value = value
    for side in 4:
        node.set_stretch_margin(side, margin)
    put(node, area)
func nine(title: String, area: Rect2, margin: int) -> void:
    var node := NinePatchRect.new()
    node.texture = texture(title, 100, 100)
    for side in 4:
        node.set_patch_margin(side, margin)
    put(node, area)
func style(title: String, area: Rect2, margin: int) -> void:
    var look := StyleBoxTexture.new()
    look.texture = texture(title, 100, 100)
    look.set_texture_margin_all(margin)
    look.set_content_margin_all(0)
    var node := Panel.new()
    node.add_theme_stylebox_override("panel", look)
    put(node, area)
`);
  await writeFile(path.join(pulled, 'chest.png'), await readFile(path.join(game, 'art', 'chest.png')));
  const request = parseGamePlaytestRequest({ durationMs: 500, script: [{ wait: 200 }, { capture: 'seen', compare: 'x.png' }] });
  const playback = await prepareGodotPlayback(pulled, movie, request);
  const { stdout, stderr } = await promisify(execFile)(GODOT!, godotMovieArgs(['--path', playback.projectDir], godotMovieFile(movie), request.durationMs),
    { env: { ...process.env, APPDATA: path.join(scratch, 'user') }, windowsHide: true });
  expect(stdout + stderr).not.toContain('SCRIPT ERROR');
  const drawing = (await playback.drawings()).get('seen')!;
  const names = drawing.items.map(({ name }) => name);
  expect(names).toEqual(expect.arrayContaining(['ui/soil.png', 'light.tres', 'ui/plank.png', 'ui/mana.png', 'ui/target.png', 'ui/rage-back.png', 'ui/edges.png', 'ui/roomy.png']));
  expect(names).not.toContain('ui/rage.png');
  expect(drawing.items.find(({ name }) => name === 'ui/rows.png')).toMatchObject({ source: [160, 50], scale: [0.863, 1.94], pressable: true });
  expect(gameDrawingFaults(drawing).map(({ kind, name }) => `${kind} ${name}`).sort()).toEqual([
    'enlarged ui/bare.png', 'enlarged ui/rows.png', 'enlarged ui/xp-back.png', 'enlarged ui/xp.png',
    'stretched ui/cramped.png', 'stretched ui/panel.png', 'stretched ui/panel.png', 'stretched ui/potion.png', 'stretched ui/puppet.png', 'stretched ui/wings.png']);
});

it.runIf(GODOT)('compares a game whose own rules refuse the script that looks at it, only without measures', { timeout: 120_000 }, async () => {
  await writeFile(path.join(game, 'screen.txt'), '2');
  await writeFile(path.join(game, 'project.godot'), PROJECT + '[debug]\ngdscript/warnings/untyped_declaration=2\ngdscript/warnings/integer_division=2\n');
  try {
    const result = await verifyGame({ profile, projectDir: game, artifactDir, resolveTool: () => GODOT!, request: { steps: ['run'], screenshot: true, waitMs: 300, compare: TARGET } });
    expect(result.steps[0]!.message).toBeUndefined();
    expect(result).toMatchObject({ status: 'passed', comparison: { target: TARGET } });
    expect(result).not.toHaveProperty('drawing');
  } finally { await writeFile(path.join(game, 'project.godot'), PROJECT); }
});

it.runIf(GODOT).each([false, true])('measures the frame that is in the picture while everything moves (fast clock: %s)', { timeout: 120_000 }, async (fast) => {
  const scratch = await mkdtemp(path.join(root, 'moving-'));
  const moving = path.join(scratch, 'game'), movie = path.join(scratch, 'movie');
  await Promise.all([mkdir(moving), mkdir(movie)]);
  await writeFile(path.join(moving, 'project.godot'), PROJECT);
  await writeFile(path.join(moving, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(moving, 'main.gd'), `extends Node2D
var box := Sprite2D.new()
func _ready() -> void:
    RenderingServer.set_default_clear_color(Color.BLACK)
    var image := Image.create(80, 60, false, Image.FORMAT_RGBA8)
    image.fill(Color.WHITE)
    box.name = "Box"
    box.texture = ImageTexture.create_from_image(image)
    box.position = Vector2(100, 200)
    add_child(box)
func _process(_delta: float) -> void:
    box.position.x += 20
`);
  const request = parseGamePlaytestRequest({ durationMs: 1500, fast, script: [{ wait: 500 }, { capture: 'early', compare: 'x.png' }, { wait: 500 }, { capture: 'late', compare: 'x.png' }] });
  const playback = await prepareGodotPlayback(moving, movie, request);
  const argv = ['--path', playback.projectDir];
  await promisify(execFile)(GODOT!, fast ? godotFastArgs(argv, request.durationMs) : godotMovieArgs(argv, godotMovieFile(movie), request.durationMs),
    { env: { ...process.env, APPDATA: path.join(scratch, 'user') }, windowsHide: true });
  const drawings: Map<string, GameDrawing> = await playback.drawings();
  const pictures = fast ? (await playback.round())!.frames : await Promise.all(godotMovieSamples(await godotMovieFrames(movie), request)
    .map(async ({ file, label }) => ({ label, picture: await readGodotMovieFrame(movie, file) })));
  for (const label of ['early', 'late']) {
    const { data, info } = await sharp(pictures.find(row => row.label === label)!.picture).greyscale().raw().toBuffer({ resolveWithObject: true });
    const row = Array.from({ length: info.width }, (_, x) => data[(200 * info.width + x) * info.channels]! > 128);
    const [box] = drawings.get(label)!.items;
    expect(box).toMatchObject({ kind: 'picture', name: 'Box', source: [80, 60] });
    expect(Math.abs(box!.box[0] * 1280 - row.indexOf(true))).toBeLessThanOrEqual(1);
    expect(Math.abs(box!.box[2] * 1280 - 80)).toBeLessThanOrEqual(1);
  }
});
