# Build the first playable screen

Use the approved gameplay image as the target. A new Phaser project may have an editable draft in `src/visuals.json`. Check it against the picture before writing scene code. Replace the suggested positions, sizes and filenames with the real ones. A draft does not order any art.

First break the target into layers, as the `game-key-image` skill's screen breakdown (拆图) says, and build the inventory from its rows: one component per backdrop, sprite, frame, ornament, effect and lettering image.

1. Place the illustrated background, player and one opponent at the scale and anchors in the picture. Preview this layer.
2. Add the complete HUD and one illustrated action. In a deckbuilder, assemble a card from its illustrated frame, artwork, cost orb and live labels. Include health bars, intent and resource indicators, and button states. Preview the result.
3. Make one action playable with real input, show its effect and let the player take another turn. Start directly on this screen for review.
4. Show the actual comparison and playable preview. Wait for the user to accept the look before starting another screen. Then add the reward screen, the branching map and finally the other systems. Give each screen its own target and breakdown when it is ready.

## Inventory

The design size must match Phaser's game size. Bounds are `[left, top, width, height]` in that coordinate system. Target paths are relative to the game root. State paths are relative to `public/`. Use separate skin files for interaction states. For example, one screen with two components looks like this.

```json
{
  "version": 1, "width": 1280, "height": 720,
  "screens": [{
    "id": "combat", "target": "concept/combat.png",
    "components": [
      { "id": "reef", "bounds": [0,0,1280,720], "fit": "cover", "states": { "normal": "art/reef.png" } },
      { "id": "end", "kind": "button", "bounds": [1022,574,204,78], "fit": "nine",
        "slice": [16,16,16,16], "states": {
          "normal": "art/end.png", "hover": "art/end-hover.png",
          "pressed": "art/end-pressed.png", "disabled": "art/end-disabled.png"
        } }
    ]
  }]
}
```

- Use `contain` for whole illustrations and actors. Use `cover` for a cropped background or art window. Both keep proportions. Use `exact` only when the aspect ratios match within 2%.
- Use `nine` to stretch the middle of a panel or control. Margins are in source pixels, ordered left, top, right, bottom. Keep button states the same size.
- A horizontal strip can set `"frames": 6, "idle": 3, "fps": 6`. Only those first three frames should be grounded. Verification checks their opaque baseline, allowing 3% of frame height or two pixels. Keep jumps out of the idle prefix.
- Only list components required in the reviewed view. Each instance has a distinct ID. Reuse files for repeated skins. Keep future components in `deferred` until their screen has a target. Move the relevant entries into that screen then.

## Connect the running scene

```ts
import { mountVisuals, preloadVisuals } from './visual-kit';

// In Scene.preload()
preloadVisuals(this, 'combat');

// In Scene.create()
const ui = mountVisuals(this, 'combat');
ui.draw('reef');
const end = ui.button('end', () => this.endTurn());
ui.label('end', 'End turn', { fontSize: '22px' });
end.setEnabled(true);
```

Draw in back-to-front order on a zoom-1 camera. Use the returned Phaser objects for gameplay. Keep labels live so text overflow can be measured. The kit registers `window.openpixoVisuals()` on the active scene. Keep it connected when replacing the starter. Rules tests alone cannot check the running game.

For a health bar, provide a `normal` track and a `fill` skin at the same size. Use `const hp = ui.bar('player-health', current / max)`, then `hp.setValue(current / max)`. The fill clips from the right. The nine-slice helper caches each skin at the design size for both Canvas and WebGL.

## Review

Run `pixo game verify --steps run --screenshot --json`. The live screen selects its target. Inspect the one side-by-side comparison at playing size and go through the breakdown row by row: matching, different or dropped. Check readable labels and action states too. Exercise the interaction with a short input replay. Aim for 60–90 seconds total. Report any unchecked part if time runs out. A clean automatic check alone cannot establish visual fidelity.
