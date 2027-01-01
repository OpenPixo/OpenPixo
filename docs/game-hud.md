# HUD treatments

`pixo game hud` and the HUD row among a game's tools help with one question: can a player read what a hit did? A creator
looks at a treatment in a small made-up fight, puts it into the game as files that can be edited, and sees afterwards what
a playtest showed of it. The reasons and the order of the work are in the [plan](../specs/current/specialized-game-skills.md).
The guides for agents are [damage numbers](../skills/game-ui-hud/references/damage-numbers.md) and
[health bars](../skills/game-ui-hud/references/health-bars.md).

## The pieces

| Piece | Where |
| --- | --- |
| Code that ends up in games, presets, made-up fight, what every engine has to answer | [`game-sdk/openpixo-hud`](../game-sdk/openpixo-hud/README.md) (Apache-2.0) |
| Shapes, limits, requests and the evidence of a playtest | `packages/contracts/src/api/game-hud.ts` |
| Listing, preview, apply and undo | `apps/daemon/src/game/hud/`, routes in `apps/daemon/src/routes/game-hud.ts` |
| The row in the app | `apps/web/src/components/game/GameHud.tsx` |

| Preset | Shows | Engines |
| --- | --- | --- |
| `duel` | one number for each hit | Phaser 3, Godot 4 in 2D |
| `crowd` | one number for the hits of 150 ms | Phaser 3, Godot 4 in 2D |
| `trail`, `crisp` | a health bar with and without what was just lost | Phaser 3 |
| `hearts` | hearts in sockets | Phaser 3 |

Another engine gets an empty list and keeps the written guides until it has an adapter that passes the same fixtures.

## Commands

All take `--json` and share their endpoints under `/api/projects/:id/game/hud` with the app.

| Command | Endpoint | What it does |
| --- | --- | --- |
| `pixo game hud list` | `GET /presets` | What fits this engine and what is in the game already |
| `pixo game hud preview --preset duel --preset crowd --scenario flurry` | `POST /preview` | The same hits in each treatment. Reads only. The command writes a picture and a page into `art/hud/` |
| `pixo game hud apply --preset duel` | `POST /apply` | Adds the code and its settings. `--dry-run` only shows the changes |
| `pixo game hud undo` | `POST /undo` | Takes the last apply back. The app names which one it means, so a newer one is not taken back by mistake |
| `pixo game hud check [<result.json>]` | `GET /presets`, or none for a file | What the newest playtest, or the named one, showed of the numbers |

## Decisions

- **The game decides, the HUD shows.** The code is told each accepted hit once, with the health before and after. It never
  works out damage, reads a clock by itself or draws lots. Tests play one fight with and without it and compare the health,
  the enemies and the state of the lots.
- **One file for each part, importing nothing.** It can be copied, edited and taken back as a whole.
- **The preview runs the code that a game gets.** Only the figures are made up, and the page says so. It is no proof that a
  treatment fits: that takes a playtest of the game. The daemon runs no code of the project for it.
- **Settings are a file of the game**, `hud/<part>.json`. It names the preset, so nobody is asked twice, and a game may add
  its own keys.
- **What somebody edited is theirs.** Apply never replaces edited code, and edited settings only when asked to. Undo takes
  back only files that are still exactly what was written. Doing the same apply again changes nothing.
- **Copied files connect nothing.** The answer names the steps that are left and whether another file mentions the code.
- **The preview is always light**, as the app is, also on a dark Windows.
- **No second watcher.** The evidence reads what the [fast playtest](../packages/contracts/src/api/game-watch.ts) noted
  anyway. `told` in its report says whether any number could be laid beside a loss, because an empty list of mismatches
  looks the same for a right number and for a missed attack.

## Evidence

`gameHudEvidence` keeps three lists apart: seen, suspected and not seen. The outcome is `mismatch` when numbers were wrong
again and again, `agrees` when numbers beside a single loss said what it was, and `unobserved` for everything else. A
picture called "hit" is no hit. Numbers whose settings say that they show something else, such as the damage before armour,
are not compared with the health. There is no score, and how it looks is left to whoever opens the pictures.

The app and `check` read the newest playtest that was registered for the game, whoever started it, and say when the game
has changed since. Only a playtest on the fast clock compares numbers with health. One in real time leaves that open.

Merged, shortened and simultaneous numbers cannot be laid beside one loss, and where two figures stand close together it is
open whose number it was. For them, compare the health with
`labels.report()` in `openpixoState()` and read the film.
