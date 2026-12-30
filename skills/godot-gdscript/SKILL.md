---
name: godot-gdscript
en_name: Godot 4 GDScript craft
zh_name: Godot 4 GDScript 开发规范
description: "Write or fix Godot 4 GDScript, scenes, input, resources, animation or saves, using version-correct APIs and OpenPixo verification. Not engine installation or an automatic architecture rewrite."
en_description: "Write or fix Godot 4 GDScript, scenes, input, resources, animation or saves, using version-correct APIs and OpenPixo verification. Not engine installation or an automatic architecture rewrite."
zh_description: "使用版本匹配的 API 编写或修复 Godot 4 GDScript、场景、输入、资源、动画与存档，并用 OpenPixo 验证；不用于引擎安装，也不自动重写架构。"
triggers:
  - godot
  - gdscript
  - godot 4
  - characterbody2d
  - godot scene
  - Godot 开发
  - GDScript 脚本
  - Godot 场景
  - Godot 存档
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
  category: game-development
  example_prompt: Add a dash ability to the player with a cooldown, wired to an input action that also works on a gamepad.
  example_prompt_i18n:
    zh-CN: 给玩家加一个带冷却的冲刺技能，绑定到同时支持手柄的输入动作上。
---

# Godot 4 GDScript craft

The user's choices and existing project conventions, architecture and engine version win. Examples target **Godot 4.3**; inspect `project.godot` `config/features` and the configured editor's version before using minor-version additions.

## Quick path

1. Read `project.godot`, the affected scene and script, then relevant input, autoload and resource definitions.
2. Make the requested change within the existing owner; use the pitfalls table for Godot 3 habits.
3. Add only necessary actions and resources. Preserve tracked references and import metadata.
4. Run `pixo game verify --steps check --json`; inspect parse, script and resource errors in logs even if the process exits zero.
5. For visible changes, use `pixo game playtest --script - --duration 10 --json` with keyboard and pointer steps on stdin, or choose a matching preset from `pixo game playtest --list-presets --json`. Scripted runs use a temporary copy of the game and start as a new player. Add `--keep-saves` to continue with what the replay before it saved, so the game itself needs no test-only save path.

Commands inherit `PIXO_PROJECT_ID`; otherwise add `--project <id>`. In a host that exposes executable paths, PowerShell invokes the CLI with `& $env:PIXO_NODE_BIN $env:PIXO_BIN` in place of `pixo`.

An isometric game built from painted 2D sprites places, orders and lights them by the game-art-set skill's `references/isometric-world.md` (foot anchors, draw order, walls from the floor, light): read it before writing that renderer.

A painted side-view game takes its ground, slopes, ledges and what is solid from map files (`pixo game map`, Godot 4.3 or newer): read the game-art-set skill's `references/side-view-map.md` before building a level.

## Godot 3 → 4 pitfalls

| Wrong version or habit | Right: Godot 4 anchor |
| --- | --- |
| `KinematicBody2D`, `move_and_slide(vel, Vector2.UP)` | `CharacterBody2D`; set `velocity` and `up_direction`, then `move_and_slide()` |
| `export var`, `onready var`, `tool` | `@export var`, `@onready var`, `@tool` |
| `yield(obj, "signal")` | `await obj.signal` |
| Old target and method-string signal connection | `button.pressed.connect(_on_pressed)`; typed signal emission: `hit.emit(1)` |
| `File`, `Directory` | `FileAccess`, `DirAccess` |
| `scene.instance()` | `scene.instantiate()` |
| `get_tree().change_scene(path)` | `get_tree().change_scene_to_file(path)` |
| `Sprite`, `Position2D`, `YSort`, Tween node | `Sprite2D`, `Marker2D`, `y_sort_enabled`, `create_tween()` |
| `rand_range`, `stepify`, `deg2rad`, `OS.get_ticks_msec()` | `randf_range`, `snapped`, `deg_to_rad`, `Time.get_ticks_msec()` |
| `to_json`, `parse_json` | `JSON.stringify`, `JSON.parse_string` |
| `BUTTON_LEFT`, `event.scancode` | `MOUSE_BUTTON_LEFT`, `event.keycode` or `physical_keycode` |
| `setget` | Inline `set(value):` and `get:` or `var hp: int: set = set_hp` |
| `.empty()`, `PoolStringArray`, text scene `format=2` | `.is_empty()`, `PackedStringArray`, `format=3` |
| Typed dictionaries in 4.3 | Plain `Dictionary`; typed dictionaries require 4.4+ |
| `TileMapLayer` API in 4.0–4.2 | Existing `TileMap` layer-index API; `TileMapLayer` is available from 4.3 |

