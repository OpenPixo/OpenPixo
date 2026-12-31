# Build a screen from its picture (拆图)

For a 2D Phaser or Godot game whose screen has a picture: the key image, a layout image, or a finished screen the user gave. Other engines use [screen-breakdown.md](screen-breakdown.md).

The picture is the first frame of the game. `pixo game picture` cuts it into its own pixels, so the screen starts out exactly as good as the picture, and play makes it better: things move, give way, light up. Anything repainted, cropped by hand or drawn in code comes out plainer and in another look. Make new art only for what no picture shows.

## 1. List what is in it

Open the picture and look closely, region by region. Write `art/picture/<screen>.json`:

```json
{"picture": "concept/hero.png", "layers": [
  {"name": "writing", "remove": "the white score 120 in the top left panel and the word PLAY on the green button"},
  {"name": "controls", "parts": [
    {"id": "score-panel", "what": "the dark wooden panel with the gold rim at the top left", "does": "panel", "solid": true},
    {"id": "play", "what": "the green round button at the lower right", "does": "button", "solid": true}]},
  {"name": "cast", "parts": [
    {"id": "turtle", "what": "the turtle with the glowing shell, on the left rock", "does": "player", "walks": "four legs", "light": "its green glow on the sand and the crate"},
    {"id": "coin", "what": "the gold coins in a row above the crate", "count": 3, "does": "pickup"}]},
  {"name": "furniture", "parts": [{"id": "crate", "what": "the wooden crate in the middle", "does": "solid", "breaks": "wood"}]}]}
```

- **Everything that moves, changes, can be pressed, collected or broken is a part of its own.** What only stands there stays in the backdrop. Several that look the same are one part: say in `what` where they all stand and give their number in `count`. One you leave out is taken off the stage as well and cut as `<id>2`.
- **The picture shows one case.** Ask of each thing in it what stands there after another choice: another car on the podium, another flag on the mast, a lost round. Whatever differs is a part too, and each case gets its own art. A victory page with the red car on it is wrong for the player who drove the blue one.
- **Nearest layer first.** Things that overlap go in different layers: what stands on a shelf before the shelf, an icon before its panel. Up to 16 names a layer, and few layers: each one costs two edits.
- `what` tells an image model where the thing is and what belongs to it, with its rim and attachments. `solid: true` for anything filled to its rim, never for an arch.
- `remove`, in a layer without parts, holds the words and numbers that change in play, what your game draws itself, such as a flight path or a pointer, and pieces it deals anew each time, such as those on a board. Fixed lettering stays on its panel or sign.
- **The figures in the picture of a special moment are that moment.** They are drawn for it: their pose, their faces, the light on them. Cut them as parts and let the moment play with them, not with the everyday figures in their place.
- `does`: player, actor, solid, scenery, pickup, button, panel, plant, cloth, light, glitter (sparkles only), effect (a mark of this moment, gone once the player acts). It decides how the part comes alive.
- `walks`: "two legs" or "four legs" for who walks about, one edit each. `light`: where its glow falls. `breaks`: wood or stone, for whatever is smashed in play: the command cuts its broken pieces along the painted joints or the grain. `with`: the part it moves with, such as the one a health bar hangs over.

`pixo game picture <screen> --list` prints the edits it needs, usually 6 to 15. Count them in the art list like any other image. The last one, `beyond`, paints the scenery past the picture's edges, because the game fills phones, tablets and PCs alike.

## 2. Cut it

`pixo game picture <screen>` paints the edits, up to four at once, repairs one that went wrong with one more, and cuts. It ends with exit code 2 while some are still being painted: run the same command again. A changed list repaints only what changed.

Then open the images it names. `parts.jpg` shows every part on light and dark, `empty.jpg` the stage without them, `again.jpg` all of it put back together. A part that is torn, holds a piece of its neighbour or left a ghost on the stage needs better words in the list. Fix those and what the command says under "Change in the list" now, not in the game.

## 3. Build the game on it

The game opens as the picture: same places, same counts, same numbers, the player in the pictured pose. Rules start from there.

- **Phaser**: the parts are in `public/assets/picture/<screen>/`, the player in `src/openpixo/picture/` and the screen in `src/visuals.json`. Read `src/openpixo/picture/README.md`, then write the scene with `Picture`. Live words go where the painted ones stood, with `write`. Later levels and waves are built from the same parts with `place`, `repeat` and `stack`.
- **Godot**: `art/cut/<screen>/<screen>.tscn` is the finished picture as a scene, with a node for every part and a label for every line of words. Read `art/cut/README.md`, put that scene into yours and give its nodes their behaviour. Look at it running before you add anything.

In both:

- Give the words one font close to the picture's, as bold as there.
- Somebody at a counter, a window or a wall stays behind it in every new pose you paint for them (in Phaser `behind(sprite, 'keeper')`). Otherwise players see the straight line where the figure was cut off.
- Every action answers: who attacks leaps and comes back, who is hit flashes and is thrown back, numbers fly up, bars run down.

## 4. Picture each later moment before building it

Winning, losing, pausing, a shop, a reward: players remember these, and the first picture does not show them. A panel drawn in code beside painted art is what they notice first. For each moment this stage adds, edit the screen's own picture:

```text
The same game screen a moment later: the player has just won. A victory panel has appeared in the middle, painted by the same artist in the same materials as the panels and buttons of this screen. On it the title "<words>", below it three gold stars in a row, at the bottom one button "<words>" in the same material as <the main button>. Everything around the panel stays exactly where it is, same size, same framing, same colours, not dimmed. No other text.
```

Save it as `concept/screen-<moment>.png`, list only what is new in it (the button and the stars in one layer, the panel in the next, 4 to 8 edits) with `"beyond": false` beside `"picture"`, because its backdrop is never shown, cut it under its own name and bring it in over the screen (in Phaser with `moment`). A state the picture does not show is new art as well: a lit star, a full bar, a chosen or used-up button. Put it in one of these edits and list it as a part of its own. Drawn in code over a painted part, it is the first thing that looks cheap. One panel can serve pause and losing when its title and buttons are parts of their own. A screen that is another place, such as a map or a menu, gets a layout image and a cut of its own.

## 5. Check it

`pixo game verify --steps run --screenshot --compare <picture>` looks for every part on the screen and names each one that is missing or changed. Put those back, then lay the whole screen beside the picture and name every difference before you call it done. Play it with real input: what was behind a thing that moved must look finished, and nothing may tear off with it. Open it as a tablet (1024x768) and as a long phone (844x390) too: the scenery must go on to every edge of the window.
