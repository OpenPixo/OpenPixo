---
en_name: Isometric places in map files
zh_name: 等角场景：一处地方一个地图文件
---

# Isometric places in map files

**Does a picture already show the place, and will the game show that picture?** Then don't measure tiles by eye and don't paint the place anew. `pixo game map <name> --over <picture>` lays a grid, a board or a road over it, shows you where it lies and writes the file: [Painted already](#painted-already). This goes for boards, fields and roads of any game, not only isometric ones.

Part of the game-art-set skill. This file lays out the places of an isometric (2:1) game: towns, houses, dungeons, the wild between them. [isometric-kit.md](isometric-kit.md) paints their pieces, and [isometric-world.md](isometric-world.md) says how pieces are lit and how characters move.

A place should feel built by somebody who lives there. The smithy has a yard, the road leads to a gate, a lamp stands where people walk at night. The hero goes around things and never through them, disappears behind a tall house and comes out on the other side, and finds the way back on the small map. Things placed at random, or in rows, never feel like that.

So each place is **one file**, laid out by hand from its picture. The drawing, the walls nobody walks through, the ways, the small map and where enemies appear all come from it.

## Painted already

What the player sees and what the game counts are the same thing: a figure stands in the middle of its painted tile, water and pillars stop it, and whoever follows a road keeps to the painted one. So the tiles are measured in the painting.

```sh
pixo game map bridge --over art/bridge.png --corners "840,82 1348,399 688,763 180,446" --cells 8x10
```

1. **Name the four corners of the floor** in pixels of the file itself, not of a smaller view of it, and count the tiles: from the far corner down to the right, then down to the left. On a board it is across and down. Take the picture the game shows, without figures and signs on it. A third of a tile beside the corner is near enough, because the painted joints say the rest.
2. **Open the drawings it names.** The grid lies on the painting with its numbers at two edges, red is closed, and small tiles come enlarged. Every line has to lie on a painted joint, at all four sides and in the middle. If you cannot see pictures, ask `pixo look <drawing> --question "Do the drawn lines lie on the painted joints? Where not?"` (text-only runs on OpenPixo credits only).
3. **Believe what it says about itself.** *Lies on the painted tiles*: the grid is measured. *Fits some painted lines* or *only as its points say*: the painting did not decide it, and your eyes do. `Count the tiles again` means what it says.
4. **Correct the file and run `pixo game map bridge`** until the drawing is right. In `over.points` any corner of a cell can be named, so add one where the grid is off. `"exact": true` beside them switches the measuring off. `ground.rows` begins as a guess from the colours, so go through it tile by tile: give water, walls and raised stone their own kinds. A kind that is painted higher than the floor says how much, in cells: `"up": 1`. Cells that look unlike the rest of their kind are listed. Then add what stands there as `objects`, with the numbers of the drawing as `covers` and `at`.
5. **Put the painting into the game.** Everything else on this page works as for any map, and there is no ground to paint. With `pictures` in the file, the painting keeps to the reader's own tiles: show it at `left`, `top`, `width` and `height`. When the command says that its tiles are not even diamonds, show it at 0,0 in its own size and place things with `over.nodes`, the corners `nodes[z][x]` in its pixels, instead of `to_screen`. Walking, ways and drawing order stay in cells.

```gdscript
func on_painting(cell: Vector2, up := 0.0) -> Vector2:
	var nodes: Array = map.data.over.nodes
	var x := clampi(floori(cell.x), 0, nodes[0].size() - 2)
	var z := clampi(floori(cell.y), 0, nodes.size() - 2)
	var at := func(i: int, j: int) -> Vector2: return Vector2(nodes[j][i][0], nodes[j][i][1])
	var far: Vector2 = at.call(x, z).lerp(at.call(x + 1, z), cell.x - x)
	var near: Vector2 = at.call(x, z + 1).lerp(at.call(x + 1, z + 1), cell.x - x)
	return far.lerp(near, cell.y - z) - Vector2(0, up * map.data.over.up)
```

A click belongs to the tile whose four corners are around it.

**A board, a field, a road, a race track** seen from the front or from above makes a flat file, all of it in pixels of the painting. Corners that form a board start one, and `--over` without corners starts one for roads only.

```json
{
  "flat": 1, "name": "Mill road", "over": { "file": "public/assets/field.png" },
  "grids": [{ "id": "field", "cells": [6, 2], "points": [{ "cell": [0, 0], "at": [109, 309] }, { "cell": [6, 2], "at": [633, 447] }], "rows": ["......", "...x.."] }],
  "ways": [{ "id": "orcs", "width": 56, "points": [[474, 172], [410, 248], [92, 260], [28, 375], [74, 496], [560, 515]] }]
}
```

The command adds `nodes` to each grid, as above. For a way it draws the band with its numbered points and says where something else is painted under it, such as the side of a bridge or water, and where it leaves the middle of the road. A bridge is another colour than the road, so it is named as well: look whether the way runs along it from end to end. There is no reader for flat files. Load the JSON and take tiles, clicks and the way from it, scaled like the painting.

Whatever you correct, correct it in the file, and let the game read it from there. Numbers typed into the code a second time drift apart from what is painted. `pixo game verify` tells when no code loads a map.

## Order of work

1. **List what the picture shows**: ground, roads and squares, every building and prop, what lies in front, who is there, where one can leave. Add what play needs and the picture leaves out: ways around things, room to fight, something to find. An area of several places starts with the one in its picture.
2. **Write `maps/<name>.json`**, in the folder the engine loads from (`res://maps` in Godot, `public/maps` in a web game with a build step). Indoors, start with what the walls are: one `"wall"` in the ground behind the floor builds all of them ([Rooms](#rooms)).
3. **Run `pixo game map <name>`.** It checks the file and draws the place in grey and flat colours, before any art is paid for. Open the drawing beside the picture and move things until both show the same place. Exit code 1 means a problem is left: something cannot be reached, a door or exit is blocked, two things stand in each other, an exit is hidden behind a roof. Each is named with its cell and numbered in the drawing.
4. **Paint the pieces** with the kit, one for each kind in the file (below).
5. **Paint the ground** with `pixo game map <name> --ground` (below).
6. **Read the file in the game** with the reader the command has put there (below), then walk through it.

Run the command again after every change of a map. `pixo game map` alone checks them all. The user sees the drawings in the app too.

## The file

Everything is measured in floor cells: `x` runs down-right on screen, `z` down-left, heights go up. A cell can hold fractions, and `[4.5, 7.5]` is the middle of a tile. Row `z` of `ground.rows` holds one character for each `x`.

```json
{
  "map": 1,
  "name": "旧磨坊",
  "tile": 160,
  "ground": {
    "kinds": {
      ".": { "name": "dirt road", "walk": true, "color": "#6b5a43" },
      "s": { "name": "paved yard", "walk": true, "color": "#6b6f78", "straight": true },
      "g": { "name": "deep grass", "walk": false, "color": "#33433a" }
    },
    "rows": ["gggggggggg", "gsssssgggg", "gsssssgggg", "gsssssgggg", "gsssssgggg", "g.........", "g.........", "g.........", "gggggggggg"]
  },
  "kinds": {
    "mill": { "covers": [[-1.5, -1, 1.5, 1]], "height": 3.4, "use": [0.6, 1.5],
      "parts": [{ "box": [-1.5, 1.5, 0, 1.8, -1, 1] }, { "roof": { "x": [-1.7, 1.7], "z": [-1.2, 1.2], "y": [1.7, 3.4], "ridge": "x" } }] },
    "pine": { "covers": [[-0.3, -0.3, 0.3, 0.3]], "height": 3,
      "parts": [{ "cylinder": { "at": [0, 0], "r": 0.15, "y": [0, 0.8] } }, { "cylinder": { "at": [0, 0], "r": 0.8, "y": [0.6, 3], "top": 0 } }] }
  },
  "objects": [
    { "id": "mill", "kind": "mill", "at": [3, 2.1], "opens": "mill_inside" },
    { "id": "pine_1", "kind": "pine", "at": [7.6, 3.2] },
    { "id": "pine_2", "kind": "pine", "at": [1.6, 0.4] },
    { "id": "pine_3", "kind": "pine", "at": [5.3, 0.5] },
    { "id": "pine_4", "kind": "pine", "at": [0.4, 3.3] },
    { "id": "pine_5", "kind": "pine", "at": [0.5, 6.2] }
  ],
  "people": [{ "id": "miller", "walk": [[2, 4.5], [5, 6.5]] }],
  "camera": { "at": [5, 4.5], "size": [1920, 1080] },
  "start": [2.5, 6.5],
  "spawns": [{ "id": "wolves", "at": [7.5, 6.5], "enemy": "wolf", "count": 3 }],
  "exits": [{ "id": "road", "at": [9.5, 6.5], "to": "old_road", "arrive": [8, 6.5] }]
}
```

- **`kinds`** describe a thing once, measured from its foot `[0, 0]`. An object only says which kind, where its foot stands, and `"flip": true` for the mirrored one. Whatever an object says itself goes before its kind.
- **`covers`** is the floor the thing stands on, and nobody walks there. Give what touches the ground, not the roof or the leaves. A round or bent thing takes several boxes. `"solid": false` is for what a body walks through, such as grass or a banner overhead, and `"flat": true` for what lies on the ground.
- **`"door": true`** marks what is solid until the game opens it: a gate, a barrel to break. The check goes through it, so what lies behind is no problem, and in the game it stays shut until `set_solid(id, false)`.
- **`use`** is where the player stands to enter, open, buy or talk. It has to be reachable. The hero is put on `start` and on the `arrive` of an exit, so these spots need room for a body.
- **`parts`** give the shape in the drawing, in the same parts as the kit's scene. Without them it is a box. A tree is a trunk and a cone: as a box it seems to hide far more than it does. The reader takes from them how far a picture reaches past its foot: without them, somebody under a wide crown or a long lamp arm can be drawn over it.
- **`group`**: things built into each other, such as pieces of one wall, share a group name.
- **`walk: false`** ground is what the player sees and never enters: a hillside, water, the strip under the city wall. The player should see why they cannot go on, so something stands on it at the edge: trees, rocks, a fence, houses. Water needs nothing, a view over a plain or an abyss gets `"open": true`, and rock around a room gets its `"wall"`. Give a `color` to all ground the camera ever shows.
- **`camera`** is what the camera ever shows: the cell in its middle, and its size in pixels, at least one screen of the game. The drawing has a dashed frame around it. Exits and people have to lie inside, and only this much ground is painted and paid for. The town 圣辉城 is 1.6 screens each way and took two paintings with it, ten without. Past the last cell the ground goes on as it is there. Pieces of a wild area have none.
- **`color`** on a kind tints it in the drawing: a red banner is found faster beside the picture when it is red here too.
- `tile` is the `W` of the style sheet. Keys of your own (`opens`, `enemy`, `count`) are kept and handed to the game. The report lists them, so a slip of the pen shows.

Notes in the report are worth a look and may stay. A house that hides a few cells is what makes a place feel deep. A road that is hidden for long, or an enemy the player cannot see, is not.

## Rooms

Inside, the player should feel enclosed. Tall walls stand all along the far sides, with something on them to look at. Towards the player the floor ends in the top of a low wall, in rock or in water. Nowhere does it end in the dark, like a platform that floats.

You draw the floor and say what its walls are built from. The walls follow the shape of the floor by themselves, in the drawing, in what is solid and in the game. The smallest room needs two entries, and one number is the height of its walls:

```text
"ground": { "kinds": { "#": { "name": "rock", "walk": false, "color": "#2b3038", "wall": { "far": "plain" } }, … } }
"kinds": { "plain": { "covers": [[0, -0.5, 1, 0]], "height": 4.6 }, … }
```

Say it here also when the game paints its walls in its own way, with a shader or as one long picture. Walls that exist only in the game's code are missing from the drawing, nobody can hold the room beside its picture, and neither the check nor the reader knows them.

A whole room, with niches, a gate and candles:

```json
{
  "map": 1,
  "name": "酒窖",
  "tile": 160,
  "ground": {
    "kinds": {
      ".": { "name": "worn flagstones", "walk": true, "color": "#565c66", "straight": true },
      "~": { "name": "black water", "walk": false, "color": "#24405a", "straight": true },
      "#": { "name": "masonry", "walk": false, "color": "#2b3038", "wall": { "far": ["plain", "plain", "niche"], "near": "ledge", "corner": "pier", "nearCorner": "ledge_end" } }
    },
    "rows": ["#############", "#############", "######.....##", "######.....##", "##.........##", "##.........##", "##~~~..~~~~##", "##.........##", "##.........##", "#############", "#############"]
  },
  "kinds": {
    "plain": { "covers": [[0, -0.5, 1, 0]], "height": 3.5 },
    "niche": { "covers": [[0, -0.5, 1, 0]], "height": 3.5,
      "parts": [{ "box": [0, 1, 0, 3.5, -0.5, -0.3] }, { "box": [0, 0.2, 0, 3.5, -0.5, 0] }, { "box": [0.8, 1, 0, 3.5, -0.5, 0] }, { "box": [0, 1, 0, 0.8, -0.5, 0] }, { "box": [0, 1, 2.4, 3.5, -0.5, 0] }] },
    "pier": { "covers": [[-0.6, -0.6, 0, 0]], "height": 3.8 },
    "ledge": { "covers": [[0, 0, 1, 0.5]], "height": 0.4 },
    "ledge_end": { "covers": [[0, 0, 0.5, 0.5]], "height": 0.6 },
    "gate": { "covers": [[-1.5, -0.5, -1, 0], [1, -0.5, 1.5, 0]], "height": 3.5, "wall": "in",
      "parts": [{ "box": [-1.5, -1, 0, 2.6, -0.5, 0] }, { "box": [1, 1.5, 0, 2.6, -0.5, 0] }, { "box": [-1.5, 1.5, 2.6, 3.5, -0.5, 0] }] },
    "candle": { "covers": [[-0.2, 0, 0.2, 0.25]], "height": 1.9, "wall": "on", "color": "#f0a848", "parts": [{ "box": [-0.2, 0.2, 1.3, 1.9, 0, 0.25] }] },
    "cask": { "covers": [[-0.8, -0.5, 0.8, 0.5]], "height": 1.2 }
  },
  "objects": [
    { "id": "gate", "kind": "gate", "at": [8.5, 2] },
    { "id": "candle_1", "kind": "candle", "at": [3.5, 4] },
    { "id": "candle_2", "kind": "candle", "at": [2, 7.5], "flip": true },
    { "id": "cask_1", "kind": "cask", "at": [4.9, 4.6] },
    { "id": "cask_2", "kind": "cask", "at": [3.2, 8.2] }
  ],
  "camera": { "at": [6, 5], "size": [1920, 1080] },
  "start": [7.5, 5.2],
  "exits": [{ "id": "stairs", "at": [8.5, 2.5], "to": "tavern", "width": 2, "arrive": [8.5, 3.5] }]
}
```

- **`wall`** belongs to the ground behind the floor. `far` is one cell of the tall wall, or several kinds that take turns. `near` is one cell of what ends the floor towards the player. Every wall that turns or stops shows why: a post, a wall head, a door frame. Without one, a painted wall looks sliced off. `corner` closes the tall wall there, `nearCorner` the low one, and both stand by themselves. Give them for the side that runs along x, with the foot on the line where wall and floor meet. The other side is the mirrored piece.
- **Draw rooms, not blobs.** A floor whose edge steps in at every cell gets a wall that folds like a paper screen. Straight stretches with a few deep corners read as masonry.
- **Doorways.** The wall opens where an exit lies within a cell of it, `width` cells wide (3 without it).
- **`"wall": "in"`** stands in place of the wall: a gate, a window, an altar niche two cells wide. **`"wall": "on"`** hangs on it: a candle, a banner, a shield. Their foot lies on the same line, and `"flip": true` puts them on the wall that runs along z.
- **The report says how much of the far side has no wall, and where,** and the drawing shows it in red. Another colour for the rock does not close a room. Where a floor is meant to end in nothing, over an abyss or under the stars, its ground gets `"open": true`.

In the game the pieces are in `things` like everything else, with `wall` (`far`, `near`, `corner`, `in`, `on`) and `flip` beside their kind. Paint a stretch that turns a corner as one run and cut it by cell ([isometric-kit.md](isometric-kit.md#walls-and-edges)): the light on the two sides differs, so the mirrored side takes its own cuts. A far wall with floor behind it, between two rooms, fades while somebody stands there.

**Several rooms, one picture.** Lay out the room in the picture first, as one of them, and stay with it until somebody who sees the drawing beside the picture says "yes, that room". Then lay out the others, and give each `"like": "<name of the first>"`. The command then says where a room falls short of it: walls too low, floor too empty, nothing on the walls. Another shape and other things are welcome, a poorer place is not.

## Pieces for the kinds

Paint each kind once, with `pixo asset iso layout` and `cut` as the kit describes. Copy its `parts` into the scene and give the piece `"anchor": [0, 0, 0]`: the foot in `sprites.json` is then the thing's `at`, and nothing has to be moved by hand. Use `"guide": "exact"` for walls and buildings, `"axis"` for trees and statues. A mirrored thing gets its own painting only where the light on it would look wrong.

Paint pieces in calm, even light. The game's lamps and the time of day come on top.

## Ground

One painted ground looks like a place. Loose tiles show their repeat. `pixo game map <name> --ground --json` writes a flat guide in the game's camera (`ground.guide`) and says where the painting goes (`ground.painting`) and what each colour stands for (`ground.colors`). A large place is painted in sections, one after the other, because each guide already holds the edge of the paintings beside it. `ground.sections.total` says how many images the art list needs.

```text
pixo media generate --surface image --model <image model> --image <guide> --image <style anchor> --size 1248x1248 --prompt-file - --output <painting>
```

"Image 1 is a flat colour plan of the ground of <place>, seen by a true isometric 2:1 game camera. Paint the ground in place, keeping the exact canvas and the outline of every colour. <colour> is <what it is, its real colour, how many stones or tufts lie across one plan square, how strong its joints are>, … The faint lines show scale and camera only. Even, neutral daylight, the same everywhere. Where image 1 is painted already, keep it as it is and go on from it without a visible edge. Only ground: no buildings, trees, people or cast shadows, no grid lines, no text. Use image 2 only for rendering style and colours. <style line>"

The style anchor is a cut from the place's own picture that shows its ground. Compare the first painting with it at the size a player sees, before the next section: stones that are too large, too clean or outlined in black are what makes a painted town look drawn.

Paint and `color` are the ground by day, in its own greys and browns. Night belongs to the game: ground that is painted blue and then lit as night turns navy. In the game the dark cools the ground only where no lamp reaches it, so that lamplight stays warm. In Godot that is a small shader on the ground: `fragment()` multiplies by the night's colour, and `light()` divides by it again.

Then run the same command again, until it says `ready`. It joins the sections, writes `maps/<name>-ground-<n>.webp` and enters them in the map as `pictures`. A change inside the place asks only for the sections around it. A change of its outline can move all of them, and then every one is painted and paid for again, so settle how large the place is before the first painting.

## In the game

`pixo game map <name>` puts a reader into the game: `maps/pixo_map.gd` for Godot, `src/pixo-map.ts` (or `.js`) for Phaser, Three.js and plain web. Build on it instead of writing your own collision, line of attack, path finding or sorting. For another engine the file is plain JSON, and the reader shows how it is read. Names below are Godot's, and in TypeScript they are the same in camelCase.

| | |
| --- | --- |
| `PixoMap.new("res://maps/mill.json")`, `new PixoMap(json)` | Loads it. A place made at run time can be handed over as data of the same form. |
| `things`, `find_thing(id)`, `data` | Every thing with all its kind says and your own keys, such as `opens`. `covers` and `use` are cells of the map here. `data` is the whole file: people, spawns, exits, pictures. |
| `to_screen(cell, up)`, `to_cell(point)` | Between cells and pixels, a point being `Vector2` in Godot and `{ x, y }` in TypeScript. Sprites stand with their anchor on `to_screen(thing.at)`, ground pictures at their `left` and `top`. |
| `slide(cell, step, radius)` | Where a body gets to. It never enters anything solid, glides along walls, and lets out whoever a closing door caught. |
| `reaches(from, to, up, radius)` | Whether a blow, a shot or a look gets from one cell to another. A candle stand, a coffin or a low wall stops feet only. In the way is what stands at least `up` cells high, 2 if you leave it out: walls, pillars, closed doors, and of a statue with `parts` the figure, not the plinth. So give each kind its true `height`. Reaching somebody's side is enough (`radius`, 0.25). For an arrow in flight, ask from where it was shot, with a `radius` of 0. |
| `way(from, to, radius)` | The way around everything, as points to walk to in straight lines. When no way leads there it goes as near as it gets, so compare its last point with where you wanted to go. |
| `set_solid(id, false)` | A door opens, a barrel breaks. `true` closes it again, or shuts what stood open. |
| `order(bodies, view)` | Everything from far to near, with whoever moves in between. Call it every frame and set the depth from it. |
| `small_map(width, height)` | The small map as an image. |
| `camera` | What the camera ever shows, in pixels: a `Rect2`, in TypeScript `{ left, top, right, bottom }`. Stop the camera at this edge (`limit_left` and so on). |
| `exit_at(cell)` | The exit somebody stands on, or nothing. |

```gdscript
var map := PixoMap.new("res://maps/mill.json")
# every frame
hero.cell = map.slide(hero.cell, wanted * delta, 0.28)      # cells a second
hero.position = map.to_screen(hero.cell)
var row := map.order([{ "cell": hero.cell }], view)
for i in row.size():
	(sprites[row[i]] if row[i] is String else bodies[row[i]]).z_index = i
```

```ts
const map = new PixoMap(await (await fetch('maps/mill.json')).json());
hero.cell = map.slide(hero.cell, [vx * dt, vz * dt], 0.28);
const at = map.toScreen(hero.cell);
map.order([{ cell: hero.cell }], view).forEach((who, i) => (typeof who === 'number' ? bodies[who] : sprites[who]).setDepth(i));
```

- Keys and sticks point along the screen. Turn that direction into cells with `to_cell` before `slide`.
- `z_index` in Godot ends at 4096, and `view` keeps the row short.
- The player never loses the hero, and even a still frame shows that they are behind the house, not on its roof. How is up to you: the whole house fades while they are there, or it opens a window wide enough to show the foot of its wall and the street beside it. Through a window only as big as the hero, a dark street looks like more roof.
- Enemies walk with `way` and `slide` too, with a radius of their own size. Write that size into `body` when it is larger than 0.28, and the command checks that they fit through.
- In Godot one picture is lit by at most 15 lamps. Cut a ground with many into smaller regions.

## The wild

A town stays as it is. The road between two towns should be new on every trip and still look designed. Lay several pieces by hand, each a map file of its own with something to remember in it: a bend with a broken cart, a camp, a ford. Each piece opens at one or more edges, with road on the open cells:

```json
"exits": [{ "id": "west", "at": [0.5, 6.5], "side": "-x", "width": 3 }, { "id": "south", "at": [6.5, 12.5], "side": "+z", "width": 3 }]
```

For an exit that leads nowhere on this trip, an object with `"shuts": "south"` closes it: a fallen tree, a rock slide. Then name the pieces in a file for the area:

```json
{ "map": 1, "name": "旧路", "pieces": ["road_bend", "road_camp", "road_ford"], "start": "road_gate", "end": "road_graves", "length": [3, 5], "trips": 12 }
```

`pixo game map old_road` joins them where their exits meet, checks every trip and writes `maps/old_road/1.json` to `12.json`, each a map like any other. The game picks one for each trip. When the pieces make fewer different trips than `trips` asks for, that is a problem in the report, because the game would pick one that is not there. Each piece has to pass its own check first. The pieces share their kinds and their art, and each has its ground painted once. A piece that opens to two opposite sides and one that turns make far more different trips than two of the same sort.

## Before you call it done

Walk the hero through in a playtest: along each wall, behind and in front of every tall thing, through each door and exit, and click at a spot behind a house. Take a still while the hero is behind one: would somebody who has not seen the walk say they stand behind it, or on its roof? Then hold the running place beside its picture at the size the player sees. If it feels emptier than the picture, it is: put in what is missing.
