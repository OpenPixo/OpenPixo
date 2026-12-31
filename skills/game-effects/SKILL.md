---
name: game-effects
en_name: Effects from timed layers
zh_name: 分层特效
description: "Build visual effects that have weight: blows, explosions, spells, shots, trails, fire, magic, pickups, deaths. Painted pieces in the game's own style, each with its own timing: flash, light, shockwave, dust, debris, sparks, what stays behind. With ready setups, a player for Phaser, web and Godot games, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
en_description: "Build visual effects that have weight: blows, explosions, spells, shots, trails, fire, magic, pickups, deaths. Painted pieces in the game's own style, each with its own timing: flash, light, shockwave, dust, debris, sparks, what stays behind. With ready setups, a player for Phaser, web and Godot games, and `pixo game effect`, which draws an effect over a picture of the game. Use before you paint, code or repair any effect or particles, and when effects look weak, flat, late or cheap."
zh_description: "制作有分量的画面特效：重击、爆炸、法术、子弹、拖尾、火焰、拾取、死亡。用游戏自己画风的小图分层组合，每层有自己的时间：闪光、光照、冲击波、尘土、碎块、火星、留下的痕迹。自带现成配方，提供 Phaser、网页和 Godot 的播放代码，`pixo game effect` 会把特效画在游戏截图上。做任何特效或粒子之前，以及特效显得弱、平、慢半拍或廉价时使用。"
triggers:
  - visual effects
  - vfx
  - particles
  - explosion
  - spell effect
  - hit effect
  - projectile trail
  - shockwave
  - 特效
  - 粒子
  - 爆炸
  - 法术特效
  - 打击特效
  - 拖尾
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - phaser
    - web-generic
  category: game-development
  example_prompt: The explosions in my game look weak. Make them feel like something really blew up, in the style of the game.
  example_prompt_i18n:
    zh-CN: 我游戏里的爆炸看起来很弱。让它像真的炸开一样，并保持游戏的画风。
---

# Effects from timed layers

A strong effect is several things at once, and each has its own time. The flash is there on the frame of the hit and gone
a tenth of a second later. Light falls on the ground. Pieces fly, fall and bounce. Dust rolls out and thins. A mark stays.
One painted strip of frames cannot do that: its pictures can only follow each other, so the flash comes late and nothing
flies. Particles drawn in code can, but squares and circles do not look like the game.

So an effect here is one file of layers, and each layer throws small pictures painted in the game's own style.

## Way of working

1. **Look at the moment first.** Film it in the running game with a `burst` of `pixo game playtest`, and find the frame on
   which it counts: the hit, the landing, the cast. What does the player have to feel, and how rare is it?
2. **Start from a setup**: `pixo game effect add <setup> --as <name>`. It writes the file, names the parts to paint and puts the
   player into the game.

   | Setup | For |
   | --- | --- |
   | `heavy-hit` | A blow, stomp, landing, falling thing: whatever strikes the ground or a body |
   | `explosion` | Whatever bursts: a bomb, a barrel, a spell, a death, a jackpot |
   | `projectile` | Whatever flies, with its trail. `<name>-hit` is where it strikes |

   They are beginnings. Take layers out, add your own, change every number: ice that shatters, a heal that rises, coins that
   fountain and a portal that keeps turning are all made from the same keys.
3. **Settle size and timing before you paint.** `pixo game effect <name> --over <frame of the playtest> --at x,y` draws twelve of its
   moments over the game, with plain blobs for parts that have no picture. The setups are drawn for a figure 100 pixels tall.
   `play()` takes a size, and so does `--size`.
4. **Paint the parts**, all of one effect in one or two sheets, with the game's own picture as the reference. See below.
5. **Draw it again over the game and look**, then change the file and look again. Two or three rounds make most of the difference.
6. **Play it at the moment that counts**, take the old effect out, and film that with a `burst` of 0.5 seconds. Compare it with
   the film of step 1. In the game the figures move, the camera shakes and other effects run too.

## What to look for

- Does it start on the frame of the hit, at full strength? Something that has to grow first feels late.
- Can one still see who was hit and how they react? A flash is over after a few frames, and dust moves away from the figures.
- Does one see separate things, or one blob? Fewer, clearer pieces beat many see-through ones on one spot.
- Does something fly, fall and come to rest? Does something stay for a moment when the light is gone?
- Do the pieces look like the world they come from: its ground, its material, its line, its colours? Light only shows on
  something darker. Against a bright sky, use solid shapes in strong colours instead.
- Is it as strong as the moment is rare? A small hit that happens every second is a flash, a few sparks and nothing more.

## Painting the parts

Two kinds, never on one sheet:

- **Solid** (dust, smoke, stones, drops, splinters, leaves): `--transparent`, with the outline and shading of the game.
- **Light** (flash, sparks, rings, glowing cracks, embers): without `--transparent`, and the prompt asks for pure black behind
  every cell. For layers with `"light": true`.

One `media generate --sheet 4x3 --names dust1,dust2,dust3,chunk1,... --output art/effects/<name>-solid.png` makes up to 16 parts. Ask for
one thing in each cell, well apart, no text, no frames, no ground under it, and say what every cell holds: `paint` in the file has a
line for each part, and it is yours to change so that it fits this game. Several versions of a puff or a chunk look far better than one repeated. Things that fly are painted pointing right.
What lies on the ground (`lies`) is painted from straight above: the player squashes it.

Then cut the whole sheet with `pixo game effect cut art/effects/<name>-solid.png --grid 4x3 --names dust1,dust2,-,chunk1,...`. It writes the
parts to `effects/art/`, trimmed and as large as they are needed: the pieces the generator cut are not trimmed, and would be shown too
small. Add `--light` for the sheet on black. `glow`, a soft round light, comes with the command. In a pixel-art game the parts
need the game's pixels: run `pixo asset pixelate` on the sheet before you cut it. A part is stretched up to the `size` it is shown at, so one that
crosses the screen, such as a wide shockwave, needs a sheet of its own: from a small cell it turns blurred, or its pixels grow far
larger than the game's.

## In the game

**Phaser 3**, `src/pixo-effects.ts`:

```ts
preload() { loadEffects(this, ['blast']); }            // the files and all of their pictures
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

**Godot 4**, `effects/pixo_effects.gd`:

```gdscript
var fx := PixoEffects.new()
world.add_child(fx)                    # beside the figures, so that y-sorting works for "among"
fx.cue.connect(on_cue)                 # { "do": "shake", "seconds": 0.2, "strength": 8 }
fx.play("blast", target.position, 1.2)
var run := fx.play("bolt", at, 1.0, angle)
run.move(at);  run.stop()
```

**Any other web game** gives `new PixoEffects(stage, find, onCue)` a `stage` that draws one picture, and calls `advance(seconds)`.

It runs with the scene and stops in its pause. During a hit-stop set `pace` to about 0.3, so that the flash does not freeze.
Shake and stops go through what the game already has for them (`game-feel-juice`), and a player who turned shake off gets none.
Whatever goes on until it is stopped (`every`, `follows`) has to be stopped, also when its owner dies or the scene ends.
Keep hits, damage and timing where they are: an effect only shows them.

## The file

`{ "flat": 0.5, "layers": [...], "cues": [...], "paint": {...} }`. Seconds, pixels, degrees. 0° points right, -90° up. `[a, b]` is
anything between the two. A curve is `[[when, value], ...]` over the life of a piece, with `when` from 0 to 1. Later layers lie on earlier ones.

| Key | Meaning |
| --- | --- |
| `name` | What the layer is, for whoever reads the file |
| `art` | The picture in `effects/art/`, or several that take turns |
| `place` | `ground` under everybody, `among` the figures, `front` over all (default) |
| `light` | Adds its light to what is behind it |
| `at`, `over` | When the layer begins, and over how long its pieces appear |
| `count`, `life` | How many pieces, and how long each lives |
| `every` | Throws again after so many seconds, until the effect is stopped: a trail, a fire |
| `follows` | Moves with the effect. Without `life` it stays until the effect is stopped |
| `size`, `grow`, `wide`, `tall` | Width in pixels, then curves for the whole, the width, the height |
| `fade`, `tint` | Curves for opacity and colour: `[[0, "ffffff"], [1, "c02a08"]]` |
| `from`, `ring` | Begins beside the spot at `[x, y]`, or on a circle of this radius |
| `angle`, `speed`, `drag` | Where it flies, how fast, and how soon it slows down |
| `gravity` | Pulls down. With a minus it rises, like smoke |
| `up`, `bounce` | Thrown up from the floor, falls back and bounces with this part of its speed. Its shadow spot moves along the floor |
| `floor`, `lies` | Flies along the floor; lies on it. Both are squashed by `flat`: 1 seen from above, 0.5 at an angle, about 0.15 from the side |
| `turn`, `spin`, `flip` | Turned at the start, turning, mirrored by chance |
| `face`, `stretch`, `aimed` | Points where it flies; longer when faster (0.001); turned with the `aim` of `play()` |
| `pivot` | The point of the picture that lies on the spot, `[0.5, 0.5]` is the middle |
| `cues` | What the game does: `{ "do": "shake", "at": 0, "seconds": 0.2, "strength": 8 }` in pixels, `stop`, or a name of your own such as `sound` |

`pixo game effect` without a name checks every effect of the game.
