---
name: threejs-game-dev
en_name: Three.js 3D game development
zh_name: Three.js 3D 游戏开发规范
description: "Build or debug 3D browser games in Three.js + TypeScript + Vite: scene setup, GLB model normalization, spatial lighting and shadows, in-canvas 2D HUD, tuning.json integration, and GPU memory cleanup."
en_description: "Build or debug 3D browser games in Three.js + TypeScript + Vite: scene setup, GLB model normalization, spatial lighting and shadows, in-canvas 2D HUD, tuning.json integration, and GPU memory cleanup."
zh_description: "在 Three.js + TypeScript + Vite 中构建或调试 3D 网页游戏：场景光照、GLB 模型尺寸与落地对齐、画布内 2D HUD、tuning.json 零 Token 调参及 GPU 显存释放。"
triggers:
  - threejs
  - three.js
  - gltf loader
  - glb model
  - WebGL 3D game
  - Three.js 开发
  - Three.js 游戏
  - GLB 模型加载
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - threejs
  category: game-development
  example_prompt: Load player and enemy GLB models normalized to meter scale, light the world to match our style reference, and draw the HUD in the canvas with our UI art.
  example_prompt_i18n:
    zh-CN: 加载按米级高度归一化的主角与敌人 GLB 模型，按画风参考布置场景光照，并用我们的界面素材在画布内绘制 HUD。
---

# Three.js 3D game development

Use for 3D gameplay, `.glb` asset integration, camera/lighting readability, in-canvas UI and lifecycle management in an OpenPixo Three.js + TypeScript + Vite project (`three` 0.180+). Read `character-controller-3d` alongside this skill when implementing capsule/Octree movement or third-person camera collision.

## Quick path

1. Inspect `package.json` (keep `--configLoader native` on every `vite` script!), `src/main.ts` and `src/tuning.json` (`src/tuning.ts`). Split a growing game into focused modules such as `world.ts`, `player.ts`, `enemies.ts` and `hud.ts`.
2. Build the world's look from the approved plan and style reference: sky, light, ground, materials and tone mapping. Without ready models, paint its surfaces (section 3). Then check that depth and jump height read clearly from the gameplay camera.
3. Normalize every loaded `.glb` with `THREE.Box3` to its target height in meters and snap feet to `y = 0` before attaching gameplay colliders.
4. Draw the HUD and controls for the current screen inside the canvas, with the game's own UI art and font. Keep the first playable review on the approved action and its outcome. Build other screens when their stage calls for them.
5. For visible changes use `"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check,build,run --screenshot --json`, adding `--compare <path>` when a target exists. Replay the affected input with `pixo game playtest --script - --json` at the same target `--viewport`. Inspect the comparison or one relevant frame directly or with `pixo look` (text-only runs on OpenPixo credits only).

An isometric game built from painted 2D sprites places, orders and lights them by the game-art-set skill's `references/isometric-world.md` (foot anchors, draw order, walls from the floor, light): read it before writing that renderer.

## 1. Renderer, clamped loop & the game's look

Clamp `dt <= 0.05` seconds, because the clock jumps when a browser tab resumes and launches physics into space. Cap `devicePixelRatio` at `2`.

Take the sky, fog, lights and ground from the approved plan and style reference. `Look` has no defaults on purpose: fill it for this game.

```ts
import * as THREE from 'three';

interface Look {
  toneMapping: THREE.ToneMapping;
  exposure: number;
  background: THREE.Color | THREE.Texture;
  fog: THREE.Fog | THREE.FogExp2 | null;
  lights: THREE.Light[];          // Position each one before passing it in.
  ground: THREE.Object3D;         // Terrain, tiles, water, a street: whatever this world stands on.
}

export function createStage(look: Look) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = look.toneMapping;
  renderer.toneMappingExposure = look.exposure;
  renderer.autoClear = false; // Required when rendering an orthographic HUD pass after the 3D scene.
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = look.background;
  scene.fog = look.fog;
  scene.add(...look.lights, look.ground);
  return { renderer, scene };
}
```

- **Tone mapping changes the art.** `ACESFilmicToneMapping` adds film contrast and washes out bright saturated colours, which suits realistic light. `NeutralToneMapping` stays closer to the source colours. `NoToneMapping` keeps toon and hand-painted palettes exact.
- **Depth has to read.** The player judges distance and jump height from what is on and around the ground. Use what fits the world: textured or tiled terrain, paths and props, shadow maps, or a soft contact shadow under each actor (a plane with a radial texture and `depthWrite: false`, just above the ground, shrinking with height). `GridHelper` is for debugging.

