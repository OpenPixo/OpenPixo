import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile, GameWatchReport, GameWebCaptureResult } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { runGameCli } from '../../src/game/verify-cli.js';

let root: string, projectDir: string, artifactDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-watch-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); process.exitCode = undefined; await rm(root, { recursive: true, force: true }); });

const profile = (argv: string[], engine: EngineProfile['engine'], timeoutMs = 5000): EngineProfile => ({ detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [],
  importMetadata: 'none', commands: { run: { argv, cwd: '.', timeoutMs } }, tools: [], detectedAt: 0 });
const watch: GameWatchReport = { looks: 900, blows: [],
  clicks: [{ on: 'raider', times: 15, dead: 13 }], presses: [], numbers: [], stiff: [{ figure: 'knight', times: 7, pictures: 1, ms: 320 }], late: [], round: { player: 'still', menus: 2, playedMs: 4000, over: true, screen: 'defeat', atMs: 6000 } };

const round = async (playtest: object, request: object = { fast: true, player: 'still' }) => {
  const imageBase64 = (await sharp({ create: { width: 64, height: 36, channels: 3, background: '#606060' } }).jpeg().toBuffer()).toString('base64');
  const captureWeb = vi.fn(async (_input: unknown): Promise<GameWebCaptureResult> => ({ status: 'passed', playtest: { completed: true, durationMs: 9000, played: true, fps: null, console: [], pageErrors: [], states: [],
    frames: [{ imageBase64, width: 64, height: 36, atMs: 5 }], ...playtest } }));
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"], 'phaser'), projectDir, artifactDir, request, resolveTool: () => process.execPath, captureWeb });
  return { result, asked: captureWeb.mock.calls[0]?.[0] };
};

it('keeps what was seen from outside through registration, and refuses what no watcher writes', async () => {
  const { result, asked } = await round({ watch });
  // A player that comes with OpenPixo is no file to look for.
  expect(asked).toMatchObject({ playtest: { fast: true, player: 'still' } });
  expect(result).toMatchObject({ status: 'passed', playtest: { player: 'still', watch } });
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  for (const lie of ['fine', { ...watch, clicks: [{ on: 'raider', times: 3, dead: 13 }] }, { ...watch, stiff: Array(50).fill(watch.stiff[0]) }, { ...watch, round: { player: 'me' } }]) {
    await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, watch: lie as GameWatchReport } }, 'agent')).rejects.toThrow(/Invalid playtest/);
  }
  const { fast: _fast, player: _player, states: _states, ...slow } = result.playtest;
  await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: slow }, 'agent')).rejects.toThrow(/Invalid playtest/);
});

it('takes a round without it, as every version before wrote them, and passes over a broken one from the page', async () => {
  for (const nothing of [{}, { watch: { looks: 'many' } }]) {
    const { result } = await round(nothing);
    expect(result.status).toBe('passed'); expect(result.playtest).not.toHaveProperty('watch');
    expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  }
});

