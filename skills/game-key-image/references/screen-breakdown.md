# Screen breakdown (拆图)

A target is one flattened picture of a screen: a layout image, the key image, or a finished screen the user supplied. Before the screen's code, break the target into layers. The breakdown decides how each visible element gets into the game; the inventory (`src/visuals.json` or the engine's equivalent) and the art list are built from it.

## 1. Write the breakdown

Write `art/breakdown/<screen>.md`: one row per visible element of the target, top to bottom, with the element (what and where), its route, its asset path or drop reason, and how the asset is made.

| Route | Elements | Made as |
| --- | --- | --- |
| backdrop | everything static and untouched: sky, sea, ground, scenery, and the structure around the play area (walls, a stone court, a table, a stage, flags, posts) | one painted image for this screen at the game size, edited from the target |
| sprite | what moves, animates, changes state, repeats per instance or takes input: pieces, units, enemies, pickups, shaped effects | separate transparent images, a sheet when there are many |
| frame | panels, buttons, bars, tabs, toggles, sliders, slots: anything that stretches or has states | 9-slice or fixed pieces, one per distinct look, every state the screen uses |
| ornament | decoration on or around a frame: waves wrapping a panel, a crest above a title, corner flourishes | a transparent overlay drawn above its frame |
| live | text, numbers, counts, bar fill amounts, timers | drawn by the game |
| dropped | parts of a feature this version leaves out | no asset; give the reason and list the row for the user |

Choose the route by what the element does in play:

- The surround of a play area is backdrop while it stays still. Repeated pieces fit only a structure the game changes one part at a time.
- Screens share a layer where their targets show the same thing. A phase with its own target (a report, a battle, a tally) gets its own backdrop, frames and ornaments.
- Each look of a frame in the target gets its own piece. A shared piece covers the elements that look alike.

The breakdown is done when every visible element of the target has a row, and every row has one route plus an asset path or a drop reason.

## 2. Make the layers from the target

Edit the target itself; describe only what changes.

- **Backdrop:** pass the target as the image: "Image 1 with every sprite, frame, ornament and piece of text removed. Keep everything else as it is, at the same composition and size; repaint what they covered." Size and resize it as the media section says for full-screen backgrounds.
- **Pieces:** pass the target as the image: "Only the <element> from image 1, alone and centred on a transparent background, the same shape, colours and outline, no text." Several pieces from one target go on one sheet in reading order.
- **Direct cuts:** an element of a user-supplied target with nothing on top of it and no text in it is cut at full resolution with `pixo asset edit --crop X,Y,W,H`.

Put each layer back over its region of the target at play size before using it; it matches when the two read the same.

## 3. Review against the breakdown

Run the screen and compare its screenshot with the target row by row. Mark each row matching, different (say what differs) or dropped. A different row stays open until it matches or the user accepts it. Put the table in the stage report.