## 2. Normalizing `.glb` models (`GLTFLoader` + `SkeletonUtils`)

Generated `model3d` `.glb` meshes arrive with arbitrary bounding boxes and centered origins (`[-0.5..0.5]` or `[-100..100]`). Always normalize height and plant feet at `y = 0` inside a wrapper `THREE.Group`, using relative URLs (`assets/models/...` for `public/assets/models/...`), and clone rigged models with `SkeletonUtils.clone` (`mesh.clone()` breaks `SkinnedMesh` skeletons!):

```ts
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const loader = new GLTFLoader();

export async function loadNormalizedGlb(url: string, targetHeightMeters = 1.7): Promise<{ template: THREE.Group; animations: THREE.AnimationClip[] }> {
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const scale = targetHeightMeters / Math.max(size.y, 0.001);
  model.scale.multiplyScalar(scale);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -scaledBox.min.y, -center.z); // Feet planted at y = 0, centered on XZ!

  const root = new THREE.Group();
  root.add(model);
  return { template: root, animations: gltf.animations };
}

export function spawnActorInstance(template: THREE.Group): THREE.Object3D {
  return SkeletonUtils.clone(template);
}
```

## 3. Painted surfaces when there are no models

Shapes built in code look bare beside a painted style reference. Let pictures carry the look. Make them from that reference with this stage's art, and only pictures the player will see: a sheet of poses or props that never reaches the screen does not improve the game.

| Part of the world | Picture |
| --- | --- |
| Floor, walls, ground | One seamless tile per material, repeated so one tile has a believable size |
| Paintings, windows, doors, signs, rugs | One picture each, on a plane or the front of a box |
| Sky or the view outside | One wide backdrop |
| Props a fixed camera sees from one side (a bush, a lamp post, a far building) | A cut-out on a plane that faces the camera, with a contact shadow on the floor |
| Characters | A ready or generated model when there is one. Otherwise shapes with painted faces and clothing, posed and lit against the reference. Say in the plan that they will look simpler than the sample |

```ts
const loadPicture = new THREE.TextureLoader();

export function painted(url: string, repeatX = 1, repeatY = 1): THREE.Texture {
  const map = loadPicture.load(url); // Relative: 'assets/textures/floor.webp'
  map.colorSpace = THREE.SRGBColorSpace; // Without this, painted colours come out washed.
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.anisotropy = 8; // Keeps a floor sharp at a low camera angle.
  return map;
}

// Floor:   new THREE.MeshToonMaterial({ map: painted('assets/textures/floor.webp', 6, 4) })
// Cut-out: new THREE.MeshBasicMaterial({ map: painted('assets/props/bush.webp'), transparent: true, alphaTest: 0.5 })
```

A picture already holds painted light. Give it even light, or an unlit material, so it is not shaded twice.

## 4. In-canvas 2D HUD & menus

Render a second, orthographic scene over the 3D pass. Two ways fill it, and they mix well: planes textured with the game's painted UI pieces, or an offscreen 2D canvas shown on a screen quad, below. The example shows the plumbing. Layout, art and font come from this game's layout image. The layer takes the window's own shape at 720 units on the short side: a fixed 1280×720 layer spread over the window squeezes every word and badge on a wide screen or a phone. Place each piece from its nearest edge or the middle, using `hud.w` and `hud.h`. In portrait, stack the pieces for the narrow width and move the 3D camera back until the play area fits across.

