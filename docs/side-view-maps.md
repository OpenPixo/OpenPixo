# Places of side-view games

`pixo game map <name>` also takes places of platformers, runners and side-scrollers: a file with `"side": 1`. It
checks the jumps, draws the place, lays painted ground of any length along it and gives the engine the code that
reads it. The command, the app's 场景 row and the installing of the reader are those of
[isometric maps](isometric-maps.md). A board or a road seen from the front, in a picture that is there already, is a
flat file and no side-view one: [places that are painted already](isometric-maps.md#places-that-are-painted-already).

## Why

In a test game six screens wide, an agent drew the ground in code as flat bars and set four paintings behind it, each
shown and then mirrored. The cuts showed, the ground in the paintings was brighter than the real one, so the eye walked
on the wrong one, and the hero floated in front of it all. Four ways were then built into one three-screen level with a
slope, a gap, a step and two ledges, and walked through (2026-12-30):

| Way | New paintings | What came of it |
| --- | --- | --- |
| Paintings set side by side, flat bars | 4 for 12 screens | as above |
| Tiles and strips | few | steps instead of slopes, square ends, things sit on top. It had no shadows or shared light |
| Painted over a flat guide, screen by screen | about 9 for 12 screens | the richest screen, but every change of the level is painted and paid for again, and neighbours drift apart |
| **One painted sheet, cut, joined and bent along the line** | 1 for any length | a changed level costs nothing. The same root comes back about once a screen |

Painting one screen and extending it, and painting over an assembled level once more, were weighed and not built: both
pay for every change of the level.

The last row of the table is what this command does.

## How the ground is laid

All in `apps/daemon/src/game/map/side/`. Each knows only the ones before it.

- `pixels`: strips with premultiplied colour, the way of least difference through two of them, and `quilt`, which
  makes a strip of any length from spans of painted ones.
- `sheet`: the guide with three blocks of ground and three ledges, and taking a painting of it apart. It takes the empty
  colour out, finds the row one walks on, straightens it, and evens out the light along a block.
- `lay`: each stretch between gaps and walls is quilted and its columns are moved onto the line of the file. Blades stay
  upright on a slope, and what one sees is what is solid. Then come light, shadows under things, the strip in front of
  the feet, mist and parts of 2048 pixels.
- `back`: paintings joined and turned into a loop, with air in front of them.
- `check`, `draw`: the report and the drawing. `work`: the two steps of `--ground`.

`gameSideFaults`, `gameSideGround`, `gameSideFloor` and `gameSideLight` in the contracts say what a file means. The
readers in `game-sdk/openpixo-map` hold the same rules once more, because code that ends up in games is Apache-2.0.
`tests/game/map/side/reader.test.ts` holds them together, with `PIXO_TEST_GODOT` also for Godot, where bodies are dropped
onto the ground that `build()` makes.

## What is checked

A **problem** fails the command: the start or a thing is not on the ground, a slope is steeper than 45 degrees, a piece
of ground has no room for its two painted ends, a ledge touches what is below it, an exit cannot be reached with the
hero's own jump, the pictures are older than the place. A **note** does not: a ledge or a spawn point that no jump
reaches. Nothing is said about reach without `hero.jump`, and an exit is only noted once the hero stands on a moving
ledge whose way the file does not tell.

## Decisions

- **One sheet for a look, not for a place.** Laying out is free, so a place can be changed until it plays well. The
  painting is asked for once. `pictures.of` holds what the pictures were laid from, and a changed place says so.
- **The guide is a square of 1248 pixels.** Image models here paint at most 1536 pixels on the long side and in few
  shapes, so one long strip is not to be had. Three blocks of the same ground give the quilt enough to choose from.
- **The empty colour is only taken out of edges and blades.** The first castle came back with violet-grey stones, and
  keying the whole picture turned them green. Where blades stand free, models mix magenta with dark green in patches too
  wide to be an edge, so there every pixel with that hue counts as a mix.
- **A cut goes round what stands out.** Differences count to the fourth power. Added up plainly, the short way through an
  iron ring in a wall was cheaper than the long one round it, and half a ring was left in the stone. A span is judged by
  a way the cut may really take, not along the border of what is shared. Over 126000 pixels of a wall with rings about
  30 of 550 were cut before both, and one after.
- **A block's own lower outline is cut off**, and round lower corners are straightened, because a cliff goes on down.
- **A wall reaches a little into the ground at its foot** before both melt into each other. Melting at once let the
  grass of the lower ground shine through the wall, which shows in flat cartoon looks.
- **Every place of a look ends in the same column of the same block and in light 1.** So stretches of a runner follow
  each other in any order.
- **The strip in front of the feet is the ground once more**, a few rows of it, drawn over whoever walks there. Without
  it every hero stands on the picture instead of in it.
- **Web games move bodies with the reader**, not with Arcade physics, which knows no slopes. In Godot `build()` makes
  solid shapes for the engine's own bodies.

## Limits

Not covered: ceilings, caves with a solid roof and overhangs, slopes over 45 degrees, moving ground other than ledges,
and an editor for people. Pixel art keeps its tiles, because pixels do not survive being bent. Stone courses bend along
a slope like a ramp. The ground at every joint of a runner is the same bit of painting. The prompt names the command in
painted side-view games only (`gameIsSideView`).

What was tried: a dark painted forest, a stone castle and a flat cartoon meadow were laid out, each from one painting.
The meadow was painted over this command's guide. The other two were painted over an earlier, longer one and cut to its
shape. The forest was played from start to exit by keys, in Phaser and in Godot, and in Phaser over five stretches
joined while running. No agent has built a game with it yet.
