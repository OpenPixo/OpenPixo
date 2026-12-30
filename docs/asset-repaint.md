# Changing one part of a figure

`pixo asset repaint` changes one named thing in all pictures of a figure and leaves every other pixel as it was.
In both change tests of 2026-12 "make the knight's cape red" was solved with a shader that turned every light, warm
pixel red: the sword and the candle wax turned too, and the cape stayed streaky. Painting 25 frames again
gives 25 slightly different knights.

```text
pixo asset repaint "art/knight/*.png" --part "the cape" --as "deep red wool, same folds and patches"
```

## How it works

1. **Drawings.** Every figure in the pictures is found by its transparency, so a packed sheet counts as its frames. The
   same drawing in two files is painted once.
2. **Sheets.** They are laid on as few 16:9 sheets as keep them readable, about 25 on one, because each sheet is a paid
   picture and one sheet is painted alike.
3. **The edit.** An image model changes the part on each sheet, through the same route as
   [`pixo game picture`](picture-parts.md): models, approvals and the art budget hold, and without an agent's token it
   refuses models that spend credits. Paintings are kept by their words and sheet, so a second run costs nothing.
4. **Taking over.** Each figure is lined up with its original. What surely changed teaches one rule from old to new
   colours, learnt from all frames at once, and a pixel belongs to the part when it changed as that rule says.
   The part keeps its own drawing, light and transparency and gets the new colours.
5. **Files.** Results go back under their own names. The pictures as they were stay in `art/repaint/<name>/before/`, and
   another wish for the same part starts from those. `look-N.jpg` shows every drawing before and after.

With `--redraw` the part gets another shape: the painting itself is taken over, cut from a strong background colour.

## What was tried

- **Taking the painted pixels for a new colour** left a bright rim where the outline had moved by half a pixel. The
  colour rule leaves none, and gives every frame the same red.
- **A second picture with a map of the part** would double the price. The difference alone tells the cape from the wax
  and the clasp beside it.
- **Knight, 25 drawings in 30 files, cape to red**: one picture. Named as "the cape" the model left strips behind the
  legs cream. "Also the strips of it behind the legs and the arm" got them all.
- **A pixel art figure, 14 drawings**: white hair to blond beside a silver chain, and a witch's hat to a straw
  hat, one picture each.

## Limits

- Figures that can be seen through, such as a ghost, are ambiguous: the model tints what lies behind as well.
  The command says when clearly more changed in one drawing than in the others.
- A new shape cannot leave its picture, or its cell in a packed sheet with a `.sheet.json`.
- Whatever the model leaves out stays as it was. Only looking at the sheet shows it.
- A jpg is saved again and loses a little everywhere. png and webp do not.

The modules are in `apps/daemon/src/assets/repaint/`: `figures`, `layout` and `sheet` make the sheets, `seat` lines the
edit up, `dye`, `part` and `redraw` take the part over, `repaint` runs them, `job` and `files` keep the folder.

There is no button in the app. The part has to be named and the result judged, which is the agent's work. The user asks for
it in the chat and sees it in the game.
