---
en_name: Pause and input focus
zh_name: 暂停与输入焦点
---

# Pause and input focus

Part of the game-ui-hud skill. Apply the parent’s layout and input rules. Use the section for this game’s engine. In shared play, keep the simulation running and route only the local player’s controls to the menu.

## Decide first

- Find the owner of pause, hit-stop and slow motion. Restore the previous state when the menu closes, even if the game was already slowed.
- Remember which control had focus. Consume the opening input once, focus a visible enabled item and return focus when the menu closes.
- Preserve the game’s existing controls. A new pause rule that changes shared play needs the user’s decision.

## Godot 4.3

Put a full-rect `Control` under a `CanvasLayer` (`process_mode = Node.PROCESS_MODE_ALWAYS`, `MOUSE_FILTER_IGNORE` on passive HUD, `MOUSE_FILTER_STOP` on modal panels):

```gdscript
extends CanvasLayer
@onready var menu: Control = $Menu
@onready var resume_button: Button = $Menu/Resume
var previous_focus: Control

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	menu.hide()
	resume_button.pressed.connect(func() -> void: set_paused(false))

func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(&"pause") and not event.is_echo():
		set_paused(not get_tree().paused)
		get_viewport().set_input_as_handled()

func set_paused(paused: bool) -> void:
	if paused == get_tree().paused:
		return
	if paused:
		previous_focus = get_viewport().gui_get_focus_owner()
	get_tree().paused = paused
	menu.visible = paused
	if paused:
		resume_button.grab_focus() # Keys start here.
	elif is_instance_valid(previous_focus) and previous_focus.is_visible_in_tree():
		previous_focus.grab_focus()
```

Validate `AudioServer.get_bus_index("Music") != -1` before setting bus volume, and clear `get_tree().paused = false` before changing scenes from a pause menu!

## Phaser 3

Keep HUD in its own zoom-1 Scene (`this.scene.launch('Hud')`) so `cameras.main.shake` and world zoom never affect HUD text. Pause gameplay from an active `Pause` scene:

```ts
// From Game scene on Escape/Start edge (guard !this.scene.isActive('Pause')):
this.scene.launch('Pause', { gameKey: 'Game' });
this.scene.pause('Game');

// Inside Pause scene Resume action:
this.scene.resume(gameKey);
this.scene.stop();
```

Share one `selectedIndex` (`Phaser.Math.Wrap`) across `pointerover`, keyboard edges (`JustDown`) and gamepad, and detach `registry` / `scale` / `window` listeners on `Phaser.Scenes.Events.SHUTDOWN`.

## Unity 6

Extend the project's existing UI system (uGUI `Canvas` with `Scale With Screen Size` `1280×720`, or UI Toolkit). Route `Time.timeScale` through the single time owner if hit-stop also exists, switch `PlayerInput` between `"Gameplay"` and `"UI"` maps, reselect `resume` if a background click clears `EventSystem.current.currentSelectedGameObject`, use `UnscaledTime` for menu animations, and release the menu’s pause through that owner on teardown.

## Three.js and plain web games

Draw HUD, title and pause inside the canvas:

- **Three.js:** render a HUD scene with an `OrthographicCamera` after the 3D pass (`renderer.autoClear = false; renderer.clearDepth(); renderer.render(hudScene, hudCam)`). Fill it with planes textured from the UI art, an offscreen 2D `<canvas>` in a `THREE.CanvasTexture` (`tex.colorSpace = THREE.SRGBColorSpace`), or both. Redraw the canvas when state or menu selection changes, hit-test pointer coordinates mapped to the HUD's own design size, and open Pause automatically on `pointerlockchange` when pointer lock exits.
- **2D Canvas:** draw the world, reset `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, and draw HUD/menus in logical screen coordinates; clamp/discard paused elapsed time on resume so physics never jumps.

## Verify in a playtest

Open the menu while moving. Release the key, navigate without the pointer, then resume. Check the highlighted item, whether the world advanced as intended and whether the same press also fired, picked or paid in the game. Repeat after leaving and returning to the scene to catch duplicate listeners. Use the parent’s replay procedure for web and Godot or test in the Unity editor.
