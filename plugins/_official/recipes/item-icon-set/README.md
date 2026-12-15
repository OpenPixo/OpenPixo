# Item icon set

Generate a matching set of inventory icons on one transparent sheet. OpenPixo
keeps the sheet and prepares individual square PNGs for your game.

## Inputs

- List `items` in reading order, left to right and then top to bottom.
  Separate names with commas, Chinese commas (`，` or `、`) or newlines.
- Choose a `grid` of `2x2`, `3x3` (default) or `4x4`. List at least one item
  and at most one per cell. OpenPixo checks the count before generation.
- Leave `style` empty to follow the game's look or describe the art you want.
- Choose an `iconSize` of 32, 64 (default), 128 or 256 pixels.
- Give the set a lowercase folder name in `setName`.

## Review the sheet

The recipe resizes the sheet to 960 × 960, slices it, and resizes each requested
icon. It checks the final pixels after any pixel-art processing. A ready
candidate can still have warnings. Check the drawings against the item list
at playing size before adopting.

Each `icon-cell` check gives the one-based `cell` and requested `item`.
An `empty` issue skips that icon. An `edge` issue keeps the icon for you to
inspect for clipping. Unrequested cells are skipped. The remaining icons
also get transparency and dimension checks.

Adopting writes the original sheet and retained icons under
`{{engine.uiRoot}}/icons/{{setName}}/`. Filenames keep their zero-based cell
indices. If the second cell is empty, the third stays `_frame-0002.png`.

## CLI

```bash
pixo recipe run openpixo/item-icon-set --input "items=coin, bell, leaf, brass key" --input grid=2x2 --input setName=starter --json --wait
pixo recipe adopt <runId> --candidate <candidateId>
```
