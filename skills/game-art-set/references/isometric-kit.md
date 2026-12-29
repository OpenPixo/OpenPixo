---
en_name: Isometric painted kit
zh_name: 等角手绘素材套件
---

# Isometric painted kit

Part of the game-art-set skill; read its SKILL.md first. The game's style reference, its style sheet and the confirmed plan decide the look. This file decides how the pieces of an isometric (2:1) world are drawn so they fit together when the engine overlays them: the camera, the scale, ground blocks, wall runs, props, characters and the checks. Where they stand in a place is [isometric-map.md](isometric-map.md): lay the place out first, because its map file already holds the size and parts of every piece this kit paints. Sorting and lighting them in the engine is [isometric-world.md](isometric-world.md).

A building, wall or prop drawn on a plain sheet has a camera of its own, and no two of them stand on the same ground. When a brief or a list asks for such a sheet, make those pieces with this kit all the same and say so in the report.

An isometric world is flat painted sprites overlaid back to front. A piece drawn at a slightly different angle, scale or foot point shows at once as a seam, a floating prop or a character who changes size. Every rule below keeps the pieces in agreement.

## Decide first

Write these into `art/style-sheet.md` (View and Heights rows) before the first image, and never change them once art exists: a new camera or scale means redrawing everything.

| Question | Default |
| --- | --- |
| Camera | True isometric 2:1: 30° down, turned 45°, looking from the near corner. Every image of the game uses it. |
| World unit | One floor cell. Positions, heights and sizes are in cells. |
| Tile width `W` | The floor diamond's width in pixels on screen; it is `W/2` tall. 128 px suits a 1280 × 720 game; 160 px for a closer view. |
| Height on screen | One cell of height is `0.61 × W` pixels (128 px tiles: 78 px). |
| Ground | A place laid out by hand: one painted ground (`pixo game map <name> --ground`). Rooms and dungeons made at run time, and maps the player builds: full blocks, the top diamond plus the two near side faces, all with one footprint and one top height. |
| Edges | Walls only on the far edges of the floor, 1.8 cells high, 0.35 thick; near edges stay open and show the blocks' sides. |
| Heights | Player 1.0–1.1, a small monster 0.5, a crate 0.65–1.1, a pillar 1.7, a wall 1.8. |

You decide `W`, the heights of new pieces and how they are grouped into sheets. Ask first with `<question-form>` before changing the camera, `W` or the size of approved art.

## Camera words

An image model asked for "isometric" draws an illustrator's camera: perspective, receding ground, buildings turned to show a side. Put the projection in every prompt, after the subject:

```text
true isometric 2:1 projection like an isometric tile engine: camera 30 degrees down and turned 45 degrees, floor diamonds twice as wide as tall, vertical edges vertical, parallel edges, no perspective, no vanishing point; light from the top left
```

Keep the light direction the same in every image. A mirrored piece has its light flipped, so paint both wall directions instead of mirroring one; mirroring is fine for characters and small round props.

Camera words alone do not hold the angles. Every piece of the world goes through the kit below: floor blocks, walls, posts, doors, furniture, crates, buildings, barrels, chests, pots, lamps, pillars. Only characters (their own sheets) and flat things lying on the floor (a book, a rug) skip it. Never copy angles from the style key image; it sets the look only.

## The kit

Use `pixo asset iso layout` and `pixo asset iso cut`, never scripts of your own. Keep the scene and the layout image out of the project: send the scene on stdin and pass the image by its `ref:` handle.