## Scenes, signals and ownership

- Keep existing scene boundaries. Reusable scenes instantiate with `preload("res://enemies/enemy.tscn").instantiate()` and `add_child()`; adapt the inspected path.
- Prefer local child references and signals for upward events. `%Name` requires Access as Unique Name; `@onready` initializes tree references after children enter.
- Connect once per owner lifetime, for example `player.health_changed.connect(_on_health_changed)`. Shared emitters surviving a scene need matching cleanup.
- `queue_free()` schedules deletion safely; reserve immediate `free()` for contexts where no active callback needs the object.
- Follow the project's pause owner. A menu that handles Resume needs `Node.PROCESS_MODE_ALWAYS` or the appropriate existing processing policy.
- The editor owns generated `.godot/` content. Prefer editor-aware moves and renames; preserve tracked `.import` and version-specific UID companions and update affected `res://` references. Invented `uid://` values break resource identity.
- Screens, places and parts that repeat are scenes the user can open in Godot and change. A screen built in `_ready()` opens there as an empty scene. Large scenes typed by hand break, so let Godot write them: [references/scenes.md](references/scenes.md) has a tested script that makes and changes a `.tscn`.
- Scenes and resources typed by hand use `format=3` and string resource IDs (`ExtResource("1")`), never invented `uid://` hashes. Keep those small.
- Inside physics signal callbacks (`body_entered`, `area_entered`), never toggle `monitoring`, `disabled` or `add_child` directly while physics is flushing queries: use `set_deferred("monitoring", false)` or `call_deferred(...)`.
- OpenPixo's Godot starters (`godot4-2d`, `godot4-3d`) predefine `ui_accept`, `ui_cancel`, `move_up`, `move_down`, `move_left`, `move_right`, and `pause` in `project.godot`. Add any new action (`jump`, `attack`, `dash`) to `project.godot` `[input]` (and `Settings.REBINDABLE` + `i18n/strings.csv` if rebindable) before calling `Input.is_action_*`.

## Movement: velocity versus displacement

Godot 4.3 `CharacterBody2D` stores pixels per second in `velocity`. Acceleration and gravity use delta; `move_and_slide()` integrates velocity itself.

```gdscript
extends CharacterBody2D
@export var max_speed: float = 220.0
@export var acceleration: float = 1400.0
@export var jump_velocity: float = -420.0
var gravity: float = float(ProjectSettings.get_setting("physics/2d/default_gravity"))

func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y += gravity * delta
	if Input.is_action_just_pressed(&"jump") and is_on_floor():
		velocity.y = jump_velocity
	var axis: float = Input.get_axis(&"move_left", &"move_right")
	velocity.x = move_toward(velocity.x, axis * max_speed, acceleration * delta)
	move_and_slide()
```

