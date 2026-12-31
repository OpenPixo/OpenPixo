---
name: game-effects
en_name: Effects from timed layers
zh_name: 分层特效
description: "Build visual effects that have weight: blows, weapon swings, explosions, spells, lightning, shots, trails, fire, heals, pickups, deaths. Layers in 3D space, each with its own timing, drawn by a shader in the game's own colours: flash, light, shockwave, smoke, debris, sparks, what stays behind. With ready setups, a player for Phaser, three.js, plain canvas and Godot games in 2D and 3D, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
en_description: "Build visual effects that have weight: blows, weapon swings, explosions, spells, lightning, shots, trails, fire, heals, pickups, deaths. Layers in 3D space, each with its own timing, drawn by a shader in the game's own colours: flash, light, shockwave, smoke, debris, sparks, what stays behind. With ready setups, a player for Phaser, three.js, plain canvas and Godot games in 2D and 3D, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
zh_description: "制作有分量的画面特效：重击、挥砍、爆炸、法术、闪电、子弹、拖尾、火焰、治疗、拾取、死亡。特效由三维空间里的多个图层组成，每层有自己的时间，用着色器按游戏自己的配色画出来：闪光、光照、冲击波、烟、碎块、火星、留下的痕迹。自带现成配方，提供 Phaser、three.js、普通画布和 Godot（2D 与 3D）的播放代码，`pixo game effect` 会把特效画在游戏截图上。做任何特效或粒子之前，以及特效显得弱、平、慢半拍或廉价时使用。"
triggers:
  - visual effects
  - vfx
  - particles
  - explosion
  - spell effect
  - hit effect
  - weapon swing
  - projectile trail
  - shockwave
  - 特效
  - 粒子
  - 爆炸
  - 法术特效
  - 打击特效
  - 刀光
  - 拖尾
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

   They are beginnings. Take layers out, add your own, change every number: ice that shatters, coins that fountain and a
   portal that keeps turning are all made from the same keys.
3. **Make it this game's.** Give it the colours of this world, five from dark to bright under `colours`, and one main colour
   for each effect: what heals, what burns and what is the enemy's can be told apart by it. `style` gives a pixel-art or
   flat-coloured game its own way of drawing. Set `flat` to the game's angle.
4. **Draw it over the game and look**: `pixo game effect <name> --over <frame of the playtest> --at x,y` draws twelve of its moments.
   Sizes are for a figure 100 pixels tall. `play()` takes a size, and so does `--size`. Change the file and look again. Two or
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

## The file

`{ "flat": 0.5, "colours": {...}, "style": {...}, "layers": [...], "cues": [...] }`. Seconds and degrees. x points right, y up, z to the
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
| `grow`, `wide`, `tall` | Curves for the whole, the width, the height |
| `flare`, `sweep`, `band`, `open` | How much wider a wall is at the top; degrees of an arc, how much of its radius it fills, and a curve for how far it is drawn |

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