1. **Scene.** One entry per piece, sizes in cells (`x`, `z` on the floor, `y` up), and `B`, one tile width in pixels for the whole game (for example 300), written once into `art/style-sheet.md` and used by every scene:

   ```json
   { "B": 300, "pieces": [
     { "name": "chest", "front": "+z: lock side",
       "parts": [ { "box": [0, 1, 0, 0.45, 0, 0.6] }, { "arch": { "x": [0, 1], "at": [0.3, 0.45], "r": 0.3 } } ] },
     { "name": "barrel", "guide": "axis", "parts": [ { "cylinder": { "at": [0, 0], "r": 0.32, "y": [0, 0.75] } } ] },
     { "name": "fir", "guide": "axis", "parts": [ { "cylinder": { "at": [0, 0], "r": 0.12, "y": [0, 0.6] } }, { "cylinder": { "at": [0, 0], "r": 0.8, "y": [0.5, 3], "top": 0.05 } } ] },
     { "name": "wall_0", "run": "back", "parts": [ { "box": [0, 1, 0, 1.8, 0, 0.35] } ] },
     { "name": "wall_1", "run": "back", "parts": [ { "box": [1, 2, 0, 1.8, 0, 0.35] } ] }
   ] }
   ```

   Parts: `box` `[x0, x1, y0, y1, z0, z1]`; `cylinder` upright at `at: [x, z]` with `r` and `y`, lying with `"axis": "x"` (`x: [from, to]`, `at: [z, y]`) or `"z"`, a cone or taper with `top`; `arch` (a chest lid: `x` or `z` and `at`, `r`); `archway` (`{ "z": [z0, z1], "at": [x, y], "r": 0.55, "inner": 0.25 }`, on two boxes); `roof` (`{ "x": [..], "z": [..], "y": [eave, ridge], "ridge": "x" }`). Parts may cut into each other; list order does not matter. Per piece: `front` (which face is its front), `run` (pieces that stand joined: a wall run, a floor area), `anchor: [x, y, z]` (the point it is placed by; default the centre of its base), `marker: true` on a part that only marks where a small item's body goes.
   - Give every line the finished piece shows its own thin part: a bookcase's posts, top, plinth, back and each shelf; a cabinet's doors and drawers; a chest's bands; steps; door frames.
   - `"guide"` per piece or for the scene: `exact` (default) for blocks, walls, furniture, doors, runs and anything whose details are decided; `box` for a building that only has to stand on its tiles at a set size; `axis` for trees, plants, props, statues and round or tall things. A wide building with long walls takes at least `box`.
   - **A narrow foot under a wide top** (tree, lamp post, sign, mushroom) is two parts, like the fir above: the trunk or post on the ground, and the crown over it. The guide then marks only the ground the trunk stands on, and the sprite is placed by its trunk. As one box as wide as the crown, the guide marks a floor as wide as the crown, and the painter puts the trunk somewhere on it, often at its near corner.
   - Set `"background": "#ff00ff"`, or `"#00ff00"` when a piece is pink, violet or magenta. The cutter knows such a colour from paint: what one sees through, such as the space under a stall's roof or between railings, is see-through in the sprite, and the edges keep nothing of it. On a dull background, the default `#212e3b` included, dark paint looks the same, so everything inside a piece's outline stays painted. Use the same colour in the paint prompt.
2. **Layout.** Run `pixo asset iso layout --scene-file - --json` with the scene on stdin. Read `ref`, `image`, `canvas` and the piece rectangles from `results[0].detail`. If the sheet has large empty margins, tighten the canvas or group more pieces together. This reduces the risk of the painter moving or enlarging the group. After any scene change, run layout again and use the new `ref`.
3. **Paint** one image at the layout's canvas size. Substitute the actual dimensions and background colour. Run `pixo media generate --surface image --model <image model> --image <ref> --image <style anchor> --size <width>x<height> --prompt-file - --output art/paint/<name>.png` without `--sheet`. Prompt the painter with "Image 1 shows grey shapes in a true isometric 2:1 game camera. PAINT EACH GREY SHAPE IN PLACE, keeping the exact canvas, position, size, silhouette and every edge angle. 1) <piece, which face is its front, features> 2) … Use Image 2 only for rendering style, lighting and colours. Keep the flat background colour <scene background>, also wherever one sees through an object, with no shadow, glow or tint of it. Nothing around the objects, no text. <style line>".
   - `box` pieces: "Each grey box only marks the space one <thing> fills: build it inside that box, standing on the same ground spot and filling it closely."
   - `axis` pieces: "Each diamond grid marks one <thing>'s floor footprint (one square is one tile) and the yellow vertical axis rising from its centre marks its height (one tick per tile): build it standing exactly on its footprint, as tall as its axis, its walls parallel to the grid lines. The guide lines are only guides: do not paint them." For a narrow foot add: "The <fir>'s footprint is only where its <trunk> stands: its <crown> spreads about <1.6> tiles wide above it."
   - Marker items: "Keep the <plate and arm> EXACTLY where and how they are drawn. The grey <cylinder> only marks where the <lamp> hangs and roughly how big it is: paint a real <lamp with its parts> there instead, never more than one and a half times it."
   - With automatic reuse, keep `--image <ref>` for the layout and omit `--image <style anchor>`. If adding approved painted pieces as extra images, identify each by its role (grey layout, painted piece, style reference) in the prompt.
