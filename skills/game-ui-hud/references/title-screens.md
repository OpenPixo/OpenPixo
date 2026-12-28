---
en_name: Title screens
zh_name: 标题画面
---

# Title screens

Read the parent `game-ui-hud` skill first. The brief, confirmed plan and style reference determine the entry action, appearance and supported inputs.

## Decide first

| Question | Default |
| --- | --- |
| Press-start screen? | Only on consoles or when there is a save to load and an intro to play. A web or desktop game goes straight to the menu |
| Menu items | A single Start action is enough when there is no other choice. Include Continue for a loadable save, Settings if implemented and Quit only where quitting is supported |
| Intro | A logo reveal of 1–2 s that any input skips. No studio splash unless the user asks |
| Music | Start the title theme on frame 0 when unlocked; on web browsers where WebAudio starts locked, hook `sound.once('unlocked', ...)` / first gesture so autoplay locks never throw |
| Key art and logo | Reuse project art. For missing art follow the host's stage, budget and approval rules |

Keep the approved scope. Ask with `<question-form>` if adding a save-slot screen, attract-mode demo or credits roll requires a decision.

## Compose the screen

Write the composition down before building, in one line per layer, back to front:

1. **Background**: the world or a scene, filling the frame at every aspect ratio (cover, not contain; crop the edges, never letterbox the art).
2. **Mid layers**: one or two parallax layers or the characters, which carry the idle motion.
3. **Logo**: the largest element, usually in the upper third or on the side opposite the characters.
4. **Menu** places the available actions in the lower third or under the logo. A touch screen may use one large illustrated button. For several choices, align labels. How they answer the mouse and keys is in [menu-feel.md](menu-feel.md).
5. **Corner** can carry an existing version or build number inside the safe margin.

Keep a quiet area behind the menu: darken or blur only that region of the art, not the whole screen.

## The order things appear

| Time | What happens |
| --- | --- |
| 0 ms | Background visible, music starts. Never a blank or white frame first: preload title assets before the scene draws |
| 0–800 ms | Logo reveals (fade and scale from about 90 %, or a slide); parallax already moving |
| 600–1000 ms | Menu items fade in, top to bottom, 60–80 ms apart |
| Input during the reveal | Finish the reveal and focus the first available item. Consume that input to prevent accidental activation |

Selecting an item plays the confirm sound, gives a short flash or scale on that item, and fades to black (200–400 ms) before the next scene loads. Back from Settings returns focus to Settings.

## Build it

- **Godot 4:** a `Control` scene with `TextureRect`s set to `STRETCH_KEEP_ASPECT_COVERED` for the background, `Parallax2D` or animated nodes for layers, and a `VBoxContainer` of flat `Button`s with a theme that removes the default boxes. Animate the entrance with one `Tween` chain; `grab_focus()` on the first item, so that keys start there. Hide Quit on the web export (`OS.has_feature("web")`).
- **Phaser 3:** a `Title` scene that loads its assets in the `Boot` or `Preload` scene so `create` draws the full frame at once. Size the background with `Math.max(width / img.width, height / img.height)` for cover. Text items with one shared selection index; keyboard, gamepad and `pointerover` all set it. `this.cameras.main.fadeOut(300)` then start the next scene on `camerafadeoutcomplete`.
- **Unity 6:** a Canvas with the background `Image` and an Aspect Ratio Fitter set to Envelope Parent, TextMeshPro buttons with transparent target graphics and a colour or scale transition, `EventSystem.firstSelectedGameObject` set to the top item. Hide Quit under `#if UNITY_WEBGL`.
- **Web and Three.js:** let the live 3D scene or animated 2D canvas be the background (e.g. a slow camera orbit), await `document.fonts.ready` before drawing the logo/menu into the in-canvas 2D HUD layer (`CanvasTexture` in Three.js or 2D screen-space pass), hit-test pointer hover/clicks in canvas coordinates, and share one `selectedIndex` across pointer, keyboard and gamepad (no HTML `<button>` overlays).

When saves are supported, show Continue only for a loadable save. Check that it restores the saved state. Confirm before overwriting an existing save.

## Verify in a playtest

After the parent's `pixo game verify` step, capture startup, the settled screen and any skippable reveal. Exercise the actual entry control. On touch, tap the rendered target. The following example assumes keyboard support and at least two entries.

```json
[
  {"capture": "first-frame"},
  {"wait": 1200},
  {"capture": "settled"},
  {"key": "ArrowDown", "press": true},
  {"wait": 150},
  {"capture": "second-item"},
  {"key": "Enter", "press": true},
  {"wait": 600},
  {"capture": "after-select"}
]
```

Check for a blank first frame, clipped art and lost focus at the target sizes. Verify that one activation enters the intended scene once. If Continue exists, test both with and without a usable save. Compare the settled frame with the planned composition. Replay the applicable inputs on Godot 4 or web. Test Unity by hand.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Background letterboxed or stretched | Cover the frame and crop edges |
| A white or empty frame before the art loads | Preload, then draw the full frame at once |
| Quit in a browser build | Hide it on the web |
| Continue starts a new game, or appears with no save | Shown only with a save, and loads it |
| The intro cannot be skipped | Any input finishes it |
| A whole-screen dark overlay to make the menu readable | Darken only the region behind the menu |
