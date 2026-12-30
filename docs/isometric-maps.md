# Places of isometric games

`pixo game map <name>` checks and draws a place of an isometric game from one file, and gives the engine the
code that reads it. In 堕天 (2026-12-28) an agent wrote its places as code with random positions: nothing was
solid, buildings repeated in rows and the small map was a line. Laid out by hand from its picture, the town
圣辉城 became a place one can walk through (2026-12-29), and that way of working became this command.

## Who does what

| | |
| --- | --- |
| The agent | lays the place out in `maps/<name>.json` (`GameMap`) from its picture, and writes the game |
| The command | checks the file, draws it, lays the trips of a wild area, prepares and joins the painted ground, installs the reader |
| The image model | paints the pieces over the isometric kit's guide (`pixo asset iso`) and the ground over the command's guide |
| The reader | `game-sdk/openpixo-map`, installed into the game: solid things, ways, how far a blow or a look gets, draw order, small map |
| The app | the 场景 row of the game view shows each place with its drawing and what is wrong with it |

A file with `"side": 1` is a place of a side-view game: [side-view maps](side-view-maps.md). One with `over`, or with
`"flat": 1`, lies over a [picture that is there already](#places-that-are-painted-already).

The agent's guide is [isometric-map.md](../skills/game-art-set/references/isometric-map.md).

## What is checked

A **problem** fails the command: something cannot be reached from the start, a door, exit or spawn point is
blocked, two solid things stand in each other, three or more cells of open ground are closed off, an exit or a
person is hidden or outside of what the `camera` shows, the hero is put where a body has no room, a piece of a
wild area is open where it has no exit, the floor of a room ends in nothing, a thing that belongs to a wall has
none behind it, a trip stops before its end, an area makes fewer trips than it asks for.
A **note** does not: ground hidden behind a house, a way narrower than a cell, a small closed corner, a wall that
turns at every step, one that stops without an end piece, a view that is mostly empty, a room that falls short of
the one it is `like`, a field that nothing reads and that looks like one that is read. Other fields belong to the
game, and the report only lists them.

What is marked as a `door` counts as open, because the game opens it. Reaching something is judged with the
body that walks there (`body`, 0.28 cells otherwise), on a grid of four steps a cell. Hiding is judged by a depth picture of the things' `parts`, at the height of a head and a chest.

## The modules

All in `apps/daemon/src/game/map/`. Each knows only the ones before it.

- `walk`: what is solid and how far one gets. `view`: what the camera sees of the things.
- `rooms`: where a floor ends in nothing, and how a room differs from the one in the picture. The walls themselves
  come from `gameMapThings` in the contracts, so whoever asks for the things of a map gets them.
- `check` holds a map against both. `draw` makes the picture. `trips` joins the pieces of a wild area.
- `ground`: guides for the image model, and the finished ground from what it painted.
- `files` finds, reads and writes map files. `reader` installs the game's reader. `map-cli` is the command.

- `over/`: places laid over a painting. `used` finds maps no code loads, `walked` holds a walk against a map (both below).

The command runs in the caller's own process, like `pixo game picture`, so its writes stay in the agent's
sandbox. It takes the project and its engine from `GET /api/projects/:id/game/verify/context` and the reader
from `GET /api/projects/:id/game/maps/reader`. The app reads `GET /api/projects/:id/game/maps` and
`…/maps/:map/drawing`, which change nothing. The command without a name prints the first of these. The app has no
button for laying out or painting, because both are the agent's reading of a picture.

## Places that are painted already

`pixo game map <name> --over <picture>` goes the other way round: the painting is there, and the file is measured from
it. In the first test round (2026-12-30) an agent worked out the grid of a painted bridge by hand and was up to 0.7
cells off, with a pillar, a wall and water as floor. Another one laid its shop out with this command, never loaded the
file and typed boxes that stood a quarter turn beside the painted tables. The orcs of a third walked down the front of
a painted bridge.

| File | Holds |
| --- | --- |
| `"map": 1` with `over` | an isometric floor: `over.points` say where some corners of cells are, the command writes `over.nodes`, the corner of every cell in pixels of the painting |
| `"flat": 1` | anything else, all in pixels of the painting: `grids` for boards and fields, `ways` for roads with a width |

An isometric file stays a `GameMap`, so the reader, the checks of what is solid and the 场景 row work as before. Such a
place has no guide and no `--ground`. What a painted room lacks in walls and what lies in the dark is not judged,
because the painting shows it.

How the tiles are found, all in `apps/daemon/src/game/map/over/`:

- `start`: the first file from four corners. A floor that stands on a corner is isometric, any other one a board.
- `grid`: the painting is straightened on the grid of the named points, in the logarithm of its brightness so that a
  shadow is only a step. Joints are thin or broad, dark or light. The four are tried, and for both directions the comb of lines that meets most of them is
  sought: shift, size and how the cells grow. Then each corner moves to its own joint, held by its neighbours. Only
  cells whose joints were found hold the others, so what stands on the floor does not pull the lines along.
- `tiles`: colour, joints and upright lines of each cell, and which of them look like floor. `way`: the same along a road.
- `lay` puts it together and says what does not fit. `draw` makes the drawing and enlarges small tiles.
- `placed` finds a painting in a picture of the running game.

**How sure it is** comes from the share of edges between cells where a painted line lies, less what a grid of the same
size finds by chance half a cell beside it. From 30 percent on it is `painted`, from 15 `weak`, and below that the
file keeps to its points and says so.

| Painting | By hand | Laid by the command |
| --- | --- | --- |
| Bridge, 28 crossings marked by eye | 0.26 cells off, 0.73 at the worst | 0.03 and 0.07 |
| Shop, 19 by 19 tiles | 0.4 of its cells short at the near corner | on the joints, looked at |
| Fields of 6 by 2 tiles | on them | within a pixel |

Corners up to 0.4 tiles beside the painted ones still end on the right tiles. On a board of two rows one in ten did not.

- **The painting is never bent.** Straightening the bridge to true isometric tiles would have tilted its walls. So where a
  painting keeps to the camera of the reader (0.2 cells, 0.6 percent of the picture's width), the command writes `tile`
  and `pictures` and the reader needs nothing else. Otherwise it says that things are placed with `over.nodes`.
- **What is measured again** hangs on a hash of the painting, the points and the count of cells. Rows, things and fields of
  the game's own never cause it, and the drawing never moves without a reason.
- **`pixo look` is not called by the command.** It costs credits of the user's plan, and an agent that sees pictures needs
  none. The guide names it for those that do not.
- **Weak spots**: figures and marks on a picture hide joints, so the first guess of the floor is poor there and the
  picture without them is better. A wall whose top is painted like the floor counts as floor until somebody says `up`.
  A road is followed only by its colour, so a bridge is named whether or not the way crosses it well.

## Does the game use its map

A map without a mistake says nothing about a game that counts something else.

- **No code names it.** `pixo game map <name>` and the check step of `pixo game verify` say so, and fail nothing. Any name that
  the game puts together while it runs counts as used, and so do pieces of a wild area and what a room is `like`.
- **The hero goes elsewhere.** `mapWalkLines` in `walked.ts` takes the trace of `pixo game playtest --walk`, finds the
  map's painting in the picture of the walk, whatever its size, and compares: feet inside of what the map calls solid,
  and stops where it is open. With the boxes of the shop above it named all four tables. It says nothing when the
  painting is not found, when the hero was never on the map, or about a brush along an edge.
- **The others go elsewhere.** The walk also notes the ways of guests, enemies and followers, and the same comparison
  names who went through something solid and for what part of their way, except near an exit, where they come in through
  the wall. Along a road (`ways`) it names who follows the road and leaves it by more than its edge. Somebody who only
  crosses it has not left it. This needs no hero, so it also works for a tower defence.

## Decisions

- **Rules for walking exist twice**, in `walk.ts` and in the reader. Code that ends up in games is Apache-2.0 and
  the app is not, so neither can import the other. `tests/game/map/reader.test.ts` holds them together. With
  `PIXO_TEST_GODOT` set to a Godot 4 executable it also compares the Godot reader with the web one.
- **Walls are built from the floor, never written into the file.** The rooms of 堕天 (2026-12-29) were strips of floor
  with boxes beside them, floating in the dark, and the command passed all 21, because everything could be reached.
  Its picture showed a crypt between tall walls. Now the ground behind a floor names the pieces of its `wall`. The
  command and both readers build the same walls from it, so a changed floor never leaves an old wall behind. The rule
  exists in the contracts and in each reader, and `reader.test.ts` compares them piece by piece.
- **Every wall that stops has an end.** In the first painted rooms the low walls ended in a slice at each doorway
  (2026-12-29). As grey boxes that looked fine. So `nearCorner` stands wherever a low wall turns or stops, like
  `corner` for the tall one. An end keeps within its own wall and leaves the doorway as wide as it is. A map that names
  no end piece gets a note, not a problem, because trees and rocks need none.
- **Pieces of a wall lie on each other in a fixed order** where they stand on the same bit of floor: low wall, its end,
  tall wall, post. With a cell of rock between two rooms, the low wall of the one behind and the tall wall of the one
  in front share that cell, and by their boxes alone the low one could be drawn across the tall one.
  `reader.test.ts` lays every piece on the others in the reader's order and compares that with the depth picture.
- **Feet and blows are two questions.** 堕天 asked one for both (2026-12-29), so candle stands, coffins and plinths took
  the swings meant for the enemy behind them, about one in ten on two trips. `reaches` in the readers answers the second:
  only what stands two cells high is in the way. In that game's rooms candle stands are 1.7 high and pillars 2.4 or more.
  Height alone still lost swings at the corners of pillars, so it is enough to reach the side of a body. The low wall
  towards the player stands for a tall one, drawn low so that one sees into the room. So a blow gets over a corner of
  it, and nothing gets through a cell of rock, or the enemies next door would see the hero. The command does not need
  this rule, so it exists in the two readers only.
- **A floor that ends in nothing is a problem also when the file never says that it is a room.** Nothing is ground
  without a colour, or as good as black. Outdoors such ground may lie behind the houses, so a place that says nothing
  about walls and is closed for the most part only gets a note. `"open": true` is for an abyss.
- **A colour does not close a room.** The first rooms built with this command (堕天, 2026-12-29) gave the rock around
  their floor a tint and a `wallHeight` the tool does not know, and passed. So flat ground around a floor counts as
  nothing until something stands on it along half of the far edge or more. It is the same outdoors, where the player
  would stop at grass for no reason. Two things are read from a ground's name, because nothing else in the file tells
  them: water needs no reason, and a piece of a wild area may have bare woods as its margin, but not a bare "wall".
- **A field that nothing reads is named.** Games add fields of their own, so an unknown one is no mistake. One that
  looks like a slip, or like a wish for walls, gets a note with the field that is read.
- **Trips are laid when the map is made, not while the game runs.** Every trip a player can get was checked, and
  the game only picks a file. The price is a limited number, twelve unless the area says otherwise.
- **The ground is one painting**, cut into parts of 2048 pixels for phones. Loose tiles show their repeat. Each
  section's guide holds the edge of its painted neighbours, the seam runs where two paintings differ least, and a
  section that came back lighter is brought to its neighbour's colour. Its file name carries a hash of its guide,
  so a change inside the place asks only for the sections it touches. A new outline can move them all. Keeping the
  old sections in place was tried on 圣辉城 and saved no painting. Ground is paid for, so it waits until no problem
  is left, and only `pictures` is written into the map, which somebody may be editing meanwhile.
- **Only what the camera shows is painted.** Without `camera` in the map, 圣辉城 asked for ten paintings. The camera
  sees two of them. An agent cannot tell this from the file, so `--ground` says it (`hint`).
- **A map file is an agent's text**, and the app checks it unasked. Sizes and counts are limited in
  `gameMapFaults`, the search for trips in `trips`, and a file that breaks the check is a fault of that file alone.
  `MapWatch` checks only what changed, one look at a time for all who ask.
- **A tree is drawn with its `parts`.** Without them it is a box over its foot, which hides more than a tree does.

Not covered: slopes, stairs and more than one floor in a place, a map over a painting that scrolls in layers, and an
editor for people.
