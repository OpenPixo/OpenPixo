---
en_name: Menu screens (character, bag, shop, upgrade)
zh_name: 二级界面（角色、背包、商店、锻造）
---

# Menu screens: character, inventory, shop, upgrade, arena

Part of the game-ui-hud skill; read its SKILL.md first. The screen's layout image, the game's style reference and the confirmed plan decide the look. This file decides how a menu screen (anything the player opens from the main screen to manage their game) is composed, built and checked so it reads as a game screen and not as a webpage.

A row of buttons can match an element list while hiding the player's choice. Establish the entry state, decision, data sources and return path before composing the screen.

## Decide first

Follow the user's brief, actual game rules and accepted layout. Genre conventions can help arrange the content, such as a floating panel over a dimmed scene or a compact command list. Include only the controls the current player can use or needs to understand.

| Question | Default |
| --- | --- |
| What is the target? | The screen's layout image, named in the game's notes (`AGENTS.md`) or saved as `concept/screen-<name>.png`. Match it; it is not a mood board |
| No layout image yet? | For a new planned screen, follow `game-key-image` step 6 with the stage's art. Use a short written composition when image generation is unavailable. For a small change to an existing screen, preserve its layout |
| Which layout? | Match the target's hierarchy. Keep the important choice and its consequence together at the target screen size |
| What is the subject? | The information that decides the action, e.g. the selected item, a comparison or a result |
| Long content | Scrolls inside its panel. No previous / next buttons and no page count |
| Tabs | Along the panel's top or side, styled like the game's buttons, the selected one lit |

Preserve approved composition and scope. Ask with `<question-form>` when a proposed change needs a decision. Follow the host's art list, budget and approval rules for new images.

## Compose the screen

Use the target or written composition to plan applicable layers, back to front, with boxes as shares of the screen (`x 8–92 %, y 14–58 %`).

1. **Backdrop**: the dimmed game scene, or the scene the layout image shows, filling the screen at every aspect (cover, crop the edges). Never a flat colour.
2. **Subject**: its box, and what stands under it (a stand, a workbench, a podium).
3. **Panel** holds lists and grids inside the target's frame. Preserve visible capacity, including empty slots.
4. **Tabs and actions** expose actual choices. Keep each cost near its action. Dim locked actions and show what unlocks them.
5. **Navigation** keeps shared controls in consistent positions where applicable. Show a close control only when the player can dismiss this screen. Restore the previous selection on return.

Then check the lines against the webpage signs below before writing code.

## Readable at a glance

- **Numbers.** Abbreviate large totals (`1.2万`, `12.8K`) only when rounding preserves the decision. Show exact prices and amounts at affordability thresholds.
- **Changes.** Show a signed difference like `+12` or a labelled before/after comparison. Keep enough precision to see a real change.
- **Details float beside the item** as a small card with its actions, clamped inside the screen, closed by tapping elsewhere. No full-screen form and no new screen for one item.
- **Empty states keep the panel**: an empty grid shows its empty slots, not a sentence on a blank page.

## Build it

- **One builder per screen.** Each screen lays out its own subject, panel and actions to match its layout image. A shared helper may draw panels, slots, badges and buttons, never paint a flat full-screen rectangle in place of the game scene.
- **Panels from the art**, 9-slice where they stretch (`nineslice` in Phaser, `NinePatchRect` in Godot, sprite borders in Unity), with the grid and the words laid out in their free middle (the Godot and Phaser starters have a plate that does it, `pixo asset plate <pictures>` measures it for others).
- **Scrolling lists**: Phaser, a `Container` under a `GeometryMask` of the panel's inner box, moved by drag and wheel with clamping and a short ease; Godot, a `ScrollContainer` inside the panel's `NinePatchRect`; Unity, a `ScrollRect` with a `RectMask2D`.
- **Grids** keep the inventory-grids rules ([inventory-grids.md](inventory-grids.md)): icon first, selection unmistakable, rarity by tint and shape.
- **Transitions** use a short slide or fade (150–250 ms) when appropriate. Follow the game's pause rules and consume the triggering input so it cannot activate the next screen.

## Webpage signs

Check these signs against the accepted layout and player task. Keep intentional choices that support the game.

- A flat colour backdrop with nothing of the game behind the content.
- Unstyled text buttons or links, or previous / next buttons with a page count.
- Buttons that are only words where an icon would read, or costs written as text away from the button.
- Unnecessary precision that hides the important difference.
- The key decision is hard to find or crowded out by decoration.

## Verify against the target

Compare each affected screen at its display size with its target when one exists. This example assumes a portrait web game opening directly on its inventory.

```text
pixo game verify --steps run --screenshot --viewport 540x960 --compare concept/screen-bag.png --json
```

Inspect `comparison.image.path` directly or use `pixo look <path> --question "..."` (text-only runs on OpenPixo credits only). For a menu reached by input, open and capture it with a `pixo game playtest` script on supported engines. Check the main subject, available actions and visible state before spacing and colour. Verify one action takes effect once. Where available, test cancellation and check which state is restored.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Treating the layout image as gameplay data | Match the composition and bind values and actions to live state |
| A flat colour page with a form on it | The dimmed game scene behind a styled panel, as the layout image shows |
| Previous / next paging | A panel whose grid scrolls |
| Showing a price without the player's available amount | Show the exact cost on the action and the relevant balance nearby |
| Comparing against a thumbnail of the target in a grid of screens | The target and the capture side by side at the same size |
