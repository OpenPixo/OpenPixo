# Building a screen from its picture

`pixo game picture <name>` takes a picture of a screen apart, so that the game is built from the
picture's own pixels. In the 弹弓小巫师 run (2026-12-26) an agent repainted every screen from its picture
and each came out plainer than the picture, however it was checked. Cut from it, the first frame of
the game is the picture, and play adds to it. On an unseen battle screen an agent wrote the list and the
game, and every one of 57 parts was on the first screen after one round of the check's own words.

## Who does what

| | |
| --- | --- |
| The agent | names what is in the picture in `art/picture/<name>.json` (`GamePictureList`), and writes the game |
| The image model | paints, layer by layer, a flat colour map of the things and the picture without them |
| The command | lines the edits up, cuts, and writes `public/assets/picture/<name>/` (`GamePictureScene`) |
| The player | `game-sdk/openpixo-picture`, installed as `src/openpixo/picture/`, puts the parts back and moves them |
| `pixo game verify` | looks for every part on the captured screen and names each that is missing or changed |

A later moment of a screen (won, lost, paused) is an edit of its picture, cut under its own name and
brought in with `moment`. The agent's guide is
[picture-parts.md](../skills/game-key-image/references/picture-parts.md).

## The modules

All in `apps/daemon/src/game/picture/`. Each knows only the ones before it.

- **Pixels**: `raster`, `images`, `outline`, `register` (how far an edit moved, and back).
- **Edits**: `requests` (what the image model is asked), `painter` (the media route), `workshop` (the folder
  with every edit and what it was made from, so a changed list repaints only what it changes).
- **Cutting**: `segment`, `matte`, `cut`, `stage`, `writing`, `walk`, `beyond`, `light`, `attach`, `shards`, and
  `peel`, which runs them. `compose` puts everything together again to compare it.
- **Out**: `atlas`, `sheet`, `save`, `player` (installs the player and leaves one changed by hand alone).
- **On the screen**: `screen` (the entry in `src/visuals.json`), `presence` (the check).

The command runs in the caller's own process, like `pixo game verify`, so its writes stay in the agent's
sandbox. It takes the project and its engine from `GET /api/projects/:id/game/verify/context` and the player
from `GET /api/projects/:id/game/picture/player`. Paint goes through the media route like any other
image, so models, approvals and the art budget hold. Without an agent's token it refuses models that
spend credits, because nobody confirmed a price.

There is no button in the app: the list is the agent's reading of the picture, and the user sees the
result in the game view, where 上次验证 also shows what the check found.

## Limits

- The player is for Phaser 3. Other engines get the same parts with their places in `scene.json`.
- Soft hair, glass and smoke come out with a hard edge. A part has the poses it was painted in, plus four
  walking ones where the list asks for them.
- About one edit in eight comes back stretched. The command measures each and straightens it, or asks once more.
