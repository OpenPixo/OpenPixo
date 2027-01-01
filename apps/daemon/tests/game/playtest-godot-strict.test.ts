import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { withoutGodotWarnings } from '../../src/game/playtest-godot-tools.js';
import { verifyGame } from '../../src/game/verify.js';
import { godotSmokeRunner } from './godot-smoke.js';

/** `PIXO_TEST_GODOT` names a Godot 4 executable. */
const GODOT = process.env.PIXO_TEST_GODOT;
const TARGET = 'concept/room.png';
const FOLDERS = 'gdscript/warnings/directory_rules=', OLD_SWITCH = 'gdscript/warnings/exclude_addons=';

describe('the folder that Godot does not hold to the warnings of a game', () => {
  const rules = (settings: string) => withoutGodotWarnings(settings, 'addons/pixo_x');
  it('is named before the folders that the game names itself, and nothing of theirs is lost', () => {
    const settings = `config_version=5\r\n[debug]\r\n${FOLDERS}{\r\n"res://addons": 1,\r\n"res://old": 0\r\n}\r\ngdscript/warnings/untyped_declaration=2\r\n`;
    expect(rules(settings).startsWith(settings.replace('{', '{"res://addons/pixo_x": 0, '))).toBe(true);
    expect(rules(settings).split(FOLDERS)).toHaveLength(2);
    expect(rules(`[debug]\n${FOLDERS}{}\n`)).toContain(`${FOLDERS}{"res://addons/pixo_x": 0, }\n`);
    expect(rules(`[debug]\n${FOLDERS}Dictionary[String, int]({})\n`)).toContain('({"res://addons/pixo_x": 0, })\n');
  });
  it('stands beside all add-ons where the game names none, as Godot has it', () => {
    expect(rules('config_version=5')).toContain(`config_version=5\n\n[debug]\n${FOLDERS}{"res://addons": 0, "res://addons/pixo_x": 0}\n`);
    // One for a kind of build only leaves the others without.
    const some = rules(`[debug]\n${FOLDERS.replace('=', '.web=')}{"res://addons": 1}\n`);
    expect(some).toContain('directory_rules.web={"res://addons/pixo_x": 0, "res://addons": 1}');
    expect(some).toContain(`${FOLDERS}{"res://addons": 0, "res://addons/pixo_x": 0}`);
  });
  it('leaves the switch of older versions as the game has it', () => {
    expect(rules(`[debug]\n${OLD_SWITCH}false\n`)).toContain(`[debug]\n${OLD_SWITCH}false\n`);
  });
});

const profile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none',
  commands: { check: { argv: ['godot', '--headless', '--path', '.', '--import', '--quit'], cwd: '.', timeoutMs: 60_000 }, run: { argv: ['godot', '--path', '.'], cwd: '.', timeoutMs: 60_000 } }, tools: [], detectedAt: 0 };

/** A hero and a giant who comes to stand on them. It passes every rule that Godot has. */
const MAIN = `extends Node2D

var time: float = 0.0
var hero: Sprite2D = Sprite2D.new()
var giant: Sprite2D = Sprite2D.new()

func _ready() -> void:
	_stand(hero, Vector2i(40, 80), Color.CORAL, Vector2(640, 500))
	_stand(giant, Vector2i(150, 200), Color.DARK_SLATE_GRAY, Vector2(1100, 200))
	var words: Label = Label.new()
	words.text = "The old forge"
	words.position = Vector2(80, 60)
	add_child(words)

func _stand(figure: Sprite2D, size: Vector2i, color: Color, place: Vector2) -> void:
	var picture: Image = Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
	picture.fill(color)
	figure.texture = ImageTexture.create_from_image(picture)
	figure.position = place
	add_child(figure)

func _process(delta: float) -> void:
	time += delta
	var way: Vector2 = Vector2(int(Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_A)), int(Input.is_key_pressed(KEY_S)) - int(Input.is_key_pressed(KEY_W)))
	hero.position += way * 300.0 * delta

func openpixo_state() -> Dictionary:
	return { "phase": "playing", "x": hero.position.x }
`;
const SLOPPY = 'extends Node2D\nvar half = 7 / 2\nfunc _ready():\n\tprint(half)\n';

let root = '', all = '', made = 0;
/** Since Godot 4.6 a game can have its add-ons checked and ours not. */
let perFolder = false;
beforeAll(async () => {
  if (!GODOT) return;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-godot-strict-'));
  // The engine names its own warnings, so that those of a later version are among them.
  const ask = path.join(root, 'ask');
  await mkdir(ask);
  await writeFile(path.join(ask, 'project.godot'), 'config_version=5\n');
  await writeFile(path.join(ask, 'ask.gd'), 'extends SceneTree\nfunc _init() -> void:\n\tfor one in ProjectSettings.get_property_list():\n\t\tif one.name.begins_with("debug/gdscript/warnings/") and one.type == TYPE_INT:\n\t\t\tprint("warning ", one.name.get_file())\n\tprint("folders ", ProjectSettings.has_setting("debug/gdscript/warnings/directory_rules"))\n\tquit()\n');
  const { stdout } = await (await godotSmokeRunner(GODOT, root, ask))(['-s', 'ask.gd']);
  const names = [...stdout.matchAll(/^warning (\w+)/gmu)].map(match => match[1]!);
  expect(names).toEqual(expect.arrayContaining(['untyped_declaration', 'inferred_declaration', 'integer_division', 'unsafe_method_access', 'return_value_discarded']));
  perFolder = /^folders true/mu.test(stdout);
  all = names.map(name => `gdscript/warnings/${name}=2\n`).join('');
}, 60_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 3 }); });

