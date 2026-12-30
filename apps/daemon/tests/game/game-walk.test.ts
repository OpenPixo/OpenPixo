import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile, GameWalkTrace, GameWebCaptureResult } from '@openpixo/contracts';
import { pruneGameVerifyArtifacts } from '../../src/game/frame-store.js';
import { withPlayerNotes } from '../../src/game/cli-report.js';
import { keepGameMoments, readGameMoments } from '../../src/game/moments-store.js';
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
  crossed: [{ name: 'table1', count: 1 }], stoppedBy: [], health: 'player.hp', touched: [{ name: 'wasp', seconds: 1.5, lost: 5, pushed: 0 }], lostApart: 0, unseen: 0,
  others: [{ name: 'guest', count: 2, through: [{ name: 'table1', part: 0.24 }], ways: [[[150, 500], [350, 500], [350, 620]], [[700, 100], [800, 100]]] }],
  hidden: { moments: Array.from({ length: 14 }, (_, i) => [5000 + i * 100, 0.95, 'tree', 420, 310]), shots: [{ picture: 'pixo-hidden#0', name: 'tree', box: [0.3, 0.3, 0.35, 0.45] }] } };

const walk = async (playtest: object, engine: EngineProfile['engine'] = 'phaser') => {
  const picture = (await grey()).toString('base64'), still = (label?: string) => ({ imageBase64: picture, width: 1280, height: 720, atMs: 5, ...(label ? { label } : {}) });
  const captureWeb = vi.fn(async (_input: unknown): Promise<GameWebCaptureResult> => ({ status: 'passed', playtest: { completed: true, durationMs: 90_000, played: true, fps: null, console: [], pageErrors: [], states: [],
    frames: [still(), still('pixo-walk#0'), still('pixo-hit#0'), still('pixo-hidden#0')], ...playtest } }));
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"], engine), projectDir, artifactDir,
    request: { walk: true }, resolveTool: () => process.execPath, captureWeb });
  return { result, asked: captureWeb.mock.calls[0]?.[0] };
};

it('reports what a walk found with its pictures and keeps them through registration and clean-up', async () => {
  const { result, asked } = await walk({ walk: JSON.stringify(trace) });
  expect(asked).toMatchObject({ playtest: { walk: true, fast: true, durationMs: 180_000 } });
  const { image, hits, ...found } = result.playtest.walk!;
  expect(result).toMatchObject({ status: 'passed', playtest: { inputReplayed: true } });
  expect(found).toMatchObject({ crossed: [{ name: 'table1', count: 1 }], steps: 3, stops: 1, lost: 1, hidden: [{ name: 'tree', seconds: 1.4, times: 1, at: [420, 310] }] });
  // What hid the hero lies beside what hurt it.
  expect((await sharp(await readFile(hits!.path!)).metadata()).width).toBeGreaterThan(1200);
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
  await expect(lie({ hidden: [{ name: 'tree', seconds: 'long', times: 1, at: [1, 2] }] })).rejects.toThrow(/Invalid playtest walk/);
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
  // A guest went this way, and nobody from one guest's way to the next.
  const blue = color(250, 500);
  expect([blue[2] > 170, blue[2] - blue[0] > 60]).toEqual([true, true]);
  expect(Math.max(...color(525, 360)) - Math.min(...color(525, 360))).toBeLessThan(20);
  // Something else moved it from (300, 300) to (500, 300), so no line joins them.
  expect(Math.max(...color(400, 300)) - Math.min(...color(400, 300))).toBeLessThan(20);
});

it('draws who walked where no hero is, and what the game showed where nobody walked', async () => {
  const { hero: _hero, others, ...alone } = { ...trace, ended: 'no-hero' as const, trail: [], stops: [], lost: [], crossed: [], hits: [] }, pictures = new Map([['pixo-walk#0', await grey()]]);
  const blue = async (picture: Buffer) => { const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true }), at = ((500 + info.height - 720) * info.width + 250) * 3; return data[at + 2]! - data[at]! > 60; };
  expect(await blue((await gameWalkPicture({ ...alone, others: others! }, pictures))!)).toBe(true);
  expect(await blue((await gameWalkPicture({ ...alone, views: [] }, pictures))!)).toBe(false);
});

