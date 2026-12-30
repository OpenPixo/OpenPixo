---
name: game-ui-hud
en_name: Game HUD, menus and input focus
zh_name: 游戏 HUD、菜单与输入焦点
description: "Implement in-game HUD, title and start screens, pause and settings menus, and menu screens such as character, inventory, shop and upgrade, with keyboard and controller focus in Godot 4, Unity 6, Phaser 3, Three.js or a plain web game, styled to fit the game. Use for playable game UI, its look and scaling; not a website dashboard or image-only UI mockup."
en_description: "Implement in-game HUD, title and start screens, pause and settings menus, and menu screens such as character, inventory, shop and upgrade, with keyboard and controller focus in Godot 4, Unity 6, Phaser 3, Three.js or a plain web game, styled to fit the game. Use for playable game UI, its look and scaling; not a website dashboard or image-only UI mockup."
zh_description: "在 Godot 4、Unity 6、Phaser 3、Three.js 或普通网页游戏中实现游戏 HUD、标题与开始界面、暂停和设置菜单、角色/背包/商店/锻造等二级界面及键盘和手柄焦点，并让界面风格贴合游戏；处理可玩界面的外观与缩放，不用于网站仪表盘或纯图片 UI 效果图。"
triggers:
  - game HUD
  - pause menu
  - controller menu navigation
  - game settings menu
  - Unity pause menu
  - title screen
  - start screen
  - main menu
  - 游戏 HUD
  - 暂停菜单
  - 手柄菜单导航
  - 标题画面
  - 开始界面
  - 主菜单
  - health bar
  - minimap
  - damage numbers
  - inventory grid
  - dialogue box
  - tutorial prompt
  - character screen
  - 血条
  - 小地图
  - 伤害数字
  - 背包格子
  - 对话框
  - 新手引导提示
  - 角色界面
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: Add a pause menu with Resume and Settings, keyboard and controller navigation, and a score HUD that stays fixed while the camera moves.
  example_prompt_i18n:
    zh-CN: 加入含继续和设置的暂停菜单，支持键盘与手柄导航，并让分数 HUD 在镜头移动时保持固定。
---

# Game HUD, menus and input focus

Preserve the user's requested UI, project visual and input conventions, engine and version. Extend existing HUD and settings owners; the game is the whole window, so HUD, title, pause and settings are drawn inside the game canvas or engine scene.

## Quick path

1. Use the player's current goal and choices to select the readouts and actions. Find the authoritative state for each. Render changing values, labels and availability at runtime. Initialize from current values and subscribe once.
2. Fit the controls to the game's viewport and input devices. Take the arrangement from the screen's layout image. Keep HUD cameras/layers at `zoom = 1` outside world zoom or camera shake.
3. Give one owner responsibility for pause, input consumption and focus restoration. The local pause examples below apply when play can stop. In an online session, follow the shared simulation's pause rules and keep updating live status while a local menu is open.
4. Run `pixo game verify` (`--steps check` on Godot, `--steps check,build` on Unity, `--steps check,build,run --screenshot` on web). Exercise affected actions with `pixo game playtest` on supported engines or in the editor when available. Inspect frames directly or use `pixo look` (text-only runs on OpenPixo credits only).

## Focused design jobs

When the task is one of these, read its companion file before building; the game's layout image and style reference still decide the visual style. Timings, sizes and counts in these files are starting points for a screen that has nothing better to follow.

| Job | Read |
| --- | --- |
| Health, shield or boss bars, hearts, low-health warning | [references/health-bars.md](references/health-bars.md) |
| Minimap, full world map, objective markers, roguelike run map | [references/minimap-world-map.md](references/minimap-world-map.md) |
| Floating damage or heal numbers | [references/damage-numbers.md](references/damage-numbers.md) |
| Inventory grid, hotbar, item details | [references/inventory-grids.md](references/inventory-grids.md) |
| Dialogue box, speech bubbles, choices | [references/dialogue-boxes.md](references/dialogue-boxes.md) |
| Any menu or button: hover, press, opening, sounds, what "chosen" looks like | [references/menu-feel.md](references/menu-feel.md) |
| A font for titles, menus or text, Chinese or English: getting, loading and checking it | [references/fonts.md](references/fonts.md) |
| Building a title or start screen | [references/title-screens.md](references/title-screens.md) |
| Character, inventory, shop, upgrade, arena or other menu screens opened from the main screen | [references/meta-screens.md](references/meta-screens.md) |
| Control prompts and tutorial hints | [references/tutorial-prompts.md](references/tutorial-prompts.md) |

## Layout and readability

The screen's layout image, then the style reference, decide where things sit, how they are framed and how big they are. Build to them, even where they break the conventions here.

With neither, start from how games of this genre arrange the screen. For a landscape action game that is often:

