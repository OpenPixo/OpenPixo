---
en_name: Isometric sprite world
zh_name: 等角精灵世界：摆放、遮挡和光
---

# Isometric sprite world

Part of the game-art-set skill; read its SKILL.md and [isometric-kit.md](isometric-kit.md) first. The art and the confirmed plan decide what is drawn. This file decides how painted isometric sprites are placed, ordered and lit in the engine so the world reads as solid: the foot anchor, the draw order, walls built from the floor, light, and characters that move. It applies to Three.js, Phaser 3 and Godot 4 alike; engine notes are at the end.

## Decide first

| Question | Default |
| --- | --- |
| World axes | `x` and `z` on the ground in cells, `y` up. Larger `x + z` is nearer the camera. |
| Screen position | `sx = (x − z) · W/2`, `sy = (x + z) · W/4 − y · 0.61 W`, with `W` the tile width from the style sheet |
| Sprite data | Per sprite: `w`, `h`, the foot pixel `anchor: [ax, ay]` and the pixels per cell of its sheet, in one JSON next to the images (`pixo asset iso cut` writes it as `sprites.json`, with the sheet's scale as `B`) |
| Sorting box | Per object: a 3D box `x0..x1, z0..z1, y0..y1` that matches what is drawn |
| Passes | Ground, then contact shadows, then objects |

You decide the data format, the boxes and the passes. Ask first before changing the camera, the tile width or the map's rules (what blocks movement, where walls go).

## Placement

- The sprite's anchor pixel goes on the screen position of its foot point. A mirrored sprite uses `ax = w − ax`.
- Keep one pixels-per-cell scale per kind of sheet, read from the JSON, never guessed per sprite.
- Contact shadows are soft ellipses under feet and props, drawn after the ground and before every object.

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

- Build walls from the floor's shape, not by hand: a cell whose neighbour at `z − 1` is empty gets a wall along that far edge, a cell whose neighbour at `x − 1` is empty gets the other one. Add corner and end posts where runs meet or stop, de-duplicated.
- Near edges (`x + 1`, `z + 1` empty) get no wall; the blocks' sides show. The player is then never hidden by the room's own walls.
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
- **Paths:** A* over cells in eight directions without cutting corners, then string-pull the path so it is straight lines.

## Performance

- Share one geometry and one texture per sprite name, and one mirrored texture; give each sprite its own material only when it needs its own tint, and dispose materials when redrawing.
- Bucket the screen for pair finding, update monsters only within about 22 cells of the player, and index objects by cell.
- Measured in Three.js: a 96 × 96 map with 3,255 floor cells and 166 monsters ran at 145 fps in play with the per-frame sort.

## Engine notes

- **Three.js:** an `OrthographicCamera` placed at `+x +z` above the target, looking down 30°. Each sprite is a `PlaneGeometry(w/ppu, h/ppu)` with the camera's quaternion and a `MeshBasicMaterial({ transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false })`; the sort sets `renderOrder`. Position = foot `+ camRight · (w/2 − ax)/ppu + camUp · (ay − h/2)/ppu`. Set `renderer.outputColorSpace` and every texture's `colorSpace` to sRGB.
- **Phaser 3:** no 3D camera; compute `sx, sy` from the formula above. Each sprite gets `setOrigin(ax / w, ay / h)`, `setFlipX` for mirrors and `setDepth(order)` from the sort. `setTint` only darkens, so keep the base level below full and let lights raise it toward white.
- **Godot 4:** the ground can be a `TileMapLayer` with an isometric `TileSet` (`tile_shape` isometric, tile size `W × W/2`) or `Sprite2D` blocks. Objects are `Sprite2D` nodes with `centered = false` and `offset = -anchor`, so the node position is the foot. `y_sort_enabled` is enough only for one-cell objects; otherwise set `z_index` from the sort (range −4096 to 4096). `modulate` carries the light tint.

## Verify in a playtest

After the parent's `pixo game verify` step, run a `pixo game playtest --script` that walks the player behind and in front of a tall prop, along a wall, across a bridge and into a dark corner, with a `capture` step at each. In the frames the player is hidden only by things nearer the camera, never draws over a pillar it stands behind, and the light follows it. Check the frame rate on the largest map the game makes. Godot capture injects no input, so on Godot walk the route in code for the capture.

## Common mistakes: wrong → right

| Wrong | Right |
| --- | --- |
| One y-sort for everything | Ground pass by `x + z`, then a box sort for objects |
| A static order with characters slotted in | Re-sort the on-screen sprites every frame |
| A box taller or wider than the art | The box matches what is drawn |
| Walls placed by hand on every side | Walls generated from the floor, far edges only |
| Tints set as linear values in Three.js | sRGB values with `SRGBColorSpace` |
| Clipping a channel when light adds up | Scale all channels together |
| Facing from velocity | Facing from the intended direction, with hysteresis |
| Walk frames on a timer | Walk frames from distance walked |
