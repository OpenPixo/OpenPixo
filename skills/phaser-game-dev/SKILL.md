---
name: phaser-game-dev
en_name: Phaser 3 game development craft
zh_name: Phaser 3 游戏开发规范
description: Implement or debug gameplay, scenes, input, assets and saves in an existing Phaser 3 + TypeScript project; not for other engines or art-only work.
en_description: Implement or debug gameplay, scenes, input, assets and saves in an existing Phaser 3 + TypeScript project; not for other engines or art-only work.
zh_description: 在已有 Phaser 3 与 TypeScript 项目中实现或修复玩法、场景、输入、资源和存档；不用于其他引擎或纯美术任务。
triggers:
  - phaser 3
  - phaser scene
  - arcade physics
  - Phaser 开发
  - Phaser 场景
  - Phaser 物理
  - Phaser 存档
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - phaser
  category: game-development
  example_prompt: Split the game into Boot, Menu, Game and HUD scenes, keep the score in the registry, and save the best score to localStorage.
  example_prompt_i18n:
    zh-CN: 把游戏拆成 Boot、Menu、Game 和 HUD 场景，分数放进 registry，并把最高分存到 localStorage。
---

# Phaser 3 game development craft

Use for gameplay implementation or bugs in lifecycle, input or assets in an existing Phaser 3 project.
Project conventions, architecture, installed versions and explicit user choices take precedence over these defaults.
Read `package.json` and `node_modules/phaser/types/phaser.d.ts`; examples target Phaser 3.90, not Phaser 2, CE or 4.
Apply the relevant section; a local fix does not require new scenes, an input service or a save system.

## Quick path

1. Locate the owning Scene, its actual entry and transitions, and existing loader, input and tuning keys. For the first playable review, start on the approved gameplay screen. A screen with a picture is built from the picture's own parts: `pixo game picture`, then `src/openpixo/picture/README.md`. In a starter with `VISUALS.md`, follow it and preserve the screen probe. Add other scenes only in scope.
2. Before calling `this.physics.add.*`, check that Arcade is enabled in `Phaser.Types.Core.GameConfig`. Match gravity to the movement rules. A platformer might use `physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 900 } } }`.
3. Patch that owner using installed Phaser types, portable asset URLs, and **unscaled texture pixels** for `setSize`/`setOffset`.
4. Use `"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check,build --json` for build checks (PowerShell prefix `& $env:PIXO_NODE_BIN $env:PIXO_BIN`). For visible changes, include `run` in the steps and add `--screenshot` with `--compare <path>` when the screen has a target. When the game opens on an intro, add `--wait-for <openpixoState field>=<value>` so the screenshot shows the screen you compare; pass test layouts with `--query name=value` instead of a switch in the game.
5. Exercise the affected action or stage with `pixo game playtest --script - --json` or a matching preset. Use the same target `--viewport` for capture and replay. Inspect the comparison or one relevant frame directly or with `pixo look` (text-only runs on OpenPixo credits only). Check the action's effect in the game and any affected HUD or menu.

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.

An isometric game built from painted 2D sprites places, orders and lights them by the game-art-set skill's `references/isometric-world.md` (foot anchors, draw order, walls from the floor, light): read it before writing that renderer.

A painted side-view game takes its ground, slopes, ledges and what is solid from map files (`pixo game map`): read the game-art-set skill's `references/side-view-map.md` before writing them. Arcade Physics has no slopes, so whoever walks there is moved by the reader the command puts into the game.

## Choose the owner

| Need | Phaser 3 anchor | Lifecycle concern |
| --- | --- | --- |
| Load a texture or audio file | `preload()`: `this.load.image/spritesheet/atlas/audio` | Create dependent objects in `create()`, after loading |
| Enter or restart a level | `this.scene.start('Game', { level: 2 })`, `init(data)` | Restart reuses the Scene instance; reset per-round fields |
| Overlay a HUD | `this.scene.launch('Hud')` | Stop or reuse it deliberately so restarts do not duplicate it |
| Cross-scene state | `this.registry.set/get/inc` | Detach persistent registry listeners on Scene shutdown |
| Moving collisions | `this.physics.add.sprite`, `setVelocityX/Y` | Arcade integrates velocity; configure gravity in one place |
| No physics | Position update with `speed * delta / 1000` | Phaser delta is milliseconds |

