import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { gameEffectFaults, type GameEffect } from '@openpixo/contracts';

// What is used of the web player. Its own types need those of a browser, which the daemon is checked without.
type V3 = [number, number, number];
interface View { right: V3; up: V3; back: V3; flat: boolean; place(from: { x: number; y: number; z: number; size: number }, at: V3): V3 }
interface Spot { x: number; y: number; z?: number; out?: Spot }
interface Run { move(x: number, y: number, z?: number): void; stop(): void; set(dial: string, value: number): void; to(x: number, y: number, z?: number): void; shape(name: string, points: Spot[]): void; readonly dials: Record<string, number> }
interface Batch { layer: object; order: number; art: string; place: string; behind: boolean; data: number[] }
interface Core { readonly busy: boolean; readonly pieces: number; play(effect: string, spot: { x: number; y: number; z?: number }, options?: { size?: number; aim?: number | V3; seed?: number; to?: Spot }): Run; advance(seconds: number): void; clear(): void; build(view: (run: Run) => View): Batch[] }
interface Player {
  PixoEffects: new (find: (name: string) => GameEffect, onCue: (cue: { do: string }) => void, deep?: boolean) => Core;
  wholeEffect(effect: GameEffect, find: (name: string) => GameEffect): GameEffect;
  LOOKS: object; COLOURS: object; LOOK: string; CORNER: number;
  noisePicture(size: number): Uint8Array; viewOf(run: Run): View; settings(batch: Batch): number[][]; inks(run: Run, layer: object): number[][];
}

const sdk = path.resolve(import.meta.dirname, '../../../../../game-sdk/openpixo-effects');
const { COLOURS, CORNER, inks, LOOK, LOOKS, noisePicture, PixoEffects, settings, viewOf, wholeEffect } = await import(pathToFileURL(path.join(sdk, 'web/pixo-effects.ts')).href) as Player;
const names = (await readdir(path.join(sdk, 'setups'))).map(file => file.slice(0, -5));
const setups: Record<string, GameEffect> = Object.fromEntries(await Promise.all(names.map(async name => [name, JSON.parse(await readFile(path.join(sdk, 'setups', `${name}.json`), 'utf8')) as GameEffect] as const)));
const godotPlayer = await readFile(path.join(sdk, 'godot/pixo_effects.gd'), 'utf8');

function start(cues: string[] = []) {
  const core = new PixoEffects(name => setups[name]!, cue => { cues.push(cue.do); });
  /** Every number of every corner, and how far to the right each of them lies. */
  const corners = () => core.build(viewOf).map(batch => batch.data), across = () => corners().flatMap(data => data.filter((_, i) => i % CORNER === 0));
  return { core, corners, across };
}

describe('the setups', () => {
  it.each(names)('%s has nothing that a player does not know', name => {
    expect(gameEffectFaults(setups[name], { looks: Object.keys(LOOKS), colours: Object.keys(COLOURS) })).toEqual([]);
  });
});

