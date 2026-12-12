---
en_name: Isometric painted kit
zh_name: 等角手绘素材套件
---

# Isometric painted kit

Part of the game-art-set skill; read its SKILL.md first. The game's style reference, its style sheet and the confirmed plan decide the look. This file decides how the pieces of an isometric (2:1) world are drawn so they fit together when the engine overlays them: the camera, the scale, ground blocks, wall runs, props, characters and the checks. Placing, sorting and lighting them in the engine is [isometric-world.md](isometric-world.md).

An isometric world is flat painted sprites overlaid back to front. A piece drawn at a slightly different angle, scale or foot point shows at once as a seam, a floating prop or a character who changes size. Every rule below keeps the pieces in agreement.

## Decide first

Write these into `art/style-sheet.md` (View and Heights rows) before the first image, and never change them once art exists: a new camera or scale means redrawing everything.

| Question | Default |
| --- | --- |
| Camera | True isometric 2:1: 30° down, turned 45°, looking from the near corner. Every image of the game uses it. |
| World unit | One floor cell. Positions, heights and sizes are in cells. |
| Tile width `W` | The floor diamond's width in pixels on screen; it is `W/2` tall. 128 px suits a 1280 × 720 game; 160 px for a closer view. |
| Height on screen | One cell of height is `0.61 × W` pixels (128 px tiles: 78 px). |
| Ground | Full blocks: the top diamond plus the two near side faces, all with one footprint and one top height. |
| Edges | Walls only on the far edges of the floor, 1.8 cells high, 0.35 thick; near edges stay open and show the blocks' sides. |
| Heights | Player 1.0–1.1, a small monster 0.5, a crate 0.65–1.1, a pillar 1.7, a wall 1.8. |

You decide `W`, the heights of new pieces and how they are grouped into sheets. Ask first with `<question-form>` before changing the camera, `W` or the size of approved art.

## Camera words

An image model asked for "isometric" draws an illustrator's camera: perspective, receding ground, buildings turned to show a side. Put the projection in every prompt, after the subject:

```text
true isometric 2:1 projection like an isometric tile engine: camera 30 degrees down and turned 45 degrees, floor diamonds twice as wide as tall, vertical edges vertical, parallel edges, no perspective, no vanishing point; light from the top left
```

Keep the light direction the same in every image. A mirrored piece has its light flipped, so paint both wall directions instead of mirroring one; mirroring is fine for characters and small round props.

Words set the look, not the angles. In a real run every prompt carried these words and the model still drew a floor block at 1.64:1 (edges sloping 0.61 instead of 0.50) and bookcases turned about 12° off the grid with an end facing the camera head-on; in the game everything looked skewed. The same model painting over a blockout kept every edge on it. So every box-shaped piece is painted over a blockout.

## Paint over a grey blockout

Required for every piece of the world: floor blocks, walls, posts, doors, furniture, crates, buildings, and round or curved props too (barrels, chests with arched lids, pots, lamps, pillars). Characters use their own sheets; only flat things lying on the floor (a book, a rug) may skip it. The style key image sets the look; its geometry may be off, so never copy angles from it. `pixo asset iso blockout` draws the blockout and `pixo asset iso cut` cuts and measures the painting; use them rather than scripts of your own.