## Loading and portable URLs

- Reuse the project's import style, package manager and bundler. A normal TS import is `import Phaser from 'phaser';`.
- In Vite, `public/sprites/fox.png` is served as `sprites/fox.png`; `public/` is not part of the URL.
- A `vite.config` needs `--configLoader native` on every `vite` script (`dev`, `build`, `preview`), as the OpenPixo starters have. The default loader bundles the config with esbuild, which reads every parent folder, and a Windows sandbox refuses that: `Cannot read directory "../../../../../.."`. Write the config as `vite.config.mjs` so any Node version loads it.
- For subpath hosting, use the configured base and document-relative URLs. Keep bundler-imported URLs as returned by the bundler.
- Texture and animation keys are global. Load shared assets in an existing preload owner; lazy per-scene loading is fine with unique keys and known ownership.

```ts
// preload():
this.load.spritesheet('fox', 'sprites/fox_walk.png', {
  frameWidth: 64, frameHeight: 64,
});
this.load.atlas('fox-atlas', 'sprites/fox.atlas.png', 'sprites/fox.atlas.json');
this.load.audio('jump', ['audio/jump.ogg']);
// Detach Scene loader listeners on shutdown so restarts never stack callbacks:
const onLoadIssue = (file: Phaser.Loader.File) => console.warn(file.key, file.src);
this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, onLoadIssue);
this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
  this.load.off(Phaser.Loader.Events.FILE_LOAD_ERROR, onLoadIssue);
});
```

Use `pixo asset info <path> --json` to confirm dimensions; `margin` and `spacing` must match the actual sheet.
Prefer `pixo asset export-spritesheet <frames...> --out public/sprites/fox.png --format phaser --fps 10 --json` for character clips; use `pixo asset pack --format texturepacker-json` only for mixed prop atlases (its frame keys include input relative paths).

## Animation and Scene cleanup

```ts
// create(), after the sheet is loaded:
if (!this.anims.exists('fox-walk')) {
  this.anims.create({ key: 'fox-walk',
    frames: this.anims.generateFrameNumbers('fox', { start: 0, end: 5 }),
    frameRate: 10, repeat: -1 });
}
player.play('fox-walk', true); // Retain progress when already playing.
this.registry.events.on('changedata-score', this.onScore, this);
this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
  this.registry.events.off('changedata-score', this.onScore, this);
});
```

For atlases, read `this.textures.get('fox-atlas').getFrameNames()` and use explicit ordered keys or `generateFrameNames` with the actual prefix.
Use `repeat: 0` for one-shots. Preserve asymmetric artwork when considering `setFlipX`.
External, window and game emitters outlive a Scene; remove the exact callback rather than another owner's listeners.
Fields assigned in `create()` can use definite assignment with an accurate type such as `Phaser.Types.Physics.Arcade.SpriteWithDynamicBody`.

## Physics, camera and scale

- Register colliders and overlaps in the existing setup path, once per Scene start.
- Static geometry: `this.physics.add.staticGroup()`; call `refreshBody()` after changing a static sprite's scale or position.
- Dynamic body: `player.setSize(w, h).setOffset(x, y)` takes **unscaled source-texture pixels** (`player.frame.realWidth/realHeight`), not scaled display pixels! For bottom-aligned feet (`setOrigin(0.5, 1)`), `offsetX = (frameW - w) / 2` and `offsetY = frameH - h`.
- Ground contacts: use `body.blocked.down` against world bounds and static/tile geometry (`body.touching.down` is for dynamic-platform overlaps only; side contacts on dynamic crates must not re-arm jumps). Gate jump edges and consume grace/buffer once.
- Tilemaps: `this.make.tilemap`, `addTilesetImage`, `createLayer`, `setCollisionByProperty({ collides: true })`, then a collider.
- World and camera bounds are separate: `this.physics.world.setBounds` and `this.cameras.main.setBounds`.
- Follow with `startFollow`; a HUD can use its own Scene or `setScrollFactor(0)`.
- Keep the game full-window. Draw the HUD and any requested menus in the canvas. Read changing values and button availability from game state on entry and when it changes.
- Match logical dimensions to the target orientation and visual inventory (for example `1280x720` landscape or `720x1280` portrait). `Phaser.Scale.FIT` preserves logical dimensions. With `RESIZE`, update layout and hit areas from `this.scale.width/height`.
- Pixel art: zoom the world, keep the canvas large. Do not set `pixelArt: true` or `antialias: false` on the game: the browser then scales the whole canvas, text included, with hard edges, and text breaks apart at non-integer sizes and Windows display scaling. Filter the art textures instead, and keep HUD text on a camera at zoom 1.

