# Screen breakdown (拆图)

For engines without `pixo game picture`. A 2D Phaser or Godot game cuts its picture instead: [picture-parts.md](picture-parts.md).

A target is one flattened picture of a screen: a layout image, the key image, or a finished screen the user supplied. Before the screen's code, break the target into layers. The breakdown decides how each visible element gets into the game; the inventory (`src/visuals.json` or the engine's equivalent) and the art list are built from it.

## 1. Write the breakdown

Write `art/breakdown/<screen>.md`: one row per visible element of the target, top to bottom, with the element (what and where), its route, its asset path or drop reason, and how the asset is made.

| Route | Elements | Made as |
| --- | --- | --- |
| backdrop | everything static and untouched: sky, sea, ground, scenery, and the structure around the play area (walls, a stone court, a table, a stage, flags, posts) | one painted image for this screen at the game size, edited from the target |
| sprite | what moves, animates, changes state, repeats per instance or takes input: pieces, units, enemies, pickups | separate transparent images, a sheet when there are many |
| shadow | the shadow under a figure, prop or pickup (the cut-out comes without it) | one soft ellipse the game places under each, on a layer above the backdrop and below every sprite, in the target's shadow colour and size |
| frame | panels, buttons, bars, tabs, toggles, sliders, slots: anything that stretches or has states | 9-slice or fixed pieces, one per distinct look, every state the screen uses |
| ornament | decoration on or around a frame: waves wrapping a panel, a crest above a title, corner flourishes | a transparent overlay drawn above its frame |
| effect | light and what an event throws out: glows, rays, bursts, beams, splashes, smoke, trails, and the ribbons, wings and glowing rims that come with it | painted sprites or sheets: light on black for additive blending, everything solid on transparency with normal blending; a clip for a full-screen moment when the user supplies one |
| lettering | fixed display words: titles, event stamps, names, button words drawn as art | one painted image per word at its largest shown size; one painted digit sheet for the big numbers that change |
| live | body text, small labels, changing numbers, bar fill amounts, timers | drawn by the game, numbers beside lettering from the painted digit sheet |
| dropped | parts of a feature this version leaves out | no asset; give the reason and list the row for the user |

**Write down what the picture shows, not what kind of thing it is.** Whoever makes the art or writes the screen fills every gap with an invention.

- A place: every building, wall, gate, tree, cart and light by itself, with where it stands and what marks it out. "Houses and a gate" gets you houses and a gate the picture never had.
- A panel, box, card or bar: under its row, every line in it from top to bottom: the words, their colour, size and side, the icon, the number, the key to press. "Item values" loses the line that says how rare it is and how much better it is.

Choose the route by what the element does in play:

- The target shows one case. Ask of each thing in it what stands there after another choice: another car on the podium, another flag on the mast, a lost round. Whatever differs is a sprite with art for every case, never part of the backdrop: a victory page with the red car painted in is wrong for the player who drove the blue one.
- The surround of a play area is backdrop while it stays still. Repeated pieces fit only a structure the game changes one part at a time.
- Somebody behind a counter, a window sill or a frame stays behind it in every pose. What is in front of them is a sprite of its own, drawn above them, and every pose is painted a little longer than what shows. Otherwise players see the straight line where the figure was cut off.
- Screens share a layer where their targets show the same thing. A phase with its own target (a report, a battle, a tally) gets its own backdrop, frames and ornaments.
- Each look of a frame in the target gets its own piece. A shared piece covers the elements that look alike. A silver rim and a gold rim are two pieces: tinting one into the other muddies the metal.
- Light and display words are what players notice first, so they are painted like the characters. Drawing calls are for masks, bar fills and hit areas.

The breakdown is done when someone who never saw the target could say what stands in it and what each panel says: every visible element of the target has a row, and every row has one route plus an asset path or a drop reason.

## 2. Make the layers from the target

An order for something the target shows passes the target, or a crop of that spot, and names what is there. It adds nothing. What the target does not show comes later, on top, in the same style.

Edit the target itself; describe only what changes. Words about the look ("bold outlines", "crisp shading", "glossy") repaint it as something else, so leave them out.

- **Backdrop:** pass the target as the image: "Image 1 with every sprite, frame, ornament and piece of text removed. Keep everything else as it is, at the same composition and size, and leave what is out of focus out of focus; repaint what they covered." Size and resize it as the media section says for full-screen backgrounds.
- **Pieces:** pass the target as the image: "Only the <element> from image 1, alone and centred on a transparent background, the same shape, colours and outline, no text." Several pieces from one target go on one sheet in reading order. A piece that varies where it repeats (cracks, leaves, chips) gets two to four versions. A locked, pressed or selected look is a piece of its own, not a tint.
- **Direct cuts:** an element of a user-supplied target with nothing on top of it and no text in it is cut at full resolution with `pixo asset edit --crop X,Y,W,H`.

Put each layer back over its region of the target at play size before using it; it matches when the two read the same. That holds for a layer from an earlier stage too: compare it before the breakdown calls it reused.

## 3. Review against the breakdown

Open the screen in the state the target shows: the same level, progress, stars and locks. When a new save cannot show it, play up to it in a replay and compare there, in any engine: `{"capture":"bag","compare":"concept/screen-bag.png"}` in a `pixo game playtest` script, one step for each screen. A web game can also have an address option that opens the state. Run it with `pixo game verify --screenshot --compare <target>` and compare its screenshot with the target row by row. In a web or Godot 4 game the command names pictures shown larger than they are, stretched frames, small text and pieces of another size or colour, in a replay under each comparison's `drawing`. For a web game it also names fonts that did not load and a backdrop in focus where the target is not. Put those right from the target. A breakdown from an earlier stage that names only kinds of things is written again from the target first. Read each panel line by line as well: every line the target has is there, in its colour and on its side, and the panel is as full as the target's. Mark each row matching, different (say what differs) or dropped. Something in the game's place that the target never had, where the target has something else, is different. A different row stays open until it matches or the user accepts it. In a game with a plan file, what the target has and the open rows leave out or make plainer goes by name into the screen's `Still missing:` line there (`还缺：`) when the stage closes. The user is shown that line. Without one, put the table in the stage report.

Then compare up close. Whole screens side by side hide small faults. The command's close-ups image shows six spots of both at native size. Look at every pair for border thickness, corner ornaments, lettering and depth, then crop the three to five objects that matter most (each piece rank, the main button, the biggest number, the reward) from the screenshot at native size and set each beside its target. For each effect and lettering row, capture a burst of frames of the event and check that it is centred on its source, stays long enough to read, and covers nothing the player still needs.
