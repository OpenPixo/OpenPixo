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
| The command | lines the edits up, cuts, and writes `public/assets/picture/<name>/` (`GamePictureScene`), in Godot `art/cut/<name>/` |
| The player | in Phaser `game-sdk/openpixo-picture`, installed as `src/openpixo/picture/`, puts the parts back and moves them |
| The scene | in Godot `<name>.tscn` opens as the picture: a node for every part, a label for every line of words |
| `pixo game verify` | looks for every part on the captured screen and names each that is missing or changed |

A later moment of a screen (won, lost, paused) is an edit of its picture, cut under its own name and
brought in with `moment`. The agent's guide is
[picture-parts.md](../skills/game-key-image/references/picture-parts.md).

## The modules

All in `apps/daemon/src/game/picture/`. Each knows only the ones before it.

- **Pixels**: `raster`, `images`, `outline`, `register` (how far an edit moved, and back).
- **Edits**: `requests` (what the image model is asked), `painter` (the media route), `caller` (the daemon as the
  one who runs the command), `edits` (a folder of paintings, each asked for once), `workshop` (every edit of one
  picture with what it was made from, so a changed list repaints only what it changes). Live words go
  first: the edits without panels start from `clean.png`, the picture without its words. Painted from the picture
  itself they brought the words back onto the empty stage. What a list takes out besides words, such as a dotted path or a flash,
  has its own colour in that map: it goes as well and leaves no place for words. Whole figures can go this way too, when the game puts
  its own there. What the edit painted anew around them, such as the road they stood on, then comes along, each
  change whole or not at all.
- **Looking at an answer**: `scenery` (did the place between the removed things become another one), `leftover` (what
  still stands on the empty stage, and what looks like a listed thing), `flaws`, which puts both together.
- **Cutting**: `segment`, `matte`, `cut`, `stage`, `writing`, `walk`, `beyond`, `light`, `attach`, `overhang`
  (what the picture's edge cut off), `fracture` (where a thing gives way), `shards` (its pieces and their
  painted edges), `ambient` (light that belongs to no lamp), and `peel`, which runs them. `compose` puts
  everything together again to compare it.
- **Out**: `atlas`, `sheet`, `godot-scene` (the parts as a Godot scene), `save`, `player` (installs the player and leaves one changed by hand alone).
- **On the screen**: `screen` (the entry in `src/visuals.json`), `presence` (the check).

The command runs in the caller's own process, like `pixo game verify`, so its writes stay in the agent's
sandbox. It takes the project and its engine from `GET /api/projects/:id/game/verify/context` and the player
from `GET /api/projects/:id/game/picture/player`. Paint goes through the media route like any other
image, so models, approvals and the art budget hold. Without an agent's token it refuses models that
spend credits, because nobody confirmed a price.

There is no button in the app: the list is the agent's reading of the picture, and the user sees the
result in the game view, where 上次验证 also shows what the check found.

## When an edit went wrong

The workshop looks at every plate as soon as it is painted. One that fails gets one more edit, never two, and the
better of both answers stays. That edit goes on from the first answer, so what was right in it stays right.

| What went wrong | How it is seen | What the second edit is asked |
| --- | --- | --- |
| One wide road became two narrow ones | Between the removed things, where the picture shows the place, a large area with an outline of its own changed | It gets the first answer with that place put back as the picture shows it, and only cleans the smears where things stood. Told in words to keep the road, the model painted two again |
| A listed thing stands there still, or its frame does | All four sides of its outline are on the empty stage | To remove it whole |
| Another one like a listed thing stands there | Its lines fit somewhere else on the stage | To remove that one too, with its place in percent |

An edit that never came, because the painter could not start or was cut off, is asked for once more by itself where that
costs nothing. If it still does not come, the command says how many edits are there, that they stay, and that running it
again asks only for the rest.

The others of a kind become parts called `<id>2`, `<id>3` and so on. One that stood on a listed panel stays painted on
that panel, because no picture shows what is under it, and the command says so.

The limits come from 102 saved pictures with 1616 things (2026-12-30). Copies count from a likeness of 0.55: 14 found, all
real. Below that they cannot be told apart: a star and a tile were missed at 0.52 and 0.51, and the best wrong one has 0.51.
Things shorter than 28 thousandths of the picture's short side are too small to tell. Frames count from 95 percent of every
side: 5 found, all real, the next at 89. Places count from an area of 2000 with 200 of outline: 3 found, all real.
A sixth thing stood there because the map had marked something else for it. Another edit does not help then, so the command
names the place and asks for better words.

A folder painted by an earlier version is never asked for again because the command is newer. Its faults are looked for
once and reported with the file to delete and what the repair costs. The words of 1.1.4 stay in `former` for that.

What a thing kept inside it, such as the back wall of an open hut, belongs to it even where the colour map left it out and
its outline is open at a crack, if all of it went away with the thing. An opening that shows the place behind stays open.

## Windows of another shape

The whole picture always fits into the window, so a 4:3 tablet shows more above and below it, and a long phone
more at the sides. One edit paints that scenery around the empty stage (`beyond.png`). It is asked for unless
the list says `"beyond": false`, which is meant for a moment that opens over another screen. Things the edge
cut off, such as a pillar up to the ceiling, are drawn on outside as well, and light goes on there and fades.
An image model seldom keeps the size of such a canvas, so the command looks for the stage in what came back and
lines it up. An answer that does not hold the stage is left out and reported. Without the edit, and in windows
even longer than it covers, the player goes on by itself: mirrored at the sides, slowed down and out of focus
above and below.

## Light

One edit shows the empty stage without the light its lamps throw. What it lost is shared out: a lamp that moves
or breaks takes its own light along, one that hangs still keeps most of what both could have lit, and whatever
the edit made darker everywhere goes back into the stage. The small rest, such as fine reflections, is one more
layer that is only true for the painted moment. The player drops it as soon as a lamp leaves its place.

## Limits

- Only Phaser 3 and Godot 4 get something that shows the parts. In Godot the light of lamps and the scenery past the picture's edge come as pictures, and nothing fills a window longer than that.
- Soft hair, glass and smoke come out with a hard edge. A part has the poses it was painted in, plus four
  walking ones where the list asks for them.
- About one edit in eight comes back stretched. The command measures each and straightens it, or asks once more.