// escape-run, 2026-12-30: 16 of 360 steps, and the result read like a pass.
it('does not let a walk pass that saw only a small part, and says so first wherever it is read', async () => {
  const jumps = Array.from({ length: 9 }, () => [...Array.from({ length: 12 }, (_, i) => [200 + i * 25, 500]), ...Array.from({ length: 6 }, (_, i) => [500 + i * 10, 520 + i * 35]), null]).flat() as GameWalkTrace['trail'];
  const { others: _others, hidden: _hidden, ...plain } = trace, fell: GameWalkTrace = { ...plain, ended: 'keys-stopped', way: 'sides', trail: jumps, place: [0, 0, 12_160, 720] }, told = /^The walk saw only 3% of the place: the hero fell at \(550, 695\) 9 times/u;
  const { result } = await walk({ walk: JSON.stringify(fell) });
  expect(result).toMatchObject({ status: 'failed', steps: [{ status: 'failed', message: expect.stringMatching(told) }], playtest: { completed: true, walk: { short: { part: 0.029, at: [550, 695], times: 9, fell: true } } } });
  expect(withPlayerNotes(result)).toMatchObject({ notes: [expect.stringMatching(told)] });
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest?.walk?.short).toEqual(result.playtest.walk!.short);
  await expect(registerGameVerifyResult(artifactDir, { ...result, status: 'passed' })).rejects.toThrow(/Invalid passing playtest/);

  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json(result)));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['playtest', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456', '--walk']);
  const said = log.mock.calls.flat().join('\n');
  expect(said).toMatch(/^Playtest: failed[^\n]*\nThe walk saw only 3% of the place/u);
  expect(process.exitCode).toBe(1);

  const kept = path.join(root, 'moments'), mapped = (walked: object) => ({ ...result, playtest: { ...result.playtest, walk: { ...walked, places: ['forest'] } } }) as typeof result;
  await keepGameMoments(kept, mapped(result.playtest.walk!), undefined);
  expect((await readGameMoments(kept))?.walked).toBeUndefined();
  const { short: _short, ...whole } = result.playtest.walk!;
  await keepGameMoments(kept, mapped(whole), undefined);
  expect((await readGameMoments(kept))?.walked).toEqual(['forest']);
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
  expect(said).toContain('Others walked there too, blue in the picture: guest (2).');
  expect(said).toContain('guest went through table1 for 24% of their way');
  expect(said).toContain('Nobody could see the hero for 1.4 s behind tree (at 420, 310).');
  expect(said).toContain(result.playtest.walk!.image!.path);
  expect(said).toContain(result.playtest.walk!.hits!.path);
  const error = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await cli('--walk', '--preset', 'wasd');
  expect(error).toHaveBeenLastCalledWith(expect.stringMatching(/--script, not a preset/));
});

