---
en_name: Side-view places in map files
zh_name: 横版场景：一段地形一个地图文件
---

# Side-view places in map files

Part of the game-art-set skill. This file lays out what the player of a platformer, a runner or a side-scroller moves through: ground with slopes, cliffs and gaps, ledges to jump on, and what lies far behind.

A stretch of land should look painted in one go, however long it is. Grass goes on over the top of a hill, a cliff has an edge somebody drew, a crack goes on where the last screen ended, and nothing comes back every few steps. The hero stands in the grass, not on it, takes the light of the lamp they pass, and never floats or sinks. What lies behind is clearly behind: nobody tries to jump onto it.

So each stretch is **one file** that says where the ground is. From one painted sheet the command lays the picture of any length along it, and the game reads from the same file what is solid. A few paintings set side by side show their cuts, and the ground in them outshines the one the hero stands on. Loose tiles show their repeat and break at every slope.

Pixel art is made differently: pixels do not survive being bent along a slope. Use tiles there (the `level-design-tilemap` skill). The same goes for caves and buildings with a solid ceiling, because the ground of this file is only ever below.

## Order of work

1. **Measure the hero's jump in the running game**: how far one jump goes on level ground and how high, in pixels. Distances in the file mean nothing without it. A grey hero on flat ground is enough.
2. **Write `maps/<name>.json`**, in the folder the engine loads from (`res://maps` in Godot, `public/maps` in a web game with a build step). Take the shape of the land from the picture of this place. Then give it a rhythm: somewhere safe to learn a thing, the same thing with a twist, a rest with something to look at.
3. **Run `pixo game map <name>`.** It checks the file and draws the stretch with its measures, before any art is paid for. Exit code 1 means a problem is left: a jump that cannot be made, a prop that floats, a slope too steep to paint. Each is named and numbered in the drawing.
4. **Paint the sheet** once with `--ground` (below), and what lies behind.
5. **Lay it out** with the same command again. It writes the pictures and enters them in the file.
6. **Read the file in the game** with the reader the command has put there (below), then play it from end to end.

Moving a hill, a ledge or a lamp afterwards costs nothing: change the file and run `--ground` again. `pixo game map` alone checks them all. The user sees the drawings in the app too.

## The file

Everything is in pixels of the game's world: `x` runs right, `y` runs down.

```json
{
  "side": 1,
  "name": "沙丘",
  "size": [3840, 720],
  "view": [1280, 720],
  "look": "dunes",
  "start": [120, 560],
  "hero": { "size": [40, 74], "jump": [420, 160] },
  "ground": [
    [[0, 560], [520, 560], [860, 470], [1240, 470]],
    [[1510, 530], [2060, 530], [2060, 440], [2640, 440], [3000, 560], [3840, 560]]
  ],
  "ledges": [
    { "id": "beam", "at": [1660, 385], "width": 270 },
    { "id": "lift", "at": [2330, 290], "width": 180, "moves": [[2330, 290], [2700, 290]] }
  ],
  "things": [
    { "id": "beacon", "at": [1040, 470], "size": [90, 230] },
    { "id": "sign", "at": [420, 380], "size": [60, 50], "hangs": true }
  ],
  "lamps": [{ "at": [1040, 300], "reach": 420, "color": "#ffc070" }],
  "spawns": [{ "id": "coin_1", "at": [1375, 300], "kind": "coin" }, { "id": "slime_1", "at": [3300, 560], "kind": "slime" }],
  "exits": [{ "id": "cave", "at": [3780, 560], "to": "cave" }],
  "mist": "#d8b98c",
  "back": [{ "paintings": ["art/far-1.png", "art/far-2.png"], "speed": 0.2, "haze": "#cfae84", "fade": 0.6 }]
}
```

- **`ground`** holds lines from left to right. All below a line is solid. Two points with the same `x` are a wall, and between two lines there is a gap to fall into. Slopes up to 45 degrees keep their paint. A piece of ground needs 120 pixels for its two painted ends; anything smaller is a ledge.
- **`ledges`** are jumped onto from below. `at` is the left end of the top. One that `moves` gets a picture of its own, and your game moves it. Give the points its left end goes through, and the check follows it there.
- **`things`** stand with the middle of their foot at `at`. The ground gets a shadow under each, so they look planted. `"hangs": true` is for what hangs. The game draws their pictures.
- **`lamps`** light the ground, and through the reader also things and whoever passes. Put one where the picture shows light.
- **`hero.jump`** is `[how far, how high]` from step 1. With it the check jumps from the start to every exit. Without it, it says nothing about reach.
- **`look`** names the painted sheet. Every stretch with the same one uses it, so a whole world of meadows takes one painting, and a cave takes a second.
- **`size`** may be up to 60000 pixels wide. Several shorter stretches are easier to change. Where the ground runs off the side of a place, it always ends in the same bit of painting and in the same light, so stretches of one look can follow each other in any order. That is how an endless runner gets new ground: begin and end each at the same height.
- **`mist`** stands in the gaps and hides that the cliffs go on below the screen.
- Keys of your own (`kind`, `count`) are kept and handed to the game. The report lists them, so a slip of the pen shows.

## The sheet

`pixo game map <name> --ground --json` writes a flat guide (`ground.guide`) and says where the painting goes (`ground.painting`). It has three blocks of ground and three ledges on magenta. The art list needs one image for it, whatever the length.

```text
pixo media generate --surface image --model <image model> --image <guide> --image <style anchor> --size 1248x1248 --prompt-file - --output <painting>
```

