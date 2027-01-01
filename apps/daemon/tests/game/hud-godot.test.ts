import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkedGameHudManifest, gameHudEvidence, type EngineProfile, type GameHudStyle, type GamePlaytestStep } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { godotSmokeRunner } from './godot-smoke.js';

/** `PIXO_TEST_GODOT` names a Godot 4 executable. */
const GODOT = process.env.PIXO_TEST_GODOT;
const SDK = path.join(import.meta.dirname, '../../../../game-sdk/openpixo-hud'), FILE = path.join(SDK, 'godot/pixo_labels.gd');
const json = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as unknown;
const presets = async () => Object.fromEntries(checkedGameHudManifest(await json(path.join(SDK, 'presets.json'))).presets.map(one => [one.id, one.style]));

describe('the damage numbers for Godot', () => {
  it('are one file that fits beside the classes of a game', async () => {
    const code = (await readFile(FILE, 'utf8')).replaceAll('\r', '');
    for (const [i, line] of code.split('\n').entries()) expect(/^\t*(?:\S.*)?$/u.test(line) && !/\s$/u.test(line), `line ${i + 1}: ${line}`).toBe(true);
    expect(code.match(/^class_name .+$/gmu)).toEqual(['class_name PixoLabels']);
    // A class inside with the name of one of the game's own is an error, and then the whole file does not load.
    for (const [, name] of code.matchAll(/^\s*(?:class|enum) (\w+)/gmu)) expect(name).toMatch(/^PixoLabels/u);
    // Neither the computer's clock nor the dice of the game.
    expect(code).not.toMatch(/\bTime\.|\brand\w*\(|@tool|\bEngine\.(?!time_scale)/u);
  });

  it('start from the settings of the duel', async () => {
    const block = /^const DEFAULTS := (\{[^}]+\})/mu.exec(await readFile(FILE, 'utf8'))![1]!;
    expect(JSON.parse(block.replace(/,\s*\}$/u, '}'))).toEqual((await presets()).duel);
  });
});

interface Hit { id: string; target: string; atMs: number; kind: string; hpBefore: number; hpAfter: number; raw?: number; shieldBefore?: number; shieldAfter?: number }
type Step = { push: Hit; told: string } | { sample: number; labels: Record<string, unknown>[] } | { reset: true };
interface Case { name: string; preset: string; style?: GameHudStyle; steps: Step[] }

// What a game may ask of its own code as well. All of it is an error here.
const STRICT = ['unassigned_variable', 'unassigned_variable_op_assign', 'unused_variable', 'unused_local_constant', 'unused_private_class_variable', 'unused_parameter', 'unused_signal', 'shadowed_variable', 'shadowed_variable_base_class', 'shadowed_global_identifier',
  'unreachable_code', 'standalone_expression', 'standalone_ternary', 'incompatible_ternary', 'static_called_on_instance', 'redundant_await', 'integer_division', 'narrowing_conversion', 'int_as_enum_without_cast', 'confusable_identifier', 'confusable_local_declaration',
  'confusable_local_usage', 'confusable_capture_reassignment', 'inference_on_variant', 'native_method_override', 'untyped_declaration'];
const project = (name: string, strict = true) => `config_version=5\n[application]\nconfig/name="${name}"\nrun/main_scene="res://main.tscn"\n${strict ? `[debug]\n${STRICT.map(one => `gdscript/warnings/${one}=2`).join('\n')}\n` : ''}[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n`;
const scene = '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n';

let root = '';
beforeAll(async () => { if (GODOT) root = await mkdtemp(path.join(tmpdir(), 'pixo-hud-godot-')); });
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 3 }); });

