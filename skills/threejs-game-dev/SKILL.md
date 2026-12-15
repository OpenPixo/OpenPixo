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
  example_prompt: Load player and enemy GLB models normalized to meter scale, add a ground grid with blob shadows, and render a crisp in-canvas 1280x720 HUD.
  example_prompt_i18n:
    zh-CN: 加载按米级高度归一化的主角与敌人 GLB 模型，添加地面网格与脚底投影，并绘制清晰的画布内 1280x720 HUD。
---

# Three.js 3D game development

Use for 3D gameplay, `.glb` asset integration, camera/lighting readability, in-canvas UI and lifecycle management in an OpenPixo Three.js + TypeScript + Vite project (`three` 0.180+). Read `character-controller-3d` alongside this skill when implementing capsule/Octree movement or third-person camera collision.

## Quick path

1. Inspect `package.json` (keep `--configLoader native` on every `vite` script!), `src/main.ts` and `src/tuning.json` (`src/tuning.ts`). Split growing games into focused modules (`world.ts`, `player.ts`, `enemies.ts`, `hud.ts`, each `<= 300` lines).
2. Set up readable 3D space: `ACESFilmicToneMapping`, hemisphere + directional key light, patterned ground / `GridHelper`, and circular blob shadows under moving actors so jump height and depth read clearly.
3. Normalize every loaded `.glb` with `THREE.Box3` to its target height in meters and snap feet to `y = 0` before attaching gameplay colliders.
4. Draw the HUD and controls for the current screen into an in-canvas `CanvasTexture` pass. Keep the first playable review on the approved action and its outcome. Build other screens when their stage calls for them.
5. For visible changes use `"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check,build,run --screenshot --json`, adding `--compare <path>` when a target exists. Replay the affected input with `pixo game playtest --script - --json` at the same target `--viewport`. Inspect the comparison or one relevant frame directly or with `pixo look` (text-only runs on OpenPixo credits only).

An isometric game built from painted 2D sprites places, orders and lights them by the game-art-set skill's `references/isometric-world.md` (foot anchors, draw order, walls from the floor, light): read it before writing that renderer.

## 1. Renderer, clamped loop & spatial readability

Unclamped `time` jumps when a browser tab resumes, launching physics into space. Clamp `dt <= 0.05` seconds, cap `devicePixelRatio` at `2`, and always give the floor visual scale cues:

```ts
import * as THREE from 'three';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.autoClear = false; // Required when rendering an orthographic HUD pass after the 3D scene.
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#162032');
scene.fog = new THREE.Fog('#162032', 28, 75);
scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85));
const sun = new THREE.DirectionalLight(0xfff7ed, 2.6);
sun.position.set(12, 22, 14);
scene.add(sun);

// Ground plane + grid + reusable blob shadow texture so jumps and depth are unmistakable:
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.9 }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground, new THREE.GridHelper(80, 40, 0x334155, 0x243247));
```

Place a subtle dark circle (`RingGeometry` or radial `CanvasTexture` plane with `depthWrite: false`, `opacity: 0.45`) at `(actor.x, groundY + 0.02, actor.z)` under the player, enemies and pickups, shrinking slightly with height above ground.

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

## 3. In-canvas 2D HUD & menus

Use an offscreen canvas displayed on an orthographic screen quad. The example uses a landscape design size. Match the HUD and controls to the project's aspect ratio and readable text size. For portrait, reflow the layout before drawing.

```ts
const hudCanvas = document.createElement('canvas');
const hudW = 1280, hudH = 720;
hudCanvas.width = hudW;
hudCanvas.height = hudH;
const hudCtx = hudCanvas.getContext('2d')!;
const hudTexture = new THREE.CanvasTexture(hudCanvas);
hudTexture.colorSpace = THREE.SRGBColorSpace;

const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(-hudW / 2, hudW / 2, hudH / 2, -hudH / 2, 0, 10);
hudScene.add(new THREE.Mesh(
  new THREE.PlaneGeometry(hudW, hudH),
  new THREE.MeshBasicMaterial({ map: hudTexture, transparent: true, depthTest: false, depthWrite: false }),
));

function drawHud(hp: number, maxHp: number, score: number): void {
  hudCtx.clearRect(0, 0, hudW, hudH);
  hudCtx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  hudCtx.fillRect(24, 24, 240, 22);
  hudCtx.fillStyle = '#34d399';
  hudCtx.fillRect(26, 26, Math.round(236 * Math.max(0, hp / maxHp)), 18);
  hudCtx.font = '700 22px system-ui, sans-serif';
  hudCtx.lineWidth = 4;
  hudCtx.strokeStyle = '#090d16';
  hudCtx.fillStyle = '#f8fafc';
  hudCtx.textAlign = 'right';
  hudCtx.strokeText(`${score}`, hudW - 24, 44);
  hudCtx.fillText(`${score}`, hudW - 24, 44);
  hudTexture.needsUpdate = true;
}

// Each frame in renderer.setAnimationLoop:
// renderer.clear();
// renderer.render(scene, camera);
// renderer.clearDepth();
// renderer.render(hudScene, hudCam);
```

Redraw from live state on entry and when values, selection or layout change. Map pointer coordinates using the displayed HUD rectangle in CSS pixels. For a full-canvas HUD use `r = renderer.domElement.getBoundingClientRect()`, `x = (e.clientX - r.left) * hudW / r.width` and `y = (e.clientY - r.top) * hudH / r.height`. For letterboxing use the inner viewport rectangle and ignore clicks in the margins.

## 4. Camera controls, playtest & GPU cleanup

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
| Unlit solid-color floor with no shadows | Add `GridHelper`/textured tiles + actor blob shadows so 3D depth and jump arcs read |
| Allocate `new THREE.Vector3()` inside `setAnimationLoop` | Reuse module-scope scratch `Vector3` / `Box3` instances |
| Add `vite.config.ts` without `--configLoader native` | Use `vite.config.mjs` and keep `--configLoader native` on `dev`, `build`, `preview` |

## Done when

- [ ] `.glb` models stand planted on the ground at coherent meter proportions, with blob shadows and readable lighting.
- [ ] The affected HUD or menu remains legible at the target size (`>= 18 px` CJK and `>= 20 px` body at 1280×720). Controls align with their hit areas after resizing.
- [ ] Check the affected action with supported input and confirm the player-visible result matches game state. Report any untested devices or controls.