describe('the player a web game gets', () => {
  it('plays the same effect again from the same seed, and leaves nothing behind', () => {
    const [one, two] = [start(), start()];
    for (const { core } of [one, two]) core.play('heavy-hit', { x: 200, y: 100 }, { seed: 5 });
    expect(one.corners().length).toBeGreaterThan(3);
    for (let i = 0; i < 200; i++) { one.core.advance(1 / 60); two.core.advance(1 / 60); expect(one.corners()).toEqual(two.corners()); }
    expect(one.core.pieces).toBe(0);
    expect(one.core.busy).toBe(false);
  });

  it('comes to the same length on a slow and on a fast screen, with every cue once', () => {
    const lengths = [20, 60, 144].map(fps => {
      const cues: string[] = [], { core } = start(cues);
      core.play('explosion', { x: 0, y: 0 }, { seed: 3 });
      let time = 0;
      while (core.busy && time < 10) { core.advance(1 / fps); time += 1 / fps; }
      expect(cues).toEqual(['stop', 'shake']);
      return time;
    });
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(0.1);
    expect(lengths[0]).toBeLessThan(2.5);
  });

  it('flies along until it is stopped, and lets what it threw live on', () => {
    const { core, across } = start(), run = core.play('projectile', { x: 0, y: 0 });
    for (let i = 1; i <= 120; i++) { run.move(i * 10, 0); core.advance(1 / 60); }
    // Around where the game put it, with a wake behind it that is no longer than it should be.
    expect(Math.max(...across())).toBeGreaterThan(1200);
    expect(Math.min(...across())).toBeGreaterThan(700);
    expect(Math.min(...across())).toBeLessThan(1000);
    const before = core.pieces;
    run.stop();
    core.advance(1 / 60);
    expect(core.pieces).toBeGreaterThan(5);
    expect(core.pieces).toBeLessThan(before);
    for (let i = 0; i < 60; i++) core.advance(1 / 60);
    expect([core.pieces, core.busy]).toEqual([0, false]);
  });

  it('lets a beam hang down whichever way it goes', () => {
    // How far below its two ends the middle of the beam is, in the picture, where down is more.
    const hangs = (to: number, sag?: number, tall = 1) => {
      const core = new PixoEffects(() => ({ flat: 0, dials: { pull: 1 }, layers: [{ look: 'bolt', there: true, follows: true, size: 4, tall, ...(sag ? { sag } : {}), by: { pull: { sag: [[0, 1], [1, 0.5]] } } }] }), () => {});
      core.play('line', { x: 0, y: 0 }, { to: { x: to, y: 0 } });
      const ys = core.build(viewOf).flatMap(({ data }) => Array.from({ length: data.length / CORNER }, (_, i) => data[i * CORNER + 1]!));
      return Math.round((Math.max(...ys) + Math.min(...ys)) / 2);
    };
    expect([hangs(300), hangs(300, 80), hangs(-300, 80), hangs(300, -80)]).toEqual([0, 20, 20, -20]);
    // One that is only half there yet hangs half as far.
    expect(hangs(300, 80, 0.5)).toBe(10);
  });

  it('is taken off the screen at once', () => {
    const { core, corners } = start();
    core.play('explosion', { x: 0, y: 0 });
    core.clear();
    expect([corners(), core.busy]).toEqual([[], false]);
  });
});