/** A game in which every warning is an error, with `rules` of its own about where. */
async function strict(rules = '', files: Record<string, string> = {}, autoload = '') {
  const dir = path.join(root, `game-${++made}`), projectDir = path.join(dir, 'game'), artifactDir = path.join(dir, 'artifacts');
  await Promise.all([mkdir(path.join(projectDir, 'concept'), { recursive: true }), mkdir(artifactDir, { recursive: true })]);
  const config = `config_version=5\n[application]\nconfig/name="Strict"\nrun/main_scene="res://main.tscn"\n${autoload ? `[autoload]\n${autoload}\n` : ''}[debug]\n${all}${rules}[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n`;
  const scene = '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n';
  for (const [name, text] of Object.entries({ 'project.godot': config, 'main.tscn': scene, 'main.gd': MAIN, ...files })) {
    await mkdir(path.dirname(path.join(projectDir, name)), { recursive: true });
    await writeFile(path.join(projectDir, name), text);
  }
  await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#4d4d4d' } }).png().toFile(path.join(projectDir, TARGET));
  return { projectDir, artifactDir, config };
}
const play = async (game: Awaited<ReturnType<typeof strict>>, request: object) =>
  playtestGame({ profile, projectDir: game.projectDir, artifactDir: game.artifactDir, request: { script: [{ wait: 300 }, { capture: 'room', compare: TARGET }, { key: 'd', press: true, holdMs: 300 }], ...request }, resolveTool: () => GODOT! });

const PLACES: [string, string][] = [
  ['as Godot has it', ''],
  ['in add-ons as well', `${FOLDERS}{\n"res://addons": 1\n}\n`],
  ['in every folder', `${FOLDERS}{}\n`],
  ['in add-ons as well, in the words of older versions', `${OLD_SWITCH}false\n`],
];

// 2027-01-02: every fast playtest of a game with strict rules ended in "Godot stopped with errors before the first picture".
// The errors were in the scripts that the playtest had put beside the game.
describe.runIf(GODOT)('a Godot game that takes every script warning as an error', { timeout: 120_000 }, () => {
  it.each(PLACES)('is played, watched, heard and measured on the fast clock (%s)', async (_, rules) => {
    const game = await strict(rules);
    const { steps, status, playtest } = await play(game, { fast: true, durationMs: 8000, player: 'circles' });
    expect(playtest.pageErrors).toEqual([]);
    expect(steps[0]!.message).toBeUndefined();
    expect(status).toBe('passed');
    // One for each script that came along: the player, the ear and the eye.
    expect(playtest.watch).toMatchObject({ round: { player: 'circles' }, heard: { sounds: [] } });
    expect(playtest.comparisons![0]).toMatchObject({ step: 'room', drawing: expect.any(Array) });
    expect(playtest.states!.at(-1)!.state).toMatchObject({ phase: 'playing' });
    // And nothing of it is left in the game.
    expect(await readFile(path.join(game.projectDir, 'project.godot'), 'utf8')).toBe(game.config);
    expect((await readdir(game.projectDir)).filter(name => !name.startsWith('.')).sort()).toEqual(['concept', 'main.gd', 'main.tscn', 'project.godot']);
  });

  it('is recorded and measured', async () => {
    const { steps, playtest } = await play(await strict(PLACES[1]![1]), { durationMs: 1500 });
    expect(playtest.pageErrors).toEqual([]);
    expect(steps[0]!.message).toBeUndefined();
    expect(playtest).toMatchObject({ completed: true, inputReplayed: true, comparisons: [{ step: 'room', drawing: expect.any(Array) }] });
  });

  it('still hears of its own mistakes', async () => {
    const own = await play(await strict('', { 'main.gd': SLOPPY }), { fast: true, durationMs: 2000 });
    expect(own.status).toBe('failed');
    expect(own.playtest.pageErrors.join('\n')).toMatch(/Warning treated as error.*\(res:\/\/main\.gd:2\)/u);
    for (const [place, rules] of perFolder ? PLACES.slice(1) : []) {
      const addOn = await play(await strict(rules, { 'addons/own/tool.gd': SLOPPY.replace('Node2D', 'Node') }, 'Tool="*res://addons/own/tool.gd"'), { fast: true, durationMs: 2000 });
      expect(addOn.playtest.pageErrors.join('\n'), place).toMatch(/Warning treated as error.*\(res:\/\/addons\/own\/tool\.gd:2\)/u);
    }
  });

  it('is told which of its scripts Godot cannot read', async () => {
    const check = async (files: Record<string, string>) => {
      const { projectDir, artifactDir } = await strict('', files);
      return (await verifyGame({ profile, projectDir, artifactDir, resolveTool: () => GODOT!, request: { steps: ['check'] } })).steps[0]!;
    };
    expect(await check({})).toMatchObject({ status: 'passed' });
    const broken = await check({ 'bag.gd': 'extends Node\nfunc open(\n' });
    expect(broken.status).toBe('failed');
    expect(broken.message).toMatch(/cannot read res:\/\/bag\.gd/u);
  });
});
