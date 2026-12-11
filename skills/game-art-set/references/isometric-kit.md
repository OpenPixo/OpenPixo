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

Required for every piece of the world: floor blocks, walls, posts, doors, furniture, crates, buildings, and round or curved props too (barrels, chests with arched lids, pots, lamps, pillars). Characters use their own sheets; only flat things lying on the floor (a book, a rug) may skip it. The style key image sets the look; its geometry may be off, so never copy angles from it.

1. **Draw the blockout as SVG.** Plain grey boxes, one per piece, laid out on a 1536 × 1024 canvas on a flat background (`#212e3b`). Separate pieces get at least 40 px of space between them; a connected run (a wall run, a floor area) is drawn joined, exactly as it will stand in the game. Project each box corner `(x, y, z)` in cells with `sx = ox + (x − z) · B/2`, `sy = oy + (x + z) · B/4 − y · 0.61 B` and draw three polygons per box: the top in light grey, the lower-left face (`z = z1`) mid grey, the lower-right face (`x = x1`) dark grey, each with a thin dark outline. A round or curved shape is a ring of narrow faces (24–40 around a cylinder, about 24 over an arched lid), each shaded by how much it faces the light, with faces turned away from the camera skipped and the rest drawn far to near; a cylinder's top then comes out as an ellipse twice as wide as tall. Say in your notes which face of each piece is its front (the open side of a bookcase, the door side of a cabinet, the lock side of a chest).
   **Block out the inside too.** Every line the finished piece will show goes into the blockout as its own thin box: a bookcase's side posts, top, plinth, back panel and each shelf board; a cabinet's doors and drawer fronts; a chest's lid split and iron bands; steps; a door frame. Draw the parts from back to front (far post, plinth, back panel, boards, near side panel, top) so nearer parts cover farther ones. With a plain box the model matched the outline exactly and painted the inside from a flatter angle: a bookcase's boards and book rows ran at 0.33–0.40 instead of 0.5, so it looked skewed although its outline was right. With the boards in the blockout, the painted boards sat on them and every line inside measured 0.49.
