import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gameSideFloor, gameSideGround, gameSideLight, type EngineProfile, type GameSideMap } from '@openpixo/contracts';
import type { PixoSide as Reader } from '../../../../../../game-sdk/openpixo-map/web/pixo-side.js';
import { mapReader } from '../../../../src/game/map/reader.js';
import { installGameSdkFile } from '../../../../src/game/sdk-file.js';
import { hollow } from './places.js';

const sdkDir = path.resolve(import.meta.dirname, '../../../../../../game-sdk');
const { PixoSide } = await import(pathToFileURL(path.join(sdkDir, 'openpixo-map/web/pixo-side.ts')).href) as { PixoSide: new (data: GameSideMap) => Reader };
const godot: EngineProfile = { engine: 'godot', evidence: ['project.godot'], commands: {} } as unknown as EngineProfile;
const picture = (file: string, left: number, top: number, width: number, height: number) => ({ file: `maps/${file}`, left, top, width, height });
const pictured = hollow({ lamps: [{ at: [1000, 300], reach: 420, color: '#ffa040' }], pictures: {
  of: 'x', ground: [picture('g1.webp', 0, 240, 2048, 480), picture('g2.webp', 2048, 240, 1792, 480)], front: [picture('f1.webp', 0, 281, 2048, 290)], mist: [picture('m1.webp', 0, 400, 3840, 320)],
  back: [{ speed: 0.2, width: 1500, parts: [picture('b1.webp', 0, 0, 1000, 720), picture('b2.webp', 1000, 0, 500, 720)] }, { speed: 0.5, width: 2400, parts: [picture('t1.webp', 0, 0, 2400, 720)] }],
} });

function random(seed: number): () => number { let a = seed; return () => (a = a * 16807 % 2147483647) / 2147483647; }

describe('the side-view reader a web game gets', () => {
  const place = new PixoSide(pictured);

  it('knows the same ground and the same light as the command', () => {
    for (let x = 0; x <= 3840; x += 3) {
      const ground = place.groundAt(x), want = gameSideGround(pictured, x);
      if (want === null) expect(ground).toBeNull(); else expect(ground).toBeCloseTo(want, 6);
      place.light(x, 500).forEach((value, c) => expect(value).toBeCloseTo(gameSideLight(pictured, x, 500)[c]!, 6));
    }
    expect(place.floorAt(1700, 300)).toMatchObject({ y: 385, ledge: 'root' });
    expect(place.floorAt(1700, 400)).toMatchObject({ y: 530 });
    expect(place.floorAt(690, 200)!.slope).toBeCloseTo(-90 / 340, 6);
    expect(place.floorAt(1300, 200)).toBeNull();
  });

  it('gives a tint that an engine can multiply with, warm beside the lamp', () => {
    const tint = place.tint(1000, 300);
    expect((tint >> 16) & 255).toBe(255);
    expect(tint & 255).toBeLessThan((tint >> 8) & 255);
  });

  it('never lets a body into the ground or through a wall, however it moves', () => {
    const next = random(5);
    let body = { x: 120, y: 560, on: true }, gaps = 0;
    for (let i = 0; i < 20_000; i++) {
      const dx = (next() - 0.45) * 60, dy = body.on && next() < 0.8 ? 0 : (next() - 0.5) * 80 + 10;
      body = place.move(body, dx, dy, 15);
      const ground = gameSideGround(pictured, body.x);
      if (ground !== null) expect(body.y, `${body.x}`).toBeLessThanOrEqual(ground + 1e-6);
      for (const [wall, top, open] of [[1240, 470, 1], [1510, 530, -1], [2060, 440, -1]] as const) if (body.y > top + 17) expect((body.x - wall) * open < 15 - 1e-6 && (body.x - wall) * open > 0, `${body.x}, ${body.y}`).toBe(false);
      if (body.y > 900) { gaps++; body = { x: 120, y: 560, on: true }; }
    }
    expect(gaps).toBeGreaterThan(0);
  });

  it('keeps the feet on a slope both ways, stops at a wall and falls off an edge', () => {
    let body = { x: 500, y: 560, on: true } as ReturnType<Reader['move']>;
    for (let i = 0; i < 60; i++) { body = place.move(body, 6, 1, 15); expect(body.on, `${body.x}`).toBe(true); }
    for (let i = 0; i < 60; i++) { body = place.move(body, -6, 1, 15); expect(body.on, `${body.x}`).toBe(true); expect(body.y).toBeCloseTo(gameSideGround(pictured, body.x)!, 3); }
    body = { x: 1900, y: 530, on: true, wall: false };
    for (let i = 0; i < 60; i++) body = place.move(body, 6, 1, 15);
    expect(body).toMatchObject({ x: 2045, y: 530, on: true, wall: true });
    body = { x: 1200, y: 470, on: true, wall: false };
    for (let i = 0; i < 20; i++) body = place.move(body, 6, 1, 15);
    expect(body.on).toBe(false);
  });

  it('lands on a ledge from above, passes it from below, and drops through when asked', () => {
    let body: ReturnType<Reader['move']> = place.move({ x: 1700, y: 380, on: false }, 0, 20, 15);
    expect(body).toMatchObject({ y: 385, on: true, ledge: 'root' });
    expect(place.move({ x: 1700, y: 400, on: false }, 0, -40, 15)).toMatchObject({ y: 360, on: false });
    // Too fast to be seen on it.
    expect(place.move({ x: 1700, y: 200, on: false }, 0, 320, 15)).toMatchObject({ y: 385, on: true });
    body = place.move(body, 0, 4, 15, { drop: true });
    expect(body).toMatchObject({ y: 389, on: false });
    // A lift is where the game puts it.
    const lift = new PixoSide(pictured);
    lift.ledge('root')!.at = [1660, 300];
    expect(lift.move({ x: 1700, y: 290, on: false }, 0, 20, 15)).toMatchObject({ y: 300, ledge: 'root' });
    expect(place.floorAt(1700, 300)!.y).toBe(385);
  });

  it('lists every picture once in its place, and enough of the layers behind for the whole way', () => {
    const list = place.pictures(), speeds = new Set(list.map(({ speed }) => speed));
    expect([...speeds]).toEqual([0.2, 0.5, 1]);
    const behind = list.filter(({ speed }) => speed === 0.2), needed = (3840 - 1280) * 0.2 + 1280;
    expect(Math.min(...behind.map(({ x }) => x))).toBe(0);
    expect(Math.max(...behind.map(({ x, width }) => x + width))).toBeGreaterThanOrEqual(needed);
    const depth = (file: string) => list.find(one => one.file.endsWith(file))!.depth;
    expect(depth('b1.webp')).toBeLessThan(depth('t1.webp'));
    expect(depth('t1.webp')).toBeLessThan(depth('g1.webp'));
    // Whoever walks here is drawn at depth 1 to 9.
    expect(depth('g1.webp')).toBe(0);
    expect(depth('f1.webp')).toBe(10);
    expect(list.filter(({ file }) => file.endsWith('m1.webp')).map(({ depth: at }) => at > 0).sort()).toEqual([false, true]);
    expect(place.files().length).toBe(new Set(list.map(({ file }) => file)).size);
    expect(new PixoSide(hollow()).pictures()).toEqual([]);
  });
});

