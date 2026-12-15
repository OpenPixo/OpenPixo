# Project notes

A 3D browser game made from OpenPixo's Three.js starter (Three.js, TypeScript, Vite).

## Where things are

- Entry and 3D scene loop: `src/main.ts` (full-viewport WebGL canvas, clamped `dt <= 0.05` seconds, `ACESFilmicToneMapping`, ground reference grid).
- The camera preset comes from `src/openpixo-view.json`. Keep the simulation in world coordinates and projection, resize and picking in `src/view.ts`. Pass pointer client coordinates and the canvas bounding rectangle in CSS pixels.
- Live tuning: `src/tuning.json` and `src/tuning.ts` (editable in OpenPixo's Tune tab without spending tokens; see `src/TUNING.md`).
- Static 3D models (`.glb`), textures and audio: place under `public/assets/` and load with relative URLs (`assets/...`) so Vite dev, build, single-file export and `superpixo.com` all resolve them.
- Keep `--configLoader native` on every `vite` script in `package.json`.

## Rules for 3D games

- Normalize loaded `.glb` meshes with `THREE.Box3` to a target height in meters and snap feet to `y = 0` before adding colliders.
- Add a ground grid/plane and blob shadow under moving actors so jump height and depth read clearly.
- Pair `PointerLockControls` with `ArrowLeft`/`ArrowRight` yaw fallback so keyboard-only and automated playtests can steer the camera.
- Draw HUD and menus inside a crisp 2D canvas HUD layer (`>= 18px` CJK, `>= 20px` body text) rather than raw HTML `<button>` overlays.

## Check, build, playtest

- Use Node 24. After `pnpm install`, `pnpm run check` typechecks and runs `checks/view.ts`. `pnpm build` also bundles into `dist/`. `pnpm dev` starts Vite.
- Check `modules` in `src/openpixo-view.json`. Without a kit the cube rotates, and the four 3D presets show a ground marker when you click below the horizon.
- For a kit, `src/kit.ts` connects input and the HUD to rules in `src/openpixo/`. Change meshes in `src/kit-art.ts`. Read `window.openpixoState()` to check progress.
- In exploration, walk with WASD, turn with Left/Right or drag, and press E near objects. In racing, W accelerates, S brakes and A/D changes lanes. R restarts either kit.
