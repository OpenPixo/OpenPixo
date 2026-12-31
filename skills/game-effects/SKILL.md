---
name: game-effects
en_name: Effects from timed layers
zh_name: 分层特效
description: "Build visual effects that have weight: blows, weapon swings, explosions, spells, lightning, beams, shots, weapon trails, fire, auras, portals, heals, pickups, deaths. Stack layers of particles in 3D space, each with its own timing, drawn by a shader in the game's own colours: flash, light, shockwave, smoke, debris, sparks, what stays behind. Particles can throw particles, follow a blade or an outline, and react while the game runs. With ready setups, a player for Phaser, three.js, plain canvas and Godot games in 2D and 3D, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
en_description: "Build visual effects that have weight: blows, weapon swings, explosions, spells, lightning, beams, shots, weapon trails, fire, auras, portals, heals, pickups, deaths. Stack layers of particles in 3D space, each with its own timing, drawn by a shader in the game's own colours: flash, light, shockwave, smoke, debris, sparks, what stays behind. Particles can throw particles, follow a blade or an outline, and react while the game runs. With ready setups, a player for Phaser, three.js, plain canvas and Godot games in 2D and 3D, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
zh_description: "制作有分量的画面特效：重击、挥砍、爆炸、法术、闪电、光束、子弹、武器拖尾、火焰、光环、传送门、治疗、拾取、死亡。在三维空间里叠加粒子图层，每层有自己的时间，用着色器按游戏自己的配色画出来：闪光、光照、冲击波、烟、碎块、火星、留下的痕迹。粒子可以再发射粒子，可以跟随刀刃或轮廓，也能随游戏实时变化。自带现成配方，提供 Phaser、three.js、普通画布和 Godot（2D 与 3D）的播放代码，`pixo game effect` 会把特效画在游戏截图上。做任何特效或粒子之前，以及特效显得弱、平、慢半拍或廉价时使用。"
triggers:
  - visual effects
  - vfx
  - particles
  - explosion
  - spell effect
  - hit effect
  - weapon swing
  - projectile trail
  - beam
  - aura
  - portal
  - shockwave
  - 特效
  - 粒子
  - 爆炸
  - 法术特效
  - 打击特效
  - 刀光
  - 拖尾
  - 光束
  - 光环
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: The explosions in my game look weak. Make them feel like something really blew up, in the style of the game.
  example_prompt_i18n:
    zh-CN: 我游戏里的爆炸看起来很弱。让它像真的炸开一样，并保持游戏的画风。
---

# Effects from timed layers

A strong effect is several things at once, and each has its own time. The flash is there on the frame of the hit and gone
a tenth of a second later. Light falls on the ground. Pieces fly, fall and bounce. Smoke rolls out and is eaten away. A mark
stays. One strip of frames cannot do that, and squares and circles drawn in code do not look like anything.