4. **Cut** with `pixo asset iso cut art/paint/<name>.png --layout <ref> --out <the game's art folder>/props --json`. The game shows these pieces, so they belong with its art (`art/props`, in a web game `public/assets/props`), not under `derived/`. The output in `<name>/` there contains a PNG for each detected piece and `sprites.json` with tile width `B` and each sprite's `w`, `h` and foot `anchor`. Use a fresh name for a revised sheet because the cutter preserves existing files.
5. **Check.** A successful cut can still miss pieces. Compare the names in `sprites.json` with the scene, then review `results[0].detail.ok` and `results[0].detail.issues`. Open the `check` image directly or use `pixo look <check path>` (text-only runs on OpenPixo credits only). Check the green outlines, feet, openings and front faces. Inspect flagged slopes before spending credits on a repaint. If the entire painting shifted, fix the sheet alignment or layout first. For a turned building, use a stricter guide. Never crop or stretch individual pieces to force a fit.
   Known habits of the cutter: on a strong background, paint joined to a piece stays with it, also where a wheel, an eave or a banner sticks out of the guide. On a dull one it is cut off 16 px out, because a shadow looks like paint there. The report names what a piece lost and how to keep it. Paint that touches a neighbour's is shared between the two, so give wide roofs and trees room in the layout. It can swap the names of small pieces that look alike and stand side by side, so keep those apart in the layout. A piece open at the front, such as a stall, can come back with its foot a little off: compare the foot with the guide. A trunk or a post is found by its paint, and the report says when it stands far from its mark; a tree whose branches lie on the ground hides its trunk, so look at that one yourself.

## Ground blocks

For floors that are put together at run time. The ground of a town, a camp or a road is painted as one picture instead: [isometric-map.md](isometric-map.md).

- **Blocks, not textures.** Each walkable kind is a 1 × 1 block: a flat diamond top and the two near side faces below it, about 0.6 cells deep. The engine draws them far to near, so each block hides its neighbour's inner sides, and the floor's outer edges show solid sides. A seamless flat texture on a diamond reads as a printed map and was dropped in testing.
- **One footprint, one top height** for every walkable kind; variants differ only in what is painted on them (cracks, moss, cobbles). A liquid such as lava or water is a block whose top sits about 0.25 cells lower, with its animated surface as a separate overlay.
- **One layout for the set**, so the light, detail and shape match: six identical block boxes (`y` from −0.6 to 0) in one scene, painted in one image as "<stone a>, <stone b>, <moss>, <cobbles>, …", then cut per block.
- **Variants by cell.** Pick each cell's variant with a hash of its coordinates, so a map looks the same every time it loads and no pattern repeats in rows.

## Walls and edges

- **Modules per cell edge.** A wall piece covers one cell edge. The far edges run in two screen directions, so there are two kinds (along x and along z), each painted with the game's light. Corner posts and end posts cover the joints.
- **Paint a run, then cut it.** Put one connected wall run (for example four cells along each direction, meeting at a corner post) in a scene as one piece per cell sharing a `run` name, paint it in one image, then cut it with `asset iso cut`. Single wall pieces painted one at a time never line up. Keep the cuts that carry a sliver of a neighbouring post out of the random pools.
- **Doors and arches** are wall modules of the same height and thickness.
- **One fixed room** may use its whole back-wall run as one image. Scale it evenly (never a different width and height factor), place it so its foot line meets the floor's far edges, and keep its top inside the screen.

## Props

