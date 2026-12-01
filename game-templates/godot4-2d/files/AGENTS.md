# Project notes

A 2D game made from OpenPixo's Godot 4 starter (`1280x720`, `canvas_items` stretch, `gl_compatibility`).

## Where things are

- Scenes: `ui/title_screen.tscn` (entry), `game/game.tscn` (gameplay), `ui/pause_menu.tscn`, `ui/settings_menu.tscn`.
- Autoloads: `Strings` (`autoload/strings.gd`), `Settings` (`autoload/settings.gd`, volume/language/rebinding in `user://settings.cfg`), `SaveGame` (`autoload/save_game.gd`, `user://save.json`, calls `save_state()` on nodes in group `"saved"`).
- Text table: `i18n/strings.csv` (`importer="keep"`, loaded directly by `Strings`; add a row for every `tr("KEY")` in `en` and `zh_CN`). Theme & CJK font fallback: `ui/theme.tres`.
- Tuning: `@export` numbers/booleans on scripts attached to `.tscn` nodes appear automatically in OpenPixo's Tune tab.

## Input & scene rules

- Defined `[input]` actions in `project.godot`: `ui_accept`, `ui_cancel`, `move_up`, `move_down`, `move_left`, `move_right`, `pause`. Add any new action (`jump`, `attack`, `dash`) to `project.godot` `[input]` (and `Settings.REBINDABLE` + `i18n/strings.csv` when rebindable) before calling `Input.is_action_*`.
- Keep root viewport at `1280x720` so menus and CJK text stay crisp; zoom pixel-art worlds with `Camera2D.zoom` instead of shrinking `viewport_width`.
- Build complex node trees in GDScript or keep `.tscn` files small (`<= 30` lines); never hand-write giant `sub_resource` blocks.
- Automated `pixo game playtest` runs Godot `--write-movie`, which records frames without injecting desktop keys: drive automated smoke checks from a script gated by `if OS.has_feature("movie"):`.
