# act-pixel-art examples

Made by running this recipe once through `pixo recipe run --no-game` (local, no credits) and reviewed by eye.

`knight-before.webp` is the knight from `character-turnaround/examples/knight-before.webp`. `knight-after.webp` is this recipe's own output (run on 2026-12-10 with `size=128`, result 124x128, 24 colours), enlarged 4x with nearest-neighbour only and saved as lossless WebP so the card shows the pixels. Nothing else was changed.

The first version (2026-12-09) turned the knight's red scarf brown and the whole figure pale, because the palette step kept only the most common of 256 shades. This version was made after the palette step was fixed to pick its 24 colours itself; the scarf and the shield's emblem stay red.
