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