it('says it in words, on the screen and first in the JSON', async () => {
  const { result } = await round({ watch }), log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const request = vi.fn<typeof fetch>(async () => Response.json(result)); vi.stubGlobal('fetch', request);
  const cli = (...more: string[]) => runGameCli(['playtest', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456', '--fast', '--player', 'still', ...more]);
  await cli();
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({ fast: true, player: 'still' });
  const said = log.mock.calls.flat().join('\n');
  expect(said).toContain('Seen from outside:\n- still (does nothing) got through 2 menus and played for 4.0 s. The round ended at "defeat".');
  expect(said).toContain('- 13 of 15 clicks on raider did nothing that could be seen.');
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await cli('--json');
  const { notes } = JSON.parse(out.mock.calls.map(([text]) => String(text)).join('')) as { notes: string[] };
  out.mockRestore();
  expect(notes).toEqual(expect.arrayContaining([expect.stringMatching(/^13 of 15 clicks on raider/), expect.stringMatching(/^knight: one unmoving picture/)]));
});

// tactics, 2026-12-29: 13 of 15 clicks on an enemy's painted body did nothing, because only its tile counted.
const FIELD = `extends Node2D
var phase := "title"
var hp := 20
var seconds := 0.0
var button := Button.new()
var raider: Sprite2D
func _ready() -> void:
    button.text = "Start game"
    button.position = Vector2(560, 480)
    button.size = Vector2(160, 60)
    button.pressed.connect(func():
        phase = "playing"
        button.queue_free()
        raider = piece("Raider", Vector2(700, 300), Vector2i(80, 160))
        piece("Cloud", Vector2(200, 80), Vector2i(120, 40)))
    add_child(button)
func piece(id: String, at: Vector2, size: Vector2i) -> Sprite2D:
    var picture := Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
    picture.fill(Color.CORAL)
    var sprite := Sprite2D.new()
    sprite.name = id
    sprite.texture = ImageTexture.create_from_image(picture)
    sprite.position = at
    add_child(sprite)
    return sprite
func _process(delta: float) -> void:
    if phase == "playing":
        seconds += delta
        if seconds > 12:
            phase = "victory"
func _unhandled_input(event: InputEvent) -> void:
    # Only the tile under its feet counts.
    if phase == "playing" and event is InputEventMouseButton and event.pressed and Rect2(660, 370, 80, 20).has_point(event.position):
        hp -= 5
        raider.modulate = Color.RED
func openpixo_state() -> Dictionary:
    return {"phase": phase, "raider_hp": hp}
`;
const godot = async (request: object, files: Record<string, string> = {}, main = FIELD) => {
  const write = (name: string, text: string) => writeFile(path.join(projectDir, name), text);
  await write('project.godot', 'config_version=5\n[application]\nconfig/name="Field"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await write('main.tscn', '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await write('main.gd', main);
  for (const [name, text] of Object.entries(files)) await write(name, text);
  const result = await playtestGame({ profile: profile(['godot', '--path', '.'], 'godot', 60_000), projectDir, artifactDir, request: { fast: true, durationMs: 20_000, ...request }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toBe('');
  expect(result.playtest.pageErrors).toEqual([]);
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  return result.playtest;
};
it.runIf(process.env.PIXO_TEST_GODOT)('lets a player of a Godot game aim at what is painted, and counts what that does', { timeout: 120_000 }, async () => {
  const { watch: seen } = await godot({ player: 'body.gd' }, { 'body.gd': `extends RefCounted
var next := 0
func play(state: Dictionary, ms: int, seen: RefCounted) -> Dictionary:
    if ms < next:
        return {}
    next = ms + 900
    return {"click": seen.spot("Start game" if state.phase == "title" else "raider")}
` });
  expect(seen!.clicks).toMatchObject([{ on: 'Raider' }]);
  expect(seen!.clicks[0]!.dead).toBeGreaterThanOrEqual(8);
  expect(seen).not.toHaveProperty('round');
});
it.runIf(process.env.PIXO_TEST_GODOT)('takes a Godot player with two arguments as before', { timeout: 120_000 }, async () => {
  const playtest = await godot({ player: 'old.gd' }, { 'old.gd': 'extends RefCounted\nfunc play(state: Dictionary, ms: int) -> Dictionary:\n    return {"click": [640, 510]} if state.phase == "title" else {"done": ms > 3000}\n' });
  expect(playtest.states!.at(-1)!.state).toMatchObject({ phase: 'playing' });
  expect(playtest.durationMs).toBeLessThan(5000);
});
it.runIf(process.env.PIXO_TEST_GODOT)('hears of every key that a player of a Godot game holds', { timeout: 120_000 }, async () => {
  const { course } = await godot({ player: 'walker.gd', durationMs: 14_000 }, { 'walker.gd': `extends RefCounted
func play(_state: Dictionary, ms: int) -> Dictionary:
    if ms < 2000:
        return {"hold": ["D"]}
    if ms < 9000:
        return {"hold": ["D", "W"]}
    if ms < 11000:
        return {"hold": ["A"]}
    return {"press": "J"} if ms < 11100 else {"done": ms > 13000}
` });
  expect(course).toMatch(/longest time with the same keys held 7\.0 s, from 2\.0 s on/);
});
it.runIf(process.env.PIXO_TEST_GODOT).each(['still', 'circles', 'onward', 'masher'])('gets %s past the title of a Godot game and says how its round ended', { timeout: 120_000 }, async player => {
  const { watch: seen } = await godot({ player });
  expect(seen).toMatchObject({ clicks: [], presses: [], round: { player, menus: 1, over: true, screen: 'victory' } });
  expect(seen!.round!.playedMs).toBeGreaterThan(10_000);
  // It left nothing in the project.
  expect((await readdir(projectDir)).filter(name => !name.startsWith('.')).sort()).toEqual(['main.gd', 'main.tscn', 'project.godot']);
  expect(await readFile(path.join(projectDir, 'project.godot'), 'utf8')).not.toContain('autoload');
});
it.runIf(process.env.PIXO_TEST_GODOT)('changes nothing in a Godot game that it watches', { timeout: 120_000 }, async () => {
  const dance = `extends Node2D
var dice := RandomNumberGenerator.new()
var balls: Array[Sprite2D] = []
var ticks := 0
func _ready() -> void:
    dice.seed = 7
    var picture := Image.create(30, 30, false, Image.FORMAT_RGBA8)
    picture.fill(Color.CORAL)
    for i in 30:
        var ball := Sprite2D.new()
        ball.texture = ImageTexture.create_from_image(picture)
        add_child(ball)
        balls.append(ball)
        create_tween().tween_property(ball, "modulate:a", 0.4, 3.0)
    get_tree().create_timer(1.0).timeout.connect(func(): ticks += 100)
func _process(delta: float) -> void:
    ticks += 1
    for ball in balls:
        ball.position += Vector2(dice.randf() * 300, dice.randf() * 200) * delta
func openpixo_state() -> Dictionary:
    var sum := Vector2.ZERO
    for ball in balls:
        sum += ball.position
    return {"ticks": ticks, "x": sum.x, "y": sum.y, "alpha": balls[3].modulate.a}
`;
  const idle = { 'idle.gd': 'extends RefCounted\nfunc play(_state: Dictionary, _ms: int) -> Dictionary:\n    return {}\n' };
  const watched = await godot({ durationMs: 6000, player: 'idle.gd' }, idle, dance), alone = await godot({ durationMs: 6000 }, idle, dance);
  expect(watched.watch!.looks).toBeGreaterThan(100); expect(alone).not.toHaveProperty('watch');
  expect(watched.states).toEqual(alone.states); expect(watched.states!.at(-1)!.state.ticks).toBeGreaterThan(200);
});

it('says what a player heard among the notes, and refuses a report of sound that is wrong', async () => {
  const heard = { sounds: [{ name: 'gem.mp3', times: 15 }], more: 0, music: [{ name: 'theme.ogg', loud: -30 }], loud: -17, over: [{ name: 'gem.mp3', times: 15, by: 17 }], silent: [{ what: 'hp fell', times: 12, silent: 9, atMs: 4000 }], repeats: [], flat: [], unheard: ['horn.mp3'], muted: 0 };
  const { result } = await round({ watch: { ...watch, heard } });
  expect(result.status).toBe('passed'); expect(result.playtest?.watch?.heard).toEqual(heard);
  const wrong = await round({ watch: { ...watch, heard: { ...heard, loud: 'loud' } } });
  expect(wrong.result.playtest?.watch).toBeUndefined();
});
