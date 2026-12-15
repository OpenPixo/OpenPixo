# Prompt templates

Prompts are in English; only the words that must appear on screen are in the game's language. Each prompt is one block in the labelled shape below, so the model keeps layout, look and text apart. The Style DNA is pasted whole.

Keep the prompt short. Ask for a real in-game screenshot with the chosen look, the layout for this task and concrete visible content. Keep the camera line for 2D projections.

## Style DNA

60–120 words, in this order:

1. The look in one phrase.
2. **Colour as a player sees it:** saturation and contrast, the two or three colours that dominate, what glows. No HEX codes: the model paints the whole scene from a list of swatches. A palette the user set is the exception and goes in as HEX. Large areas (ground, walls, sky) are a calmer, hue-shifted version of the main colour; full saturation is for characters, pickups, water, flowers and lights.
3. **Material and light.**
4. **Shape and outline:** characters, creatures and interactive props carry the outline; terrain tiles have none, or a thin edge of their own colour.
5. **UI:** panel material and edges, button colours and type, at the world's pixel size or outline weight.
6. Detail level, then "consistent across every screen, sprite and UI component".

The signature a fan names first goes in at full strength ("strong rim light", "neon signs reflected on wet ground"). Never write it as "restrained", "subtle" or "soft".

> Style DNA: 16-bit pixel art game, one shared pixel size, 16 px terrain tiles that join seamlessly. Colour: bright and saturated with clear contrast; calm grass greens and warm sand on the ground, full saturation kept for characters, flowers and pickups; deep teal-green shadows. Flat colour clusters with two-step shading, warm afternoon light from the top left. One-pixel dark navy outline on characters and props, none on terrain. Cream pixel-bordered panels with a chunky pixel font for menus; the HUD is bare pixel icons and numbers. Low detail on ground, detail saved for characters. Consistent across every screen, sprite and UI component.

## Avoid line

The opening line already says it is a real screenshot and not a mockup. Add one short line, trimming what does not apply:

```text
Avoid: poster or key art, design mockup, presentation board, device frame, annotations, garbled or misspelled text, logos and trademarks, characters or UI copied from existing games, watermark.
```

Templates 4–6 make boards and sheets, so they drop "design mockup, presentation board". A look that needs it adds one item: a 2D tile look that came out with perspective adds "vanishing point, receding ground"; a 3D look that came out as a drawing adds "flat 2D illustration"; a plain look that came out as a painting adds "depth of field, lens flare".

Do not forbid mobile game UI, buttons over the scene, bevelled slots or floating panels: polished commercial screens are made of them.

## 1. Key screen (the style master)

```text
A real in-game screenshot of "<title>", a <genre> <platform and era, e.g. "2025 Chinese mobile game">, exactly what a player sees on <their phone | their PC screen> mid-session: not a design mockup, no device frame, no annotations, no presentation layout. <Vertical 9:16 | Horizontal 16:9 | Square 1:1, matching Game setup>, full screen.
Camera: <for a 2D projection, the camera words from the camera table; otherwise one phrase>
<Style DNA>
Layout: <placement of the main action and its cues, e.g. "the puzzle board fills the centre with remaining moves just above it">
Content: <one reachable moment, visible pieces and counts, actors by visible features, enabled or disabled actions, exact readouts and labels in reading order>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
<Avoid line>
```

Filling it in:

- **Content is concrete.** Give consistent visible details. For example, after the first match on a twelve-card board, show two marked face-up cards, ten hidden cards, “1/6 pairs” and “9 turns left” if the player started with ten.
- **Every string that appears is listed**, inline where it appears (`stage label 第3关 3/18波`, `bottom navigation 角色 背包 主城 锻造 竞技场 with 主城 highlighted`). The model invents any string it is not given, and invents it wrong.
- **Density.** Split large crowds into groups with a count and place for each. Keep repeated pieces and symmetry when they encode the rules of a board or lane. Lead the eye to the action.
- **Size** as a share of the screen ("the hero about a tenth of the screen height"). The model draws actors about 1.5 times larger than asked. A pixel box is for a retry, not the first prompt.
- **Candidates.** They keep every line but the DNA. No candidate is passed to another as an image.

## 2. Area key image

Start template 1 with `Image 1 is the style master. Match its camera, scale, colours, outlines, materials and HUD styling.` Describe a real in-game screenshot of the new area. Update the HUD values, controls and cues to reflect the new state.

## 3. Other screen (title, pause, shop, inventory, results, battle)

```text
Image 1 is a screenshot of this game's <master screen>: match its art style, colours, UI materials, fonts and icons.
A real in-game screenshot of the <screen> screen of the same game, exactly what a player sees on <their phone | their PC screen>: not a design mockup, no device frame, no annotations. Same format as Image 1.
<Style DNA>
Layout: <where the player looks first, where the supporting details sit, where to act or return>
Content: <the specific entry state and data needed for this decision, valid actions and their availability, exact strings and example values that agree with the rules>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
<Avoid line>, a different art style from Image 1
```

## 4. UI kit board

```text
Input images: Image 1: style master
Asset type: game UI kit presentation board for "<title>", in exactly the style of Image 1
Format: horizontal 16:9, a plain backdrop that suits the look, items on a tidy grid with clear gaps
<Style DNA>
Sections: <the groups used by this stage, with the required states, icons, frames and input glyphs>
Text: the board title "<title> UI" only
<Avoid line>, a full game screen
```

## 5. Component sheet

```text
Input images: Image 1: style master — match its materials, bevel, outline and light exactly
Asset type: game UI component sheet for slicing, group: <group>
Pieces, in reading order: <1) ..., 2) ..., ...>
Arrangement: one piece per cell, whole, centred, front-facing, with wide empty margins; nothing touches a neighbour or the edge
<Style DNA>
Rules: states keep the same outline and size and change only colour, brightness or glow; buttons, panels and bars have plain centres for 9-slice stretching
Text: none
<Avoid line>, any text, glow bleeding into neighbours, background scene, cropped pieces
```

Generate with `--sheet <cols>x<rows> --names <a,b,...> --transparent --size <piece size> --image <master>`; the host cuts and keys the cells. One sheet holds 4–12 pieces.

## 6. Single component

Template 5 for one piece: `Asset type: one isolated game UI component: <name and use>, state <state>`, `Composition: centred, about 80% of the canvas, front-facing`.

## Text on images

- **What gets rendered.** Name every visible string in the concept. Show sample values only for actual readouts. Leave dynamic numbers, labels and status changes out of production backdrops and component art.
- **Length.** Prefer short labels. Allow room for actual dialogue, localization and the longest relevant value. Typeset live text in the engine.
- **Type.** HUD type is the world's type: a pixel font in pixel looks, a bold face with the characters' outline elsewhere. Never ask for text "at least N px": it makes the HUD shout.
- **Components and sheets** carry no text. A logo the model cannot spell is "a stylised logo emblem, no readable letters", and the report says the logo still needs making.

## `art/style-bible.md`

Written once after approval:

```text
Master: concept/style-<n>.png
Look: <row from looks.md>
Camera: <camera words>; player height <share>
Palette: <role> <HEX>, ... (read from the master)
Material and light: ...
Shape and outline: ...
UI frame language: ...
Text: in-engine font <name or kind>
## Style DNA
<the DNA, word for word as used for the master>
```