```ts
// Game config: canvas 1280x720, scale FIT, roundPixels: true (no pixelArt).
// create(), after loading: nearest filtering on the art only, world zoom to the pixel resolution
// from Game setup (320x180 below stands for it).
for (const key of ['player', 'tiles']) this.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST);
const zoom = Math.max(1, Math.floor(Math.min(this.scale.width / 320, this.scale.height / 180)));
this.cameras.main.setZoom(zoom);
// HUD in its own Scene (cameras at zoom 1); text at least 16 px tall on the 1280x720 canvas.
this.scene.launch('hud');
```

## Input, saves and audio

- Named actions can unify keyboard and gamepad when the project needs both; reuse existing mappings.
- Keyboard edges: `Phaser.Input.Keyboard.JustDown(key)`. Guard `this.input.keyboard` when keyboard input may be disabled.
- Gamepads need `input: { gamepad: true }`; guard `this.input.gamepad`, check `pad1`, and handle `connected` after a browser gesture.
- `pad.leftStick` is a Vector2; use a radial deadzone and preserve analog magnitude. Edge-detect buttons for one-shot actions.
- A connected pad should not disable working keyboard controls; clear held actions on blur and disconnect.
- Parse saves as `unknown`, validate version and every field (finite numbers, bounds, known IDs), then apply live state.
- A shallow `{ ...defaults, ...parsed }` merge does not validate data. Preserve bytes from corrupt saves or future versions; catch storage reads and writes.
- Keep a stable namespaced slot key and a payload version; settings can live at a separate key.
- Load `.ogg` or `.wav` audio (never `.mp3` for loops, which adds encoder silence gaps) before `this.sound.add/play`, and start looping BGM safely across browser autoplay locks:

```ts
const bgm = this.sound.add('bgm', { loop: true, volume: 0.4 });
if (this.sound.locked) this.sound.once(Phaser.Sound.Events.UNLOCKED, () => bgm.play());
else bgm.play();
this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => bgm.stop());
```

- For a sound the game does not have, search OpenPixo's free library first (`pixo sound search`, covered by `sfx-and-music-integration`). When nothing there fits or the library cannot be used, a cue synthesized through Phaser's `WebAudioSoundManager` (`context.createOscillator()` + a short `createGain()` ramp) can stand in, guarded by `if ('context' in this.sound && this.sound.context.state === 'running')`.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Copy Phaser 2 `game.state` or Phaser 4 APIs | Use installed Phaser 3 Scene APIs and types |
| Call `this.physics.add.*` without `physics: { default: 'arcade' }` | Enable Arcade physics in `GameConfig` first |
| Pass scaled world pixels to `player.setSize(w, h)` | Pass unscaled texture pixels (`frame.realWidth/realHeight` space) |
| Move an Arcade sprite with `x += speed` or multiply velocity by `delta` | Velocity is already pixels/sec; Arcade integrates it and resolves collisions |
| Cut a piece out of a loaded picture with `texture.add(name, …)`, then show the picture by its key alone | The key alone now means that piece, and textures outlive `scene.restart()`, so the first round looks right and the second does not. Name the whole picture: `add.image(x, y, key, '__BASE')` |
| Restart a clip every `update()` | `play(key, true)` retains the active animation |
| `pixelArt: true` on a small canvas scaled up by the browser | `1280x720` canvas, world camera zoom, `NEAREST` per art texture, zoom-1 HUD |

## Done when

- [ ] The affected Scene starts and restarts without duplicate handlers, BGM tracks, assets or animations.
- [ ] Asset URLs, frame names and unscaled `setSize`/`setOffset` hitboxes match the real textures; saves validate every field.
- [ ] Check the project's supported controls and first-gesture audio where applicable. Confirm touch targets stay aligned after resizing.
- [ ] Report what the affected input changed and what the player saw. Identify any checks or devices left untested.

API reference: [Phaser 3.90](https://docs.phaser.io/api-documentation/3.90.0/namespace/phaser); the installed package's types remain authoritative.
