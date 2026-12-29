---
en_name: Isometric sprite world
zh_name: 等角精灵世界：摆放、遮挡和光
---

# Isometric sprite world

Part of the game-art-set skill; read its SKILL.md and [isometric-kit.md](isometric-kit.md) first. The art and the confirmed plan decide what is drawn. This file decides how painted isometric sprites are placed, ordered and lit in the engine so the world reads as solid: the foot anchor, what is solid, the draw order, walls built from the floor, light, and characters that move. It applies to Three.js, Phaser 3 and Godot 4 alike; engine notes are at the end.

A place the player walks in is laid out as a map file and checked with `pixo game map`: [isometric-map.md](isometric-map.md). The reader it puts into the game does the solid cells, the ways and the draw order described here, so write your own only for an engine without one.

## Decide first

| Question | Default |
| --- | --- |
| World axes | `x` and `z` on the ground in cells, `y` up. Larger `x + z` is nearer the camera. |
| Screen position | `sx = (x − z) · W/2`, `sy = (x + z) · W/4 − y · 0.61 W`, with `W` the tile width from the style sheet |
| Sprite data | Per sprite: `w`, `h`, the foot pixel `anchor: [ax, ay]` and the pixels per cell of its sheet, in one JSON next to the images (`pixo asset iso cut` writes it as `sprites.json`, with the sheet's scale as `B`) |
| Sorting box | Per object: a 3D box `x0..x1, z0..z1, y0..y1` that matches what is drawn |
| Solid cells | Per object: the floor boxes nobody can walk through, in the map file's `covers` |
| Passes | Ground, then contact shadows, then objects |

You decide the data format, the boxes and the passes. Ask first before changing the camera, the tile width or the map's rules (what blocks movement, where walls go).

## Placement

- The sprite's anchor pixel goes on the screen position of its foot point. A mirrored sprite uses `ax = w − ax`.
- Keep one pixels-per-cell scale per kind of sheet, read from the JSON, never guessed per sprite.
- Contact shadows are soft ellipses under feet and props, drawn after the ground and before every object.

## Solid cells

A world the hero can walk through looks like a backdrop. What is painted as solid is solid, and stops a body where its picture meets the ground.

- **The base, not the picture.** Solid is what touches the floor: the walls of a house without its eaves, a trunk without its crown, the plinth of a statue. Sized to the picture, the hero stops a step before anything is there. Sized too small, their feet stand in the wall.
- **Fractions of a cell.** A barrel fills a third of a cell. Whole blocked cells leave gaps that look open and are not. A round or bent thing takes several boxes.
- **Ground counts too.** Water, a cliff and the strip behind the city wall are ground nobody walks on. The world never ends in open floor.
- **One source.** Walking, path finding, arrows, enemies and the small map ask the same data. When two lists differ, enemies walk through walls that stop the hero.
- **What stops feet does not always stop a blow.** The hero walks around a candle stand, a coffin and a low wall, and the axe swings over them. What the eye sees it reach is hit. Only what stands as tall as a wall is in the way of a blow, a shot or a look, for the hero and the enemies alike. The same data answers both questions, and the map reader has a call for each (`slide`, `reaches`).
- **Glide.** A body that runs into a wall at an angle goes on along it. It moves by its own radius, about 0.28 cells for a person. A dash or a slow frame is walked in short steps, or it jumps a thin wall.
- **Doors and barrels change it.** What opens or breaks lets bodies through from that moment, and ways that were planned before are planned again.
- **Nobody starts inside something.** Spawn points, exits and the spot in front of a door are open floor that can be reached from the start. `pixo game map` checks this for the whole place.

## Draw order

1. **Ground pass:** floor blocks, liquids and every part below floor level (the underside of a bridge, a pit, the steps of stairs down), sorted far to near by the centre of their box (`x + z`). A floor block nearer the camera always covers one further away.
2. **Shadow pass:** contact shadows.
3. **Object pass:** props, walls, posts and characters, ordered by their boxes. Compare only pairs whose screen rectangles overlap (find them by bucketing the screen into cells of about 1.5 tiles), then sort topologically. For a pair:
   - separated along `x` or `z`, with the other axis not reversed: the one further `+x`/`+z` is in front;
   - footprints overlapping: the one higher up (`y0` at or above the other's `y1`) is in front;
   - otherwise the one whose box centre has the larger `x + z` is in front.
4. **Effects** (glows, the hover marker, damage numbers) on top.

**Re-sort every frame in play, but only the sprites on screen,** with the moving characters in the sort. Do not keep one static order and slot moving sprites into its gaps: two static sprites that do not overlap have no meaningful order between them, and a character ends up drawn over a pillar it stands behind.

**The box must describe what is drawn.** A box taller than the art makes the sprite cover things it should not; a bridge deck's box tops out at floor height so anyone on it draws over it, and its near railing is a separate sprite drawn over the walker.

Sorting by the foot's screen `y` alone (y-sort) works only while every object fills one cell. Walls, multi-cell props and bridges break it.

## Walls from the floor

- For rooms and dungeons, build walls from the floor's shape, not by hand. A map file does it for you: say what the walls are, and the drawing, the check and the reader all get them ([isometric-map.md](isometric-map.md#rooms)). In code of your own: a cell whose neighbour at `z − 1` is empty gets a wall along that far edge, a cell whose neighbour at `x − 1` is empty gets the other one. Add corner and end posts where runs meet or stop, de-duplicated, to the low walls as well. A post is drawn after the wall it closes.
- Near edges (`x + 1`, `z + 1` empty) get nothing tall, so the room's own walls never hide the player. The floor still ends in something there: the blocks' sides, the top of a low wall, rock, water.
- A wall with walkable floor two or three cells beyond it (a wall between two rooms) fades to about a third of its opacity, so it cannot hide the player standing there.
- Regenerate walls whenever the floor changes, including in a map editor.

## Light

- **A tint per sprite.** Each sprite's colour is a base level plus every light reaching its foot point: the player's light radius (Gaussian, about 3.4 cells), torches (falling off as `1 / (1 + d²/2.6)`), glowing liquids. A dark dungeon uses an ambient of about 0.14, a near-black background and a vignette.
- **Perceptual values.** Set tints as sRGB values. Three.js reads plain colour values as linear light: a "dark" 0.09 shows as about 33 % grey. Use `color.setRGB(r, g, b, THREE.SRGBColorSpace)`.
- **Scale, don't clip.** When warm lights add up past the cap, scale all three channels down together. Clipping red and green but not blue turned a lava-lit floor green.
- **Limit:** a tint per sprite lights each floor block evenly, so the edge of the light pool steps from block to block. A smooth edge needs the light computed per pixel in a shader.

## Characters that move

- **Facing from the intended movement.** Choose the direction from the screen angle of where the character is going (the next path point or the held keys), not from its velocity: the overshoot on arrival turns it around. Use 45° sectors with about 8° of hysteresis so it does not flicker on a boundary. Left-hand directions can be mirrored right-hand ones.
- **Walk frames from distance walked.** Advance the walk cycle by the distance covered (one cycle of two steps is about 0.75 cells for a one-cell-tall character), so the feet never slide at any speed.
- **Snappy control** for an action game: accelerate at about 40 cells/s² and stop at 60, run full speed along the path, snap onto the last point, and let the camera follow at a factor of about 16 per second. Holding the button keeps walking toward the cursor, re-pathing every 0.12 s.
- **Paths:** A* in eight directions without cutting corners, over a grid finer than the cells (four a side) so that ways lead between small things, then string-pull the path so it is straight lines. Check the first line from where the body stands, not from the middle of its cell. The map reader's `way` does all this.

## Performance

- Share one geometry and one texture per sprite name, and one mirrored texture; give each sprite its own material only when it needs its own tint, and dispose materials when redrawing.
- Bucket the screen for pair finding, update monsters only within about 22 cells of the player, and index objects by cell.
- Measured in Three.js: a 96 × 96 map with 3,255 floor cells and 166 monsters ran at 145 fps in play with the per-frame sort.

## Engine notes

- **Three.js:** an `OrthographicCamera` placed at `+x +z` above the target, looking down 30°. Each sprite is a `PlaneGeometry(w/ppu, h/ppu)` with the camera's quaternion and a `MeshBasicMaterial({ transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false })`; the sort sets `renderOrder`. Position = foot `+ camRight · (w/2 − ax)/ppu + camUp · (ay − h/2)/ppu`. Set `renderer.outputColorSpace` and every texture's `colorSpace` to sRGB.
- **Phaser 3:** no 3D camera; compute `sx, sy` from the formula above. Each sprite gets `setOrigin(ax / w, ay / h)`, `setFlipX` for mirrors and `setDepth(order)` from the sort. `setTint` only darkens, so keep the base level below full and let lights raise it toward white.
- **Godot 4:** the ground can be a `TileMapLayer` with an isometric `TileSet` (`tile_shape` isometric, tile size `W × W/2`) or `Sprite2D` blocks. Objects are `Sprite2D` nodes with `centered = false` and `offset = -anchor`, so the node position is the foot. `y_sort_enabled` is enough only for one-cell objects; otherwise set `z_index` from the sort (range −4096 to 4096). `modulate` carries the light tint.

## Verify in a playtest

After the parent's `pixo game verify` step, run a `pixo game playtest --script` that walks the player behind and in front of a tall prop, along a wall, across a bridge and into a dark corner, with a `capture` step at each. In the frames the player is hidden only by things nearer the camera, never draws over a pillar it stands behind, and the light follows it. Replay the route on Godot 4 or web. Profile the largest map in an interactive run because Godot movies record at a fixed rate.

## Common mistakes: wrong → right

| Wrong | Right |
| --- | --- |
| One y-sort for everything | Ground pass by `x + z`, then a box sort for objects |
| A static order with characters slotted in | Re-sort the on-screen sprites every frame |
| A box taller or wider than the art | The box matches what is drawn |
| Only the hero is stopped by walls, or nothing is | One set of solid boxes for everybody who moves |
| Walls placed by hand on every side | Walls generated from the floor, far edges only |
| Tints set as linear values in Three.js | sRGB values with `SRGBColorSpace` |
| Clipping a channel when light adds up | Scale all channels together |
| Facing from velocity | Facing from the intended direction, with hysteresis |
| Walk frames on a timer | Walk frames from distance walked |
