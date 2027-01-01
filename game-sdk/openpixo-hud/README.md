# OpenPixo HUD

What a game tells about a fight: numbers for a hit, and a bar or hearts for health. The game decides what happened. This only
shows it, so a fight runs the same with it and without it.

- `web/pixo-labels.ts` holds the numbers. `createCombatLabels` works out what is written, where, how big and how strong at any moment
  of the game's own time. `phaserLabels` draws that in Phaser 3.
- `web/pixo-health.ts` holds health. `createHealthView` gives the fill, what was just lost and what was just healed. `heartSockets`
  turns it into hearts. `phaserHealthBar` and `phaserHearts` draw them in Phaser 3.
- `godot/pixo_labels.gd` holds the same numbers for 2D games in Godot 4.
- `presets.json` lists the treatments with their settings, what each is good at and when it fails.
- `fixtures/` says step by step what every engine has to answer. A port is done when it gives the same.
- `preview/` is a made-up fight that always goes the same, and the page that plays it.
- `checks/` holds the small Phaser game and the type check that the tests use.

Every file in `web` and `godot` stands alone, so `pixo game hud apply` can copy one into a game. See [HUD treatments](../../docs/game-hud.md).

## Rules the numbers follow

- A hit is told once, after armour and immunity, with the health before and after. One told twice is shown once.
- `shows` says what the number means: `hp-lost`, or `raw` or `shield-lost` for a game that shows those. A hit of 7 on the last 3 health
  shows 3. A hit that costs nothing shows nothing.
- Hits of one kind on one target become one number when they come within `mergeMs` of the first. They are added first and rounded then.
- When `maxVisible` is reached, the oldest number that is not critical goes. Of two from the same moment, the one told first is older.
- `reset()` begins a new round. Nothing of the old one is left, and its hits may come again.

## Rules health follows

- The fill is always the health there is. Only the lost part lags behind it.
- Another hit while the lost part still stands makes it wait anew from the same start. A new maximum alone is no loss.
- Without health or without a maximum above zero, `known` is false and there is nothing to fill. Write `text` instead.
- Somebody with a little health left is never shown as empty: the number is rounded up, and half a heart stays.