- **Say the footprint.** "Standing on one floor cell" or "two cells long along the down-right diagonal". The engine sorts by that footprint, so a prop that spills over its cells covers things wrongly.
- **Props in one layout** (bookcases, crates, tables, chests, barrels, pillars), painted and cut as above. Only flat things lying on the floor (a book, a rug) may use `--sheet`.
- **Small detailed items** (wall lamps, torches, candles, signs, plants) each get a piece of their own: the part that attaches exactly (a wall lamp's plate flat on the wall plane, and its arm) and one simple part with `"marker": true` where the body goes, roughly its size, with the marker prompt above. Give it an `anchor` at the attachment (where the plate meets the wall), not at its base. Paint the other wall direction as its own piece, or mirror the sprite only when its light reads the same both ways. An item that never moves may instead be painted into a wall module as a variant.
- **Split what goes below the floor.** A bridge, a pit or stairs down is cut at floor level: the part below the floor joins the ground pass, the part above is an object. Paint the whole thing once, then crop it into the two layers, so the light matches.
- **The foot point** is the centre of the cell (or cells) the prop stands on. In the sprite it sits at the horizontal centre, above the lowest opaque pixel by half the base's screen depth: `W/4` for a base that fills its cell, about `W/8` for a barrel, a quarter of the painted width of a trunk. Record it as the sprite's anchor (see [isometric-world.md](isometric-world.md)).

## Characters and monsters

- Make walking characters with the 8-direction recipes from the media section. In an isometric game the four diagonal facings (down-right, down-left, up-right, up-left) follow the grid, so a corridor is walked on a diagonal: check those four first.
- **One design per character.** Reuse the approved design for the hero or monster across its motions. Walk and idle each need a separate eight-direction sheet. Check the poses and scale before starting each animation step. Include both steps per motion in the art list.
- **Keep the scale across sheets.** For other states made with `pixo media generate --sheet`, split sets above 16 frames. Keep the same `--size` per frame and use the first sheet as an extra `--image` where supported. For loose grounded frames, check the shared baseline and height with `pixo asset frames check`. Use `pixo asset frames align <frames...> --match-height` for unintended scale changes. Compare the walk and idle in the same direction at game size.
- **The whole body faces the direction.** Head, chest, hips and feet face the same way, and the legs step along the facing. A model that turns only the head makes the character look like it is strafing; say it in the prompt and check every row.
- **Scale from the heights row:** a 1.05-cell player is about `0.64 × W` tall plus the head's overhang; set `--size` so every character of the game shares one pixels-per-cell scale.

## Check in the game

1. Put every new piece on a test map next to approved pieces, with a one-cell grid drawn over the floor, and take a screenshot (`pixo game verify --steps check,build,run --screenshot --json`).
2. The floor diamonds meet the grid lines; each prop's base sits on its cell; nothing floats or sinks. Every edge of a box-shaped piece runs along a grid line or straight up: a horizontal edge, a face seen head-on or an edge steeper or flatter than the grid means the piece skipped the kit or drifted: remake it.
3. Measure, don't eyeball: from the anchor and the scale, compute where each sprite's box should land on screen and compare it with its opaque bounds. More than about 5 % off is a wrong anchor or a wrong size; fix the anchor, or remake the piece with one prompt change.
4. Walk the player behind and in front of each tall prop and along each wall in a playtest; it should be hidden only by things nearer the camera.

## Common mistakes: wrong → right

| Wrong | Right |
| --- | --- |
| "Isometric" as the only camera word | The full camera words: 2:1, 30° and 45°, parallel edges, no vanishing point |
| Camera words alone for blocks, walls and furniture | The kit: `asset iso layout`, painted in place, `asset iso cut` |
| Copying a prop's angle from the style key image | The key image sets the look; the layout sets the geometry |
| A plain box for a bookcase or cabinet | The box with its posts, boards, doors and drawers as parts |
| Cutting painted pieces by rectangles, or with a script of your own | `asset iso cut --layout <ref>` |
| Buildings and props ordered as a plain sheet | One layout for the batch, painted in place and cut |
| Each batch's scene at its own `B` | One `B` for every batch, so every piece shares one scale |
| A seamless flat texture on each floor diamond | Blocks with a top and two sides, overlaid far to near |
| Floor kinds with different block heights | One footprint and one top height; only the paint differs |
| Each wall piece painted alone | One painted run, cut per cell |
| Walls on all four sides of a room | Walls on the far edges only; near edges cut away so nothing hides the player |
| A bridge or stairs as one sprite | Cut at floor level into a ground layer and an object layer |
| A character shrinks when it starts walking | Reuse one design and compare the idle and walk sheets at the same scale before animating |
| Changing `W` or the camera after art exists | Fix both before the first piece |
