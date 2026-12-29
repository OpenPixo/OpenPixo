import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gameMapCameraBox, gameMapThings, type EngineProfile, type GameMap } from '@openpixo/contracts';
import type { PixoMap as Reader } from '../../../../../game-sdk/openpixo-map/web/pixo-map.js';
import { installMapReader, mapReader } from '../../../src/game/map/reader.js';
import { Floor } from '../../../src/game/map/walk.js';
import { viewMap } from '../../../src/game/map/view.js';
import { cellar, halls, yard } from './places.js';

const sdkDir = path.resolve(import.meta.dirname, '../../../../../game-sdk');
const { PixoMap } = await import(pathToFileURL(path.join(sdkDir, 'openpixo-map/web/pixo-map.ts')).href) as { PixoMap: new (data: GameMap) => Reader };
const godot: EngineProfile = { engine: 'godot', evidence: ['project.godot'], commands: {} } as unknown as EngineProfile;

/** Points all over the yard, the same ones each time. */
function points(count: number): Array<[number, number]> {
  let a = 11;
  const next = () => (a = a * 16807 % 2147483647) / 2147483647 * 12;
  return Array.from({ length: count }, () => [next(), next()]);
}

describe('the reader a game gets', () => {
  const place = yard({ objects: [...yard().objects, { id: 'wall', kind: 'wall', at: [8, 5], flip: true }, { id: 'banner', kind: 'wall', at: [2.5, 6], solid: false }] });
  const map = new PixoMap(place), floor = new Floor(place);

  it('has room for a body exactly where the command found room', () => {
    // The rules are written twice, because game code carries another licence than the app. This holds them together.
    for (const cell of points(4000)) expect(map.hasRoom(cell, 0.28), cell.join()).toBe(floor.hasRoom(cell, 0.28));
  });

  it('never lets a body into anything, however fast it goes', () => {
    let at: [number, number] = [5.5, 6.5];
    for (const [x, z] of points(3000)) {
      at = map.slide(at, [(x - 6) * 0.4, (z - 6) * 0.4], 0.28);
      expect(floor.hasRoom(at, 0.25), at.join()).toBe(true);
    }
  });

  it('leads around things in straight lines, and to the nearest spot beside something solid', () => {
    const way = map.way([4, 5], [4, 0.8 + 1.2]);
    expect(way.length).toBeGreaterThan(0);
    const round = map.way([9.5, 5], [6.5, 5]);
    expect(round.length).toBeGreaterThan(1);
    expect(round.at(-1)).toEqual([6.5, 5]);
    let from: [number, number] = [9.5, 5];
    for (const to of round) { for (let i = 1; i <= 20; i++) expect(floor.hasRoom([from[0] + (to[0] - from[0]) * i / 20, from[1] + (to[1] - from[1]) * i / 20], 0.27)).toBe(true); from = to; }
  });

  it('opens a way when a wall is gone, and closes it again', () => {
    expect(map.hasRoom([8, 5], 0.28)).toBe(false);
    map.setSolid('wall', false);
    expect(map.way([9.5, 5], [6.5, 5])).toEqual([[6.5, 5]]);
    map.setSolid('wall', true);
    expect(map.way([9.5, 5], [6.5, 5]).length).toBeGreaterThan(1);
  });

  it('lets somebody out who stands in something, and closes what was open at first', () => {
    for (const from of [[4, 2.5], [8, 5], [5.5, 1.02]] as Array<[number, number]>) {
      let at = from;
      for (let i = 0; i < 60; i++) at = map.slide(at, [0.05, 0], 0.28);
      expect(floor.hasRoom(at, 0.25), from.join()).toBe(true);
    }
    expect(map.hasRoom([2.5, 6], 0.28)).toBe(true);
    map.setSolid('banner', true);
    expect(map.hasRoom([2.5, 6], 0.28)).toBe(false);
    map.setSolid('banner', false);
    expect(map.hasRoom([2.5, 6], 0.28)).toBe(true);
  });

  it('hands the game its own keys and mirrors a whole kind', () => {
    const { kinds } = yard(), one = new PixoMap(yard({ kinds: { ...kinds, hut: { ...kinds.hut!, flip: true, opens: 'inside' } } }));
    expect(one.findThing('hut')).toMatchObject({ opens: 'inside', flip: true, use: [5.5, 2.5], covers: [[3, 1, 5, 4]] });
    expect(new Floor(yard({ kinds: { ...kinds, hut: { ...kinds.hut!, flip: true } } })).things[0]).toMatchObject({ flip: true, covers: [[3, 1, 5, 4]] });
    const { x, y } = one.toScreen([3.5, 7.25]);
    expect(one.toCell({ x, y })).toEqual([3.5, 7.25]);
  });

  it('puts whoever moves before or behind things, by where they stand', () => {
    const order = map.order([{ cell: [4, 4] }, { cell: [4, 1.1] }]);
    expect(order.indexOf('hut')).toBeLessThan(order.indexOf(0));
    expect(order.indexOf(1)).toBeLessThan(order.indexOf('hut'));
    expect(order).toHaveLength(place.objects.length + 2);
    // Only what is on screen is sorted.
    const { x, y } = map.toScreen([8.5, 7.5]);
    expect(map.order([], { left: x - 5, right: x + 5, top: y - 5, bottom: y })).toEqual(['tree']);
  });

  it('minds a picture that is much wider than its foot', () => {
    // The lamp stands on a tiny spot. Its arm reaches over somebody a good step behind it, who has to be drawn first.
    const lamp: GameMap['kinds'][string] = { covers: [[-0.1, -0.1, 0.1, 0.1]], height: 2.4, parts: [{ box: [-0.1, 1.8, 2.2, 2.4, -0.1, 0.1] }] };
    const reaching = new PixoMap(yard({ kinds: { ...yard().kinds, lamp }, objects: [{ id: 'lamp', kind: 'lamp', at: [4, 6] }] }));
    for (let i = 0; i < 40; i++) {
      const cell: [number, number] = [4.45 + i * 0.01, 4.75], order = reaching.order([{ cell }]);
      expect(order, cell.join()).toEqual([0, 'lamp']);
    }
  });

  it('says where the camera stops', () => {
    const shown = yard({ camera: { at: [5.3, 6.1], size: [901, 501] } }), { left, top, width, height } = gameMapCameraBox(shown)!;
    expect(new PixoMap(shown).camera).toEqual({ left, top, right: left + width, bottom: top + height });
    expect(map.camera).toBeUndefined();
  });

  it('draws the small map from the same ground', () => {
    const pixels = map.smallMap(60, 30), alpha = (cell: [number, number]) => { const { x, y } = map.toScreen(cell), { left, right, top, bottom } = map.bounds(); return pixels[(Math.floor((y - top) / (bottom - top) * 30) * 60 + Math.floor((x - left) / (right - left) * 60)) * 4 + 3]; };
    expect(alpha([5.5, 6.5])).toBeGreaterThan(0);
    expect(alpha([4, 2.5])).toBe(0);
  });
});