/** A stretch of a runner: level at both ends, a hill, a gap and a ledge between. */
const stretch = (name: string, lamp: number): GameSideMap => hollow({ name, size: [2000, 720], start: [100, 560], exits: [], ground: [[[0, 560], [500, 560], [700, 500], [900, 500]], [[1150, 560], [2000, 560]]], ledges: [{ id: 'root', at: [1300, 420], width: 200 }], spawns: [{ id: 'coin', at: [600, 400] }], lamps: [{ at: [lamp, 400], reach: 300 }],
  pictures: { of: name, ground: [picture(`${name}-g1.webp`, 0, 400, 2000, 320)], front: [picture(`${name}-f1.webp`, 0, 540, 2000, 30)], back: [{ speed: 0.5, width: 900, parts: [picture(`${name}-b1.webp`, 0, 0, 900, 720)] }] } });

describe('a run of stretches one after the other', () => {
  it('goes on over the joint as if it were one place', () => {
    const run = new PixoSide(stretch('one', 400)), before = run.pictures(), more = run.add(stretch('two', 1700));
    expect(run.size).toEqual([4000, 720]);
    expect(run.groundAt(2000)).toBe(560);
    expect(run.groundAt(2600)).toBeCloseTo(530, 6);
    expect(run.groundAt(3000)).toBeNull();
    expect(run.floorAt(3400, 300)).toMatchObject({ y: 420, ledge: '1-root' });
    expect(run.spawns.map(({ id, at }) => [id, ...at])).toEqual([['coin', 600, 400], ['1-coin', 2600, 400]]);
    // Each keeps the light it was painted with.
    for (const x of [30, 700, 1990]) { expect(run.light(x, 500)).toEqual(new PixoSide(stretch('one', 400)).light(x, 500)); expect(run.light(2000 + x, 500)).toEqual(new PixoSide(stretch('two', 1700)).light(x, 500)); }
    // Only what is new has to be put up, and what lies behind comes from the first.
    expect(run.pictures()).toHaveLength(before.length + more.length);
    expect(more.filter(({ speed }) => speed === 1).map(({ file, x }) => [file, x])).toEqual([['maps/two-g1.webp', 2000], ['maps/two-f1.webp', 2000]]);
    expect(more.filter(({ speed }) => speed === 0.5).every(({ file }) => file === 'maps/one-b1.webp')).toBe(true);
    let body: ReturnType<Reader['move']> = { x: 1500, y: 560, on: true };
    for (let i = 0; i < 200 && body.x < 2480; i++) { body = run.move(body, 9, 1, 15); expect(body).toMatchObject({ on: true, wall: false, y: 560 }); }
    expect(body.x).toBeGreaterThan(2470);
    // The end of the last one is still an end.
    body = { x: 3900, y: 560, on: true };
    for (let i = 0; i < 50; i++) body = run.move(body, 9, 1, 15);
    expect(body).toMatchObject({ x: 3985, on: true, wall: true });
  });

  it('has everything loaded that a longer way will show', () => {
    const one = stretch('one', 400), wide: GameSideMap = { ...one, pictures: { ...one.pictures!, back: [{ speed: 0.1, width: 6000, parts: [0, 1, 2].map(i => picture(`one-b${i}.webp`, i * 2000, 0, 2000, 720)) }] } };
    const run = new PixoSide(wide), loaded = new Set([...run.files(), ...new PixoSide(stretch('two', 1700)).files()]);
    for (let i = 0; i < 20; i++) for (const { file } of run.add(stretch('two', 1700))) expect(loaded).toContain(file);
    expect(run.pictures().map(({ file }) => file)).toContain('maps/one-b2.webp');
  });

  it('makes a wall where the next one begins higher', () => {
    const run = new PixoSide(stretch('one', 400));
    run.add({ ...stretch('two', 1700), ground: [[[0, 480], [2000, 480]]] });
    let body: ReturnType<Reader['move']> = { x: 1900, y: 560, on: true };
    for (let i = 0; i < 50; i++) body = run.move(body, 9, 1, 15);
    expect(body).toMatchObject({ x: 1985, y: 560, wall: true });
  });
});

