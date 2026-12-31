# Effects from timed layers

`pixo game effect` helps an agent build blows, explosions, spells and shots for 2D and 3D games in Phaser, three.js, on a plain
canvas and in Godot 4. An effect is one JSON file. Each of its layers throws pieces into 3D space and says when they appear, where
they fly, how they grow and how they end. One shader draws them from maths.

## Why

Agents painted an effect as one strip of frames, or drew circles in code. A strip can only show its pictures one after
another: the flash came late, nothing flew, and nothing stayed behind. The first version (2027-01-01) threw painted pieces with
their own timing instead. It read much stronger, but every effect cost pictures, light from a small painted cell turned coarse
when it crossed the screen, and all of it was flat. Shapes from maths stay sharp at every size, cost nothing, take on any colours,
and are eaten away the way effects of large games are.

## How a piece is drawn

1. **A body** in 3D: a card that faces the viewer, the floor, a wall, a dome, an arc, a beam, a trail, a stone. A 2D game sees it
   from an angle given by `flat`, a 3D game through its camera.
2. **A shape** on that body (`look`), from distances and angles.
3. **Noise** that slides over it at two speeds, from one small picture that the player works out: clouds, streaks and cell edges,
   with every grey equally often, so that eating away half of it really takes half.
4. **Colours** from dark to bright. `heat` moves the whole piece along them, so that fire turns to smoke by itself.
5. **An edge** that eats it away (`erode`), hard or soft, with a glowing rim if wanted.

Light and cover are one blend: a layer with `light` 1 adds, one with 0 covers. Bright light also hides a little of what is behind.
Plain adding made everything white where a few layers met.

## What there is

| Part | Where |
| --- | --- |
| The format, its faults and its limits | `packages/contracts/src/api/game-effect.ts` |
| The players for web and Godot, and the setups | `game-sdk/openpixo-effects` (Apache-2.0, installed into the game) |
| The command | `apps/daemon/src/game/effects/`: `effect-cli` checks and writes, `draw` plays the effect in an installed browser, `cut` takes a painted sheet apart, with the cutter of `media generate --sheet` |
| What the command needs from the app | `GET /api/projects/:id/game/effects/kit`, `POST /api/projects/:id/game/effects/draw` |
| The guide for agents, with every key | [game-effects](../skills/game-effects/SKILL.md) |

- The drawing runs the very file the web game gets, so there is no second set of rules. `player.test.ts` compares the Godot
  player with it corner by corner when `PIXO_TEST_GODOT` names an executable.
- The daemon draws, in headless Edge or Chrome, because an agent's sandbox may not start a browser. The page is offline, and the effect
  reaches it as data. Where no browser is installed the command still checks the file and says so.
- The names of looks and colours are asked from the player. They are written down in one place.
- The command reports what is measurable: faults in the file, parts nobody has painted, length, number of pieces, reach. It
  does not judge how an effect looks. That is what the drawing and a `burst` of `pixo game playtest` are for.
- The drawing is flat. It cannot know which figures stand in front, so pieces on the ground cover them there. For a 3D game it shows
  timing and colours, not the camera.
- Player code and effects that somebody changed are never written over.
- The setups are beginnings, not a catalogue. Add one only where agents start from the wrong place without it.
- The app has no page for effects. An agent makes them, and the user judges them in the running game.

## What it does not do

- Nothing bends the picture behind it, as heat over a fire does, and there is no bloom of its own. A game that has bloom gets it on its effects too.
- In a 3D game cards fade out just above the floor of the effect. They still cut into walls and slopes.
- Phaser with the canvas renderer shows no effects, because there is no shader. Its cues still come.