/** Rooms with everything a wall can do: turns, a block in the middle, doorways, a window, a gate at an exit, a passage and things that hang. */
const rooms: Record<string, GameMap> = {
  cellar: cellar(),
  doors: cellar({ exits: [{ id: 'up', at: [4.5, 2.5], width: 1 }, { id: 'out', at: [9.5, 5.5] }, { id: 'hole', at: [6, 5.5] }] }),
  built: cellar({ objects: [{ id: 'window', kind: 'window', at: [5.3, 2] }, { id: 'gate', kind: 'window', at: [2, 6], flip: true, door: true }, { id: 'candle', kind: 'candle', at: [8.5, 2] }], exits: [{ id: 'west', at: [2.5, 6], width: 2 }] }),
  thin: halls(1),
  thicker: halls(2, { exits: [{ id: 'out', at: [11.5, 7.5], width: 1 }] }),
  block: cellar({ start: [2.5, 1.5], ground: { ...cellar().ground, rows: ['##########', '#......###', '#..##....#', '#..##..#.#', '#......#.#', '##########'] }, exits: [{ id: 'end', at: [8.5, 4.5], width: 1 }] }),
};

/** Draws every thing as a picture of its own, lays them on each other in the reader's order, and names each pair where one lies over another that really stands before it. */
function wrongly(place: GameMap): string[] {
  const things = gameMapThings(place), truth = viewMap(place, things), number = new Map(things.map(({ id }, i) => [id, i])), top = new Int32Array(truth.who.length).fill(-1), depth = new Float32Array(top.length), pairs = new Set<string>();
  for (const id of new PixoMap(place).order([]) as string[]) {
    const i = number.get(id)!, one = viewMap(place, things.map((thing, j) => j === i ? thing : { ...thing, parts: [], covers: [] }));
    one.who.forEach((who, p) => { if (who === i) { top[p] = i; depth[p] = one.depth[p]!; } });
  }
  top.forEach((who, p) => { if (who >= 0 && who !== truth.who[p] && truth.depth[p]! - depth[p]! > 0.02) pairs.add(`${things[who]!.id} over ${things[truth.who[p]!]!.id}`); });
  return [...pairs].sort();
}