1. **Write the scene** as `art/blockout/<name>.json`: the blockout scale `B` and one entry per piece, its parts in cells (`x`, `z` on the floor, `y` up), and which face is its front (the open side of a bookcase, the door side of a cabinet, the lock side of a chest):

   ```json
   { "B": 300, "pieces": [
     { "name": "chest", "front": "+z: lock side",
       "parts": [ { "box": [0, 1, 0, 0.45, 0, 0.6] }, { "arch": { "x": [0, 1], "at": [0.3, 0.45], "r": 0.3 } } ] },
     { "name": "barrel", "parts": [ { "cylinder": { "at": [0, 0], "r": 0.32, "y": [0, 0.75] } } ] },
     { "name": "wall_0", "run": "back", "parts": [ { "box": [0, 1, 0, 1.8, 0, 0.35] } ] },
     { "name": "wall_1", "run": "back", "parts": [ { "box": [1, 2, 0, 1.8, 0, 0.35] } ] }
   ] }
   ```

   A `box` is `[x0, x1, y0, y1, z0, z1]`; a `cylinder` stands upright at `at: [x, z]`; an `arch` is a solid half cylinder lying flat side down along `x` (`at: [z, y]`) or `z` (`at: [x, y]`), such as a chest lid; an `archway` is an upright ring of stones open underneath, `{ "z": [z0, z1], "at": [x, y], "r": 0.55, "inner": 0.25 }` for an opening facing ±z (`x` and `at: [z, y]` for ±x), standing on two boxes for the sides of a doorway, a forge or a mine entrance. A `roof` is a gable roof (`{ "x": [x0, x1], "z": [z0, z1], "y": [eave, ridge], "ridge": "x" }`). A cylinder lies down with `"axis": "x"` or `"z"` (its length as `x` or `z`, `at` the other two coordinates: wheels, logs, pipes) and tapers with `top`, the radius at its far end (`0` makes a cone: a tower roof, a crystal spire). Parts may cut into each other (a door slab set into a round tower, a chimney through a roof): the nearest surface shows at every pixel. Pieces that stand joined in the game (a wall run, a floor area) share a `run` name and are drawn joined; every other piece is laid out by itself with 40 px around it. `anchor: [x, y, z]` moves the point the sprite is placed by, which is the centre of the piece's base by default.
   **Block out the inside too.** Every line the finished piece will show goes into the scene as its own thin box: a bookcase's side posts, top, plinth, back panel and each shelf board; a cabinet's doors and drawer fronts; a chest's lid split and iron bands; steps; a door frame. List order does not matter: the tool always draws a nearer part over a farther one. With a plain box the model matched the outline exactly and painted the inside from a flatter angle: a bookcase's boards and book rows ran at 0.33–0.40 instead of 0.5, so it looked skewed although its outline was right. With the boards in the blockout, the painted boards sat on them and every line inside measured 0.49.
   **How strictly it guides.** `"guide"` on a piece (or on the scene, for every piece) sets how much the model is held to: `exact` (the default) draws every part; `box` draws one grey box, the bounds of its parts; `axis` draws no volume at all, only the footprint as a tile grid and a yellow vertical axis from its centre to its top, one tick per cell. Keep `exact` for whatever must line up or match a kit (blocks, walls, furniture, doors; a `run` is always exact) and for a design whose details are decided (the number of columns, storey heights). Use `box` for a building that only has to stand on its tiles at a set size while the model chooses its details, and `axis` for trees, plants, props, statues and round or tall things; levels can be mixed in one scene. A wide building with long walls needs at least `box`: guided by an axis alone, 4 of 6 such buildings came out turned toward the camera (eaves at 0.40–0.43 although the base fit) or shrunk to 0.65 of their space, while the same buildings on a box or an exact blockout kept their edges at 0.45–0.53. In testing, seven Chinese buildings guided by footprint and axis alone were all isometric and on their spots at 0.94–1.20 of their space, with one box each at 1.03–1.26 (eaves hang past the box); with no guide at all, a gate and a wall came out head-on and sizes ran to 1.8 times.