/** A game with the numbers as `pixo game hud apply` puts them there. */
async function game(name: string, files: Record<string, string | Buffer>, style?: GameHudStyle) {
  const dir = path.join(root, name);
  await mkdir(path.join(dir, 'hud'), { recursive: true });
  await cp(FILE, path.join(dir, 'hud', 'pixo_labels.gd'));
  await writeFile(path.join(dir, 'hud', 'damage-numbers.json'), JSON.stringify({ preset: 'duel', version: 1, ...(await presets()).duel, ...style }));
  for (const [file, text] of Object.entries({ 'project.godot': project(name), 'main.tscn': scene, ...files })) await writeFile(path.join(dir, file), text);
  const godot = await godotSmokeRunner(GODOT!, root, dir);
  return { dir, run: async (...args: string[]) => {
    // A script that breaks off never ends the engine by itself.
    const { stdout, stderr } = await godot(args.includes('-s') ? [...args, '--quit-after', '4000'] : args);
    expect(stdout + stderr).not.toMatch(/ERROR|WARNING|[Ll]eaked/u);
  } };
}
const TELL = (said: string) => `\tFileAccess.open("res://said.json", FileAccess.WRITE).store_string(JSON.stringify(${said}))\n\tquit()\n`;

describe.runIf(GODOT)('the damage numbers in Godot', () => {
  it('say and do in every case what the web games do', { timeout: 120_000 }, async () => {
    const { amounts, cases } = await json(path.join(SDK, 'fixtures/labels.json')) as { amounts: [number, string][]; cases: Case[] }, styles = await presets();
    const snake = (hit: Hit) => Object.fromEntries(Object.entries(hit).map(([name, value]) => [name.replace(/[A-Z]/gu, letter => '_' + letter.toLowerCase()), value]));
    const asked = { amounts: amounts.map(([amount]) => amount), cases: cases.map(one => ({ style: { ...styles[one.preset], ...one.style }, steps: one.steps.map(step => 'push' in step ? { push: snake(step.push) } : step) })) };
    const { dir, run } = await game('cases', { 'asked.json': JSON.stringify(asked), 'ask.gd': `extends SceneTree
func _init() -> void:
	var numbers: GDScript = load("res://hud/pixo_labels.gd")
	var state: GDScript = numbers.PixoLabelsState
	var asked: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://asked.json"))
	var cases := []
	for one: Dictionary in asked.cases:
		var labels: Variant = state.new(one.style)
		var said := []
		for step: Dictionary in one.steps:
			if step.has("push"):
				said.append(labels.push(step.push, step.push.at_ms))
			elif step.has("reset"):
				labels.reset()
				said.append(null)
			else:
				said.append(labels.sample(step.sample))
		cases.append(said)
	var amounts: Array = asked.amounts.map(func(amount: float) -> String: return state.format_amount(amount))
${TELL('{ "amounts": amounts, "cases": cases }')}` });
    await run('-s', 'ask.gd');
    const said = await json(path.join(dir, 'said.json')) as { amounts: string[]; cases: unknown[][] };
    expect(said.amounts).toEqual(amounts.map(([, text]) => text));
    const fine = (value: unknown) => typeof value === 'number' ? Math.round(value * 1e4) / 1e4 + 0 : value;
    for (const [i, { name, steps }] of cases.entries()) for (const [k, step] of steps.entries()) {
      const answer = said.cases[i]![k], where = `${name}, step ${k + 1}`;
      if ('push' in step) expect(answer, where).toBe(step.told);
      else if ('sample' in step) expect((answer as Record<string, unknown>[]).map((label, n) => Object.fromEntries(Object.keys(step.labels[n] ?? label).map(key => [key, fine(label[key])]))), where).toEqual(step.labels);
    }
  });

  it('live and end with their scene, stand still in a pause, and leave focus, mouse and camera alone', { timeout: 120_000 }, async () => {
    const { dir, run } = await game('life', { 'main.gd': WORLD, 'life.gd': LIFE });
    await run('--import');
    await run('--fixed-fps', '50', '-s', 'life.gd');
    const said = await json(path.join(dir, 'said.json')) as Record<string, unknown>;
    // New in the picture of the frame in which the hit was told, also from a physics step.
    expect(said.first).toEqual({ text: '7', scale: 1.3, foot: [300, 200], active: 'active 1/24 peak 1 dropped 0 moved 0 lost 7 healed 0' });
    expect(said.later).toEqual({ text: '7', scale: 1, foot: [300, 177], active: 'active 1/24 peak 1 dropped 0 moved 0 lost 7 healed 0' });
    // Somebody who is gone had a last place.
    expect(said.gone).toEqual({ text: '1', scale: 1.3, foot: [300, 200], active: 'active 1/24 peak 1 dropped 0 moved 0 lost 10 healed 0' });
    expect(said.same).toBe(1);
    expect(said.flurry).toEqual({ most: 24, made: 24, children: 24, visible: 0, report: 'active 0/24 peak 24 dropped 276 moved 0 lost 300 healed 0' });
    expect(said.fewer).toEqual({ most: 5, children: 5 });
    // A menu over the game has the focus, and nothing under it goes on.
    expect(said.paused).toEqual({ before: said.still, focus: 'Resume', shown: true });
    expect(said.resumed).toEqual({ moved: true, active: 0 });
    expect(said.hands).toEqual({ focus: 'Attack', next: 'Defend', takes: false, clicks: 1, covered: true });
    expect(said.slow).toBe('active 1/24'); expect(said.clock).toEqual(['active 1/24', 'active 0/24']);
    expect(said.reloads).toEqual([{ orphans: 0, same: true }, { orphans: 0, same: true }]);
    expect(said.freed).toEqual({ orphans: 0, children: 0 });
    expect(said.reset).toEqual({ visible: 0, report: 'active 0/24 peak 0 dropped 0 moved 0 lost 0 healed 0', again: 'shown' });
    // Of the window, whatever the camera does: the size stays, and nobody is cut off.
    const views = said.views as Record<string, { inside: boolean; size: number; foot: [number, number]; moved: number; upright: boolean }[]>;
    for (const [name, view] of Object.entries(views)) for (const one of view) expect(one, name).toMatchObject({ inside: name !== 'far', upright: true });
    for (const view of Object.values(views)) expect(view[0]!.size).toBeCloseTo(views.plain![0]!.size, 1);
    expect(Object.fromEntries(Object.entries(views).map(([name, view]) => [name, view.at(-1)!.moved]))).toEqual({ plain: 0, near: 0, edge: 3, top: 1, far: 0, mirrored: 0 });
    // Three on somebody at the edge stand beside each other.
    const feet = views.edge!.map(one => one.foot[0]).sort((a, b) => a - b);
    expect(feet[1]! - feet[0]!).toBeCloseTo(26, 0); expect(feet[2]! - feet[1]!).toBeCloseTo(26, 0);
  });

  it('are seen by a playtest of the game, which tells a right number from a wrong one and from a blow that missed', { timeout: 240_000 }, async () => {
    const paint = (inside: string, width: number, height: number) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`)).png().toBuffer();
    const figure = (cloth: string, skin: string) => paint(`<path d="M30 150 L26 84 L10 92 L16 56 L40 46 h28 L92 56 L98 92 L82 84 L78 150 z" fill="${cloth}" stroke="#15131f" stroke-width="5"/><circle cx="54" cy="28" r="22" fill="${skin}" stroke="#15131f" stroke-width="5"/>`, 108, 156);
    // The scripts that a playtest brings along do not pass the strict rules.
    const files = { 'project.godot': project('fight', false), 'main.gd': FIGHT, 'hero.png': await figure('#4f7cc9', '#f2c9a0'), 'guard.png': await figure('#8a5a9c', '#d8dee8'), 'field.png': await paint(FIELD, 1280, 720) };
    const play = async (name: string, more: Record<string, string>, style?: GameHudStyle) => {
      const { dir, run } = await game(name, { ...files, ...more }, style), artifactDir = path.join(root, `${name}-artifacts`);
      await mkdir(artifactDir);
      await run('--import');
      const profile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', commands: { run: { argv: ['godot', '--path', '.'], cwd: '.', timeoutMs: 60_000 } }, tools: [], detectedAt: 0 };
      const script: GamePlaytestStep[] = [{ wait: 800 }, { burst: 'first-hit', seconds: 0.8 }, ...Array.from({ length: 5 }, (): GamePlaytestStep[] => [{ key: 'Space', press: true }, { wait: 900 }]).flat()];
      const result = await playtestGame({ profile, projectDir: dir, artifactDir, request: { fast: true, durationMs: 7000, script }, resolveTool: () => GODOT! });
      expect(result.steps[0]!.message ?? '').toBe(''); expect(result.playtest.pageErrors).toEqual([]);
      const { playtest } = await registerGameVerifyResult(artifactDir, result, 'agent');
      return gameHudEvidence(playtest);
    };
    const right = await play('right', {});
    expect(right).toMatchObject({ outcome: 'agrees', suspected: [], missing: [] });
    expect(right.observed).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'health', field: 'guard_hp', from: 100, to: 93 }), { kind: 'numbers-fit', fits: 5, times: 5 },
      { kind: 'labels', text: 'active 0/24 peak 1 dropped 0 moved 0 lost 35 healed 0' }, expect.objectContaining({ kind: 'film', name: 'first-hit' })]));
    expect(await play('wrong', {}, { shows: 'raw' })).toMatchObject({ outcome: 'mismatch', suspected: [{ kind: 'wrong-number', field: 'guard_hp', shown: 12, took: 7, wrong: 5, times: 5 }] });
    const missed = await play('missed', { 'main.gd': FIGHT.replace('const AWAY := 180.0', 'const AWAY := 500.0') });
    expect(missed.outcome).toBe('unobserved'); expect(missed.missing).toEqual(expect.arrayContaining(['no-hit', 'no-numbers']));
  });
});

const FIELD = `<rect width="1280" height="720" fill="#5d7449"/>${Array.from({ length: 240 }, (_, i) => `<ellipse cx="${i % 20 * 66 + Math.floor(i / 20) % 2 * 30}" cy="${Math.floor(i / 20) * 62}" rx="${18 + i % 7 * 3}" ry="${10 + i % 5 * 2}" fill="${['#d8c48a', '#7d8e54', '#e8e2c8'][i % 3]}" stroke="#2c3524" stroke-width="3"/>`).join('')}`;
/** A blow is worth 12, and the armour holds 5 of it. Closer together, a number could be either one's. */
const FIGHT = `extends Node2D
const AWAY := 180.0
var guard_hp := 100
var blows := 0
var hero := Sprite2D.new()
var guard := Sprite2D.new()
var numbers := PixoLabels.new()
func _ready() -> void:
	for one: Array in [[Sprite2D.new(), "field", Vector2(640, 360)], [hero, "hero", Vector2(560, 400)], [guard, "guard", Vector2(560 + AWAY, 400)], [numbers, "", Vector2.ZERO]]:
		if one[1]:
			one[0].texture = load("res://%s.png" % one[1])
		one[0].position = one[2]
		add_child(one[0])
	var figures := { "guard": guard }
	numbers.setup(null, func(target): return figures[target].position + Vector2(0, -84) if figures.has(target) else null)
func _unhandled_key_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_SPACE:
		strike(12)
func strike(raw: int) -> void:
	blows += 1
	hero.position.x = 575
	get_tree().create_timer(0.15, false).timeout.connect(func() -> void: hero.position.x = 560)
	if guard.position.x - hero.position.x > 200:
		return
	var before := guard_hp
	guard_hp = maxi(0, guard_hp - maxi(0, raw - 5))
	numbers.push({ "id": blows, "target": "guard", "kind": "normal", "hp_before": before, "hp_after": guard_hp, "raw": raw })
func openpixo_state() -> Dictionary:
	return { "phase": "playing", "guard_hp": guard_hp, "numbers": numbers.report() }
`;

/** A world that goes on in a pause, as many do to hear the key that ends it. */
const WORLD = `extends Node2D
var hp := 1000
var blows := 0
var clicks := 0
var due := false
var figures := { "guard": Vector2(300, 200) }
var numbers := PixoLabels.new()
var camera: Camera2D
var buttons: Array[Button] = []
func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	add_child(numbers)
	numbers.setup(null, func(target: String) -> Variant: return figures[target] if figures.has(target) else null)
	# Under the numbers, and in the same picture.
	var menu := Control.new()
	add_child(menu)
	move_child(menu, 0)
	for title: String in ["Attack", "Defend", "Resume"]:
		var button := Button.new()
		button.name = title
		button.text = title
		button.position = Vector2(200 + buttons.size() * 200, 400)
		button.size = Vector2(160, 60)
		button.pressed.connect(func() -> void: clicks += 1)
		menu.add_child(button)
		buttons.append(button)
func _process(_delta: float) -> void:
	if due:
		due = false
		hit(1)
func hit(cost: int, kind := "normal", target := "guard") -> String:
	blows += 1
	hp -= cost
	return numbers.push({ "id": blows, "target": target, "kind": kind, "hp_before": hp + cost, "hp_after": hp })
func labels() -> Array:
	return numbers.get_children().filter(func(one: Label) -> bool: return one.visible)
`;
const LIFE = `extends SceneTree
var said := {}
var world: Node2D
func _initialize() -> void:
	go()
func frames(count: int) -> void:
	for i in count:
		await process_frame
func begin() -> void:
	change_scene_to_file("res://main.tscn")
	await frames(3)
	world = current_scene
# Where the lower middle of a number is in the window, and how large it is there.
func foot(label: Label) -> Vector2:
	return label.get_global_transform_with_canvas() * Vector2(label.size.x / 2, label.size.y)
func look() -> Dictionary:
	var label: Label = world.labels()[0]
	var at := foot(label)
	return { "text": label.text, "scale": snappedf(label.scale.y, 0.01), "foot": [roundi(at.x), roundi(at.y)], "active": world.numbers.report() }
func short() -> String:
	return world.numbers.report().left(11)
func orphans() -> int:
	return int(Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT))
func view(targets: Array) -> Array:
	world.numbers.reset()
	for target: String in targets:
		world.hit(7, "normal", target)
	await frames(6)
	return world.labels().map(func(label: Label) -> Dictionary:
		var to_window := label.get_global_transform_with_canvas()
		var box := to_window * Rect2(Vector2.ZERO, label.size)
		return { "inside": root.get_visible_rect().encloses(box), "size": snappedf(box.size.y, 0.01), "foot": [foot(label).x, foot(label).y], "moved": int(world.numbers.report().get_slice(" ", 7)), "upright": is_zero_approx(to_window.get_rotation()) and to_window.determinant() > 0 })

func go() -> void:
	await begin()
	# A headless window is tiny.
	root.size = Vector2i(1280, 720)
	await physics_frame
	world.hit(7)
	# The figure walks on, and the number stays.
	await process_frame
	await process_frame
	said.first = look()
	world.figures.guard = Vector2(500, 200)
	await frames(15)
	said.later = look()
	await frames(25)
	world.figures.guard = Vector2(300, 200)
	world.hit(2)
	await frames(40)
	world.figures.erase("guard")
	world.hit(1)
	await frames(1)
	said.gone = look()

	world.figures.guard = Vector2(300, 200)
	world.numbers.reset()
	world.due = true
	await process_frame
	said.same = world.labels().size()
	world.numbers.reset()
	var most := 0
	var made := {}
	for i in 100:
		for k in 3:
			world.hit(1)
		await process_frame
		most = maxi(most, world.numbers.get_child_count())
		for label: Label in world.labels():
			made[label.get_instance_id()] = true
	await frames(40)
	said.flurry = { "most": most, "made": made.size(), "children": world.numbers.get_child_count(), "visible": world.labels().size(), "report": world.numbers.report() }
	world.numbers.style.maxVisible = 5
	most = 0
	for i in 20:
		world.hit(1)
		await frames(2)
		if i > 5:
			most = maxi(most, world.numbers.get_child_count())
	said.fewer = { "most": most, "children": world.numbers.get_child_count() }
	world.numbers.style.maxVisible = 24

	world.numbers.reset()
	world.hit(7)
	await frames(5)
	var still := look()
	said.still = still
	paused = true
	world.buttons[2].grab_focus()
	await frames(60)
	said.paused = { "before": look(), "focus": root.gui_get_focus_owner().name, "shown": world.labels()[0].is_visible_in_tree() }
	paused = false
	await frames(2)
	var moved: bool = look() != still
	await frames(40)
	said.resumed = { "moved": moved, "active": world.labels().size() }

	# A number lies right over the button that is clicked.
	world.buttons[0].grab_focus()
	world.figures.button = Vector2(280, 445)
	for i in 12:
		world.hit(3, "critical", "button")
		await process_frame
	var covered: bool = world.labels().any(func(label: Label) -> bool: return (label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)).has_point(Vector2(280, 430)))
	for pressed: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = pressed
		event.position = Vector2(280, 430)
		root.push_input(event)
		await process_frame
	said.hands = { "focus": root.gui_get_focus_owner().name, "next": root.gui_get_focus_owner().find_next_valid_focus().name, "takes": world.labels().any(func(label: Label) -> bool: return label.focus_mode != Control.FOCUS_NONE), "clicks": world.clicks, "covered": covered }

	world.numbers.reset()
	Engine.time_scale = 0.25
	world.hit(7)
	await frames(100)
	said.slow = short()
	Engine.time_scale = 1.0
	world.numbers.reset()
	var own := [5000.0]
	world.numbers.clock = func() -> float: return own[0]
	world.hit(7)
	await frames(100)
	said.clock = [short()]
	own[0] = 5700.0
	said.clock.append(short())
	world.numbers.clock = Callable()

	world.numbers.reset()
	said.reset = { "visible": world.labels().size(), "report": world.numbers.report() }
	world.blows = 0
	said.reset.again = world.hit(1)

	var views := {}
	views.plain = await view(["guard"])
	world.camera = Camera2D.new()
	world.add_child(world.camera)
	world.camera.position = Vector2(2000, 1000)
	world.camera.zoom = Vector2(2, 2)
	world.figures.merge({ "near": Vector2(2100, 1000), "edge": Vector2(2315, 1000), "top": Vector2(2000, 822), "far": Vector2(3000, 1000) })
	await frames(3)
	views.near = await view(["near"])
	views.edge = await view(["edge", "edge", "edge"])
	views.top = await view(["top"])
	views.far = await view(["far"])
	# A fight seen in a mirror, or from a camera that shakes: one reads the numbers all the same.
	world.camera.ignore_rotation = false
	world.camera.rotation = 0.2
	world.scale.x = -1
	world.camera.position = Vector2(2000, 1000)
	await frames(3)
	views.mirrored = await view(["near"])
	said.views = views

	said.reloads = []
	var nodes := 0
	for i in 2:
		await begin()
		nodes = get_node_count()
		world.hit(7)
		await frames(5)
		reload_current_scene()
		await frames(3)
		said.reloads.append({ "orphans": orphans(), "same": get_node_count() == nodes and current_scene != world })
	world = current_scene
	world.hit(7)
	await frames(2)
	world.numbers.free()
	await frames(2)
	said.freed = { "orphans": orphans(), "children": world.get_children().filter(func(one: Node) -> bool: return one is PixoLabels).size() }
${TELL('said')}`;
