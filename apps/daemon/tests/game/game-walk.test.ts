import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile, GameWalkTrace, GameWebCaptureResult } from '@openpixo/contracts';
import { pruneGameVerifyArtifacts } from '../../src/game/frame-store.js';
import { playtestGame } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { runGameCli } from '../../src/game/verify-cli.js';
import { gameWalkPicture } from '../../src/game/walk-picture.js';

let root: string, projectDir: string, artifactDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-walk-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); process.exitCode = undefined; await rm(root, { recursive: true, force: true }); });

const profile = (argv: string[], engine: EngineProfile['engine'], timeoutMs = 5000): EngineProfile => ({ detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [],
  importMetadata: 'none', commands: { run: { argv, cwd: '.', timeoutMs } }, tools: [], detectedAt: 0 });
const grey = () => sharp({ create: { width: 1280, height: 720, channels: 3, background: '#606060' } }).jpeg().toBuffer();
// A room of 1280 x 720 seen whole: the hero crossed a table at (300, 300), a wall stopped it at (900, 300), and a wasp stung it.
const trace: GameWalkTrace = { ended: 'everywhere', hero: { name: 'tina', size: [40, 80] }, way: 'all', views: [{ picture: 'pixo-walk#0', at: [1 / 1280, 0, 1 / 720, 0] }],
  trail: [[200, 300], [300, 300], null, [500, 300]], stops: [[900, 300, 1, 0]], lost: [[1100, 760]], hits: [{ picture: 'pixo-hit#0', box: [0.2, 0.2, 0.3, 0.4], lost: 5, by: ['wasp'] }],
  crossed: [{ name: 'table1', count: 1 }], stoppedBy: [], health: 'player.hp', touched: [{ name: 'wasp', seconds: 1.5, lost: 5, pushed: 0 }], lostApart: 0, unseen: 0 };

const walk = async (playtest: object, engine: EngineProfile['engine'] = 'phaser') => {
  const picture = (await grey()).toString('base64'), still = (label?: string) => ({ imageBase64: picture, width: 1280, height: 720, atMs: 5, ...(label ? { label } : {}) });
  const captureWeb = vi.fn(async (_input: unknown): Promise<GameWebCaptureResult> => ({ status: 'passed', playtest: { completed: true, durationMs: 90_000, played: true, fps: null, console: [], pageErrors: [], states: [],
    frames: [still(), still('pixo-walk#0'), still('pixo-hit#0')], ...playtest } }));
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"], engine), projectDir, artifactDir,
    request: { walk: true }, resolveTool: () => process.execPath, captureWeb });
  return { result, asked: captureWeb.mock.calls[0]?.[0] };
};

it('reports what a walk found with its pictures and keeps them through registration and clean-up', async () => {
  const { result, asked } = await walk({ walk: JSON.stringify(trace) });
  expect(asked).toMatchObject({ playtest: { walk: true, fast: true, durationMs: 180_000 } });
  const { image, hits, ...found } = result.playtest.walk!;
  expect(result).toMatchObject({ status: 'passed', playtest: { inputReplayed: true } });
  expect(found).toMatchObject({ crossed: [{ name: 'table1', count: 1 }], steps: 3, stops: 1, lost: 1 });
  // Its pictures belong to the walk, not to the frames of the report.
  expect(result.playtest.frames).toHaveLength(1);
  expect(result.screenshots).toHaveLength(1);
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest).toEqual(result.playtest);
  await pruneGameVerifyArtifacts(artifactDir, { keep: 1, graceMs: 0, now: Date.now() + 5000 });
  const left = await readdir(artifactDir);
  expect([image!, hits!].every(({ ref }) => left.includes(`${ref}.jpg`))).toBe(true);

  // A registration comes from an agent's own process, so only pictures that lie here count.
  const lie = (change: object) => registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, walk: { ...result.playtest.walk!, ...change } } });
  await expect(lie({ image: { ref: '../../secret' } })).rejects.toThrow();
  await expect(lie({ image: result.playtest.frames[0] })).rejects.toThrow(/Invalid playtest walk/);
  await expect(lie({ crossed: 'all of it' })).rejects.toThrow(/Invalid playtest walk/);
});

it('brings in what the maps of the project say about the walk', async () => {
  const put = async (file: string, text: string) => { await mkdir(path.dirname(path.join(projectDir, file)), { recursive: true }); await writeFile(path.join(projectDir, file), text); };
  await put('package.json', '{"name":"yard","scripts":{"dev":"vite"},"devDependencies":{"vite":"1"}}');
  await put('index.html', '<script type="module" src="/src/main.ts"></script>');
  await put('src/main.ts', 'const solid = [[1, 2, 3, 4]];');
  await put('public/maps/yard.json', '{"map":1,"name":"Yard"}');
  const { result } = await walk({ walk: JSON.stringify(trace) }), told = expect.stringContaining('public/maps/yard.json is not named anywhere');
  expect(result.playtest.walk!.maps).toEqual([told]);
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest?.walk?.maps).toEqual([told]);
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json(result)));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['playtest', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456', '--walk']);
  expect(log.mock.calls.flat().join('\n')).toContain('- public/maps/yard.json is not named anywhere');
});