"Image 1 is a flat guide for a sheet of ground pieces of a side-view 2D game, seen exactly from the side, no perspective. Paint over each shape in place: keep the canvas, and every position, size and outline exactly. Grey is solid, the green band is the edge one walks on, magenta is empty. Three long blocks: the same <ground> three times, each perfectly level, each with other small details. Along the green band <what one walks on: short grass with a few blades, a row of worn slabs, packed snow>. Below it <what the ground is made of>, getting darker and calmer towards the bottom. Nothing big or special that would be noticed when it comes back. The left and right ends are <how this ground breaks off>. Below: three floating ledges of the same ground, flat on top, <their underside>. Keep all magenta perfectly flat #ff00ff, with no glow, fog, shadow or tint on it. No background, no characters, no text. Use image 2 only for rendering style, light and colours. <style line>"

- The style anchor is a cut from the place's own picture that shows its ground.
- What one walks on stays low and level: blades and pebbles, no bushes, crates or flowers as high as the hero's knee. Those are things.
- Name no pink, magenta or violet for grass, moss or anything else that stands out at an edge. The empty colour is taken out there.
- A sheet that cannot be used is refused with the reason, for example a block that was moved or cut short. Say that in the next try. Open one that is accepted at the size a player sees: a single stone brighter than all others will be seen again and again, so paint over it.

## What lies behind

One to three paintings for each look, as wide as the model makes them, without anything of the ground in front. They are joined where they differ least and go round without a cut, so one is enough for a short game and three make a long way look new. `speed` 0.1 to 0.3 is far away. A second, nearer layer is made with `--transparent`: tree trunks, ruins, hills with open sky above them.

`haze` is the colour of the air in the picture, and `fade` how much of it lies on this layer, more the farther it is. It is the difference between a place and a wall of leaves: a branch back there that is as sharp and bright as the ground gets jumped at. Compare a screenshot in grey: the way itself is the clearest thing in it.

## In the game

The command puts `pixo-side.ts` (or `.js`) into a web game and `pixo_side.gd` beside the maps of a Godot game, and keeps it up to date. Do not write the ground's collision by hand: two versions of one hill drift apart.

Phaser, with its own movement instead of Arcade bodies for whoever walks:

```ts
// preload: the file names its pictures, so they are loaded once it is there
this.load.json('dunes', 'maps/dunes.json');
this.load.once('filecomplete-json-dunes', (_key, _type, data) => {
  this.place = new PixoSide(data);
  for (const file of this.place.files()) this.load.image(file, file);
});

// create
const place = this.place;
for (const p of place.pictures()) this.add.image(p.x, p.y, p.file).setOrigin(0).setDisplaySize(p.width, p.height).setScrollFactor(p.speed, p.speedY).setDepth(p.depth).setAlpha(p.alpha);
this.cameras.main.setBounds(0, 0, ...place.size);
this.body = { x: place.start[0], y: place.start[1], on: true }; // the feet

// each frame, with your own speed, gravity and jump
if (this.body.on && !jumping) this.vy = 60; else this.vy = Math.min(900, this.vy + 1550 * dt);
this.body = place.move(this.body, this.vx * dt, this.vy * dt, 20 /* half its width */, { drop: down.isDown });
this.hero.setPosition(this.body.x, this.body.y).setTint(place.tint(this.body.x, this.body.y - 40)).setDepth(5);
```

- `move` keeps feet on slopes, climbs small steps, stops at walls (`wall`), lands on ledges from above. Enemies, crates and dropped coins use it too.
- `floorAt(x, y)` gives the ground below a point with its `slope`: put the hero's soft shadow there, turned with the slope, and set down enemies and dust with it.
- A ledge that moves: `place.ledge(id).at` is yours to change, its `picture` lies relative to it, and whoever stands on it (`body.ledge`) goes up and down with it. Add how far it went sideways to `dx`.
- A camera that shows more than `view` asks for `place.pictures(width)`.

Godot 4.3 or newer:

```gdscript
var place := PixoSide.new("res://maps/dunes.json")
var node := place.build()        # pictures, layers behind, solid ground, ledges at node.get_node("ledges/<id>")
add_child(node)
hero.position = place.start      # a CharacterBody2D whose origin is at its feet, z_index 5
hero.modulate = place.light(hero.position)   # each frame
camera.limit_right = int(place.size.x)       # left and top 0, bottom place.size.y
```

A moving ledge is an `AnimatableBody2D`: move it in `_physics_process` and `move_and_slide()` carries whoever stands on it. `place.floor_at(position)` is for shadows.

Whoever walks here is drawn at a depth from 1 to 9. The ground is 0, and at 10 the blades come once more, over the feet. That is what makes a hero stand in the grass, so nothing goes between them.

An endless runner puts the next stretch at the right end while the last one is still out of sight: in a web game `place.add(data)` gives back the pictures that are new, in Godot `place.add("res://maps/<name>.json")` gives back a node to add to the first one. Ground, ledges and light go on over the joint. What lies behind comes from the first stretch. The game widens the camera's bounds to the new `size` and takes away what is far behind the player.

## Before you say it is done

Play the whole way from the start to each exit with the real keys, and look at one picture of every screen:

- Feet are in the grass on level ground, on both sides of a slope, on ledges and at the edge of a cliff.
- Two screens side by side look like one place, and while playing nothing catches the eye because it was there a moment ago.
- In grey, the way and the hero stand out from what lies behind.
- Things stand on the ground and throw the same shadow as the hero. Beside a lamp, both get warmer.
