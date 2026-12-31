# OpenPixo Effects

Plays effects made of timed layers in 3D space, for 2D and 3D games. An effect is one JSON file. Each layer throws pieces that live,
move, grow and are eaten away by themselves, so light, smoke, debris and sparks each come and go in their own time. One shader draws
them from maths. Painted parts are possible, not needed.

- `web/pixo-effects.ts` for Phaser 3 (`phaserEffects`), three.js (`threeEffects`) and games on a 2D canvas (`canvasEffects`). It imports nothing.
- `godot/pixo_effects.gd` for Godot 4, in 2D and 3D. It reads its noise from `pixo_effects_noise.png` beside it, which `pixo game effect` writes.
- `setups/` holds effects to start from. The sizes fit a figure 100 tall. `projectile-hit.json` belongs to `projectile.json`, `swing-hit.json` to `swing.json`.

`pixo game effect` puts a setup and the fitting player into a game and draws an effect over a picture of the game. It draws with
`web/pixo-effects.ts` itself. A test compares both players corner by corner.

The guide for agents, with every key of the file, is the [game-effects](../../skills/game-effects/SKILL.md) skill.
