import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineProfile, GamePlaytestStep } from '@openpixo/contracts';
import { withPlayerNotes } from '../../src/game/cli-report.js';
import { playtestGame } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';

let root: string, projectDir: string, artifactDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-hidden-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const profile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none',
  commands: { run: { argv: ['godot', '--path', '.'], cwd: '.', timeoutMs: 60_000 } }, tools: [], detectedAt: 0 };
const hold = (key: string, ms: number): GamePlaytestStep[] => [{ key, down: true }, { wait: ms }, { key, down: false }];
const godot = async (scene: string, durationMs: number, script: GamePlaytestStep[]) => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Room"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'main.gd'), scene);
  const result = await playtestGame({ profile, projectDir, artifactDir, request: { fast: true, durationMs, script }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toBe('');
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  return result.playtest.watch!.hidden;
};

it('says in the JSON that agents read what hid the hero', () => {
  const watch = { looks: 300, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] };
  expect(withPlayerNotes({ playtest: { watch: { ...watch, hidden: [{ name: 'tree', seconds: 2.4, times: 9, at: [512, 300] }] } } })).toMatchObject({ notes: [expect.stringMatching(/Nobody could see the hero for 2\.4 s behind tree/)] });
  expect(withPlayerNotes({ playtest: { watch } })).not.toHaveProperty('notes');
});

describe.runIf(process.env.PIXO_TEST_GODOT)('a round of a Godot game in which nobody could see the hero', { timeout: 180_000 }, () => {
  it('names the giant that stood on the hero', async () => {
    expect(await godot(`extends Node2D
var time := 0.0
var hero := Sprite2D.new()
var giant := Sprite2D.new()
func _ready() -> void:
    for item in [[hero, "Hero", Vector2i(40, 80), Vector2(640, 500)], [giant, "Giant", Vector2i(150, 200), Vector2(1100, 200)]]:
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
        giant.position = giant.position.move_toward(hero.position, 260 * delta)
func openpixo_state() -> Dictionary:
    return {}
`, 12_000, ['d', 'w', 'a', 's', 'd', 'w', 'a', 's', 'd', 'a'].flatMap(key => [...hold(key, 700), { wait: 300 }]))).toMatchObject([{ name: 'Giant' }]);
  });

  // What is in front depends on layers, z_index and y-sorting here, not on the order of the tree alone.
  it('goes by what is drawn in front, and is content with what fades', async () => {
    const hidden = await godot(`extends Node2D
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
`, 16_000, [...hold('d', 500), ...hold('a', 500), ...hold('w', 667), { wait: 2000 }, ...hold('w', 333), { wait: 2000 }, ...hold('s', 333), ...hold('a', 810), { wait: 2000 }, ...hold('d', 1619), { wait: 2000 }]);
    expect(hidden?.map(({ name }) => name).sort()).toEqual(['Arch', 'Tree']);
    expect(hidden!.every(({ seconds }) => seconds >= 1)).toBe(true);
    const tree = hidden!.find(({ name }) => name === 'Tree')!;
    expect([Math.abs(tree.at[0] - 300) < 60, tree.at[1] < 420]).toEqual([true, true]);
  });
});
