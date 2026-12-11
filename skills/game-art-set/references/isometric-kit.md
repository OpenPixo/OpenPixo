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

## Ground blocks

- **Blocks, not textures.** Each walkable kind is a 1 × 1 block: a flat diamond top and the two near side faces below it, about 0.6 cells deep. The engine draws them far to near, so each block hides its neighbour's inner sides, and the floor's outer edges show solid sides. A seamless flat texture on a diamond reads as a printed map and was dropped in testing.
- **One footprint, one top height** for every walkable kind; variants differ only in what is painted on them (cracks, moss, cobbles). A liquid such as lava or water is a block whose top sits about 0.25 cells lower, with its animated surface as a separate overlay.
- **One sheet for the set**, so the light and detail match: `--sheet 3x2 --names stone_a,stone_b,stone_c,moss_a,cobble_a,lava --transparent --image <anchor>`, with the prompt "Six isometric floor blocks for <game>, each a single 1x1 block: a flat diamond top twice as wide as tall and its two near side faces, <depth> deep. The same block shape and size in every cell, only the surface differs: <each one and its features>. <camera words> <style line>".
- **Variants by cell.** Pick each cell's variant with a hash of its coordinates, so a map looks the same every time it loads and no pattern repeats in rows.

## Walls and edges

- **Modules per cell edge.** A wall piece covers one cell edge. The far edges run in two screen directions, so there are two kinds (along x and along z), each painted with the game's light. Corner posts and end posts cover the joints.
- **Paint a run, then cut it.** Ask for one connected wall run (for example four cells along each direction, meeting at a corner post) in one image, then cut it per cell with `pixo asset edit <projectId> <run.png> --crop x,y,w,h --out <name>`. Single wall pieces painted one at a time never line up. Keep the cuts that carry a sliver of a neighbouring post out of the random pools.
- **Doors and arches** are wall modules of the same height and thickness.
- **One fixed room** may use its whole back-wall run as one image. Scale it evenly (never a different width and height factor), place it so its foot line meets the floor's far edges, and keep its top inside the screen.

## Props

- **Say the footprint.** "Standing on one floor cell" or "two cells long along the down-right diagonal". The engine sorts by that footprint, so a prop that spills over its cells covers things wrongly.
- **Small props on one sheet** (`--sheet`, each piece whole and standing on an invisible floor cell); tall or multi-cell props on their own.
- **Split what goes below the floor.** A bridge, a pit or stairs down is cut at floor level: the part below the floor joins the ground pass, the part above is an object. Paint the whole thing once, then crop it into the two layers, so the light matches.
- **The foot point** is the centre of the cell (or cells) the prop stands on. In the sprite it sits at the horizontal centre, above the lowest opaque pixel by half the base's screen depth: `W/4` for a base that fills its cell, about `W/8` for a barrel. Record it as the sprite's anchor (see [isometric-world.md](isometric-world.md)).

## A grey blockout, when the fit must be exact

For a set of ten or more pieces, wall runs or multi-cell props, draw a grey blockout first and have the model paint over it in place. This locks each piece's angle, size and position, so the foot points are known before painting.

1. Render plain grey boxes and cylinders, one per piece, with the game's camera on a flat background. A Three.js project renders it with its own `OrthographicCamera`; any project can use a small Three.js page. Lay the pieces out on a grid with room between them and note each one's rectangle and foot point.
2. Generate one image at the blockout's size (no `--sheet`) with the blockout as image 1 and the style anchor as image 2: "Image 1 is a grey blockout. Paint each grey shape in place as <piece and features>, keeping the exact canvas, position, size and silhouette. Use Image 2 only for rendering style. Plain flat background, no text. <camera words> <style line>".
3. Cut by the rectangles you noted (`pixo asset edit … --crop`), and key out the background.

Painted blocks keep about 85–95 % of the blockout's silhouette; characters 40–70 %, because models paint weapons and shields larger. Measure the result, not the blockout.

## Characters and monsters

- Make walking characters with the 8-direction recipes from the media section. In an isometric game the four diagonal facings (down-right, down-left, up-right, up-left) follow the grid, so a corridor is walked on a diagonal: check those four first.
- **One generation per character.** All frames and directions of a character come from one sheet or one recipe run. Frames taken from separate images changed size by 6–27 % in testing, and the walk visibly pulsed. Do the same for every monster, not only the hero.
- **When one sheet cannot hold them all** (a sheet holds 16 frames; eight directions of idle and walk are 64), lock the scale across sheets. Make the first sheet, then pass it as an extra `--image` to every other sheet of that character with the same `--size`, and say "the same character at exactly the same size as in image <n>". Then align all the sheets' frames in one call, `asset frames align <every frame of every sheet> --match-height`, and check them together with `asset frames check`. Idle and walk in the same direction must match in height within about 3 %; in testing, one walk sheet came out 14 % smaller than the idle and the character shrank each time it started walking.
- **The whole body faces the direction.** Head, chest, hips and feet face the same way, and the legs step along the facing. A model that turns only the head makes the character look like it is strafing; say it in the prompt and check every row.
- **Scale from the heights row:** a 1.05-cell player is about `0.64 × W` tall plus the head's overhang; set `--size` so every character of the game shares one pixels-per-cell scale.

## Check in the game

1. Put every new piece on a test map next to approved pieces, with a one-cell grid drawn over the floor, and take a screenshot (`pixo game verify --steps check,build,run --screenshot --json`).
2. The floor diamonds meet the grid lines; each prop's base sits on its cell; nothing floats or sinks.
3. Measure, don't eyeball: from the anchor and the scale, compute where each sprite's box should land on screen and compare it with its opaque bounds. More than about 5 % off is a wrong anchor or a wrong size; fix the anchor, or remake the piece with one prompt change.
4. Walk the player behind and in front of each tall prop and along each wall in a playtest; it should be hidden only by things nearer the camera.

## Common mistakes: wrong → right

| Wrong | Right |
| --- | --- |
| "Isometric" as the only camera word | The full camera words: 2:1, 30° and 45°, parallel edges, no vanishing point |
| A seamless flat texture on each floor diamond | Blocks with a top and two sides, overlaid far to near |
| Floor kinds with different block heights | One footprint and one top height; only the paint differs |
| Each wall piece painted alone | One painted run, cut per cell |
| Walls on all four sides of a room | Walls on the far edges only; near edges cut away so nothing hides the player |
| A bridge or stairs as one sprite | Cut at floor level into a ground layer and an object layer |
| A character's frames from several images | One sheet or one recipe run per character; when it needs several sheets, the first sheet as a reference for the rest and one `frames align --match-height` across all of them |
| Changing `W` or the camera after art exists | Fix both before the first piece |
