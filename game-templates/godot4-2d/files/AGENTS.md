# Project notes

A 2D game made from OpenPixo's Godot 4 starter (`1280x720`, `canvas_items` stretch, `gl_compatibility`).

## Where things are

- `ui/title_screen.tscn` opens `game/game.tscn`. Keep its pause menu (`ui/pause_menu.tscn`). Settings use `ui/settings_screen.tscn`. `ui/pages.gd` (autoload `Pages`) keeps a page that comes up on its own from taking a press the player made before seeing it, in its first half second (`Pages.opened(panel)` for one that leaves the game in view).
- `ui/menu_feel.gd` (autoload `MenuFeel`) gives every `BaseButton` and `Slider` a simple answer to the mouse, keys and gamepad. Retune, replace or remove it. `MenuFeel.open(menu)` lets a screen arrive, and its two sounds go in `audio/sfx/`. After the mouse, the first direction key only shows the choice, so a replay presses it once more to move.
- Build a screen that has a picture from the picture itself: list what is in it in `art/picture/<screen>.json`, run `pixo game picture <screen>` and read `art/cut/README.md`, which it writes. `art/cut/<screen>/<screen>.tscn` then opens as the picture.
- `ui/painted_frame.gd` is the plate under words, icons and keys: `around(picture, text or Control, size in the design)`. The plate keeps that size and its painted shape, and what lies on it gets smaller until it is clear of the frame. Never make a plate larger because a text is too long.
- `game/player.gd` handles movement. Use literal `@export` defaults for values you want to expose in OpenPixo's Tune tab.
- `autoload/settings.gd` stores volume, language and bindings in `user://settings.cfg`. `autoload/save_game.gd` calls `save_state()` on nodes in the `saved` group and writes `user://save.json`. See `game/game.gd` for restoring progress.
- `Strings` (`autoload/strings.gd`) reads `i18n/strings.csv` directly. Keep `importer="keep"` and supply `en` and `zh_CN` for each `tr("KEY")`. `ui/theme.tres` names no font yet: `pixo font add sans --text-file i18n/strings.csv` puts a free Chinese one in `ui/fonts/` for machines without one.

## Input & scene rules

- Defined `[input]` actions in `project.godot`: `ui_accept`, `ui_cancel`, `move_up`, `move_down`, `move_left`, `move_right`, `pause`. Add any new action (`jump`, `attack`, `dash`) to `project.godot` `[input]` (and `Settings.REBINDABLE` + `i18n/strings.csv` when rebindable) before calling `Input.is_action_*`.
- Menus and Chinese, Japanese or Korean text should stay crisp in the player's window. The starter draws at `1280x720`: go bigger when the game's design or its pictures are (`1920x1080` is fine), never smaller. Zoom a pixel-art world with `Camera2D.zoom` instead of shrinking `viewport_width`.
- Keep screens and places in scenes (`.tscn`), so they can be opened and changed in Godot, and what the game fills in while it runs in GDScript. Let Godot write a large scene (a script that saves a `PackedScene`) instead of typing it by hand.

## Check and play

- Check imports with `godot --headless --path . --import --quit`. In Godot, press F5 and Enter to start or continue. Move with WASD or arrows and pause with Esc.
- In OpenPixo, `pixo game playtest --script <file.json> --json` replays keys and pointer input inside a temporary copy. It opens on the title screen as a new player: press Enter to start. A preset or a plain recording starts in the game.
- To look at a late moment again and again, let the check put the game right before it, so the game needs no test door. `checks/player.gd` runs inside the game: `(Engine.get_main_loop() as SceneTree).current_scene` is the scene that is open, and once that is the game, call its own functions there one time, such as setting the score and starting the last round. After that the player presses the moment's real keys (`pixo game playtest --fast --player checks/player.gd`). Play there once from the start of the game too.