const godotGame = async (script: string, request: object = { walk: true }, says = expect.stringMatching(/^$/)) => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Room"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'main.gd'), script);
  const result = await playtestGame({ profile: profile(['godot', '--path', '.'], 'godot', 60_000), projectDir, artifactDir, request, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toEqual(says);
  return result;
};
// camp-day, 2026-12-29: tents, a well and a signpost that everyone walked through.
it.runIf(process.env.PIXO_TEST_GODOT)('walks the hero of a Godot game over everything', { timeout: 180_000 }, async () => {
  const result = await godotGame(`extends Node2D
var hp := 90
var wait := 0.0
var time := 0.0
var hero: Sprite2D
var wasp: Sprite2D
var guest: Sprite2D
var steps := []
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
    guest = piece("Guest", Vector2(150, 400), Vector2i(36, 76), Color.SEA_GREEN)
    for shade in 4:
        var picture := Image.create(36, 76, false, Image.FORMAT_RGBA8)
        picture.fill(Color.SEA_GREEN.lightened(shade * 0.1))
        steps.append(ImageTexture.create_from_image(picture))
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
    guest.position.x = 150 + pingpong(time * 100, 550)
    guest.texture = steps[int(time * 8) % 4]
    if wait < 0 and wasp.position.distance_to(hero.position) < 60:
        hp -= 5
        wait = 1.0
func openpixo_state() -> Dictionary:
    return {"player": {"hp": hp}}
`);
  const found = result.playtest.walk!;
  expect(found).toMatchObject({ ended: 'everywhere', way: 'all', hero: { size: [40, 80] }, crossed: [{ name: 'Table' }], stoppedBy: [{ name: 'Rock' }], health: 'player.hp', lost: 0 });
  // The guest walks to and fro through the table, 96 of 550 pixels of its way.
  expect(found.others).toMatchObject([{ name: 'Guest', count: 1, through: [{ name: 'Table' }] }]);
  expect(found.others![0]!.through[0]!.part).toBeCloseTo(96 / 550, 1);
  expect(found.touched[0]).toMatchObject({ name: 'Wasp' });
  expect(found.touched[0]!.lost).toBeGreaterThan(0);
  expect(await sharp(await readFile(found.image!.path!)).metadata()).toMatchObject({ width: 1280 });
  expect(found.hits).toBeTruthy();
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
});

// tower-path, 2026-12-30: nobody answers to the keys there, and the first orc that came round a bend was taken for the hero.
it.runIf(process.env.PIXO_TEST_GODOT)('watches who walks through a Godot game without a hero', { timeout: 180_000 }, async () => {
  const { playtest } = await godotGame(`extends Node2D
var time := 0.0
var orcs := []
var steps := []
var road := [Vector2(80, 200), Vector2(600, 200), Vector2(600, 420), Vector2(1200, 420), Vector2(1200, 660)]
func _ready() -> void:
    for shade in 4:
        var picture := Image.create(40, 76, false, Image.FORMAT_RGBA8)
        picture.fill(Color.SEA_GREEN.lightened(shade * 0.1))
        steps.append(ImageTexture.create_from_image(picture))
    for index in 8:
        var orc := Sprite2D.new()
        orc.name = "Orc%d" % index
        orc.offset = Vector2(0, -38)
        orcs.append(orc)
        add_child(orc)
func _process(delta: float) -> void:
    time += delta
    for index in orcs.size():
        var left := fmod(time * 80 + index * 190, 1580)
        orcs[index].texture = steps[int(time * 8 + index) % 4]
        for i in road.size() - 1:
            var long: float = road[i].distance_to(road[i + 1])
            if left <= long:
                orcs[index].position = road[i].lerp(road[i + 1], left / long)
                break
            left -= long
`);
  const walk = playtest.walk!;
  expect(walk).toMatchObject({ ended: 'no-hero', others: [{ name: 'Orc', through: [] }] });
  expect(walk.hero).toBeUndefined();
  // The blue way is on the picture, in the middle of the long straight of the road.
  const { data, info } = await sharp(await readFile(walk.image!.path!)).raw().toBuffer({ resolveWithObject: true }), column = (x: number) => Array.from({ length: 9 }, (_, i) => ((416 + i + info.height - 720) * info.width + x) * 3);
  expect(column(900).some(at => data[at + 2]! - data[at]! > 60)).toBe(true);
});

// swarm, 2026-12-30: the hero was gone behind every tree. What is in front depends on layers, z_index and y-sorting here, not on the order of the tree alone.
it.runIf(process.env.PIXO_TEST_GODOT)('says behind what nobody could see the hero of a Godot game', { timeout: 180_000 }, async () => {
  const result = await godotGame(`extends Node2D
var hero: Sprite2D
var bower: Sprite2D
var yard: Node2D
func piece(id: String, foot: Vector2, size: Vector2i, into: Node2D, color := Color.DARK_GREEN) -> Sprite2D:
    var picture := Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
    picture.fill(color)
    var sprite := Sprite2D.new()
    sprite.name = id
    sprite.texture = ImageTexture.create_from_image(picture)
    sprite.offset = Vector2(0, -size.y / 2.0)
    sprite.position = foot
    into.add_child(sprite)
    return sprite
func _ready() -> void:
    yard = Node2D.new()
    yard.y_sort_enabled = true
    add_child(yard)
    hero = piece("Hero", Vector2(640, 640), Vector2i(40, 80), yard, Color.CORAL)
    var plants := Node2D.new()
    plants.y_sort_enabled = true
    yard.add_child(plants)
    piece("Tree", Vector2(300, 420), Vector2i(150, 200), plants)
    # Fades as soon as the hero is behind it.
    bower = piece("Bower", Vector2(980, 420), Vector2i(150, 200), plants)
    # Comes later in the tree, yet lies on the ground.
    piece("Carpet", Vector2(640, 420), Vector2i(150, 200), self, Color.MAROON).z_index = -1
    # Stands higher up, yet hangs over everything.
    var arch := piece("Arch", Vector2(640, 260), Vector2i(150, 160), yard)
    yard.move_child(arch, 0)
    arch.z_index = 3
func _process(delta: float) -> void:
    var way := Vector2(int(Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_A)), int(Input.is_key_pressed(KEY_S)) - int(Input.is_key_pressed(KEY_W))) * 420 * delta
    hero.position = (hero.position + way).clamp(Vector2(100, 150), Vector2(1180, 700))
    var under := absf(hero.position.x - 980) < 80 and hero.position.y < 420 and hero.position.y > 210
    bower.modulate.a = move_toward(bower.modulate.a, 0.35 if under else 1.0, delta * 3)
func openpixo_state() -> Dictionary:
    return {}
`);
  const { hidden, hits } = result.playtest.walk!;
  expect(hidden?.map(({ name }) => name).sort()).toEqual(['Arch', 'Tree']);
  expect(hidden!.every(({ seconds }) => seconds >= 1)).toBe(true);
  const tree = hidden!.find(({ name }) => name === 'Tree')!;
  expect([Math.abs(tree.at[0] - 300) < 60, tree.at[1] < 420]).toEqual([true, true]);
  expect(hits).toBeTruthy();
});

it('says in the JSON that agents read what hid the hero', () => {
  const hidden = [{ name: 'tree', seconds: 2.4, times: 9, at: [512, 300] as [number, number] }];
  expect(withPlayerNotes({ playtest: { walk: { ended: 'everywhere', hidden } } })).toMatchObject({ notes: [expect.stringMatching(/Nobody could see the hero for 2\.4 s behind tree/)] });
  expect(withPlayerNotes({ playtest: { walk: { ended: 'everywhere' } } })).not.toHaveProperty('notes');
});

it.runIf(process.env.PIXO_TEST_GODOT)('says in an ordinary round of a Godot game what stood on the hero', { timeout: 180_000 }, async () => {
  const script = ['d', 'w', 'a', 's', 'd', 'w', 'a', 's', 'd', 'a'].flatMap(key => [{ key, down: true }, { wait: 700 }, { key, down: false }, { wait: 300 }]);
  const { playtest } = await godotGame(`extends Node2D
var time := 0.0
var hero := Sprite2D.new()
var duke := Sprite2D.new()
func _ready() -> void:
    for item in [[hero, "Hero", Vector2i(40, 80), Vector2(640, 500)], [duke, "Duke", Vector2i(150, 200), Vector2(1100, 200)]]:
        var picture := Image.create(item[2].x, item[2].y, false, Image.FORMAT_RGBA8)
        picture.fill(Color.CORAL if item[1] == "Hero" else Color.DARK_SLATE_GRAY)
        item[0].name = item[1]
        item[0].texture = ImageTexture.create_from_image(picture)
        item[0].position = item[3]
        add_child(item[0])
func _process(delta: float) -> void:
    time += delta
    hero.position += Vector2(int(Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_A)), int(Input.is_key_pressed(KEY_S)) - int(Input.is_key_pressed(KEY_W))) * 300 * delta
    if time > 5:
        duke.position = duke.position.move_toward(hero.position, 260 * delta)
func openpixo_state() -> Dictionary:
    return {}
`, { fast: true, durationMs: 12_000, script });
  expect(playtest.watch!.hidden).toMatchObject([{ name: 'Duke' }]);
});

it.runIf(process.env.PIXO_TEST_GODOT)('jumps late over the first gap of a Godot game and says that it never got past the second', { timeout: 180_000 }, async () => {
  const { status, playtest } = await godotGame(`extends Node2D
var hero := Sprite2D.new()
var fall := 0.0
func _ready() -> void:
    var picture := Image.create(60, 50, false, Image.FORMAT_RGBA8)
    picture.fill(Color.CORAL)
    hero.name = "Fox"
    hero.texture = ImageTexture.create_from_image(picture)
    hero.offset = Vector2(0, -25)
    hero.position = Vector2(200, 500)
    add_child(hero)
    var camera := Camera2D.new()
    camera.limit_left = 0
    camera.limit_top = 0
    camera.limit_right = 8000
    camera.limit_bottom = 720
    hero.add_child(camera)
func _process(delta: float) -> void:
    hero.position.x = clampf(hero.position.x + (int(Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_A))) * 400 * delta, 40, 7960)
    var hole := hero.position.x > 900 and hero.position.x < 1200 or hero.position.x > 2000 and hero.position.x < 3000
    if hero.position.y >= 500 and not hole and (Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_SPACE)):
        fall = -700
    fall += 1500 * delta
    hero.position.y += fall * delta
    if not hole and hero.position.y >= 500 and hero.position.y < 560:
        hero.position.y = 500
        fall = 0
    if hero.position.y > 760:
        hero.position = Vector2(200, 500)
        fall = 0
func openpixo_state() -> Dictionary:
    return {}
`, { walk: true }, expect.stringMatching(/^The walk saw only 27% of the place: the hero fell at/));
  const { short } = playtest.walk!;
  expect([status, short]).toMatchObject(['failed', { fell: true, part: expect.closeTo(0.27, 1) }]);
  expect([short!.at[0] > 2000 && short!.at[0] < 2700, short!.times > 2]).toEqual([true, true]);
});
