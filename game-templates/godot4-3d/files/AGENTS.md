# Project notes

A 3D game made from OpenPixo's Godot 4 starter (`1280x720`, `canvas_items` stretch, `gl_compatibility`).

## Where things are

- Scenes: `ui/title_screen.tscn` (entry), `game/game.tscn` (3D gameplay), `ui/pause_menu.tscn`, `ui/settings_menu.tscn`.
- Autoloads: `Strings` (`autoload/strings.gd`), `Settings` (`autoload/settings.gd`, volume/language/rebinding in `user://settings.cfg`), `SaveGame` (`autoload/save_game.gd`, `user://save.json`, calls `save_state()` on nodes in group `"saved"`).
- Text table: `i18n/strings.csv` (`importer="keep"`, loaded directly by `Strings`; add a row for every `tr("KEY")` in `en` and `zh_CN`). Theme & CJK font fallback: `ui/theme.tres`.
- Tuning: `@export` numbers/booleans on scripts attached to `.tscn` nodes appear automatically in OpenPixo's Tune tab.

## Input & 3D rules

- Defined `[input]` actions in `project.godot`: `ui_accept`, `ui_cancel`, `move_up`, `move_down`, `move_left`, `move_right`, `pause`. Use `Input.get_vector("move_left", "move_right", "move_up", "move_down")` for XZ movement, and add `jump` or `interact` to `project.godot` `[input]` before calling `Input.is_action_*`.
- Build complex 3D meshes, `WorldEnvironment` and colliders in GDScript or imported `.glb` scenes rather than hand-writing large `.tscn` files.
- Automated `pixo game playtest` runs Godot `--write-movie`, which records frames without injecting desktop keys: drive automated smoke checks from a script gated by `if OS.has_feature("movie"):`.
