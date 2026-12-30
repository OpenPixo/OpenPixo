# From a cut picture to play

`Picture` plays a painted screen that was cut into parts, in the coordinates of the painting. It needs Phaser 3, a full-window canvas and a zero-margin page.
The files in `phaser/` go into the game as `src/openpixo/picture/`, and each cut folder as `public/assets/picture/<name>`, loaded as `'assets/picture/<name>'`.
Keep the coordinates of its `scene.json`. A part the picture's edge cut off, such as a pillar up to the ceiling, goes on outside and has a negative `x` or `y`. This is a complete game scene.

```ts
import Phaser from 'phaser';
import { Picture } from './openpixo/picture';

class Room extends Phaser.Scene {
  preload() { Picture.preload(this, 'room', 'assets/picture/cellar'); }
  create() {
    const p = new Picture(this, 'room');
    const hero = p.image('hero');
    const keys = this.input.keyboard!.createCursorKeys();
    const coin = p.ids('key')[0];
    const font = { fontFamily: 'Georgia, serif' };
    const purse = p.write([18, 58], '35', font);
    p.write([173, 58], '1/3', font);
    p.write([770, 721], 'Tap the slots to take a key', font);
    p.sortByFeet('hero', 'plant', 'lamp');
    p.button('slots', () => {
      if (p.image(coin).visible) { p.hide(coin); purse.setText('36'); }
    });
    let last = 0;
    p.bob(t => {
      const dx = Number(keys.right.isDown) - Number(keys.left.isDown);
      hero.x = Phaser.Math.Clamp(hero.x + dx * 240 * (t - last), 320, 1240);
      last = t;
    });
  }
}
new Phaser.Game({ type: Phaser.CANVAS, scale: { mode: Phaser.Scale.RESIZE }, scene: Room });
```

- **Automatic**: motion, lighting, HUD anchoring and reduced motion follow each part's `does`: player, actor, pickup, button, panel, plant, cloth, light, cloud, solid, glitter or effect (fades once the player acts). A character with walking poses steps by itself when you move its image. When shadows are already painted into the cuts (`shaded`), add none.
- **Parts**: `image(id)` is the live sprite and `part(id)` its painted box. Actors pivot at their feet. `copy(id,x,y)` makes a loose centered sprite.
- **Behind a counter**: somebody at a counter, a window or a wall is painted only down to its edge, and that edge belongs to the backdrop. New poses of your own would show where the figure was cut off, on top of the counter. `behind(sprite, 'keeper')` keeps the sprite that takes the place of the painted `keeper` behind that edge, whatever it does. Paint such poses a little longer than what shows. Hands that lie on the counter are hidden too, so give them a picture of their own above it if they matter.
- **Words and HUD**: `write([x,y],text)` takes the size and colours of the painted words and follows its panel. Pass only a bold `fontFamily` like the picture's. `pin(object,1,0)` anchors top right. `panel(id,cx,cy,w,h)` extends a plain frame. Use `shake()` for impacts.
- **Other levels**: before physics, `place(id,x,y,newId?)` moves or duplicates a cut by its top left. `repeat(id,width,[start,end])` tiles a horizontal strip. `stack(x,bottom,['base','body','top'])` builds bottom up and joins the cuts as they are joined in the picture. A row may also be `[id,stepX,overlap,copyId]`.
- **Physics**: enable Phaser Matter, then call `p.solid({wood:{health:26}},groundY)` with your own kinds. `shapes` contains local convex polygons. A doorway cut out of a gate follows it without blocking shots. `ride(id,kind,onFall)` binds a rider. `blast(x,y,radius,damage)` breaks supports. Listen for `touch`, `loose` and `broke`.
- **A later moment** of the same screen, such as a victory panel, is a picture of its own in its own folder. Preload it with `Picture.preload(this,'win','assets/picture/win')`, then `const win = p.moment('win')` gives its images by id, hidden, at their painted places and above everything. Show and animate them when the moment comes; draw no panel in code.
