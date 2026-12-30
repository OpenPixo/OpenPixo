/**
 * The page part of `game-enlarged.ts`: where every picture and word of a Phaser game stands, also the ones outside of the
 * window, whether the game follows the size of its window at all, and a game that rolls the same dice every time.
 */

/** Evaluated in any page that has `GAME_DRAWING_HOOK`: the size the game draws at, or null without a Phaser game. */
export const GAME_OWN_SIZE = `(() => {
  const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.scale && item.canvas && item.canvas.isConnected).at(-1);
  return game && game.scale.width ? [Math.round(game.scale.width), Math.round(game.scale.height)] : null;
})()`;

/** Phaser takes over the size of the window in its next step. */
export const GAME_PAINTED = 'new Promise(done => { let left = 4; const next = () => --left ? requestAnimationFrame(next) : done(true); requestAnimationFrame(next); setTimeout(() => done(false), 500); })';

/** Installed before the game's own scripts. Two pages with one seed get the same numbers for as long as they ask for them in the same order. */
export const gameDice = (seed: number): string => `(() => {
  let s = ${Math.trunc(seed)} >>> 0;
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
})();`;

/** Evaluated after `GAME_WATCHER`, whose list of what is drawn it reads. All places are in window pixels. */
export const GAME_PLACES = `(() => {
  if (window.__pixoPlaces || !window.__pixoWatch) return;
  const N = 32, cell = (mask, x, y) => Boolean(parseInt(mask[(y * N + x) >> 2], 16) & (8 >> (x & 3)));
  const shapes = ['Rectangle', 'Arc', 'Ellipse', 'Polygon', 'Triangle', 'Star', 'Line', 'Graphics', 'Curve'];
  Object.defineProperty(window, '__pixoPlaces', { configurable: true, value(ms) {
    const { order, boxOf, covers } = window.__pixoWatch.drawn(ms, true); window.__pixoWatch.notes();
    const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.scale && item.canvas && item.canvas.isConnected).at(-1); if (!game) return null;
    const page = game.canvas.getBoundingClientRect(), kx = page.width / game.scale.width, ky = page.height / game.scale.height;
    // What a camera does not show, or what lies beside the canvas, is as far away as what lies outside of the window.
    const frames = new Map(), frameOf = camera => {
      let frame = frames.get(camera);
      if (!frame) frames.set(camera, frame = [Math.max(0, page.left, page.left + camera.x * kx), Math.max(0, page.top, page.top + camera.y * ky), Math.min(innerWidth, page.right, page.left + (camera.x + camera.width) * kx), Math.min(innerHeight, page.bottom, page.top + (camera.y + camera.height) * ky)]);
      return frame;
    };
    const lies = (thing, x, y) => {
      const { it, one } = thing;
      if (it.type === 'Rectangle') { const box = boxOf(thing); return it.isFilled && it.fillAlpha * thing.alpha >= 0.5 && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]; }
      return thing.alpha >= 0.5 && Boolean(one.mask) && !(one.flags & 1) && covers(thing, x, y);
    };
    const things = [];
    order.forEach((thing, i) => {
      const { it, one } = thing, words = Boolean(one.flags & 2); if (thing.alpha < 0.3 || shapes.includes(it.type) || it.type === 'ParticleEmitter' || (words ? !thing.words : !one.mask || one.flags & 1)) return;
      const box = boxOf(thing), wide = box[2] - box[0], high = box[3] - box[1]; if (wide < 6 || high < 6) return;
      const [left, top, right, bottom] = frameOf(thing.layer.camera), across = Math.min(box[2], right) - Math.max(box[0], left), down = Math.min(box[3], bottom) - Math.max(box[1], top);
      // A backdrop is larger than the window, and in it all the same.
      const inside = across > 0 && down > 0 ? across * down / Math.min(wide * high, (right - left) * (bottom - top)) : 0;
      // A player sees a thing when a painted place of it lies open.
      let seen = false;
      for (let k = 0; inside && !seen && k < 25; k++) {
        const x = box[0] + wide * ((k % 5) + 0.5) / 5, y = box[1] + high * (Math.floor(k / 5) + 0.5) / 5;
        if (x < left || x > right || y < top || y > bottom || !words && !covers(thing, x, y)) continue;
        seen = true; for (let j = i + 1; j < order.length; j++) if (lies(order[j], x, y)) { seen = false; break; }
      }
      const move = it.anims && it.anims.isPlaying && it.anims.currentAnim, scene = it.scene && it.scene.sys ? it.scene.sys.settings.key : '';
      const key = words ? 'text/' + thing.words.replace(/\\d+/g, '#') : it.texture.key + '/' + (move ? '~' + move.key : it.frame.name);
      things.push([thing.id, scene + '|' + key, words ? thing.words : one.name, words ? 1 : 0, it.input && it.input.enabled ? 1 : 0, ...box.map(Math.round), Math.round(inside * 100) / 100, seen ? 1 : 0]);
    });
    return JSON.stringify({ window: [innerWidth, innerHeight], scenes: game.scene.getScenes(true).filter(scene => scene.sys.settings.visible).map(scene => scene.sys.settings.key).sort(), things });
  } });
  // Between two looks nothing is drawn: a full forest on a computer without a graphics card took 16 s. Cameras still follow.
  const idle = function () {};
  Object.defineProperty(window, '__pixoDraw', { configurable: true, value(on) {
    for (const { renderer } of window.__pixoPhaserGames || []) if (renderer) { if (on) { if (Object.hasOwn(renderer, 'render') && renderer.render === idle) delete renderer.render; } else if (!Object.hasOwn(renderer, 'render')) renderer.render = idle; }
  } });
  // A press as the browser would report it, for the way past a title.
  const keys = { Enter: 13, Space: 32, 1: 49, E: 69 };
  Object.defineProperty(window, '__pixoHand', { configurable: true, value({ click, press }, down) {
    if (click) {
      const [x, y] = click, on = document.elementFromPoint(x, y) || document.body, told = { clientX: x, clientY: y, screenX: x, screenY: y, bubbles: true, cancelable: true, composed: true, view: window };
      const tell = (kind, buttons) => { for (const [Kind, name] of [[PointerEvent, 'pointer'], [MouseEvent, 'mouse']]) on.dispatchEvent(new Kind(name + kind, { ...told, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true })); };
      if (down) { tell('move', 0); tell('down', 1); } else { tell('up', 0); on.dispatchEvent(new MouseEvent('click', told)); }
    } else if (keys[press]) {
      const code = press === '1' ? 'Digit1' : press === 'E' ? 'KeyE' : press, told = { key: press === 'Space' ? ' ' : press === 'E' ? 'e' : press, code, keyCode: keys[press], which: keys[press], bubbles: true, cancelable: true };
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', told));
    }
  } });
})()`;
