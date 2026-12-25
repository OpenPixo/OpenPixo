# Game templates

Each `<id>/template.json` contains `id`, `name`, `engine` (a game engine id from
the shared contracts), and `description`. The daemon copies its `files/` tree
into the project directory and applies the web starter setup described below. The manifest is catalog
metadata and is not copied. `files/` never includes dependencies or build output.
Optional `nameZhCN` and `descriptionZhCN` fields provide Simplified Chinese catalog
copy; `name` and `description` remain the English fallback for API and CLI clients.

An optional `genres` array marks the template as a kit: a starter that already has
one genre's systems built. Its values are new-game genre preset ids such as
`visual-novel` or `survivors`. The launcher recommends a matching kit within
the current view and pack preferences. A manual choice takes precedence while
it remains visible. The agent's starter list labels the kit with its genre.

Declare supported camera ids in a nonempty `perspectives` array without duplicates.
An optional `architecture` object describes which gameplay systems the kit provides.
For instance, `phaser3-survivors` supports `top-down-2d` and provides
`{"world":"arena","combat":"auto","progression":"run-upgrades"}`. Each declared field
must match any corresponding choice in the project setup. An omitted field leaves
the choice open. A value of `none` explicitly excludes combat or progression.
See [game-setup.ts](../packages/contracts/src/api/game-setup.ts) for the allowed values.

An optional `<id>/cover.webp` (or `cover.png`) is the catalog cover: an original,
in-game-style screenshot at 2:1, kept under about 250 KB. It sits beside `files/`,
so it is never copied into projects. When present, `GET /api/game-templates`
lists it as `coverUrl` (`/api/game-templates/<id>/cover`) and Home uses it
instead of an art-style preview.

An optional `<id>/instant/` holds the packages the game needs at run time, so a game
made to be played right away starts before its own packages are installed. It sits
beside `files/`, so it is never copied into projects. Each package is its upstream's
single ES module file, unchanged, with its licence beside it; `instant/packages.json`
lists it as `{ "<import name>": { "version": "...", "file": "..." } }`, at exactly the
version `files/package.json` asks for. Nothing is built: the daemon serves the project's
own source files (`apps/daemon/src/game/instant-server.ts`) and passes the page to the
normal dev server, at the same address, when the packages are there. That works for a
game of TypeScript modules, `?raw` imports and `public/` files without a Vite config,
and the daemon's tests walk every import of the sample to keep it so. Only
`phaser3-sample-platformer` has one; it costs the installer about 0.3 MB.

The Vite starters use exact dependency versions and TypeScript only. In a copied
project, run `pnpm install`, then `pnpm dev` to play or `pnpm build` to build.
The `phaser3-sample-platformer` is a complete playable learning sample with local
pixel art and synthesized sounds. It needs no media generation key. Its
`generate-assets.ts` regenerates the six original PNG/WAV files using only Node
built-ins: run `node game-templates/phaser3-sample-platformer/generate-assets.ts`
from the repository root. The generator stays outside `files/`, so it is not
copied into new projects.

## Web starter setup

When creating a project or scaffolding a starter, OpenPixo writes the selected
`perspective` to `src/openpixo-view.json` in two basic web starters.

| Starter | Views |
| --- | --- |
| `phaser3-vite` | `side-2d`, `top-down-2d`, `isometric-2d`, `ui-2d` |
| `threejs-vite` | `first-person-3d`, `third-person-3d`, `top-down-3d`, `isometric-3d` |

Both accept `hd-2d` as a basic starting point. The project still needs its
sprite planes, scenery and lighting.

In **New game → More settings**, choose a genre, a view and any extra helpers.
OpenPixo selects at most one playable kit for the starter and adds the helpers
requested by the genre, architecture, kit and user. In project setup, `modules`
contains only the extra helper IDs. In the generated `src/openpixo-view.json`,
`modules` lists all installed files, including the kit and its dependencies.
Each ID maps to a TypeScript file copied from
[game-sdk/openpixo-gameplay](../game-sdk/openpixo-gameplay/) to `src/openpixo/`.

### Playable modules

Check a combination before creating a project with these read-only commands.
Inspect `includedModules` on each returned template.

```sh
pixo project game-templates --genre tactics --perspective top-down-2d --world board --combat turn-based --json
pixo project game-templates --genre action-rpg --perspective isometric-2d --world rooms --combat active --progression loot --modules quests,crafting --json
```

| Starter | Setup genre | Module | Example loop |
| --- | --- | --- | --- |
| Phaser | `deckbuilder` | `deckbuilder` | Draw, play, discard, buy a card and start another round |
| Phaser | `tower-defense` | `tower-defense` | Build, acquire a target and clear a wave |
| Phaser | `life-sim` | `farming` | Plant, sleep, harvest, sell and reload |
| Phaser | `survival-craft` | `survival-craft` | Gather wood, craft and place a shelter, eat and survive three nights |
| Phaser | `platformer` | `platformer` | Chain strikes, jump gaps, dodge a boss and finish three passes |
| Phaser | `turn-based-rpg` | `rpg` | Enter an encounter, apply a status effect and earn XP |
| Phaser | `tactics` | `tactics` | Move into cover, let the opponent move and resolve the turn |
| Phaser | `management` | `management` | Produce, sell and expand capacity |
| Phaser | `action-rpg`, `hack-slash` | `action-rpg` | Move, cast, collect a drop, equip it and leave the room |
| Phaser | `roguelike` | `action-rpg` with `runs` | Clear a seeded floor and choose an upgrade |
| Three.js | `horror` or exploration | `exploration` | Move through the scene and interact with objects |
| Three.js | `racing` | `racing` | Cross checkpoints in order, finish a lap and chase a ghost |

