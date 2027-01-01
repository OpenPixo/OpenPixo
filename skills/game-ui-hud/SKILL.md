---
name: game-ui-hud
en_name: Game HUD, menus and input focus
zh_name: 游戏 HUD、菜单与输入焦点
description: "Build in-game HUDs, health bars, damage numbers, title screens, pause and settings menus, inventory, shops, upgrades and controller focus. Match the game’s art, scaling and keyboard navigation in Godot 4, Unity 6, Phaser 3, Three.js and plain web games."
en_description: "Build in-game HUDs, health bars, damage numbers, title screens, pause and settings menus, inventory, shops, upgrades and controller focus. Match the game’s art, scaling and keyboard navigation in Godot 4, Unity 6, Phaser 3, Three.js and plain web games."
zh_description: "制作游戏 HUD、血条、伤害数字、标题页、暂停和设置菜单、背包、商店、升级界面及手柄焦点。适配 Godot 4、Unity 6、Phaser 3、Three.js 和普通网页游戏的美术风格、缩放和键盘导航。"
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
3. Give one owner responsibility for pause, input consumption and focus restoration. In an online session, follow the shared simulation's pause rules and keep updating live status while a local menu is open.
4. Run `pixo game verify` (`--steps check` on Godot, `--steps check,build` on Unity, `--steps check,build,run --screenshot` on web). Exercise affected actions with `pixo game playtest` on supported engines or in the editor when available. Inspect frames directly or use `pixo look` (text-only runs on OpenPixo credits only).

## Focused design jobs

When the task is one of these, read its companion file before building; the game's layout image and style reference still decide the visual style. Timings, sizes and counts in these files are starting points for a screen that has nothing better to follow.

| Job | Read |
| --- | --- |
| Health, shield or boss bars, hearts, low-health warning | [references/health-bars.md](references/health-bars.md) |
| Pause, resume, controller navigation or restoring input focus | [references/pause-and-focus.md](references/pause-and-focus.md) |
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

## Engine setup

Keep passive HUD elements clear of input. Use a Godot `CanvasLayer`, a Phaser HUD scene, the existing Unity UI, or a screen-space pass on web. Keep the gameplay clock separate from menu animation. Consume the opening press, focus an enabled control and restore the previous focus and clock state on close. For implementation examples see [pause and input focus](references/pause-and-focus.md).

## Done when

- [ ] HUD values subscribe to authoritative gameplay state, stay fixed at `zoom = 1` clear of the screen edges, and pass `>= 18 px` CJK / `>= 4.5:1` contrast over busy gameplay.
- [ ] In a replay, a button at rest, reached and pressed can be told apart at a glance.
- [ ] Supported inputs reach the intended action without leaking input on return. Test an applicable cancel, retry or disabled state. On mobile, check touch targets and occlusion at phone size.
- [ ] For a changed value shared across screens, test another valid value in an isolated run. Check the resulting display and action availability wherever that value is used, including after reopening a panel.
- [ ] Inspect the relevant verification and playtest results. Compare changed menus side by side with their targets when available (`pixo game verify --screenshot --compare <image>`). Check [meta-screens.md](references/meta-screens.md) for menu guidance. Report any untested controls or missing comparisons.
