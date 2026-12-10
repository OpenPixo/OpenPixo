# Prompt templates

Prompts are in English; only the words that must appear on screen are in the game's language. Each prompt is one block in the labelled shape below, so the model keeps layout, look and text apart. The Style DNA is pasted whole.

Key screens and other screens are written short: say it is a real in-game screenshot, give the look, the genre's usual layout and concrete content, and little else. Why: in a blind test on 2026-12-11 (暗影锻炉, Nano Banana 3, 6 pairs), this shape beat the earlier long template (camera rules, pixel boxes, HUD rules, a long Avoid list that forbade mobile game UI, menus drawn as places in the world) on layout 5 to 1 and overall 2 to 0 with 4 ties; more rules gave plainer pictures. The camera line stays for 2D projections, which that test did not cover.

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
Layout: <the genre's usual arrangement in one phrase, e.g. "like a typical polished commercial idle RPG: the battle on the upper half, gear and buttons on the lower half">
Content: <one paragraph: the moment, what fills the screen with counts, each actor by visible features, the world's pieces, then every HUD item with the exact text it shows, in reading order>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
<Avoid line>
```

Filling it in:

- **Content is concrete.** Names, numbers and objects, not rules: "a red-bearded barbarian with a huge axe swinging at 3 skeleton warriors, damage numbers -1.2万", "gold 318.9万 and diamonds 6840 each with a +".
- **Every string that appears is listed**, inline where it appears (`stage label 第3关 3/18波`, `bottom navigation 角色 背包 主城 锻造 竞技场 with 主城 highlighted`). The model invents any string it is not given, and invents it wrong.
- **Density.** Over about 30 of one thing goes in separate groups, each with its count and place. Paired things differ in size, height or side; nothing appears twice at mirrored positions. The layout leads the eye to where the moment happens.
- **Size** as a share of the screen ("the hero about a tenth of the screen height"). The model draws actors about 1.5 times larger than asked. A pixel box is for a retry, not the first prompt.
- **Candidates.** They keep every line but the DNA. No candidate is passed to another as an image.

## 2. Area key image

Template 1, with `Image 1 is the style master: match its camera, scale, colour, outlines, materials and HUD exactly.` first, `A real in-game screenshot of the same game in a new area`, and the new area's Content. The HUD part of Content is copied from the master's prompt.

## 3. Other screen (title, pause, shop, inventory, results, battle)

```text
Image 1 is a screenshot of this game's <master screen>: match its art style, colours, UI materials, fonts and icons.
A real in-game screenshot of the <screen> screen of the same game, exactly what a player sees on <their phone | their PC screen>: not a design mockup, no device frame, no annotations. Same format as Image 1.
<Style DNA>
Layout: like a typical polished commercial <genre> <screen>: <its usual arrangement from screen-layouts.md, e.g. "one large floating panel over the dimmed game scene; the top bar and bottom navigation stay">
Content: <title, tabs, the items with counts, levels and quality colours, the selected item's detail card, buttons with their costs, every string exactly>
All on-screen text in <the game's language>. An original game: no real game names, characters or logos.
<Avoid line>, a different art style from Image 1
```

## 4. UI kit board

```text
Input images: Image 1: style master
Asset type: game UI kit presentation board for "<title>", in exactly the style of Image 1
Format: horizontal 16:9, a plain backdrop that suits the look, items on a tidy grid with clear gaps
<Style DNA>
Sections: colour swatches with their HEX; buttons in normal, hover, pressed and disabled; a large panel, a popup with a title bar and close button, a dialogue box with a name plate; health and progress bars, empty and full; 8 item or function icons; slot frames in 5 rarities; tabs, a toggle, a slider, a checkbox; key and gamepad prompt glyphs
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

- **What gets rendered.** Every string on the screen is given; with a cap the model fills the rest with made-up labels. A HUD the genre reads in numbers (tactics HP, moves left, race position) gets them.
- **Length.** Labels stay short (Chinese, Japanese and Korean about six characters), except one dialogue, chat or message sentence of up to 12. Real text is typeset in the engine.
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
