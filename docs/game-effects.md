# Effects from timed layers

`pixo game effect` helps an agent build blows, explosions, spells and shots for 2D and 3D games in Phaser, three.js, on a plain
canvas and in Godot 4. An effect is one JSON file. Each of its layers throws pieces into 3D space and says when they appear, where
they fly, how they grow and how they end. One shader draws them from maths. An agent stacks layers until it has what the game needs, as
one does in the particle editors of large engines. The setups are only somewhere to start.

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

## What makes it a system

| | How |
| --- | --- |
| Pieces begin at others | `of` and `when`. A child rolls dice of its own, made from its parent's seed, its layer and a count, so it does not matter in which order pieces are asked, and both players throw the same ones. All pieces of a frame move before any of them throws. At most 2500 are on the screen before such throws are left out |
| It reacts while it runs | `dials` with `by`, a target (`run.to`), shapes. Dials multiply and never set, so the file still says what the effect is |
| It has looks of its own | `looks`: the inside of one function of the shader, for WebGL 1, WebGL 2 and Godot. A look with a mistake is a soft light in the game, and an error in its console |
| It begins on a shape | `along`. Phaser and Godot read the outline of a sprite, three.js and Godot spread points over the surface of a model by area and move them with its bones |
| It has others inside | `use`. The players and the command put the inner layers in their place, so everything after that knows only layers |

Every look is a shader program of its own on the web. One program for all of them took a browser almost two seconds to make,
in the middle of the start of a game. Single ones take a tenth of that, and the browser makes them beside the game as soon as effects
are loaded. In Godot the looks share one shader, and each look of an effect's own gets a small one, made when the player enters the scene.

Trails remember their way by time, not by distance. Distances are rounded differently in both engines, so they remembered different places.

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
- What a game gives an effect while it runs has a stand-in in the drawing: dials are turned one after the other, a blade swings, an oval is
  a figure. The report says so, so that the agent knows what its game has to do.
- Before it draws, the page compiles the looks of the effect with WebGL 1 and 2 and gives back the lines with mistakes.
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
- Pieces meet the floor of the effect and nothing else: no walls, no slopes, no figures.
- In a 3D game cards fade out just above the floor of the effect. They still cut into walls and slopes.
- Phaser with the canvas renderer shows no effects, because there is no shader. Its cues still come.