So an effect here is one file of layers in 3D space, as in the effect editors of the large engines. Each layer throws pieces
onto a body (a card, the floor, a wall around the spot, a blade's arc, a beam, a trail), and one shader draws them: a shape,
noise that slides over it, colours from dark to bright, and an edge that eats it away. Nothing has to be painted. A 2D game
sees that space from its own angle, a 3D game walks around in it.

## Way of working

1. **Look at the moment first.** Film it in the running game with a `burst` of `pixo game playtest`, and find the frame on
   which it counts: the hit, the landing, the cast. What does the player have to feel, and how rare is it?
2. **Start from a setup**: `pixo game effect add <setup> --as <name>`. It writes the file and puts the player into the game.

   | Setup | For |
   | --- | --- |
   | `heavy-hit` | A blow, stomp, landing, falling thing: whatever strikes the ground or a body |
   | `swing` | A blade, claw or tail that sweeps through the air. `<name>-hit` is where it cuts somebody |
   | `explosion` | Whatever bursts: a bomb, a barrel, a spell, a jackpot |
   | `projectile` | Whatever flies, with its trail. `<name>-hit` is where it strikes |
   | `lightning` | Whatever strikes from above or jumps from one thing to the next |
   | `cast` | A circle that gathers power, then lets it go |
   | `heal` | A blessing, level-up, shield: whatever is good and rises around somebody |
   | `pickup` | A coin, a key, a small reward |
   | `fire` | Whatever burns until the game stops it |
   | `death` | Somebody who falls apart and is gone |
   | `beam` | Whatever gathers and then pours out in a line, as long as the game holds it |
   | `weapon-trail` | The light a real blade, bat or fist of the game leaves along its way |
   | `aura` | Whatever burns or shines off the outline of somebody: rage, a blessing, a curse |
   | `portal` | A gate that opens, turns and closes |
   | `meteor` | Something that falls out of the sky, drags its fire and bursts where it lands |
   | `firework` | A shell that rises and bursts into stars with ways of their own |

   They are beginnings, not a list to choose from. Take layers out, add your own, change every number, and build what this game needs
   from the same parts: see [Building your own](#building-your-own).
3. **Make it this game's.** Give it the colours of this world, five from dark to bright under `colours`, and one main colour
   for each effect: what heals, what burns and what is the enemy's can be told apart by it. `style` gives a pixel-art or
   flat-coloured game its own way of drawing. Set `flat` to the game's angle.
4. **Draw it over the game and look**: `pixo game effect <name> --over <frame of the playtest> --at x,y` draws twelve of its moments.
   Sizes are for a figure 100 pixels tall. `play()` takes a size, and so does `--size`. `--to x,y` gives a beam its target and
   `--set charge=0..1` turns a dial. Change the file and look again. Two or
   three rounds make most of the difference.
5. **Play it at the moment that counts**, take the old effect out, and film that with a `burst` of 0.5 seconds. Compare it with
   the film of step 1. In the game the figures move, the camera shakes and other effects run too.

## What makes it strong

- **It hits on the first frame.** The brightest, largest moment comes within the first tenth of a second. Then it only fades:
  the flash first, then the shockwave, then the sparks, the smoke and the last small dots.
- **White is for the moment of impact.** Two or three frames may be far too bright, then the light is gone at once and leaves clean shapes
  in their colour. Bright all over looks cheap and hides what happens.
- **Wind-up, hit and what stays are cut apart.** What gathers is gone when it strikes. A shot is told in full: a flash where it leaves, a way
  one can follow, a blow where it lands.
- **Few tones, clearly apart.** A blade is a white edge, then its colour, then a dark torn tail. Light glows around a shape and does
  not blur it. Give `colours` a really dark first and a really strong middle, or all of it turns into one pale glow.
- **Dark makes light.** A soft dark layer under a glow lets it shine on any ground. Fire needs its smoke. A hit is as much dark as
  bright: dark spikes behind the star, black shards among the sparks.
- **The light dies first, the shape stays.** An arc is white for three frames, then it stands there in its darkest colour and is torn
  apart from its old end. `heat` falls early, `erode` works late.
- **One thing leads.** Something sharp and bright shows where it hits, as large as it really hits. Everything else is
  softer and darker. Fewer, clearer shapes beat many see-through ones on one spot.
- **Things are eaten away, they do not go pale.** `erode` tears smoke, rings and blades apart. `fade` alone looks like a picture
  that is switched off.
- **It has weight.** Pieces shoot out and are braked by the air (`speed` with `drag`), stones fall and bounce, smoke rises.
- **The shape says what it is.** What harms has points and edges, what heals is round and rises, what holds somebody closes
  around them.
- **It is as strong as the moment is rare.** A small hit that happens every second is a flash, a few sparks and nothing more.
  One must still see who was hit and how they react.

## Building your own

When no setup comes near, tell the effect to yourself as things that follow from each other, and give each of them a layer: what
carries it, what it drags behind, what it throws off, what happens where it strikes, what is left. Five things make that possible.

**1. Pieces begin at other pieces.** `of` names a layer, and each piece of that layer throws pieces of this one.

```json
{ "layers": [
  { "name": "shard", "look": "solid", "colour": "ice", "count": 6, "angle": [0, 360], "rise": [50, 80], "speed": [250, 400],
    "gravity": 900, "bounce": 0.4, "life": 1.2, "size": [14, 26] },
  { "of": "shard", "look": "streak", "mesh": "trail", "colour": "ice", "size": 8, "high": 70 },
  { "of": "shard", "when": "lands", "look": "puff", "colour": "dust", "size": 40, "life": 0.4, "erode": [[0, 0], [1, 1]] },
  { "of": "shard", "when": "ends", "look": "mote", "colour": "ice", "count": 4, "angle": [0, 360], "speed": [40, 120], "life": 0.3, "size": 10 }
] }
```

| Key | Meaning |
| --- | --- |
| `of`, `when` | The `name` of the other layer, and the moment: `born` (with `every` again and again while that piece lives), `lands`, `ends`. `at` counts from there. After a weaker bounce they are smaller |
| `follows` | With `of` it stays on that piece. Without a `life` of its own it goes through its curves with that piece and ends with it |
| `mesh: "trail"` | With `of` a ribbon behind each piece: `size` wide, at most `high` long and `keep` seconds old |
| `carry`, `aimed` | Keeps this share of that piece's speed; turned where that piece flies |
| `breaks` | On the layer that flies: its pieces end where they land |
| look `none` | Is not seen and only carries others: a spot that wanders, a crater that goes on burning for 3 seconds |

Cues take `of` and `when` too: a sound each time a stone lands.

**2. It reacts while it runs.** `dials` are values that the game turns: `{ "charge": 0 }`. A layer follows them with `by`, which multiplies
its own values by a curve over the dial: `"by": { "charge": { "size": [[0, 0.2], [1, 1]], "count": [[0, 0], [1, 2]] } }`. Speed of a car,
health of a boss, heat of a gun, how far a door is open. Curves, forces, arcs and `bright`, `light`, `points`, `thin`, `edge`, `rim`, `warp`
and `split` change at once, the rest with the next pieces it throws. With `there` set to true a layer begins at what the game points it at, and a `beam` ends there.

**3. It has looks of its own.** `looks` holds shader code by name, and `look` uses that name. The code is the inside of one function:

```json
"looks": { "ripple": [
  "float wave = sin((r - age * 0.8) * 30.0 + noise_cloud(p * 0.5 + seed) * TAU);",
  "m = (1.0 - r) * smoothstep(0.2, 0.9, wave);",
  "v = 0.15 + 0.55 * wave;",
  "halo = 0.3 * (1.0 - r);" ] }
```

- It gets `p` (the body from -1 to 1 both ways), `r` (how far from the middle), `turn` (around it, -0.5 to 0.5), `t` (its life, 0 to 1), `age`
  in seconds, `seed` (another one for each piece), `bent` (`p` after `warp`), `n` (the noise of the layer), `points` and `thin`.
- It sets `m`, how much is there, and if it likes `v`, the colour from 0 dark to 1 white-hot, and `halo`, light that leaves the shape.
  Bring `m` and `halo` to 0 before the edge of the body, or one sees its square.
- `noise_cloud(q)`, `noise_streak(q)` and `noise_cell(q)` give 0 to 1 and repeat every 1. `rotated(q, degrees)`, `PI` and `TAU` are there too.
- Numbers are written `1.0`, not `1`. The same lines run in the browser and in Godot. The command names the line of a mistake.

Colour, heat, `erode`, pixels and steps then work on it as on every other look.

**4. It begins on a shape.** `along` is the name of a shape that the game gives, and pieces begin all over it. Without `angle` and `rise` they fly away from it:
the outline of a sprite, the skin of a 3D model, a wall, a rope. A `trail` with `along` is drawn between the two ends of a blade as it
moves, `band` of it wide and `keep` seconds long (0.15). A line that never changes can stand in the file: `[[-50, 0, 0], [0, 80, 0], [50, 0, 0]]`.

**5. It has other effects inside.** `use` names one: `{ "use": "explosion", "of": "rock", "when": "lands", "scale": 0.6 }` puts all its layers there.
`scale` makes it larger or smaller, and `at`, `from` as three numbers, and `place` go with it. Make a good piece once and use it in many effects. Colours of the same name are
those of the outer effect, so it fits in.

**What lasts** is made from the same parts. A tether, a vine or a lash of light between two figures is a `beam` from the spot of the effect to
its target. Its look repeats along `p.x`, as often as `points` says, and `sag` lets it hang. A dial that the game turns draws it tight, lets
it glow, or lets it shoot out: `tall` and `points` together. What it bursts into is a second effect, thrown `along` the same line. One run has
one target, so several of them are several runs.

Build it up layer by layer and draw it after each, so that you see what every one adds.

## The file

`{ "flat": 0.5, "colours": {...}, "style": {...}, "dials": {...}, "looks": {...}, "layers": [...], "cues": [...] }`. Seconds and degrees. x points right, y up, z to the
viewer. `[a, b]` is anything between the two. A curve is `[[when, value], ...]` over the life of a piece, with `when` from 0 to 1.
Later layers lie on earlier ones.

| Key | Meaning |
| --- | --- |
| `flat` | How a 2D game sees the floor: 1 from above, 0.5 at an angle, about 0.15 from the side. A 3D game does not need it |
| `colours` | `{ "flame": ["1c0502", "8f1c06", "f2600c", "ffbe45", "fff3cf"] }`, from dark to bright |
| `style` | `{ "pixel": 3, "steps": 6 }`: pixels as large as the game's, and flat steps of colour. For a game drawn that way |
| `cues` | What the game does: `{ "do": "shake", "at": 0, "seconds": 0.2, "strength": 8 }` in pixels, `stop`, or a name of your own such as `sound` |

**What a layer looks like**

| Key | Meaning |
| --- | --- |
| `name` | What the layer is, for whoever reads the file |
| `look` | `soft` light, `ring`, `star`, `rays`, `streak`, `puff` of smoke or fire, `flame`, `cracks`, `slash`, `wake` of what flies, `bolt`, `seal` (a magic circle), `curtain` of light, `solid` stone, `mote`, `plus`, `petal`, `shell` around somebody, or `art`, a painted picture |
| `mesh` | The body it lies on: `card` faces the viewer, `floor`, `wall` around the spot, `dome`, `arc` of a swing, `beam`, `trail` behind what flies, `chunk`. Every look has a fitting one |
| `colour` | A name of `colours`, one of fire, ember, blaze, gold, holy, ice, water, arcane, poison, heal, blood, shadow, smoke, dust, stone, dark, white, or a list of its own |
| `heat` | Curve that moves all of it along its colours: above 1 white-hot, 0.3 nearly out |
| `light`, `bright` | 1 adds its light, 0 covers what is behind, anything between; how strong |
| `split` | Its colours part at the edge, as in a lens that gets too much light: 0.05. For the few frames of a rare, strong impact |
| `points`, `thin` | Points of a star, of rays or of a seal, or how soon a soft light falls off (2); how thin a line, ray or crack is, each look with its own fitting number |
| `noise`, `warp` | `{ "kind": "cloud", "scale": [1, 1], "pan": [0, -0.5], "mix": 0.8 }`: which (`cloud`, `streak`, `cell`), how often it repeats, where it slides, how much shows, `polar` for around the middle; how far it bends the shape |
| `fade`, `erode`, `edge`, `rim` | Curve for strength; curve for how much is eaten away, 0 to 1; how soft that edge is; how it glows |
| `art` | For the look `art`: a picture in `effects/art/`, or several that take turns |

**When, where and how large**

| Key | Meaning |
| --- | --- |
| `at`, `over` | When the layer begins, and over how long its pieces appear |
| `count`, `life` | How many pieces, and how long each lives |
| `every` | Throws again after so many seconds, until the effect is stopped: a trail, a fire |
| `follows` | Moves with the effect. Without `life` it stays until the effect is stopped |
| `place` | `ground` under everybody, `among` the figures, its far half behind whoever stands there, or `front` over all |
| `size`, `high` | Width or diameter; height of a wall or dome, length of a beam or trail |
| `keep` | How many seconds back a trail reaches at most |
| `grow`, `wide`, `tall` | Curves for the whole, the width, the height |
| `flare`, `sweep`, `band`, `open` | How much wider a wall is at the top; degrees of an arc, how much of its radius it fills, and a curve for how far it is drawn |
| `sag` | How far the middle of a beam hangs down. Below 0 it bows up |

**How it moves**

| Key | Meaning |
| --- | --- |
| `from`, `ring` | Begins at `[x, y, z]` beside the spot, and this far out in its direction |
| `angle`, `rise` | Its direction: around, 0 to the right and 90 to the viewer; and up, 0 along the floor and 90 straight up |
| `speed`, `drag`, `gravity`, `bounce` | How fast, how soon the air stops it, how it falls (minus rises), and how much of its speed is left when it lands |
| `swirl`, `pull`, `stir` | Degrees a second around the spot, speed towards it, how much the air stirs it |
| `turn`, `spin`, `tilt`, `lean`, `flip` | Turned at the start, turning, rolled over to the side, front lifted, mirrored by chance. The light on a `puff` comes from above: turned far, smoke looks like rubble |
| `face`, `stretch`, `aimed` | Points where it flies; longer when faster (0.0005); turned with the `aim` of `play()` |

In a game seen from the side a swing stands upright: give its arcs a `tilt` of about 75 for a cut upwards and -75 for one
downwards, and let their sparks spread by `rise` instead of `angle`. With a camera behind the figure a level arc is only a thin line:
a `lean` of about 35 opens it towards the camera.

`pixo game effect` without a name checks every effect of the game.

## In the game

**Phaser 3**, `src/pixo-effects.ts`:

```ts
preload() { loadEffects(this, ['blast']); }
create() {
  this.fx = phaserEffects(this, {
    depth: { ground: 5, among: foot => foot, front: 5000 },   // as this game sorts its figures
    onCue: cue => { if (cue.do === 'shake') this.cameras.main.shake(cue.seconds! * 1000, cue.strength! / this.scale.width); },
  });
}
this.fx.play('blast', x, y, { size: 1.2 });
const run = this.fx.play('bolt', x, y, { aim });       // aim in radians
run.move(x, y);  run.stop();  this.fx.play('bolt-hit', x, y, { aim });
```

**three.js**: `play` takes a spot on the floor of the world, and `aim` is a direction in it.

```ts
const fx = threeEffects(THREE, scene, await readEffects(['blast']), { figure: 1.8, onCue });   // how tall a figure is
fx.play('blast', { x, y, z }, { aim: [dx, 0, dz] });
fx.update(seconds, camera);                             // every frame, before the scene is drawn
```

**A plain 2D canvas**: `const fx = canvasEffects(await readEffects(['blast']))`, `fx.play('blast', { x, y })`, `fx.advance(seconds)`, then
`fx.draw(context, 'ground')` before the figures, `'among'` with them and `'front'` after them.

**Godot 4**, `effects/pixo_effects.gd`. One class for both: a `Vector2` plays in the picture, a `Vector3` in the world.

```gdscript
var fx := PixoEffects.new()
world.add_child(fx)                         # 2D: beside the figures, under a node with "Y Sort Enabled"
fx.figure = 1.8                             # 3D only: how tall a figure is
fx.cue.connect(on_cue)                      # { "do": "shake", "seconds": 0.2, "strength": 8 }
fx.play("blast", target.global_position, 1.2)
var run := fx.play("bolt", from, 1.0, aim)  # 2D: aim in radians. 3D: a direction
run.move(at);  run.stop();  fx.play("bolt-hit", at, 1.0, aim)
```

In 2D its floor layers lie at `z_index` -1, so the background needs a lower one. A game that sorts by `z_index` instead of by height sets
`fx.z.among = func(foot): return int(foot)`.

**While it runs** the game tells it what goes on, in every frame if it changes. What a layer throws once, at the start, has to know it from
`play()`: `{ dials: { charge: 0.5 }, to: enemy, shapes: { ... } }`, in Godot as the last argument.

```ts
run.set('charge', held / 1.2);  run.to(enemy.x, enemy.y);      // three.js: run.to(x, y, z)
run.shape('blade', [{ x: hiltX, y: hiltY }, { x: tipX, y: tipY }]);
run.shape('body', this.fx.outline(this.hero));                 // Phaser. three.js: fx.surface(model). Canvas: outlineOf(image, { x, y, width, height })
```

```gdscript
run.set_dial("charge", held / 1.2);  run.to(enemy.global_position)
run.shape("blade", [hilt.global_position, tip.global_position])
run.shape("body", fx.outline(sprite))                          # 2D. 3D: fx.surface(model)
fx.play("snap", at, 1.0, null, { "to": end, "shapes": { "rope": [at, end] } })
```

Start a weapon trail with the swing, give it the blade in every frame of it, and stop it when the swing is over: what hangs in the air fades by itself.
A trail is as large as the blade. Where a blow has to read from far away or from behind, give it a tip beyond the real one, or add the arc of `swing`.

It runs with the scene and stops in its pause. During a hit-stop set `pace` to about 0.3, so that the flash does not freeze.
Shake and stops go through what the game already has for them (`game-feel-juice`), and a player who turned shake off gets none.
Whatever goes on until it is stopped (`every`, `follows`) has to be stopped, also when its owner dies or the scene ends.
Keep hits, damage and timing where they are: an effect only shows them.

## Painted parts

The shader has no leaves of this forest, no coins of this kingdom and no letters. What must look like a thing of this world is
painted and thrown by a layer with the look `art`: it flies, turns and fades like all others.

One `media generate --sheet 4x3 --names coin1,coin2,leaf1,... --output art/effects/<name>.png` makes up to 16 parts, with the game's own
picture as the reference and `--transparent`. Ask for one thing in each cell, well apart, no text, no ground under it. Several versions of a
part look far better than one repeated. Then cut the whole sheet with `pixo game effect cut art/effects/<name>.png --grid 4x3 --names
coin1,coin2,-,leaf1,...`: it writes the parts to `effects/art/`, trimmed and as large as they are needed. For light painted on pure black add
`--light`. In a pixel-art game run `pixo asset pixelate` on the sheet first.
