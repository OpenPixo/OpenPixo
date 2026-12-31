# OpenPixo Effects

Plays effects made of timed layers. An effect is one JSON file. Each layer throws painted pieces that live, move, grow and
fade by themselves, so light, debris and dust each come and go in their own time. The pictures are the game's own.

- `web/pixo-effects.ts` for Phaser 3 and other web games. `phaserEffects()` runs it in a Phaser scene. Any other engine
  gives `PixoEffects` a stage that can draw one picture.
- `godot/pixo_effects.gd` for Godot 4.
- `setups/` holds effects to start from. The sizes fit a figure about 100 pixels tall. `paint` says what each picture shows.
  `projectile-hit.json` belongs to `projectile.json`.

`pixo game effect` puts a setup and the fitting player into a game, cuts painted sheets into parts and draws an effect
over a picture of the game. It draws with `web/pixo-effects.ts` itself. A test compares both players piece by piece.

The guide for agents, with every key of the file, is the [game-effects](../../skills/game-effects/SKILL.md) skill.