2. **One blockout scale for the whole game.** `B`, the blockout's tile width in pixels, is chosen once (for example 300) and written into `art/style-sheet.md`; every blockout of every batch uses it. Every painted piece then shares one pixels-per-cell scale, and the engine scales all of them by the same factor `W / B`. A batch drawn at another `B` comes out at another size in the game.
3. **Draw its ID map.** Save a second SVG with the same polygons, each piece filled with its own flat colour (piece 1 `rgb(1,0,0)`, piece 2 `rgb(2,0,0)` …), no outlines, `shape-rendering="crispEdges"`, black background. Write each piece's name, ID and foot point (the projected centre of its base, in blockout pixels) to `art/blockout/<name>.json`.
4. **Rasterize both** with `pixo asset resize art/blockout/<name>.svg art/blockout/<name>-id.svg --width 1536 --json`; the PNGs are written under `derived/resize/`.
5. **Paint it** in one image at the blockout's size (no `--sheet`, no `--size` smaller than the blockout), the blockout as image 1 and the style anchor as image 2: "Image 1 is a grey blockout in a true isometric 2:1 game camera. PAINT EACH GREY SHAPE IN PLACE, keeping the exact canvas, position, size, silhouette and every edge angle: 1) <piece, which face is its front, features> 2) … Use Image 2 only for rendering style, lighting and colours. Keep the flat background colour #212e3b, nothing around the objects, no text. <style line>". For a later batch, add one or two approved painted pieces as extra images ("match the painting of image 3"), so the new pieces match the old ones.
6. **Cut by the ID map**, not by rectangles, with a short script (Python with Pillow and NumPy, or Node with sharp): scale the painted image to the blockout's size; a pixel belongs to the painting where it differs from the background colour; for each piece, grow its ID mask by about 16 px and keep only the painted pixels inside that grown mask that connect to the piece (models paint a little past the edges; stray paint elsewhere is dropped). In a connected run, give every painted pixel to the nearest piece instead, and let each piece reach 2 px into its neighbours, so the modules join with no seam. Write each sprite with its anchor (the foot point minus the crop's corner) and `B` to one JSON for the engine.
7. **Check the overlay and the numbers.** Draw the blockout's edges, inner ones included, over the painted image: every painted edge sits on a blockout edge, and each piece's front faces the way the notes say. Measure lines inside each face too, not only the outline (edge detection and a line fit on the face's area): nearly all of them run at ±0.5 or straight up. An outline check alone passed a bookcase whose inside was skewed. For each piece, the overlap of its painted pixels with its blockout shape (intersection over union) is 0.85–0.95 for blocks and furniture; below 0.8 the piece drifted, so remake it rather than crop it to fit. In a run, at least 99 % of every piece's blockout area is painted.

## Ground blocks

- **Blocks, not textures.** Each walkable kind is a 1 × 1 block: a flat diamond top and the two near side faces below it, about 0.6 cells deep. The engine draws them far to near, so each block hides its neighbour's inner sides, and the floor's outer edges show solid sides. A seamless flat texture on a diamond reads as a printed map and was dropped in testing.
- **One footprint, one top height** for every walkable kind; variants differ only in what is painted on them (cracks, moss, cobbles). A liquid such as lava or water is a block whose top sits about 0.25 cells lower, with its animated surface as a separate overlay.
- **One blockout for the set**, so the light, detail and shape match: six identical block boxes (`y` from −0.6 to 0) in one blockout, painted in one image as "<stone a>, <stone b>, <moss>, <cobbles>, …", then cut per block.
- **Variants by cell.** Pick each cell's variant with a hash of its coordinates, so a map looks the same every time it loads and no pattern repeats in rows.

## Walls and edges

- **Modules per cell edge.** A wall piece covers one cell edge. The far edges run in two screen directions, so there are two kinds (along x and along z), each painted with the game's light. Corner posts and end posts cover the joints.
- **Paint a run, then cut it.** Block out one connected wall run (for example four cells along each direction, meeting at a corner post), paint it in one image, then cut it per cell with the nearest-piece rule above. Single wall pieces painted one at a time never line up. Keep the cuts that carry a sliver of a neighbouring post out of the random pools.
- **Doors and arches** are wall modules of the same height and thickness.
- **One fixed room** may use its whole back-wall run as one image. Scale it evenly (never a different width and height factor), place it so its foot line meets the floor's far edges, and keep its top inside the screen.

## Props

- **Say the footprint.** "Standing on one floor cell" or "two cells long along the down-right diagonal". The engine sorts by that footprint, so a prop that spills over its cells covers things wrongly.
- **Props in one blockout** (bookcases, crates, tables, chests, barrels, pillars), painted and cut as above. In testing, a chest with an arched lid and a barrel kept 0.94–0.95 of their blockout shapes, with the chest's lock on the face the notes named. Only flat things lying on the floor (a book, a rug) may use `--sheet`.
- **Small detailed items** (wall lamps, torches, candles, signs, plants) get a blockout that fixes where they sit and which way they face, not their exact shape. Block each one out alone, with nothing else within 60 px: the part that attaches exactly (a wall lamp's mounting plate flat on the wall plane and its arm), and one simple shape marking where the body goes and roughly how big it is. Prompt: "Keep the <plate and arm> EXACTLY where and how they are drawn. The grey <cylinder> only marks where the <lamp> hangs and roughly how big it is: paint a real <lamp with its parts> there instead, never more than one and a half times it." In testing, the same lamp blocked out on a wall came out 1.5 times bigger and spilled onto the wall's pixels; blocked out alone with exact-shape wording it became a glowing cylinder; with this wording it became a real lantern with its mounting plate exactly on the blockout.
- **Cut such an item as its whole connected painting**, not within a grown mask (its body extends past the marker), take the painted size as the sprite's size, and anchor it at the attachment (where the plate meets the wall), not at its bounding box. Paint the other wall direction as its own piece, or mirror the sprite only when its light reads the same both ways. An item that never moves may instead be painted into a wall module as a variant.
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
| Camera words alone for blocks, walls and furniture | A grey SVG blockout painted in place; words never hold the angles |
| Copying a prop's angle from the style key image | The key image sets the look; the blockout sets the geometry |
| A plain box as the blockout of a bookcase or cabinet | The box with its posts, boards, doors and drawers as parts; the model invents a flatter inside for whatever the blockout leaves empty |
| Checking only a piece's outline | Checking the lines inside each face as well |
| Cutting painted pieces by rectangles | Cutting by the blockout's ID map; a run by nearest piece with a 2 px overlap |
| Each batch's blockout at its own size | One blockout tile width `B` for every batch, so every piece shares one scale |
| A seamless flat texture on each floor diamond | Blocks with a top and two sides, overlaid far to near |
| Floor kinds with different block heights | One footprint and one top height; only the paint differs |
| Each wall piece painted alone | One painted run, cut per cell |
| Walls on all four sides of a room | Walls on the far edges only; near edges cut away so nothing hides the player |
| A bridge or stairs as one sprite | Cut at floor level into a ground layer and an object layer |
| A character's frames from several images | One sheet or one recipe run per character; when it needs several sheets, the first sheet as a reference for the rest and one `frames align --match-height` across all of them |
| Changing `W` or the camera after art exists | Fix both before the first piece |