| Place | Origin | Often holds |
| --- | --- | --- |
| Top-left | `(0, 0)` | Health, lives, main resource |
| Top-center | `(0.5, 0)` | Timer, wave, boss health, XP |
| Top-right | `(1, 0)` | Score, currency, minimap, pause |
| Bottom-left / right | `(0, 1)` / `(1, 1)` | Weapon, ammo, skills, touch controls (`>= 44 px`) |
| Bottom-center | `(0.5, 1)` | Hotbar or dialogue |
| Center | `(0.5, 0.5)` | Pause, settings, results, upgrade picks |

A card, puzzle or strategy game, or a portrait screen, has its own arrangement. Menu screens follow [references/meta-screens.md](references/meta-screens.md). Whatever the layout, keep it clear of the screen edges and device cut-outs (about `24 px` at `1280×720`).

- **Values live on the game's picture:** an icon with a number, a bar, or a holder painted in the game's own materials. Frames belong to things that open, such as a modal, dialogue or item details. A bordered card around every stat with a label like `"Score:"` reads as a web dashboard.
- **A choice says what it does before it is picked.** Each card, upgrade or item carries its own effect in a few words or icons, on itself or when pointed at. A name and a price are not enough, and neither is an effect that shows only after trying it on the board.
- **What looks like a button works like one.** Where there is a mouse or a touch screen, Start, Resume, Play again, cards and sliders answer a click as well as the key written on them. When only the keyboard plays, show the key itself instead of a button.
- **A page that opens by itself is read before a key answers it.** The press the player was just making still belongs to the game: a result, a reward or a choice never closes, picks or pays with it. The key that opens a page also closes it.
- **Menus feel alive:** what can be pressed answers when it is reached and pressed, in this game's own way ([menu-feel.md](references/menu-feel.md)).
- **Text holds up on the busiest frame:** at least `4.5:1` contrast, from an outline, a shadow or the art behind it, whichever suits the style.
- **Letters and icons are as large as in the picture of the screen.** Measure a few there and count them up to the game's own height: 30 px in a picture 900 px high are 36 px in a game 1080 px high. Without a picture, at `1280×720` the least is `16 px` (`18 px` for CJK, `20–24 px` for body/menus), and at `1920×1080` half as much again.
- **Crisp text at zoom 1:** even in pixel-art games, keep the HUD Scene / `CanvasLayer` at `zoom = 1` so CJK and Latin text never pixel-shatter; style panels with integer-scaled 9-slice art or Workshop UI packs (`assets/packs/`). On web, await `document.fonts.ready` before measuring custom fonts.
- **Title screens** ([title-screens.md](references/title-screens.md)) use full-bleed cover art, a stylized logo or display font and a clear entry action. Show only supported choices.

## Godot 4.3: pause and focus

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

## Phaser 3: isolated HUD & pause scenes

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

## Unity 6: uGUI / UI Toolkit pause and focus

Extend the project's existing UI system (uGUI `Canvas` with `Scale With Screen Size` `1280×720`, or UI Toolkit). Route `Time.timeScale` through the single time owner if hit-stop also exists, switch `PlayerInput` between `"Gameplay"` and `"UI"` maps, reselect `resume` if a background click clears `EventSystem.current.currentSelectedGameObject`, use `UnscaledTime` for menu animations, and reset `Time.timeScale = 1f` in `OnDestroy()`.

## Three.js and plain web games: in-canvas HUD

Draw HUD, title and pause inside the canvas:

- **Three.js:** render a HUD scene with an `OrthographicCamera` after the 3D pass (`renderer.autoClear = false; renderer.clearDepth(); renderer.render(hudScene, hudCam)`). Fill it with planes textured from the UI art, an offscreen 2D `<canvas>` in a `THREE.CanvasTexture` (`tex.colorSpace = THREE.SRGBColorSpace`), or both. Redraw the canvas when state or menu selection changes, hit-test pointer coordinates mapped to the HUD's own design size, and open Pause automatically on `pointerlockchange` when pointer lock exits.
- **2D Canvas:** draw the world, reset `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, and draw HUD/menus in logical screen coordinates; clamp/discard paused elapsed time on resume so physics never jumps.

## Done when

- [ ] HUD values subscribe to authoritative gameplay state, stay fixed at `zoom = 1` clear of the screen edges, and pass `>= 18 px` CJK / `>= 4.5:1` contrast over busy gameplay.
- [ ] In a replay, a button at rest, reached and pressed can be told apart at a glance.
- [ ] Supported inputs reach the intended action without leaking input on return. Test an applicable cancel, retry or disabled state. On mobile, check touch targets and occlusion at phone size.
- [ ] For a changed value shared across screens, test another valid value in an isolated run. Check the resulting display and action availability wherever that value is used, including after reopening a panel.
- [ ] Inspect the relevant verification and playtest results. Compare changed menus side by side with their targets when available (`pixo game verify --screenshot --compare <image>`). Check [meta-screens.md](references/meta-screens.md) for menu guidance. Report any untested controls or missing comparisons.