```ts
const hud = { w: 1280, h: 720 }; // Design units. Both change with the window.
const hudCanvas = document.createElement('canvas');
const hudCtx = hudCanvas.getContext('2d')!;
const hudTexture = new THREE.CanvasTexture(hudCanvas);
hudTexture.colorSpace = THREE.SRGBColorSpace;

const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(-640, 640, 360, -360, 0, 10);
const hudLayer = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ map: hudTexture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }), // Keeps UI art colours exact.
);
hudScene.add(hudLayer);

// Call at the start and on every resize, with the renderer's size in CSS pixels. Then redraw.
function resizeHud(width: number, height: number): void {
  if (!(width > 0 && height > 0)) return;
  const [minW, minH] = width >= height ? [1280, 720] : [720, 1280];
  const scale = Math.min(width / minW, height / minH);
  hud.w = width / scale;
  hud.h = height / scale;
  hudCam.right = hud.w / 2;
  hudCam.left = -hudCam.right;
  hudCam.top = hud.h / 2;
  hudCam.bottom = -hudCam.top;
  hudCam.updateProjectionMatrix();
  hudLayer.scale.set(hud.w, hud.h, 1);
  const sharp = scale * Math.min(devicePixelRatio, 2);
  hudCanvas.width = Math.round(hud.w * sharp);
  hudCanvas.height = Math.round(hud.h * sharp);
  hudCtx.setTransform(sharp, 0, 0, sharp, 0, 0); // Setting the size resets the context.
  hudTexture.dispose(); // The GPU copy keeps its old size otherwise.
}

// One function per HUD piece, drawn with this game's art, colours and font.
type HudPiece = (ctx: CanvasRenderingContext2D) => void;

function drawHud(pieces: HudPiece[]): void {
  hudCtx.clearRect(0, 0, hud.w, hud.h);
  for (const draw of pieces) {
    hudCtx.save();
    draw(hudCtx); // e.g. ctx.drawImage(frame, …), then a clipped fill at hp / maxHp
    hudCtx.restore();
  }
  hudTexture.needsUpdate = true; // Without this the GPU keeps showing the old HUD.
}

// Each frame in renderer.setAnimationLoop:
// renderer.clear();
// renderer.render(scene, camera);
// renderer.clearDepth();
// renderer.render(hudScene, hudCam);
```

Await `document.fonts.load(…)` before drawing with a web font. Redraw from live state on entry and when values, selection or layout change. Map pointer coordinates using the displayed HUD rectangle in CSS pixels. For a full-canvas HUD use `r = renderer.domElement.getBoundingClientRect()`, `x = (e.clientX - r.left) * hud.w / r.width` and `y = (e.clientY - r.top) * hud.h / r.height`. For letterboxing use the inner viewport rectangle and ignore clicks in the margins.

## 5. Camera controls, playtest & GPU cleanup

- **Pointer lock** requires a real user gesture. Clear held input when lock exits and follow the project's pause or resume behavior. If keyboard yaw is supported, `ArrowLeft` / `ArrowRight` can drive `yaw += (Number(left) - Number(right)) * 2.2 * dt`. Test pointer lock separately from keyboard input.
- **Zero-token tuning:** keep speed, gravity, camera distance, spawn rates and enemy stats in `src/tuning.json` (`src/tuning.ts`) so OpenPixo's **Tune** tab edits them live.
- **GPU disposal on restart:** `scene.remove(obj)` does **not** free WebGL memory! Traverse removed level trees to dispose geometries and materials:

```ts
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse(node => {
    if (node instanceof THREE.Mesh) {
      node.geometry.dispose();
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) mat.dispose();
    }
  });
}
```

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Raw `gltf.scene` added without `Box3` normalization | Normalize height and snap `-scaledBox.min.y` so actors match meter scale and stand on `y = 0` |
| `riggedGroup.clone()` on animated characters | `SkeletonUtils.clone(template)` so each actor gets its own bone bindings |
| A bare flat floor where jumps and distance cannot be judged | Give the ground texture, props or shadows from this world's style |
| Plain coloured walls and a bare floor beside a painted style reference | Paint the surfaces and flat props (section 3) |
| A HUD layer fixed at 1280×720 and spread over the window | `resizeHud` (section 4): text and badges keep their shape in every window |
| A plain cylinder or box as the collider of an uneven cliff | Collide with the visible mesh or its own outline, or the character and the camera sink into the rock (`character-controller-3d`) |
| The same dark background, grid floor and plain bars in every game | Fill `Look` and the HUD from the approved style reference |
| Allocate `new THREE.Vector3()` inside `setAnimationLoop` | Reuse module-scope scratch `Vector3` / `Box3` instances |
| Add `vite.config.ts` without `--configLoader native` | Use `vite.config.mjs` and keep `--configLoader native` on `dev`, `build`, `preview` |

## Done when

- [ ] `.glb` models stand planted on the ground at coherent meter proportions, and depth reads from the gameplay camera.
- [ ] Sky, light, ground and HUD match the approved style beside its reference image.
- [ ] The affected HUD or menu remains legible at the target size (`>= 18 px` CJK and `>= 20 px` body at 1280×720). Controls align with their hit areas after resizing. At 2560×1080, 1024×768 and, for a game that runs on phones, 390×844, nothing on the HUD is stretched, cut off or overlapping.
- [ ] Check the affected action with supported input and confirm the player-visible result matches game state. Report any untested devices or controls.
