# Build the first playable screen

Use the approved gameplay image as the target. Start directly on this screen for review.

## A screen with a picture

The picture is the first frame of the game. Cut it into parts and build from those. Never repaint what it already shows.

1. List what is in it in `art/picture/<screen>.json`, as the `game-key-image` skill's `references/picture-parts.md` says. `pixo game picture <screen> --list` prints how many picture edits that takes.
2. Run `pixo game picture <screen>` until it is done, and look at the images it names. It writes `public/assets/picture/<screen>/`, installs the player in `src/openpixo/picture/` and enters the screen in `src/visuals.json` in place of the draft.
3. Read `src/openpixo/picture/README.md` and write the scene with `Picture`, so that the game opens as the picture. Then make one action playable with real input, show its effect and let the player take another turn.
4. Show the comparison and the playable preview, and wait for the user to accept the look before starting another screen. The screens and moments that follow (won, lost, paused, a shop) each get their own picture first, cut the same way.

The next two sections are for a screen without a picture.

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

Draw in back-to-front order on a zoom-1 camera. Use the returned Phaser objects for gameplay. Keep labels live so text overflow can be measured. The kit registers `window.openpixoVisuals()` on the active scene. Keep it connected when replacing the starter. A report the game writes itself measures nothing, and the check then says "not measured". Rules tests alone cannot check the running game.

For a health bar, provide a `normal` track and a `fill` skin at the same size. Use `const hp = ui.bar('player-health', current / max)`, then `hp.setValue(current / max)`. The fill clips from the right. The nine-slice helper caches each skin at the design size for both Canvas and WebGL.

## Review

Run `pixo game verify --steps run --screenshot --json`. The live screen selects its target. For a cut picture it names every part that is missing or changed: put those back. Inspect the side-by-side comparison at playing size. Check readable labels and action states too. Exercise the interaction with a short input replay. Aim for 60–90 seconds total. Report any unchecked part if time runs out. A clean automatic check alone cannot establish visual fidelity.