The seven turn and board kits accept UI, top-down and isometric 2D views.
The survival camp accepts a board or open world, no combat and persistent progress.
The action platformer uses side 2D, active combat, rooms or scenes and optional
persistent progress. The dedicated pixel platformer sample remains a separate game.
The action kit accepts top-down or isometric 2D, active combat, an arena,
rooms or a dungeon, and loot, run upgrades or persistent progression.
Add the `runs` helper to an action RPG to enable the roguelike loop.
Exploration supports first and third person. Racing accepts the four 3D
views listed above. A first- or third-person view can also select exploration
when no more specific genre module applies. The
[selection rules](../packages/contracts/src/api/game-composition.ts) use
structured choices and allow omitted fields. An incompatible choice can
leave a basic starter available without the genre module. For example,
choosing real-time combat skips the turn-based tactics loop.

See the [Phaser project guide](phaser3-vite/files/README.md) and
[Three.js project guide](threejs-vite/files/README.md) for controls, editable
data, artwork and local checks. A module supplies a starting loop. The
project still needs its own content, presentation and any additional rules.

### Shared helpers

| Setup field | Values | Helper |
| --- | --- | --- |
| `world` | `rooms`, `dungeon`, `board` | `map` |
| `combat` | `active`, `auto`, `turn-based` | `combat` |
| `progression` | `loot` | `equipment` |
| `progression` | `run-upgrades` | `progression` |

The [module registry](../packages/contracts/src/api/game-module-registry.ts)
lists the available helpers and their dependencies. For example, selecting
`crafting` and `quests` also installs `inventory` and `events`. The resolver
places dependencies first and installs each file once. A path or playable kit
ID in the extra helper list fails validation.

The seven Phaser board kits automatically use selected `quests` and
`persistence` helpers. Legal actions advance the visible quest through
`events`. Finishing it awards one guild seal through `inventory`. Save and
Load include the objective, reward and next suggested action. Selecting
`persistence` adds versioned validation to the browser save.

Some genres supply helpers for a custom game. Survival crafting still adds
`crafting`, `building`, `world` and `persistence` when the camp kit does not fit. City building combines
`building`, `economy`, `world` and `persistence`. Automation combines
`crafting`, `building`, `economy` and `world`. Idle games start with
`economy`, `world` and `persistence`. Import the helpers in the game and
connect them to its rules and controls when a starter provides no playable kit.

These files are copied when installing the two web starters. Editing the
setup or JSON list later leaves the installed files intact. Godot projects
and dedicated kits keep their own starter files.

## Godot starters and playable kits

Open either Godot starter's `project.godot` in Godot 4.3 or newer and press F5. No editor
plugin or C# toolchain is needed. Both open on a title screen and ship what a game sold on
Steam needs from its first scene, so a project extends them instead of rewriting them:

- A title screen, a pause menu, and a settings screen with windowed and fullscreen
  modes, volume, language and a way to quit to the desktop.
- Input actions on keyboard and gamepad with rebinding. The menus work on a gamepad
  alone: Godot's default `ui_accept` and `ui_cancel` have no gamepad button, so
  `project.godot` adds them.
- Settings and saves under `user://`, never beside the game files.
- A string table, `i18n/strings.csv`, loaded at startup. Its `.import` file keeps the
  CSV as it is, so an edit needs no import step and the file is exported as written.

They carry no Steamworks code and no App ID; the `steam-release` skill adds those when
a project calls for it. The project name, gameplay and `AGENTS.md` vary by
dimension. Keep the shared infrastructure in sync. Each starter's `README.md`
explains how to extend it. `godot --headless --path . --import --quit` validates
import for either. `--script` runs before autoloads exist, so `--check-only` works
only on a script that does not name one, such as `game/player.gd`.

`godot4-story` is the story kit, a visual novel built on `godot4-2d`: it shares that
starter's menus, settings, saves and string table byte for byte and owns
`project.godot`, `game/`, `story/`, `checks/`, `addons/`, its `README.md`, the
rebindable actions in `autoload/settings.gd` and the story rows of
`i18n/strings.csv`. A story is plain `.story` text per language; its README is the
map, and `checks/story_check.gd` proves every label, translation and ending headless.

`phaser3-story` is the same kit for the browser: the same story format and the same
sample story byte for byte, the plain Phaser starter's exact versions, and its own
title, settings and pause screens. `pnpm run check` typechecks and runs
`scripts/check-story.ts`, which Node 24 runs without an install, so the story check
also runs in `pixo game verify`.

`phaser3-survivors` is a playable horde survival kit with six waves, three enemy
behaviours and seven upgrades. `src/model.ts` runs fixed simulation steps with a
seed, independently of Phaser. Run `node src/rules-check.ts` without installing
dependencies. The same checks run on check and build. `src/tuning.json` exposes
seven controls in Tune. See the [kit guide](phaser3-survivors/files/README.md)
for controls and a playtest.

The kits ship an `AGENTS.md`: the project notes Codex and OpenCode load into an
agent's instructions on their own (see `renderProjectNotesRule`), so an agent starts
with the kit's map instead of reading the project. Keep it under about 60 lines; the
agent updates it as the game grows. The README is the full manual.

Set `PIXO_TEST_GODOT` to a Godot executable to have the daemon's template tests play
both starters in the real engine with real input events.

`game-templates/` is intentionally outside the `pnpm-workspace.yaml` package
globs and package tsconfig includes. Install and build copied projects outside
this repository so dependencies and generated JavaScript remain outside the
source tree. Packaged builds ship this directory as a daemon read-only resource.
