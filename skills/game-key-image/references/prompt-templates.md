# Prompt templates

Prompts are in English; only the words that must appear on screen are in the game's language. Keep each prompt short and in the labelled shape below, so the model keeps layout, look and text apart. What works is the opening line (a real in-game screenshot), the chosen look, and concrete content.

## Style DNA

A short paragraph, roughly in this order:

1. The look in one phrase.
2. **Colour as a player sees it:** how saturated, how contrasty, the two or three colours that dominate, what glows. Use words, since a list of HEX codes makes the model paint the scene from swatches; a palette the user set is the exception. Large areas (ground, walls, sky) are calmer; the strongest colour is for characters, pickups and lights.
3. **Material and light.**
4. **Shape and outline**, and what goes without one, usually terrain.
5. **UI:** panel material and edges, button colours and type, at the world's pixel size or outline weight. What only one panel has, such as a crest, stays out: from here it would spread to every plate.
6. How detailed, then "consistent across every screen, sprite and UI component".

The signature a fan would name first goes in at full strength ("strong rim light", "neon signs reflected on wet ground"), on the play layer.

> Style DNA: 16-bit pixel art game, one shared pixel size, terrain tiles that join seamlessly. Colour: bright and saturated with clear contrast; calm grass greens and warm sand on the ground, full saturation kept for characters, flowers and pickups; deep teal-green shadows. Flat colour clusters with two-step shading, warm afternoon light from the top left. One-pixel dark navy outline on characters and props, none on terrain. Cream pixel-bordered panels with a chunky pixel font for menus; the HUD is bare pixel icons and numbers. Low detail on ground, detail saved for characters. Consistent across every screen, sprite and UI component.

## 1. Key screen (the style master)

```text
A real in-game screenshot of "<title>", a <genre> <platform and era, e.g. "2025 Chinese mobile game">, exactly what a player sees on <their phone | their PC screen> mid-session: not a design mockup, no device frame, no annotations, no presentation layout. <Vertical 9:16 | Horizontal 16:9 | Square 1:1, matching Game setup>, full screen.
Camera: <for a 2D projection, the words from the camera table; otherwise one phrase>
<Style DNA>
Layout: <where the main action sits and where its cues are, e.g. "the puzzle board fills the centre with remaining moves just above it">
Content: <one reachable moment: visible pieces and counts, actors by visible features, enabled or disabled actions, exact readouts and labels in reading order>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
Avoid: poster or key art, garbled or misspelled text, logos and trademarks, characters or UI copied from existing games, watermark.
```

- **Concrete content.** After the first match on a twelve-card board that started with ten turns, that is two marked face-up cards, ten hidden cards, "1/6 pairs" and "9 turns left".
- **List every string** where it appears (`stage label 第3关 3/18波`, `bottom navigation 角色 背包 主城 锻造 竞技场 with 主城 highlighted`). The model invents any string it is not given, and gets it wrong.
- **Split a crowd into groups**, each with a rough count and place.
- **Size** as a share of the screen, a little smaller than you want: the model tends to draw actors larger than asked. A pixel box makes it draw a box, so save that for a retry.
- **Candidates** share every line except the DNA.
- **Avoid line:** one short line. Add an item only for a fault you saw, such as "vanishing point, receding ground" for a tile look that came out with perspective, or "flat 2D illustration" for a 3D look that came out as a drawing. Buttons over the scene, bevelled slots and floating panels are what polished commercial screens are made of; leave them allowed.

## 2. New area

Template 1, opened with `Image 1 is the style master. Match its camera, scale, colours, outlines, materials and HUD styling.` Describe the new area and bring the readouts up to date.

## 3. Other screen (title, pause, shop, inventory, results, battle)

```text
Image 1 is a screenshot of this game's <master screen>: match its art style, colours, UI materials, fonts and icons.
A real in-game screenshot of the <screen> screen of the same game, exactly what a player sees on <their phone | their PC screen>: not a design mockup, no device frame, no annotations. Same format as Image 1.
<Style DNA>
Layout: <where the player looks first, where the supporting details sit, where to act or return>
Content: <the state and data needed for this decision, valid actions and their availability, exact strings and example values that agree with the rules>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
Avoid: <as template 1>, a different art style from Image 1.
```

## 4. UI component sheet

```text
Image 1 is the style master: match its materials, bevel, outline and light exactly.
A game UI component sheet for slicing: <group>
Pieces, in reading order: <1) ..., 2) ..., ...>
One piece per cell, whole, centred, front-facing, with wide empty margins.
<Style DNA>
States keep the same outline and size and change only colour, brightness or glow. Pieces that stretch have plain centres.
Avoid: any text, glow bleeding into neighbours, background scene, cropped pieces.
```

Generate with `--sheet <cols>x<rows> --names <a,b,...> --transparent --size <piece size> --image <master>`; the host cuts and keys the cells. For a piece the player looks at most (the main button, the dialogue box), use the same prompt for that one piece alone.

## Text on images

- A concept shows the real labels and sample values of its moment. Production backdrops and component art carry no changing text: the engine sets numbers, labels and body text, with room for the longest value and other languages.
- HUD type is the world's type: a pixel font in pixel looks, a bold outlined face elsewhere. Asking for text "at least N px" makes the HUD shout.
- A logo the model cannot spell is "a stylised logo emblem, no readable letters", and the report says the logo still needs making.

## `art/style-bible.md`

Written once after approval:

```text
Master: concept/style-<n>.png
Look: <row from looks.md>
Camera: <camera words>; player height <share>
UI frame language: ...
Text: in-engine font <name or kind>
Palette: <role> <HEX>, ... (read from the master, for text, bars and shapes the engine draws)
## Style DNA
<the DNA, word for word as used for the master>
```