describe('the walls of a room', () => {
  const told = (things: ReadonlyArray<{ id: string; kind: string; at: readonly number[]; flip: boolean; covers: ReadonlyArray<readonly number[]>; solid: boolean; height: number; wall?: string }>) => things.map(({ id, kind, at, flip, covers, solid, height, wall }) => ({ id, kind, at, flip, covers, solid, height, wall }));

  it.each(Object.entries(rooms))('are the same in the game as in the drawing: %s', (_name, room) => {
    const map = new PixoMap(room), floor = new Floor(room);
    expect(map.things.length).toBeGreaterThan(room.objects.length + 10);
    expect(told(map.things)).toEqual(told(gameMapThings(room)));
    // The game opens a door when it wants to. Until then nobody walks through it.
    if (!room.objects.some(object => object.door)) for (const cell of points(1500)) expect(map.hasRoom(cell, 0.28), cell.join()).toBe(floor.hasRoom(cell, 0.28));
  });

  it('stand behind whoever is in the room and before whoever is past them, and carry what hangs on them', () => {
    const map = new PixoMap(rooms.built!), order = map.order([{ cell: [7.5, 2.4] }]), place = (one: string | number) => order.indexOf(one);
    expect(place('wall:7,2')).toBeLessThan(place(0));
    expect(place('wall:8,2')).toBeLessThan(place('candle'));
    expect(place(0)).toBeLessThan(place('edge:7,8'));
  });

  it.each([1, 2, 3])('lie on each other as they stand, with %i cells of rock between two rooms', { timeout: 30_000 }, thick => {
    const { kinds } = cellar(), deep = { ...kinds, plain: { covers: [[0, -1, 1, 0]] as [number, number, number, number][], height: 3 }, niche: { covers: [[0, -0.8, 1, 0]] as [number, number, number, number][], height: 3 }, kerb: { covers: [[0, 0, 1, 1]] as [number, number, number, number][], height: 0.4 }, cap: { covers: [[0, 0, 1, 1]] as [number, number, number, number][], height: 0.5 } };
    for (const place of [halls(thick), halls(thick, { kinds: deep })]) {
      // A post shows whole where it is built into a wall, and so does the end of a low one. Nothing else may lie over what stands before it.
      expect(wrongly(place).filter(pair => !/^post:|^(?:turn|end|stop):\S+ over edge:/u.test(pair))).toEqual([]);
    }
  });
});

