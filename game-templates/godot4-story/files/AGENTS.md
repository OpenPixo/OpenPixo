# Project notes

A visual novel made from OpenPixo's Godot story kit (Godot 4, GDScript). The engine
already works: typed text, choices, variables, endings, log, auto, skip, saves,
settings with rebinding, and two languages. Build the game by writing `story/` and
adding art; change code only for what the story needs. README.md has the full format.

## Where things are

- Story: `story/<language>/*.story`, read in file-name order, labels shared. Starts at `== start`.
- Cast: `story/characters.json` (`name` per language, `color`).
- Art and sound, by name, no code change: `art/backgrounds/<name>.png`,
  `art/characters/<id>_<expression>.png` (or `<id>.png`), `audio/music/<name>.ogg`,
  `audio/sfx/<name>.ogg`. Missing pictures use placeholders.
- Install an existing moving portrait with `pixo motion install <motion-id> --project <project-id> --slug <cast-id>`.
  Match the slug to the character in `story/characters.json`. The game animates `assets/characters/<cast-id>.pxmo`
  with expressions `calm|smile|happy|angry|sad|surprised|shy`.
- Menu and button text: `i18n/strings.csv`. Game name: `config/name` in `project.godot`.
- Text speeds: `@export` properties at the top of `game/game.gd` (OpenPixo's Tune tab edits them). Look: `game/game.tscn`, `ui/theme.tres`. How buttons move and sound: `ui/menu_feel.gd` (autoload `MenuFeel`). After the mouse, the first direction key only shows the choice. `ui/pages.gd` keeps a page that comes up on its own from taking a press the player made before seeing it.
- Build a screen that has a picture from the picture itself: list what is in it in `art/picture/<screen>.json`, run `pixo game picture <screen>` and read `art/cut/README.md`, which it writes. `art/cut/<screen>/<screen>.tscn` then opens as the picture.
- `ui/painted_frame.gd` is the plate under words, icons and keys: `around(picture, text or Control, size in the design)`. The plate keeps that size and its painted shape, and what lies on it gets smaller until it is clear of the frame. Never make a plate larger because a text is too long.
- Story engine (names no autoload, so the check can use it): `game/story/parser.gd`,
  `runner.gd`, `library.gd`. Stage drawing: `game/stage.gd`.
- `addons/story_files` packs `.story` and `.pxmo` files into exports; keep it enabled.

## Story lines

```text
== label            @bg name | none      @show id [expression] [left|center|right]
narration text      @music name | stop   @hide [id]
ren: spoken line    @sfx name            @wait 0.5
? question          @set flag = true     @add trust 1
- option -> label   - option -> label if trust >= 2
@if met and trust >= 2 -> label          @jump label        @end id Ending title
```

Every language folder keeps the same labels and commands in the same order; only text
changes. A label that runs out of lines goes on to the next label in file order.

## Check, run, playtest

- `godot --headless --path . --import --quit` once after copying, then
  `godot --headless --path . --script checks/story_check.gd` after every story edit.
  It names file and line for broken labels, unknown characters, variables nothing sets,
  unreachable labels and endings, and translations that drifted.
- In Godot press F5, then Enter to start. Enter, Space, a click or gamepad A advances. Arrows and Enter choose.
  Hold Ctrl or RB to skip. Keyboard A or gamepad X toggles auto. L, Y or wheel up opens the log. Esc or Start pauses.
- A replay with a script opens on the title screen, like a player; a plain recording skips it. Replay the sample with
  `pixo game playtest --project <project-id> --script checks/playtest.json --duration 8.2 --assert-genre visual-novel --json`.
  Adjust the inputs after story changes. `openpixo_state()` in `game/game.gd` supplies the game state.
- Saves: `user://save.json` (removed when an ending is reached), endings found:
  `user://endings.json`, settings: `user://settings.cfg`.