describe('the Godot player', () => {
  it('draws with the shader of the web player', () => {
    expect(godotPlayer.replaceAll('\r', '')).toContain(`const LOOK := """${LOOK.replaceAll('\r', '').replaceAll('texture2D(', 'texture(')}\n"""`);
  });

  /** `PIXO_TEST_GODOT` names a Godot 4 executable. */
  it.runIf(process.env.PIXO_TEST_GODOT)('puts every corner where the web player puts it, in the picture and in the world', { timeout: 240_000 }, async () => {
    // What no setup has: every look and every colour, painted parts that take turns, and what only some games need.
    const effects: Record<string, GameEffect> = { ...setups,
      looks: { flat: 0.6, style: { steps: 5, pixel: 3 }, layers: Object.keys(LOOKS).map((look, i) => ({ look, colour: Object.keys(COLOURS)[i % Object.keys(COLOURS).length]!, life: 2, ...(look === 'art' ? { art: ['coin', 'leaf'], count: 3 } : {}) })) },
      odd: { flat: 0.15, colours: { one: ['#ff8800'], two: ['000000', 'ffffff'] }, layers: [
        { look: 'shell', aimed: true, colour: 'one', life: 2, size: 120, turn: 30, tilt: [10, 40], grow: [[0, 0.2], [1, 1]] },
        { look: 'curtain', aimed: true, colour: 'two', count: 2, ring: 60, angle: [0, 360], life: 2, flare: 1.6, high: [80, 160], spin: [-60, 60], tilt: [10, 50] },
        { look: 'petal', colour: ['ff0000', '00ff00', '0000ff'], count: 9, over: 0.3, flip: true, life: [0.5, 1.5], size: [10, 30], wide: [[0, 1], [0.5, 0.2], [1, 1]], angle: [0, 360], rise: [20, 80], speed: [100, 300], gravity: 600, bounce: 0.6, swirl: 90, pull: 40, stir: 300, spin: [-300, 300] },
        { look: 'seal', place: 'among', aimed: true, life: 2, tilt: 35, flip: true, tall: 0.6, noise: { kind: 'cell', scale: [2, 3], pan: [0.1, 0.2], mix: 0.4, polar: true }, warp: 0.2, rim: 0.5, light: 0.3, bright: 1.5 },
        { look: 'slash', life: 2, tilt: 75, sweep: 240, band: 0.3, open: [[0, 0], [0.5, 1]], flip: true, count: 3 },
        // As a camera behind the figure needs it: the front lifted, then rolled over that.
        { look: 'slash', aimed: true, life: 2, size: 200, turn: [0, 30], lean: [15, 35], tilt: [20, 60], count: 2 },
      ] },
      // Pieces that begin at others, that stay on them and draw a trail, and what they say.
      chain: { layers: [
        { name: 'ball', look: 'solid', count: 3, over: 0.2, angle: [0, 360], rise: [40, 70], speed: [200, 300], gravity: 700, bounce: 0.6, life: [0.7, 1], size: 20 },
        { of: 'ball', look: 'wake', size: 10, high: [30, 60] },
        { of: 'ball', look: 'streak', mesh: 'trail', size: 6, high: 200, keep: 0.1 },
        { name: 'moon', of: 'ball', look: 'mote', follows: true, ring: 20, swirl: 400, size: 8 },
        { of: 'moon', every: 0.03, look: 'mote', life: 0.3, size: 5, carry: 0.5, speed: 30 },
        { of: 'ball', every: 0.05, at: 0.1, look: 'slash', aimed: true, life: 0.2, size: 40 },
        { of: 'ball', when: 'lands', look: 'puff', count: 2, angle: [0, 360], speed: 50, life: 0.4, size: 30 },
        { name: 'bit', of: 'ball', when: 'ends', look: 'streak', aimed: true, face: true, count: 4, angle: [-40, 40], speed: [100, 200], gravity: 900, breaks: true, life: 2, size: 15 },
        { of: 'bit', when: 'lands', look: 'plus', life: 0.2, at: 0.05, size: 12 },
      ], cues: [{ do: 'thud', of: 'ball', when: 'lands' }, { do: 'crack', of: 'ball', when: 'ends', at: 0.05 }] },
      // Thrown once, at the start, from what `play` was given.
      given: { dials: { power: 0 }, colours: { own: ['000000', 'ffffff'] }, layers: [
        { look: 'mote', colour: 'own', along: 'line', count: 12, speed: [50, 90], life: 2, size: 20, by: { power: { count: [[0, 0], [1, 1]] } } },
        { look: 'star', there: true, life: 2, size: 30 },
      ] },
      // Every value that a dial can turn, a target, shapes of the game and a line of its own.
      live: { dials: { a: 0.5, b: 1 }, looks: { spots: ['float d = noise_cell(p + seed) * points * 0.2;', 'm = d * (1.0 - r);', 'v = t + noise_cloud(rotated(p, 30.0)) * TAU * 0.1;'] }, layers: [
        { look: 'spots', follows: true, there: true, split: 0.1, by: { a: { grow: [[0, 0.5], [1, 2]], thin: [[0, 1], [1, 3]], points: 2, split: [[0, 0], [1, 1]], edge: 0.5, warp: 2, light: [[0, 1], [1, 0.2]], bright: [[0, 1], [1, 2]] }, b: { grow: 0.5, heat: [[0, 0], [1, 1]] } } },
        { look: 'mote', every: 0.04, there: true, life: [0.2, 0.5], angle: [0, 360], speed: 100, gravity: 100, drag: 1, stir: 100, swirl: 90, pull: 30, count: 2, by: { a: { count: [[0, 0.2], [1, 1.7]], every: [[0, 1], [1, 0.6]], life: 0.8, speed: 2, size: [[0, 1], [1, 0.3]], gravity: 3, drag: 2, stir: 0.5, swirl: 2, pull: [[0, 0], [1, 1]], fade: 0.5, stretch: 2 } } },
        { look: 'bolt', follows: true, there: true, from: [0, 50, 0], size: 40, by: { b: { wide: [[0, 0], [1, 1]], tall: [[0, 0], [1, 1]] } } },
        { look: 'bolt', every: 0.3, life: 0.2, there: true, size: 30 },
        { look: 'bolt', follows: true, there: true, size: 20, sag: 60, by: { a: { sag: [[0, 1], [1, -0.5]], tall: [[0, 0.3], [1, 1]] } } },
        { look: 'slash', life: 2, by: { a: { sweep: 0.5, band: 0.5, open: [[0, 1], [1, 0.4]] } } }, { look: 'curtain', life: 2, flare: 2, by: { a: { flare: 0.7, tall: 2 } } },
        { look: 'slash', mesh: 'trail', along: 'blade', follows: true, band: 0.6, keep: 0.12 }, { look: 'wake', mesh: 'trail', along: 'blade', follows: true, high: 90, by: { a: { band: 0.5 } } },
        { look: 'mote', along: 'blade', every: 0.05, life: 0.4, speed: [10, 60] }, { look: 'streak', along: 'body', every: 0.03, count: 2, life: 0.3, speed: 80, face: true }, { look: 'flame', along: 'body', every: 0.07, rise: 90, speed: 40, life: 0.3 },
        { look: 'plus', along: [[-50, 0, 0], [0, 80, 0], [50, 0, 30]], count: 9, life: 2, size: 9 },
      ] },
      nested: { colours: { flame: ['001122', 'aabbcc'] }, layers: [{ use: 'chain', at: 0.1, from: [40, 10, -20], scale: 0.6 }, { name: 'drop', look: 'none', from: [0, 60, 0], gravity: 900, breaks: true, life: 2 }, { use: 'heavy-hit', of: 'drop', when: 'lands', scale: 0.5, place: 'front' }, { of: 'drop', look: 'soft', follows: true }] },
    };
    const all = Object.keys(effects), shown = [0, 1, 5, 12, 30, 62, 80], dir = await mkdtemp(path.join(tmpdir(), 'pixo-effects-'));
    try {
      await mkdir(path.join(dir, 'effects/art'), { recursive: true });
      for (const [name, effect] of Object.entries(effects)) await writeFile(path.join(dir, 'effects', `${name}.json`), JSON.stringify(effect));
      for (const part of ['coin', 'leaf']) await sharp({ create: { width: 8, height: 8, channels: 4, background: '#fff' } }).png().toFile(path.join(dir, 'effects/art', `${part}.png`));
      await sharp(Buffer.from(noisePicture(256)), { raw: { width: 256, height: 256, channels: 4 } }).png().toFile(path.join(dir, 'effects/pixo_effects_noise.png'));
      await writeFile(path.join(dir, 'effects/pixo_effects.gd'), godotPlayer);
      await writeFile(path.join(dir, 'project.godot'), 'config_version=5\n');
      await writeFile(path.join(dir, 'ask.gd'), `extends SceneTree
var cues := []
func _process(_delta: float) -> bool:
	var eye := Camera3D.new()
	root.add_child(eye)
	eye.look_at_from_position(Vector3(3, 5, 7), Vector3(0, 1, 0))
	eye.make_current()
	var said := { "eye": [eye.basis.x, eye.basis.y, eye.basis.z].map(func(v): return [v.x, v.y, v.z]) }
	for deep in [false, true]:
		var world: Node = Node3D.new() if deep else Node2D.new()
		root.add_child(world)
		var fx = load("res://effects/pixo_effects.gd").new()
		world.add_child(fx)
		fx.set_process(false)
		fx.cue.connect(func(one): cues.append(one.do))
		for effect in ${JSON.stringify(all)}:
			var frames := []
			var run = fx.play(effect, Vector3(3, 0.5, 2) if deep else Vector2(300, 200), 1.5, Vector3(1, 0.2, 2) if deep else 0.7, { "dice": 11 } if effect != "given" else { "dice": 11, "dials": { "power": 0.75 }, "colours": { "own": ["203040", "f0e0d0"] },
				"to": Vector3(5, 2, 1) if deep else Vector2(420, 90), "shapes": { "line": [Vector3(3, 0, 2), Vector3(5, 2, 1)] if deep else [Vector2(300, 200), Vector2(420, 90)] } })
			if effect in ["live", "beam"]:
				run.to(Vector3(6, 1, -3) if deep else Vector2(620, 340))
			for i in 81:
				for dial in run.dials:
					run.set_dial(dial, i / 80.0)
				var q := i * 0.21
				var dots := range(9).map(func(k): return Vector2(cos(k * 0.7), sin(k * 0.7)))
				run.shape("blade", [Vector3(3 + i * 0.1, 1, 2), Vector3(3 + i * 0.1 + cos(q), 1 + sin(q), 2 + cos(q))] if deep else [Vector2(300 + i * 5, 150), Vector2(300 + i * 5 + cos(q) * 90, 150 + sin(q) * 90)])
				run.shape("body", { "dots": dots.map(func(d): return Vector3(3 + d.x, 1 + d.y, 2) if deep else Vector2(300, 150) + d * 40), "out": dots.map(func(d): return Vector3(d.x, d.y, 0) if deep else d) })
				if i in ${JSON.stringify(shown)}:
					fx._show()
					var piles: Array = fx._worlds if deep else [fx._ground, fx._halves[0], fx._halves[1], fx._front]
					frames.append(piles.map(func(pile): return pile.sheets.slice(0, pile.used).map(tell)))
				run.move(Vector3(3 + i * 0.15, 0.5, 2) if deep else Vector2(300 + i * 12, 200))
				if i == 60:
					run.stop()
				fx.advance(1.0 / 60)
			said["%s %s" % [effect, deep]] = frames
			fx.clear()
			if fx.busy():
				push_error("%s goes on" % effect)
		world.free()
	said.cues = cues
	FileAccess.open("res://said.json", FileAccess.WRITE).store_string(JSON.stringify(said, "", true, true))
	return true
func tell(sheet) -> Dictionary:
	var flat := func(packed): return packed.to_byte_array().to_float32_array()
	var set_to := func(key): var v = sheet.skin.get_shader_parameter(key); return [v.x, v.y, v.z] + ([v.w] if v is Vector4 else [])
	return { "order": sheet.order, "origin": [sheet.origin.x, sheet.origin.y, sheet.origin.z], "points": flat.call(sheet.points), "uvs": flat.call(sheet.uvs), "life": flat.call(sheet.life), "body": flat.call(sheet.body), "clear": flat.call(sheet.clear), "corners": sheet.corners,
		"set": ["uForm", "uGrain", "uKind", "uCut", "uFinish"].map(set_to), "inks": ["uC0", "uC1", "uC2", "uC3", "uC4"].map(set_to) }
`);
      const { stdout, stderr } = await promisify(execFile)(process.env.PIXO_TEST_GODOT!, ['--headless', '--path', dir, '-s', 'ask.gd'], { env: { ...process.env, APPDATA: path.join(dir, 'user') }, windowsHide: true });
      expect(stdout + stderr).not.toMatch(/ERROR|WARNING/u);
      interface Sheet { order: number; origin: number[]; points: number[]; uvs: number[]; life: number[]; body: number[]; clear: number[]; corners: number[]; set: number[][]; inks: number[][] }
      const said = JSON.parse(await readFile(path.join(dir, 'said.json'), 'utf8')) as Record<string, Sheet[][][]> & { eye: [V3, V3, V3]; cues: string[] }, cues: string[] = [];
      const [right, up, back] = said.eye, eye: View = { right, up, back, flat: false, place: (from, [x, y, z]) => [from.x + x * from.size, from.y + y * from.size, from.z + z * from.size] };
      /** The numbers of every corner in the order of its triangles, as the web player writes them. */
      const numbers = ({ origin, points, uvs, life, body, clear, corners }: Sheet) => corners.flatMap(i => [...[0, 1, 2].map(k => points[i * 3 + k]! + origin[k]!), clear.length ? clear[i * 2]! : 1, ...uvs.slice(i * 2, i * 2 + 2), ...life.slice(i * 4, i * 4 + 4), ...body.slice(i * 4, i * 4 + 4)]);
      for (const deep of [false, true]) for (const name of all) {
        const core = new PixoEffects(one => effects[one]!, cue => { cues.push(cue.do); }, deep);
        const line = deep ? [{ x: 3, y: 0, z: 2 }, { x: 5, y: 2, z: 1 }] : [{ x: 300, y: 200 }, { x: 420, y: 90 }], more = { seed: 11, ...(name === 'given' ? { dials: { power: 0.75 }, colours: { own: ['203040', 'f0e0d0'] }, to: line[1]!, shapes: { line } } : {}) };
        const run = deep ? core.play(name, { x: 3, y: 0.5, z: 2 }, { size: 1.5 * 0.018, aim: [1, 0.2, 2], ...more }) : core.play(name, { x: 300, y: 200 }, { size: 1.5, aim: 0.7, ...more });
        if (['live', 'beam'].includes(name)) { if (deep) run.to(6, 1, -3); else run.to(620, 340); }
        let frame = 0;
        for (let i = 0; i <= 80; i++) {
          for (const dial of Object.keys(run.dials)) run.set(dial, i / 80);
          const q = i * 0.21, dots = Array.from({ length: 9 }, (_, k) => [Math.cos(k * 0.7), Math.sin(k * 0.7)] as const);
          run.shape('blade', deep ? [{ x: 3 + i * 0.1, y: 1, z: 2 }, { x: 3 + i * 0.1 + Math.cos(q), y: 1 + Math.sin(q), z: 2 + Math.cos(q) }] : [{ x: 300 + i * 5, y: 150 }, { x: 300 + i * 5 + Math.cos(q) * 90, y: 150 + Math.sin(q) * 90 }]);
          run.shape('body', dots.map(([x, y]) => deep ? { x: 3 + x, y: 1 + y, z: 2, out: { x, y, z: 0 } } : { x: 300 + x * 40, y: 150 + y * 40, out: { x, y } }));
          if (shown.includes(i)) {
            const batches = core.build(deep ? () => eye : viewOf), godot = said[`${name} ${deep}`]![frame++]!;
            // In the world the two halves of a layer are one, and depth sorts them.
            const piles = deep ? [[...new Set(batches.map(one => `${one.order} ${one.art}`))].map(key => { const halves = batches.filter(one => `${one.order} ${one.art}` === key); return { ...halves[0]!, data: halves.flatMap(one => one.data) }; })]
              : [batches.filter(one => one.place === 'ground'), batches.filter(one => one.place === 'among' && one.behind), batches.filter(one => one.place === 'among' && !one.behind), batches.filter(one => one.place === 'front')];
            piles.forEach((pile, k) => {
              const where = `${name}, ${deep ? 'world' : 'picture'}, frame ${i}, pile ${k}`;
              expect((godot[k] ?? []).map(sheet => sheet.order), where).toEqual(pile.map(batch => batch.order));
              pile.forEach((batch, n) => {
                const sheet = godot[k]![n]!, [mine, theirs] = [numbers(sheet), batch.data].map(data => deep ? sorted(data) : data) as [number[], number[]];
                expect(mine.length, `${where}, layer ${batch.order}`).toBe(theirs.length);
                expect(furthest(mine, theirs, deep ? 0.0005 : 0.05), `${where}, layer ${batch.order}`).toBeNull();
                expect(furthest(sheet.set.flat(), settings(batch).flat(), 1e-5), `${where}, settings of layer ${batch.order}`).toBeNull();
                expect(furthest(sheet.inks.flat(), inks(run, batch.layer).flat(), 1e-5), `${where}, colours of layer ${batch.order}`).toBeNull();
              });
            });
          }
          if (deep) run.move(3 + i * 0.15, 0.5, 2); else run.move(300 + i * 12, 200);
          if (i === 60) run.stop();
          core.advance(1 / 60);
        }
      }
      expect(said.cues).toEqual(cues);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

/** The first number that is further away than it may be: places by `near`, the rest by a hundredth of its size. */
function furthest(mine: number[], theirs: number[], near: number): string | null {
  const at = theirs.findIndex((value, i) => !(Math.abs(mine[i]! - value) <= (i % CORNER < 3 ? near : 0.003 * Math.max(1, Math.abs(value)))));
  return at < 0 ? null : `corner ${Math.floor(at / CORNER)}, number ${at % CORNER}: ${mine[at]} instead of ${theirs[at]}`;
}
/** Triangles by piece and by where they are on the shape. */
function sorted(data: number[]): number[] {
  const each = Array.from({ length: data.length / CORNER / 3 }, (_, i) => data.slice(i * CORNER * 3, (i + 1) * CORNER * 3)), sum = (one: number[], k: number) => Math.round((one[k]! + one[k + CORNER]! + one[k + CORNER * 2]!) * 1000);
  return each.sort((a, b) => Math.sign(Math.round((a[7]! - b[7]!) * 1e6)) || sum(a, 5) - sum(b, 5) || sum(a, 4) - sum(b, 4)).flat();
}
