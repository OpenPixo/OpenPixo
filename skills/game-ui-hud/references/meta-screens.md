---
en_name: Menu screens (character, bag, shop, upgrade)
zh_name: 二级界面（角色、背包、商店、锻造）
---

# Menu screens: character, inventory, shop, upgrade, arena

Part of the game-ui-hud skill; read its SKILL.md first. The screen's layout image, the game's style reference and the confirmed plan decide the look. This file decides how a menu screen (anything the player opens from the main screen to manage their game) is composed, built and checked so it reads as a game screen and not as a webpage.

Without a picture to match, these screens come out the same way every time: a flat dark backdrop, a title plaque top centre, one centred column or grid, rows of text buttons for tabs and filters, previous / next paging. Every rule can pass and the screen still reads as a form (暗影锻炉 run, 2026-12-06: the battle screen built from a concept image looked like a mobile game; the bag and forge screens, which had none, looked like a website).

## Decide first

What the user said or showed for a screen comes first, then the way released games of this genre and platform draw it (a mobile RPG's panels over the dimmed game scene, a retro RPG's command list, a minimal puzzle game's flat panels, a sci-fi terminal), then the defaults below. Until 2026-12-11 every menu screen had to be a place in the game's world (a chest, an anvil room, bookmark tabs); a blind test of layout images preferred the genre's usual floating panels, so that is no longer required.

| Question | Default |
| --- | --- |
| What is the target? | The screen's layout image, named in the game's notes (`AGENTS.md`) or saved as `concept/screen-<name>.png`. Match it; it is not a mood board |
| No layout image yet? | Make it before any code: `game-key-image` step 6, listed with the stage's art. Without an image model, write the composition below in words in the reply and let the user confirm it |
| Which layout? | The one its layout image shows, which follows this genre's commercial games: for most menu screens, a panel over the dimmed game scene with the top bar and navigation kept |
| What is the subject? | One thing, drawn biggest near the centre: the hero, the item being upgraded, the rival |
| Long content | Scrolls inside its panel. No previous / next buttons and no page count |
| Tabs | Along the panel's top or side, styled like the game's buttons, the selected one lit |

You decide positions, sizes, scroll behaviour and transitions to match the target. Ask first with `<question-form>` before changing the composition of a layout image the user accepted, adding a screen the plan does not have, or making new art.

## Compose the screen

Read the target image and write the composition down before building, one line per layer, back to front, with boxes as shares of the screen (`x 8–92 %, y 14–58 %`):

1. **Backdrop**: the dimmed game scene, or the scene the layout image shows, filling the screen at every aspect (cover, crop the edges). Never a flat colour.
2. **Subject**: its box, and what stands under it (a stand, a workbench, a podium).
3. **Panel**: the holder of lists and grids as the layout image draws it (a framed panel, or a shaped holder such as a book or a terminal), its box, and its inside filled edge to edge.
4. **Tabs and actions**: tabs on the panel's edge; one main action button with its cost or gain as icon + number badges; secondary actions as icon buttons.
5. **Fixed chrome**: the game's top bar and bottom navigation, the same on every screen, with the current screen's tab lit.

Then check the lines against the webpage signs below before writing code.

## Readable at a glance

- **Numbers round** the way the genre shows them: whole numbers, one decimal for percentages, large numbers in the game's unit (`1.2万`, `12.8K`).
- **Changes are shown, not written**: `+12` in green beside the stat, an arrow between before and after icons, not "Attack 35.93 → 36.12".
- **Details float beside the item** as a small card with its actions, clamped inside the screen, closed by tapping elsewhere. No full-screen form and no new screen for one item.
- **Empty states keep the panel**: an empty grid shows its empty slots, not a sentence on a blank page.

## Build it

- **One builder per screen.** Each screen lays out its own subject, panel and actions to match its layout image. A shared helper may draw panels, slots, badges and buttons, never paint a flat full-screen rectangle in place of the game scene.
- **Panels from the art**, 9-slice where they stretch (`nineslice` in Phaser, `NinePatchRect` in Godot, sprite borders in Unity), with the grid laid out inside their inner margins.
- **Scrolling lists**: Phaser, a `Container` under a `GeometryMask` of the panel's inner box, moved by drag and wheel with clamping and a short ease; Godot, a `ScrollContainer` inside the panel's `NinePatchRect`; Unity, a `ScrollRect` with a `RectMask2D`.
- **Grids** keep the inventory-grids rules ([inventory-grids.md](inventory-grids.md)): icon first, selection unmistakable, rarity by tint and shape.
- **Transitions** between screens are short (150–250 ms slide or fade) and the main screen keeps running behind when the game is idle or real-time.

## Webpage signs

The screen is not done while any of these is true, unless the user asked for it or this game's genre clearly draws the screen that way; then say which in the reply:

- A flat colour backdrop with nothing of the game behind the content.
- Unstyled text buttons or links, or previous / next buttons with a page count.
- Buttons that are only words where an icon would read, or costs written as text away from the button.
- Long decimals.
- The subject small, or a large area of the screen empty.

## Verify against the target

Capture each screen at the game's display size and compare it with its layout image side by side:

```text
pixo game verify --steps run --screenshot --viewport 540x960 --compare concept/screen-bag.png --json
```

Open the comparison image the report names (`comparison.image.path`) with `pixo look <path> --question "..."` (text-only runs; otherwise open the image yourself). Ask three questions before any detail: what does the eye land on first in each half; is the right half the same layout with the same subject, panel and tabs; does any webpage sign above hold. Fix composition before spacing, font sizes and colours. To reach a screen that needs taps, use `pixo game playtest` with a script that opens it and captures it, then compare that frame the same way.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Building the screen from the plan's element list | Building it from its layout image, the list only as a checklist |
| A flat colour page with a form on it | The dimmed game scene behind a styled panel, as the layout image shows |
| Previous / next paging | A panel whose grid scrolls |
| "Enhance" text button with "Gold 30 / 104" above it | A big hammer button with 🪙30 and 💎1 badges on it |
| Comparing against a thumbnail of the target in a grid of screens | The target and the capture side by side at the same size |
