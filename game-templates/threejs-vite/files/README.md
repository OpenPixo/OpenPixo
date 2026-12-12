# Three.js Starter

Three.js + TypeScript + Vite starter for OpenPixo.

## Camera and input

The setup choice is stored in `src/openpixo-view.json`. Change `perspective` to try another view.

| Value | Camera |
| --- | --- |
| `first-person-3d` | Perspective at eye height, facing −Z |
| `third-person-3d` | Perspective looking toward the subject from behind and above |
| `top-down-3d` | Orthographic looking straight down, −Z at the top |
| `isometric-3d` | Orthographic with equal projected axis scales |
| `null` or `hd-2d` | Original angled perspective, ready for customization |

The four 3D presets show a small debug ring at the clicked ground point. For first person, click below the horizon. These are initial camera transforms. Attach the camera to your own player or controller for tracking.

Keep the simulation in XZ world coordinates with Y up. Use `groundAt` in `src/view.ts` for the flat ground and `pointerRay` with `intersectObjects` for terrain or objects. A miss returns no ground point. Use `projectToClient` to anchor interface elements to visible world points. Both directions use the canvas bounding rectangle in CSS pixels, including its offset.

## Commands

Use Node 24 and pnpm 10.33.2. Both checks and builds run the headless projection tests in `checks/view.ts`.

```bash
pnpm install
pnpm dev
pnpm check
pnpm build
```

Gameplay numbers live in `src/tuning.json` (`src/TUNING.md`) so OpenPixo's **Tune** tab can adjust them live.

## Optional playable kits

The project setup selects a module in `src/openpixo-view.json` and installs it under `src/openpixo/`. A project with neither module keeps the cube and the ground picking marker. To return to that reference scene, remove the kit name from the `modules` array.

- **Exploration** uses first or third person. Walk with WASD, turn with the left and right arrows or drag, and use E near an object. Take the amber key, unlock the gate and reach the teal exit. R restarts. The third-person camera shortens its reach near walls. Edit collision footprints, placement and movement in `src/openpixo/exploration.ts`.
- **Racing** uses an assisted circuit. Hold W to accelerate, S to brake and A or D to select a lane. Shoulder contact slows the car. Pass every gate to advance a lap and chase the fastest lap's ghost. R restarts the race. Edit track and vehicle values in `src/openpixo/racing.ts`.

Replace visual meshes in `src/kit-art.ts`. Keep the origin on the ground with local forward along −Z. The controls, camera, HUD and sound cues are in `src/kit.ts`. During play, `window.openpixoState()` reads a snapshot for automated checks. Exploration exposes `distance`, `interactions` and `escaped`. Racing exposes completed laps in `lap`, cumulative `checkpoints`, `best` in seconds and `finished`.
