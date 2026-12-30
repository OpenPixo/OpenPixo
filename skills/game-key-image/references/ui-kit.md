# UI kit and components

A HUD of plain rectangles and system text reads as a debug overlay, whatever its world looks like. Make UI from the master like everything else: the master as image 1, the Style DNA pasted in, one sheet for pieces that belong together ([template 4](prompt-templates.md#4-ui-component-sheet)).

## What to make

In a 2D Phaser or Godot game the pieces of a screen that has a picture are cut from it ([picture-parts.md](picture-parts.md)); make only what no picture shows. Elsewhere the screen's breakdown ([screen-breakdown.md](screen-breakdown.md)) lists the frames and ornaments it needs. Make those pieces and the states this stage shows, after checking installed Workshop UI packs. Each look in the targets gets its own piece: an orange tab and a cream panel are two pieces even on one screen, and screens share a frame only where their targets show the same one.

Pieces a game may need, by group: buttons (main, secondary, small icon buttons), panels and dialogue boxes, bars with their fills, item slots and rarity frames, tabs, toggles and sliders, input prompts as empty key caps, badges and locks, ribbons and dividers, the game's own resource icons, and the containers its setting would use for lists (a satchel, a book spread, a cargo crate, a terminal).

Frame what the target frames. Where it leaves that open, few things need one: give a frame to what is pressed, filled or chosen, such as a slot, a card or a dialog, and let numbers and icons sit on the scene with the look's outline. One main button leads each screen, and the secondary one keeps its shape with a plainer face.

A screen whose layout image shows its own backdrop behind the panels needs that backdrop made like a level background.

## States

Hover, pressed, disabled and selected each differ from normal clearly enough to see at play size, using colour, brightness, glow or a small shift. Draw the pieces in the same outline, size and view, so states line up when stacked. Movement comes from the game (`game-ui-hud`, `references/menu-feel.md`).

## Stretching

A frame pulled to another shape gives itself away at once: thick bars on one side, thin ones on the other, corners smeared. So a piece is drawn at its own shape, or its corners and edges keep their size and only the plain middle grows. A small plate shrinks the whole picture to its height first: with corners as thick as they were painted, a pill gets pointed ends and a fat rim, and its words land on it. The plate keeps the size it has in the layout image. Words, icons and keys on it get smaller until they are clear of the frame, and below what a player can read the words get shorter.

Pieces that stretch have plain centres with their ornaments in the corners. Nobody has to guess how thick a painted frame is: the starters do all of this (Godot `ui/painted_frame.gd`, Phaser `src/painted-plate.ts`), and `pixo asset plate <pictures>` says the numbers for a project without them and for other engines. Showing the whole picture stretched over the box (Godot's `STRETCH_SCALE`, CSS `100% 100%`, one sprite with two scales) is right only when the box has the picture's shape. A painted piece with a fixed shape, such as a crest or an illustrated button, scales evenly instead, and a box of a very different shape gets a piece of its own.

## Paths

Sheets go in the engine's asset root (`public/assets/ui/` for Vite web games, `assets/ui/` or `art/ui/` for Godot, `Assets/UI/` for Unity) and are cut beside the sheet as `<group>-<use>-<state>`, such as `buttons-primary-pressed`. Prompts go in `art/prompts/ui-<group>.txt`.

## Check each sheet

- [ ] Every piece is whole; none is reported `touchesEdge` or `empty`.
- [ ] Beside the master, the material, outline, corners and light are the same.
- [ ] No text on any piece.
- [ ] Thin parts survived keying, with no stray specks around them.
- [ ] Every piece still reads at the size the game shows it.

Then wire it in with `game-ui-hud`, and look at a game screenshot beside the master.