describe('putting it into a game', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-map-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('installs, updates its own copy and leaves one that was changed by hand', async () => {
    const reader = (await mapReader(dir, sdkDir, godot))!, file = path.join(dir, 'maps', 'pixo_map.gd');
    expect(reader.file).toBe('maps/pixo_map.gd');
    expect(await installMapReader(dir, reader)).toBe('installed');
    expect(await installMapReader(dir, reader)).toBe('current');
    // An older one that nobody touched is replaced, also with Windows line ends.
    await writeFile(file, (await readFile(file, 'utf8')).replaceAll('\n', '\r\n'));
    expect(await installMapReader(dir, reader)).toBe('current');
    await writeFile(file, `${await readFile(file, 'utf8')}\n# mine\n`);
    expect(await installMapReader(dir, reader)).toBe('changed');
    expect(await readFile(file, 'utf8')).toContain('# mine');
  });

  it('gives a JavaScript game a reader without types that runs', async () => {
    await writeFile(path.join(dir, 'package.json'), '{"type":"module","dependencies":{"phaser":"3.90.0"}}');
    await mkdir(path.join(dir, 'src'));
    const reader = (await mapReader(dir, sdkDir, { engine: 'phaser', evidence: ['package.json'], commands: {} } as unknown as EngineProfile))!;
    expect(reader.file).toBe('src/pixo-map.js');
    await installMapReader(dir, reader);
    const module = await import(pathToFileURL(path.join(dir, 'src', 'pixo-map.js')).href) as { PixoMap: new (data: GameMap) => Reader };
    expect(new module.PixoMap(yard()).hasRoom([5.5, 6.5], 0.28)).toBe(true);
  });

  /** `PIXO_TEST_GODOT` names a Godot 4 executable. */
  it.runIf(process.env.PIXO_TEST_GODOT)('says the same in Godot as in a web game', { timeout: 120_000 }, async () => {
    const place = yard({ objects: [...yard().objects, { id: 'wall', kind: 'wall', at: [8, 5], flip: true }], camera: { at: [5.3, 6.1], size: [901, 501] } }), map = new PixoMap(place), cells = points(1200);
    await installMapReader(dir, (await mapReader(dir, sdkDir, godot))!);
    await writeFile(path.join(dir, 'project.godot'), 'config_version=5\n');
    await writeFile(path.join(dir, 'maps', 'yard.json'), JSON.stringify(place));
    await writeFile(path.join(dir, 'cells.json'), JSON.stringify(cells));
    await writeFile(path.join(dir, 'rooms.json'), JSON.stringify(rooms));
    await writeFile(path.join(dir, 'ask.gd'), `extends SceneTree
func _init() -> void:
	var map = load("res://maps/pixo_map.gd").new("res://maps/yard.json")
	var cells: Array = JSON.parse_string(FileAccess.get_file_as_string("res://cells.json"))
	var said := []
	for i in cells.size() - 1:
		var a := Vector2(cells[i][0], cells[i][1])
		var b := Vector2(cells[i + 1][0], cells[i + 1][1])
		var room: bool = map.has_room(a, 0.28)
		var there: Vector2 = map.slide(a, (b - a) * 0.1, 0.28)
		var way: PackedVector2Array = map.way(a, b) if room else PackedVector2Array()
		said.append([room, snappedf(there.x, 0.01), snappedf(there.y, 0.01), way.is_empty(), map.order([{ "cell": a }, { "cell": b }])])
	said.append([map.camera.position.x, map.camera.position.y, map.camera.end.x, map.camera.end.y])
	FileAccess.open("res://said.json", FileAccess.WRITE).store_string(JSON.stringify(said))
	var built := {}
	var rooms: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://rooms.json"))
	for name in rooms:
		var room = load("res://maps/pixo_map.gd").new(rooms[name])
		var list := []
		for thing in room.things:
			list.append([thing.id, thing.kind, thing.get("wall"), thing.solid, thing.covers.map(func(box): return [box.position.x, box.position.y, box.end.x, box.end.y])])
		built[name] = [list, room.order([{ "cell": Vector2(7.5, 2.4) }])]
	FileAccess.open("res://built.json", FileAccess.WRITE).store_string(JSON.stringify(built))
	quit()
`);
    await promisify(execFile)(process.env.PIXO_TEST_GODOT!, ['--headless', '--path', dir, '-s', 'ask.gd'], { env: { ...process.env, APPDATA: path.join(dir, 'user') }, windowsHide: true });
    const said = JSON.parse(await readFile(path.join(dir, 'said.json'), 'utf8')) as Array<[boolean, number, number, boolean, unknown[]]>;
    const built = JSON.parse(await readFile(path.join(dir, 'built.json'), 'utf8')) as Record<string, [Array<[string, string, string | null, boolean, number[][]]>, unknown[]]>;
    for (const [name, room] of Object.entries(rooms)) {
      const same = new PixoMap(room), [list, order] = built[name]!;
      expect(list.map(([id, kind, wall, solid]) => [id, kind, wall, solid]), name).toEqual(same.things.map(({ id, kind, wall, solid }) => [id, kind, wall ?? null, solid]));
      list.forEach(([id, , , , boxes], i) => boxes.flat().forEach((value, n) => expect(value, `${name} ${id}`).toBeCloseTo(same.things[i]!.covers.flat()[n]!, 3)));
      expect(order, name).toEqual(same.order([{ cell: [7.5, 2.4] }]));
    }
    const { left, top, right, bottom } = map.camera!;
    expect(said.pop()).toEqual([left, top, right, bottom]);
    expect(said).toHaveLength(cells.length - 1);
    said.forEach(([room, x, z, stuck, order], i) => {
      const a = cells[i]!, b = cells[i + 1]!;
      expect(room, a.join()).toBe(map.hasRoom(a, 0.28));
      expect(order).toEqual(map.order([{ cell: a }, { cell: b }]));
      const there = map.slide(a, [(b[0] - a[0]) * 0.1, (b[1] - a[1]) * 0.1], 0.28);
      expect(Math.hypot(there[0] - x, there[1] - z), a.join()).toBeLessThan(0.02);
      if (!room) return;
      expect(stuck, `${a} to ${b}`).toBe(map.way(a, b).length === 0);
    });
  });
});