Keep physics movement in `_physics_process` and presentation in its existing update path. Rigid bodies use forces, impulses or `_integrate_forces`, rather than a competing per-frame position controller. Name and inspect collision layers and masks; `set_collision_mask_value(2, true)` uses a one-based layer number. See [CharacterBody2D 4.3](https://docs.godotengine.org/en/4.3/classes/class_characterbody2d.html).

## Input and data decisions

| Need | Use | Avoid |
| --- | --- | --- |
| Gameplay input | Existing named actions; `Input.get_vector`, `Input.get_axis`, `is_action_just_pressed` | A second raw-key reader that bypasses remapping |
| New action | Project Input Map or startup `InputMap.add_action` and `action_add_event` | Duplicate defaults after settings overrides; keep `ui_*` menus usable |
| Controller support | Existing schemes and deadzones; `Input.joy_connection_changed` | Assuming a connected device cannot disappear |
| Tunables | `@export` or `@export_range` on owned values | Hard-coded cross-scene paths for configurable references |
| Authored data | Existing Resources such as `.tres` or validated JSON | Shared loaded Resources as mutable per-enemy runtime state |
| Cross-scene lifetime | Existing state owner; an autoload only if needed | Adding a singleton for a local scene concern |

Use explicit types at interfaces and where inference is ambiguous; retain readable inference elsewhere. `Array[Enemy]` is supported in 4.3. Check nullable object casts before use. Resource duplication needs the correct subresource graph: a shallow copy still shares nested references.

## Saves under user://

On OpenPixo's Godot starters, use the `SaveGame` autoload (`autoload/save_game.gd`, `user://save.json`): add persistent nodes to `add_to_group("saved")`, implement `func save_state() -> void: SaveGame.data["player"] = ...`, and call `SaveGame.save()`. `res://` is read-only in exported builds; settings belong in `Settings` (`user://settings.cfg`).

When building a custom JSON loader, validate every field defensively and write atomically via `.tmp`:

```gdscript
func load_game() -> Dictionary:
	var path: String = "user://save.json"
	if not FileAccess.file_exists(path):
		return {}
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if parsed is Dictionary:
		var data: Variant = parsed.get("data", {})
		if data is Dictionary:
			return data
	return {}
```

## Animation, recipes and movie-mode playtest

- Prefer `pixo asset export-spritesheet <frames...> --out art/sprites/fox.png --format godot --fps 10 --json` (add `--no-loop` for one-shot attacks/deaths) to produce an atlas PNG and ready-to-use `SpriteFrames` `.tres`.
- Follow the project's art budget and approvals. Read `pixo recipe show <id> --json` and `pixo style get "$PIXO_PROJECT_ID" --json` before generating. The plain `image` recipe accepts `--input "reference=<anchor>"` for an advisory reference. Omit that anchor when `autoReference` is true. For a preset that accepts only a written style, pass `--input "style=<style line>"` and compare the result with the anchor. Adopt the reviewed candidate and run `pixo game verify --steps check --json` so Godot imports the new files.
- Run `pixo game playtest --script - --duration 8 --json` with the following JSON on stdin. Adapt the keys and waits to the game's input map and opening screen. The example starts a game and checks movement through two labeled frames.

```json
[
  { "wait": 500 },
  { "key": "Enter", "press": true, "holdMs": 100 },
  { "wait": 750 },
  { "capture": "before" },
  { "key": "ArrowRight", "press": true, "holdMs": 650 },
  { "capture": "after" }
]
```

For anything longer than 30 seconds, such as a whole trip, night or round, let a small player carry on after the script. `pixo game playtest --fast --duration 600 --player checks/player.gd --json` plays ten minutes in well under two. `playtest.states[]` shows the plain fields of `openpixo_state()` over that time.

```gdscript
extends RefCounted

# Asked ten times per second of game time. Every field is optional; leave a key out of "hold" to let it go.
func play(state: Dictionary, ms: int, seen: RefCounted) -> Dictionary:
	if state.get("boss_down", false):
		return {"done": true}
	if state.get("hp", 100) < 30:
		return {"press": "Q"}
	return {"hold": ["D"], "click": seen.spot("raider"), "button": "right"}
```

`seen` is what a player sees now: `seen.spot(name)` is a point on that picture, or null when it is hidden or gone. Use `state` to decide when a round is over, and `seen` to aim and to react, or your player wins fights no person could.

Compare the two frames in `playtest.overview.path`. A successful replay alone cannot prove that the player moved. Use project-specific tests for hidden state and test controllers by hand. Movie capture needs a working renderer and runs at a fixed simulation rate. Measure FPS in an interactive run.

## Pixel art display and readable text

Menus and CJK fonts stay sharp when `project.godot` draws at the size the game is made for, with `window/stretch/mode="canvas_items"`: the starter's 1280x720, or more when the design or its pictures are bigger (1920x1080). Players see the whole game, as large as their screen allows: `window/stretch/scale_mode="integer"` breaks that, because a 1920x1080 game is cut off on a 1366x768 laptop and sits in a wide black border at 2560x1440. Do not shrink `viewport_width` to `480x270` for pixel art. Zoom the 2D gameplay world with `Camera2D` instead:

```gdscript
# On the gameplay root Node2D and Camera2D:
texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
$Camera2D.zoom = Vector2(3, 3) # 426x240 pixel world inside a crisp 1280x720 window
```

Put HUD and menus in a `CanvasLayer` of Control nodes (`texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR`) at 1x scale, with body text `>= 18px` (`>= 20px` for CJK).

## Done when

- [ ] `pixo game verify --steps check --json` passes with zero GDScript/resource parse warnings, and every `Input.is_action_*` key exists in `project.godot`.
- [ ] Signals connect once, physics callbacks use `set_deferred`/`call_deferred`, and saves use `SaveGame` / `user://`.
- [ ] `pixo game playtest --script - --duration 8 --json` runs cleanly and the expected states appear in `playtest.overview.path`. Inspect the image directly or use `pixo look` (text-only runs on OpenPixo credits only).