describe('putting it into a game', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-side-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('gives a JavaScript game a reader without types that runs', async () => {
    await writeFile(path.join(dir, 'package.json'), '{"type":"module","dependencies":{"phaser":"3.90.0"}}');
    await mkdir(path.join(dir, 'src'));
    const reader = (await mapReader(dir, sdkDir, { engine: 'phaser', evidence: ['package.json'], commands: {} } as unknown as EngineProfile, 'side'))!;
    expect(reader.file).toBe('src/pixo-side.js');
    await installGameSdkFile(dir, reader);
    const module = await import(pathToFileURL(path.join(dir, 'src', 'pixo-side.js')).href) as { PixoSide: new (data: GameSideMap) => Reader };
    expect(new module.PixoSide(hollow()).groundAt(100)).toBe(560);
  });

  /** `PIXO_TEST_GODOT` names a Godot 4 executable. */
  it.runIf(process.env.PIXO_TEST_GODOT)('says the same in Godot, and builds ground there that a body stands on', { timeout: 120_000 }, async () => {
    const place = new PixoSide(pictured), next = random(9), points = Array.from({ length: 600 }, (): [number, number] => [next() * 3840, next() * 700]);
    await installGameSdkFile(dir, (await mapReader(dir, sdkDir, godot, 'side'))!);
    await writeFile(path.join(dir, 'project.godot'), 'config_version=5\n');
    // Without pictures in the project the node still has everything that is solid.
    await writeFile(path.join(dir, 'maps', 'hollow.json'), JSON.stringify(pictured));
    for (const [name, lamp] of [['one', 400], ['two', 1700]] as const) await writeFile(path.join(dir, 'maps', `${name}.json`), JSON.stringify(stretch(name, lamp)));
    await writeFile(path.join(dir, 'points.json'), JSON.stringify(points));
    await writeFile(path.join(dir, 'ask.gd'), `extends SceneTree
var frames := 0
var stumbles := 0
var bodies := []
var runner := CharacterBody2D.new()
func _initialize() -> void:
	var place = load("res://maps/pixo_side.gd").new("res://maps/hollow.json")
	var said := []
	for point in JSON.parse_string(FileAccess.get_file_as_string("res://points.json")):
		var floor: Dictionary = place.floor_at(Vector2(point[0], point[1]))
		var light: Color = place.light(Vector2(point[0], point[1]))
		said.append([floor.get("y"), floor.get("slope"), floor.get("ledge"), light.r, light.g, light.b])
	var pictures: Array = place.pictures().map(func(one): return [one.file, one.x, one.y, one.width, one.height, one.speed, one.depth])
	FileAccess.open("res://said.json", FileAccess.WRITE).store_string(JSON.stringify([said, pictures]))
	var node: Node2D = place.build()
	root.add_child(node)
	var run = load("res://maps/pixo_side.gd").new("res://maps/one.json")
	var way: Node2D = run.build()
	way.position.y = 3000
	root.add_child(way)
	way.add_child(run.add("res://maps/two.json"))
	runner.position = Vector2(1500, 3560)
	runner.floor_snap_length = 8
	var feet := CollisionShape2D.new()
	feet.shape = RectangleShape2D.new()
	feet.shape.size = Vector2(30, 60)
	feet.position = Vector2(0, -30)
	runner.add_child(feet)
	root.add_child(runner)
	FileAccess.open("res://run.json", FileAccess.WRITE).store_string(JSON.stringify([run.size.x, run.floor_at(Vector2(3400, 300)), run.pictures().map(func(one): return [one.file, one.x, one.speed]), run.light(Vector2(3700, 500)).r]))
	for at in [Vector2(120, 500), Vector2(690, 480), Vector2(1700, 300), Vector2(1700, 420), Vector2(1375, 500), Vector2(2300, 400)]:
		var body := CharacterBody2D.new()
		var shape := CollisionShape2D.new()
		shape.shape = RectangleShape2D.new()
		shape.shape.size = Vector2(20, 40)
		shape.position = Vector2(0, -20)
		body.add_child(shape)
		body.position = at
		root.add_child(body)
		bodies.append(body)
func _physics_process(_delta: float) -> bool:
	frames += 1
	for body in bodies:
		body.velocity = Vector2(0, 300)
		body.move_and_slide()
	runner.velocity = Vector2(540, 60)
	runner.move_and_slide()
	if not runner.is_on_floor() or runner.is_on_wall():
		stumbles += 1
	if frames < 90:
		return false
	FileAccess.open("res://stood.json", FileAccess.WRITE).store_string(JSON.stringify(bodies.map(func(body): return [body.position.y, body.is_on_floor()]) + [[runner.position.x, stumbles]]))
	return true
`);
    await promisify(execFile)(process.env.PIXO_TEST_GODOT!, ['--headless', '--path', dir, '-s', 'ask.gd'], { env: { ...process.env, APPDATA: path.join(dir, 'user') }, windowsHide: true });
    const [said, pictures] = JSON.parse(await readFile(path.join(dir, 'said.json'), 'utf8')) as [Array<[number | null, number | null, string | null, number, number, number]>, unknown[][]];
    said.forEach(([y, slope, ledge, ...light], i) => {
      const [px, py] = points[i]!, floor = place.floorAt(px, py);
      if (!floor) { expect(y, points[i]!.join()).toBeNull(); } else { expect(y, points[i]!.join()).toBeCloseTo(floor.y, 2); expect(slope).toBeCloseTo(floor.slope, 3); expect(ledge).toBe(floor.ledge ?? null); }
      place.light(px, py).forEach((value, c) => expect(light[c]).toBeCloseTo(value, 3));
    });
    expect(pictures).toEqual(place.pictures().map(({ file, x, y, width, height, speed, depth }) => [file, x, y, width, height, speed, depth]));
    const stood = JSON.parse(await readFile(path.join(dir, 'stood.json'), 'utf8')) as Array<[number, boolean]>;
    for (const [i, want] of [[0, 560], [1, gameSideGround(pictured, 690)!], [2, gameSideFloor(pictured, [1700, 385])!], [3, 530], [5, 440]] as const) { expect(stood[i]![1], `${i}`).toBe(true); expect(Math.abs(stood[i]![0] - want), `${i}`).toBeLessThan(4); }
    expect(stood[4]![1]).toBe(false);
    const run = new PixoSide(stretch('one', 400)), [wide, floor, put, red] = JSON.parse(await readFile(path.join(dir, 'run.json'), 'utf8')) as [number, { y: number; ledge: string }, unknown[], number];
    run.add(stretch('two', 1700));
    expect([wide, floor.y, floor.ledge]).toEqual([4000, 420, '1-root']);
    expect(put).toEqual(run.pictures().map(({ file, x, speed }) => [file, x, speed]));
    expect(red).toBeCloseTo(run.light(3700, 500)[0], 3);
    // Over the joint at a run, without a stumble.
    const [far, stumbles] = stood[6] as unknown as [number, number];
    expect(far).toBeGreaterThan(2250);
    expect(stumbles).toBeLessThanOrEqual(1);
  });
});