2. **One blockout scale for the whole game.** `B`, the blockout's tile width in pixels, is chosen once (for example 300) and written into `art/style-sheet.md`; every scene of every batch uses it. Every painted piece then shares one pixels-per-cell scale, and the engine scales all of them by the same factor `W / B`. A batch drawn at another `B` comes out at another size in the game.
3. **Draw it** with `pixo asset iso blockout art/blockout/<name>.json --out art/blockout --json`. It writes `<name>-blockout.png` (grey boxes on `#212e3b`, lit from the top left: the image to paint over), `<name>-id.png` (each piece in its own flat colour) and `<name>-blockout.json` (each piece's ID, rectangle and anchor, and every visible face). Round shapes come out as rings of narrow faces, so a cylinder's top is an ellipse twice as wide as tall. The command refuses a scene that leaves the 1536 × 1024 canvas or puts separate pieces too close. It never overwrites a file: save a changed scene under a new name (`<name>-v2.json`).
4. **Paint it** in one image at the blockout's size (no `--sheet`, no `--size` smaller than the blockout), `<name>-blockout.png` as image 1 and the style anchor as image 2: "Image 1 is a grey blockout in a true isometric 2:1 game camera. PAINT EACH GREY SHAPE IN PLACE, keeping the exact canvas, position, size, silhouette and every edge angle: 1) <piece, which face is its front, features> 2) … Use Image 2 only for rendering style, lighting and colours. Keep the flat background colour #212e3b, nothing around the objects, no text. <style line>". For `box` pieces say instead "Each grey box only marks the space one <thing> fills: build it inside that box, standing on the same ground spot and filling it closely"; for `axis` pieces "Each diamond grid marks one <thing>'s floor footprint (one square is one tile) and the yellow vertical axis rising from its centre marks its height (one tick per tile): build it standing exactly on its footprint, as tall as its axis, its walls parallel to the grid lines. The guide lines are only guides: do not paint them." For a later batch, add one or two approved painted pieces as extra images ("match the painting of image 3"), so the new pieces match the old ones.
5. **Cut it** with `pixo asset iso cut <painted.png> --blockout art/blockout/<name>-blockout.json --json`. Never crop by rectangles. Into `derived/iso-cut/<painted>/` it writes one PNG per piece, `sprites.json` (each sprite's `w`, `h`, foot `anchor` and `B`, for the engine) and `overlay.png` (every visible blockout edge, inner ones included, in green over the painting). A piece keeps the painted pixels within 16 px of its blockout shape that connect to it (models paint a little past the edges; stray paint elsewhere is dropped). The pieces of a run share every painted pixel by nearest piece, each reaching 2 px into its neighbours, so the modules join with no seam.
6. **Check the report and the overlay.** Per piece the JSON gives `iou` (how far its painting overlaps its blockout shape), `coverage`, the `outline` slopes and, per face, the slopes of the straight lines inside it (`medianSlope`, and `onGrid`: how much of their length runs at 0.5), plus `issues` in plain sentences. Blocks and furniture keep an `iou` of 0.85–0.95; below 0.8 the piece drifted, so remake it rather than crop it to fit. In a run, `coverage` is at least 0.99. Inside every box side face the slanted lines' median is 0.5; marker shapes, round shapes and top faces (often grass or cobbles) are reported but not judged. A flagged face is a reason to look at the overlay: diagonal braces or rough rock that are meant to run another way also trip it. An outline check alone passed a bookcase whose inside was skewed: its outline measured 0.5 while only 17–29 % of the lines on its open face did. Look at `overlay.png` too: every painted edge sits on a green line, and each piece's front faces the way the notes say. Every piece also gets `grid`: the median slope of its long edges along `x` and `z` (eaves, floor bands, wall and platform edges). A building the model turned toward the camera or drew flatter keeps a correct base and outline but its eaves run at 0.37–0.43; the report flags a median off 0.5 by more than 0.06 once there is enough edge to judge. Repaint it, with a stricter guide if it was `axis` or `box`. A `box` or `axis` piece is cut as its whole connected painting and judged instead by `sizeRatio` (0.7–1.3 of its space) and `base`, how far the painting's bottom centre sits from the space's; its sprite anchor moves with `base` (models tend to stand small props a little low), and a miss over `B/2` is reported. Its overlay shows the space's box.

## Ground blocks

- **Blocks, not textures.** Each walkable kind is a 1 × 1 block: a flat diamond top and the two near side faces below it, about 0.6 cells deep. The engine draws them far to near, so each block hides its neighbour's inner sides, and the floor's outer edges show solid sides. A seamless flat texture on a diamond reads as a printed map and was dropped in testing.
- **One footprint, one top height** for every walkable kind; variants differ only in what is painted on them (cracks, moss, cobbles). A liquid such as lava or water is a block whose top sits about 0.25 cells lower, with its animated surface as a separate overlay.
- **One blockout for the set**, so the light, detail and shape match: six identical block boxes (`y` from −0.6 to 0) in one scene, painted in one image as "<stone a>, <stone b>, <moss>, <cobbles>, …", then cut per block.
- **Variants by cell.** Pick each cell's variant with a hash of its coordinates, so a map looks the same every time it loads and no pattern repeats in rows.

## Walls and edges

- **Modules per cell edge.** A wall piece covers one cell edge. The far edges run in two screen directions, so there are two kinds (along x and along z), each painted with the game's light. Corner posts and end posts cover the joints.
- **Paint a run, then cut it.** Block out one connected wall run (for example four cells along each direction, meeting at a corner post) as one piece per cell sharing a `run` name, paint it in one image, then cut it with `asset iso cut`, which gives each cell its nearest pixels. Single wall pieces painted one at a time never line up. Keep the cuts that carry a sliver of a neighbouring post out of the random pools.
- **Doors and arches** are wall modules of the same height and thickness.
- **One fixed room** may use its whole back-wall run as one image. Scale it evenly (never a different width and height factor), place it so its foot line meets the floor's far edges, and keep its top inside the screen.

## Props

- **Say the footprint.** "Standing on one floor cell" or "two cells long along the down-right diagonal". The engine sorts by that footprint, so a prop that spills over its cells covers things wrongly.
- **Props in one blockout** (bookcases, crates, tables, chests, barrels, pillars), painted and cut as above. In testing, a chest with an arched lid and a barrel kept 0.94–0.95 of their blockout shapes, with the chest's lock on the face the notes named. Only flat things lying on the floor (a book, a rug) may use `--sheet`.
- **Small detailed items** (wall lamps, torches, candles, signs, plants) get a blockout that fixes where they sit and which way they face, not their exact shape. Block each one out alone: the part that attaches exactly (a wall lamp's mounting plate flat on the wall plane and its arm), and one simple shape marking where the body goes and roughly how big it is, with `"marker": true` on that part. The tool keeps 60 px clear around such a piece. Prompt: "Keep the <plate and arm> EXACTLY where and how they are drawn. The grey <cylinder> only marks where the <lamp> hangs and roughly how big it is: paint a real <lamp with its parts> there instead, never more than one and a half times it." In testing, the same lamp blocked out on a wall came out 1.5 times bigger and spilled onto the wall's pixels; blocked out alone with exact-shape wording it became a glowing cylinder; with this wording it became a real lantern with its mounting plate exactly on the blockout.
- **Cut such an item as its whole connected painting**, not within a grown mask (its body extends past the marker): `asset iso cut` does this for every piece with a marker part and takes the painted size as the sprite's size. Give the piece an `anchor` at the attachment (where the plate meets the wall), not at its base. The report flags a body painted more than 1.5 times its blockout's size. Paint the other wall direction as its own piece, or mirror the sprite only when its light reads the same both ways. An item that never moves may instead be painted into a wall module as a variant.
- **Split what goes below the floor.** A bridge, a pit or stairs down is cut at floor level: the part below the floor joins the ground pass, the part above is an object. Paint the whole thing once, then crop it into the two layers, so the light matches.
- **The foot point** is the centre of the cell (or cells) the prop stands on. In the sprite it sits at the horizontal centre, above the lowest opaque pixel by half the base's screen depth: `W/4` for a base that fills its cell, about `W/8` for a barrel. Record it as the sprite's anchor (see [isometric-world.md](isometric-world.md)).

## Characters and monsters

- Make walking characters with the 8-direction recipes from the media section. In an isometric game the four diagonal facings (down-right, down-left, up-right, up-left) follow the grid, so a corridor is walked on a diagonal: check those four first.
- **One generation per character.** All frames and directions of a character come from one sheet or one recipe run. Frames taken from separate images changed size by 6–27 % in testing, and the walk visibly pulsed. Do the same for every monster, not only the hero.
- **When one sheet cannot hold them all** (a sheet holds 16 frames; eight directions of idle and walk are 64), lock the scale across sheets. Make the first sheet, then pass it as an extra `--image` to every other sheet of that character with the same `--size`, and say "the same character at exactly the same size as in image <n>". Then align all the sheets' frames in one call, `asset frames align <every frame of every sheet> --match-height`, and check them together with `asset frames check`. Idle and walk in the same direction must match in height within about 3 %; in testing, one walk sheet came out 14 % smaller than the idle and the character shrank each time it started walking.
- **The whole body faces the direction.** Head, chest, hips and feet face the same way, and the legs step along the facing. A model that turns only the head makes the character look like it is strafing; say it in the prompt and check every row.
- **Scale from the heights row:** a 1.05-cell player is about `0.64 × W` tall plus the head's overhang; set `--size` so every character of the game shares one pixels-per-cell scale.

## Check in the game

1. Put every new piece on a test map next to approved pieces, with a one-cell grid drawn over the floor, and take a screenshot (`pixo game verify --steps check,build,run --screenshot --json`).
2. The floor diamonds meet the grid lines; each prop's base sits on its cell; nothing floats or sinks. Every edge of a box-shaped piece runs along a grid line or straight up: a horizontal edge, a face seen head-on or an edge steeper or flatter than the grid means the piece was painted without a blockout or drifted from it.
3. Measure, don't eyeball: from the anchor and the scale, compute where each sprite's box should land on screen and compare it with its opaque bounds. More than about 5 % off is a wrong anchor or a wrong size; fix the anchor, or remake the piece with one prompt change.
4. Walk the player behind and in front of each tall prop and along each wall in a playtest; it should be hidden only by things nearer the camera.

## Common mistakes: wrong → right

| Wrong | Right |
| --- | --- |
| "Isometric" as the only camera word | The full camera words: 2:1, 30° and 45°, parallel edges, no vanishing point |
| Camera words alone for blocks, walls and furniture | A grey blockout from `asset iso blockout` painted in place; words never hold the angles |
| Copying a prop's angle from the style key image | The key image sets the look; the blockout sets the geometry |
| A plain box as the blockout of a bookcase or cabinet | The box with its posts, boards, doors and drawers as parts; the model invents a flatter inside for whatever the blockout leaves empty |
| Checking only a piece's outline | Checking the lines inside each face as well |
| Cutting painted pieces by rectangles, or with a script of your own | `asset iso cut` by the blockout's ID map; a run by nearest piece with a 2 px overlap |
| Each batch's blockout at its own size | One blockout tile width `B` for every batch, so every piece shares one scale |
| A seamless flat texture on each floor diamond | Blocks with a top and two sides, overlaid far to near |
| Floor kinds with different block heights | One footprint and one top height; only the paint differs |
| Each wall piece painted alone | One painted run, cut per cell |
| Walls on all four sides of a room | Walls on the far edges only; near edges cut away so nothing hides the player |
| A bridge or stairs as one sprite | Cut at floor level into a ground layer and an object layer |
| A character's frames from several images | One sheet or one recipe run per character; when it needs several sheets, the first sheet as a reference for the rest and one `frames align --match-height` across all of them |
| Changing `W` or the camera after art exists | Fix both before the first piece |