it('marks the feet, the stop and the loss where they were in the picture', async () => {
  const drawn = (await gameWalkPicture(trace, new Map([['pixo-walk#0', await grey()]])))!;
  const { data, info } = await sharp(drawn).raw().toBuffer({ resolveWithObject: true }), top = info.height - 720;
  const color = (x: number, y: number) => { const at = ((y + top) * info.width + x) * 3; return [...data.subarray(at, at + 3)] as [number, number, number]; };
  const [yellow, red, pink, plain] = [color(300, 300), color(903, 300), color(1100, 708), color(400, 500)];
  expect([yellow[0] > 200, yellow[1] > 170, yellow[2] < 110]).toEqual([true, true, true]);
  expect([red[0] > 190, red[1] < 110]).toEqual([true, true]);
  // It fell out below the picture, so its mark is at the edge.
  expect([pink[0] > 200, pink[1] < 150, pink[2] > 180]).toEqual([true, true, true]);
  expect(Math.max(...plain) - Math.min(...plain)).toBeLessThan(20);
  // Something else moved it from (300, 300) to (500, 300), so no line joins them.
  expect(Math.max(...color(400, 300)) - Math.min(...color(400, 300))).toBeLessThan(20);
});

it('says so when a walk left nothing behind, and refuses an engine it cannot look into', async () => {
  for (const nothing of [{}, { walk: '{"ended":"won"}' }]) {
    expect((await walk(nothing)).result).toMatchObject({ status: 'failed', steps: [{ message: expect.stringMatching(/walk left no record/) }] });
  }
  await expect(walk({}, 'threejs')).rejects.toThrow(/Phaser game or a 2D Godot game.*threejs.*--player/);
});

it('sends --walk and prints what it found in words', async () => {
  const { result } = await walk({ walk: JSON.stringify(trace) });
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const request = vi.fn<typeof fetch>(async () => Response.json(result)), log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal('fetch', request);
  const cli = (...more: string[]) => runGameCli(['playtest', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456', ...more]);
  await cli('--walk', '--health', 'player.candles');
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({ walk: true, fast: true, health: 'player.candles', durationMs: 180_000 });
  const said = log.mock.calls.flat().join('\n');
  expect(said).toContain('Its feet went through: table1.');
  expect(said).toContain('Touched it: wasp 1.5 s, 5 health lost.');
  expect(said).toContain(result.playtest.walk!.image!.path);
  expect(said).toContain(result.playtest.walk!.hits!.path);
  const error = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await cli('--walk', '--preset', 'wasd');
  expect(error).toHaveBeenLastCalledWith(expect.stringMatching(/--script, not a preset/));
});

// camp-day, 2026-12-29: tents, a well and a signpost that everyone walked through.
it.runIf(process.env.PIXO_TEST_GODOT)('walks the hero of a Godot game over everything', { timeout: 180_000 }, async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Room"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'main.gd'), `extends Node2D
var hp := 90
var wait := 0.0
var time := 0.0
var hero: Sprite2D
var wasp: Sprite2D
var rock := Rect2(820, 370, 160, 50)
func piece(id: String, foot: Vector2, size: Vector2i, color: Color) -> Sprite2D:
    var picture := Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
    picture.fill(color)
    var sprite := Sprite2D.new()
    sprite.name = id
    sprite.texture = ImageTexture.create_from_image(picture)
    sprite.offset = Vector2(0, -size.y / 2.0)
    sprite.position = foot
    add_child(sprite)
    return sprite
func _ready() -> void:
    piece("Table", Vector2(400, 420), Vector2i(160, 110), Color.SADDLE_BROWN)
    piece("Rock", Vector2(900, 420), Vector2i(160, 110), Color.DIM_GRAY)
    hero = piece("Hero", Vector2(640, 600), Vector2i(40, 80), Color.CORAL)
    wasp = piece("Wasp", Vector2(300, 600), Vector2i(60, 60), Color.GOLD)
func free_at(at: Vector2) -> bool:
    return at.x > 100 and at.x < 1180 and at.y > 150 and at.y < 700 and not rock.has_point(at)
func _process(delta: float) -> void:
    var way := Vector2(int(Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_A)), int(Input.is_key_pressed(KEY_S)) - int(Input.is_key_pressed(KEY_W))) * 420 * delta
    if free_at(hero.position + Vector2(way.x, 0)):
        hero.position.x += way.x
    if free_at(hero.position + Vector2(0, way.y)):
        hero.position.y += way.y
    time += delta
    wait -= delta
    wasp.position = Vector2(640 + sin(time / 2) * 500, 450 + cos(time / 3) * 230)
    if wait < 0 and wasp.position.distance_to(hero.position) < 60:
        hp -= 5
        wait = 1.0
func openpixo_state() -> Dictionary:
    return {"player": {"hp": hp}}
`);
  const result = await playtestGame({ profile: profile(['godot', '--path', '.'], 'godot', 60_000), projectDir, artifactDir, request: { walk: true }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toBe('');
  const found = result.playtest.walk!;
  expect(found).toMatchObject({ ended: 'everywhere', way: 'all', hero: { size: [40, 80] }, crossed: [{ name: 'Table' }], stoppedBy: [{ name: 'Rock' }], health: 'player.hp', lost: 0 });
  expect(found.touched[0]).toMatchObject({ name: 'Wasp' });
  expect(found.touched[0]!.lost).toBeGreaterThan(0);
  expect(await sharp(await readFile(found.image!.path!)).metadata()).toMatchObject({ width: 1280 });
  expect(found.hits).toBeTruthy();
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
});
