# Effects from timed layers

`pixo game effect` helps an agent build blows, explosions, spells and shots for 2D games in Phaser, in other web engines and
in Godot 4. An effect is one JSON file. Each of its layers throws small pictures, painted in the game's own style, and says
when they appear, where they fly, how they grow and when they fade.

## Why

Agents painted an effect as one strip of frames, or drew circles in code. A strip can only show its pictures one after
another: the flash came late, nothing flew, and nothing stayed behind. On 2027-01-01 the same two moments, a heavy blow in a
Godot game and a bursting bottle in a Phaser game, were built again from about a dozen painted pieces each. Both read much
stronger with the same art style, the same length and no measurable cost for drawing in the Godot game.

## What there is

| Part | Where |
| --- | --- |
| The format, its faults and its limits | `packages/contracts/src/api/game-effect.ts` |
| The players for web and Godot, and the setups | `game-sdk/openpixo-effects` (Apache-2.0, installed into the game) |
| The command | `apps/daemon/src/game/effects/`: `film` runs the player, `draw` lays its pieces over a picture, `cut` takes a painted sheet apart, with the cutter of `media generate --sheet` |
| What the command needs from the app | `GET /api/projects/:id/game/effects/kit` |
| The guide for agents, with every key | [game-effects](../skills/game-effects/SKILL.md) |

- The drawing runs the very file the web game gets, so there is no second set of rules. `player.test.ts` compares the Godot
  player with it piece by piece when `PIXO_TEST_GODOT` names an executable.
- The command reports what is measurable: faults in the file, parts nobody has painted, length, number of pieces, reach. It
  does not judge how an effect looks. That is what the drawing and a `burst` of `pixo game playtest` are for.
- The drawing is flat. It cannot know which figures stand in front, so pieces on the ground cover them there.
- Player code and effects that somebody changed are never written over.
- The setups are beginnings, not a catalogue. Add one only where agents start from the wrong place without it.
- The app has no page for effects. An agent makes them, and the user judges them in the running game.
