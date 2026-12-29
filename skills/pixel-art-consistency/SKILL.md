---
name: pixel-art-consistency
en_name: Pixel art consistency
zh_name: 像素美术一致性
description: Align selected existing sprites in a game whose chosen look is pixel art to its native grid, canvas, outline and, only if the user set one, its palette. Not for games with another look, generating new art (game-art-set) or choosing a new art style.
en_description: Align selected existing sprites in a game whose chosen look is pixel art to its native grid, canvas, outline and, only if the user set one, its palette. Not for games with another look, generating new art (game-art-set) or choosing a new art style.
zh_description: 在选定像素画风的游戏中，按原生网格、画布、描边以及用户设定的调色板（仅当用户设了）统一选定的已有精灵；不用于其他画风的游戏、生成新美术（game-art-set）或选择新画风。
triggers:
  - consistent pixel art
  - pixel sprite palette
  - pixel grid
  - blurry pixel sprites
  - 像素图模糊
  - 像素美术一致性
  - 统一像素精灵调色板
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - phaser
  category: game-assets
  example_prompt: Snap our generated hero and enemy sprites onto a clean 32x32 native pixel grid with aligned feet and integer camera zoom.
  example_prompt_i18n:
    zh-CN: 将生成的角色与敌人精灵对齐到干净的 32x32 原生像素网格，统一脚底基线与整数镜头缩放。
---

# Pixel art consistency

Align selected existing sprites only when the game's chosen look (its style reference or the user's direction) is pixel art; never turn another look into pixel art.
The user's choices, the style reference, project art conventions, engine version and architecture take precedence.
A palette is a requirement only when the user set it (Palette in Game setup, or in chat); a style's palette or one extracted from an image is a suggestion. Without a user palette, keep each sprite's colours and fix only grid, canvas, outline and alignment.
For a small edit, state the relevant rule in the handoff rather than requiring a new style document.
Generation (game-art-set) or a new art direction is a separate task.

## Quick path

1. Inspect the style reference (`pixo style get "$PIXO_PROJECT_ID"`) or another approved sprite, and the selected input: `pixo asset info <path> --json`; inspect `pixo asset provenance <path> --json` when origin matters.
2. Confirm native canvas, visible baseline, palette and intended display scale before changing pixels.
3. Choose the smallest correction from the table and produce derivatives, preserving originals.
4. Review native-size and integer-zoom previews over light, dark and gameplay backgrounds.
5. After wiring reviewed files, run `pixo game verify --steps check,build,run --screenshot --json`; inspect the actual screenshot and step results.

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.
All paths below are project-relative examples; use the real output paths in each JSON report.
On Unity, `run` and `--screenshot` are skipped: use `--steps check,build` and review in the Game view at the target resolution.

## Choose a correction

| Defect or request | Choose | Limits to check |
| --- | --- | --- |
| High-res generated sprite needs clean native pixel grid + crisp alpha | `pixelate --size <native-size> --sample average --small --dither none` | Produces true low-res pixel sprite (`32×32`, `48×48`) with hard alpha edges |
| Off the user's palette, grid already correct | `pixelate --size <input-longest-side> --palette <file> --dither none` | Remaps RGB; alpha values remain |
| User asks for a palette proposal | `palette --colors 16` | A proposal only; it becomes a requirement when the user adopts it |
| Enlarge native pixels | `resize --scale 2 --filter nearest` | Integer scale preserves clusters; display scaling is separate |
| Sheet needs per-cell editing | `slice --cell 32x32` | Confirm margin, spacing and expected count |
| Feet or pivots jump between frames | `frames check <frames...>`, then `frames align --canvas 32x32 --filter nearest` | Keeps one shared scale and plants feet on one baseline; never `trim` frames individually |

### World-pixel budget (preventing giant unscaled sprites)

Match native sprite dimensions to the logical pixel world (`1280×720` divided by integer world camera zoom):

| World zoom (`1280×720`) | Logical world view | Terrain tile | Player canvas | Common enemy | Pickup / icon |
| --- | --- | --- | --- | --- | --- |
| `4×` (`320×180`) | Classic 16-bit tight view | `16×16` | `24×32` or `32×32` | `16×16`–`24×24` | `12×12`–`16×16` |
| `3×` (`426×240`) | Action platformer / survivor | `16×16` or `24×24` | `32×32` or `48×48` | `24×24`–`32×32` | `16×16` |
| `2×` (`640×360`) | Detailed HD pixel | `32×32` | `48×64` or `64×64` | `32×32`–`48×48` | `24×24` |

Never drop an unscaled `512×512` generated PNG directly into a zoomed pixel world without downsizing (`pixelate --sample average --small` or `setDisplaySize`), and always inspect the final in-game screenshot with `pixo look` (text-only runs; otherwise open the image yourself).

Useful contract fields, only where needed:

| Field | Example |
| --- | --- |
| Canvas and grid | Player 32 × 32, tiles 16 × 16; one drawn pixel per native pixel |
| Palette and alpha | The user's `art/palette.hex` (only if they set one), six-digit RGB entries; opaque or transparent unless style allows partial alpha |
| Outline | One native pixel; deliberate outline color and contour rule |
| Alignment | Feet at y=29 on every frame; same pivot and canvas |
| Display | Integer enlargement, nearest filtering; mipmaps disabled where inappropriate |

Different asset families may deliberately have different palettes or outlines.

## Deterministic commands

For a native 32 × 32 frame, palette-only remapping keeps its spatial resolution:

```sh
pixo asset pixelate sprites/hero_idle.png --size 32 --palette art/palette.hex --dither none --out sprites/hero-palette --dry-run --json
pixo asset pixelate sprites/hero_idle.png --size 32 --palette art/palette.hex --dither none --out sprites/hero-palette --json
pixo asset resize sprites/hero_idle.png --scale 2 --filter nearest --out sprites/hero-2x --json
pixo asset slice public/assets/player.png --cell 32x32 --out public/assets/player-frames --json
```

- `--out` is a folder of the game's own art for anything the game loads. `derived/`, the default, is for tries and may be cleared.
- `--size` is the longest side of an intermediate image, enlarged back to original dimensions.
- On a 192 × 32 sheet, `--size 32` shrinks the entire sheet. Slice first or use its actual longest side for palette-only work.
- `pixo asset palette <image> --colors 16 --json` extracts GPL and HEX without applying them by default.
- `--dither ordered` is an art choice; `none` is usually clearer for small characters.
- `trim --padding` crops bounds and adds equal border padding; it cannot align feet to a shared canvas.
- Read failures, outputs and `originalsPreserved`; existing output files are skipped, so choose a fresh destination for a revised pass.

## Engine anchors

**Godot 4**

- Keep `viewport_width=1280`, `viewport_height=720`, `stretch/mode="canvas_items"` in `project.godot` so UI/CJK text stays sharp, set `texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST` on the gameplay world root, and apply integer world zoom on `Camera2D` (`zoom = Vector2(3, 3)` or `Vector2(4, 4)`), keeping HUD Control nodes in a zoom-1 `CanvasLayer`.
- Inspect import mipmaps and compression on the selected textures. Reimport through the editor or `pixo game verify --steps check --json`.
- Preserve source files and project-owned `.import` sidecars; regenerate caches in `.godot/` through Godot.
- For an editor or source audit, `Image.load_from_file(path)` reads source pixels; handle load failure.
- In an exported game, use the imported Texture2D's `get_image()` when CPU pixel access is needed; source files may not be present.
- If that Image is compressed, check `is_compressed()` and the result of `decompress()` before reading pixels.
- A size and palette checker can count off-palette and partial-alpha pixels, but cannot certify intentional silhouettes or outline quality.

**Phaser 3**

```ts
// Game config: keep the canvas at 1280x720 or more, and add roundPixels: true.
// Do not set pixelArt: true or antialias: false on the whole game: they scale text with hard edges.
// After loading, per pixel-art texture:
this.textures.get('player').setFilter(Phaser.Textures.FilterMode.NEAREST);
// The chunky look comes from a whole-number zoom of the world camera; HUD text stays in a zoom-1 UI scene.
this.cameras.main.setZoom(3);
```

`FIT` can still yield a fractional CSS display scale. Inspect target viewports at the screenshot size.
Vite public assets load without the `public/` URL prefix. Keep gameplay hitboxes in their existing units when swapping art.

**Unity 6**

Pixel art needs specific import settings; the defaults blur and recolor it. To enforce them on one folder, this Editor-only postprocessor runs on every import in that folder:

```csharp
using UnityEditor;
using UnityEngine;

public sealed class PixelArtImport : AssetPostprocessor
{
    private void OnPreprocessTexture()
    {
        if (!assetPath.StartsWith("Assets/Art/Pixel/")) return;
        var importer = (TextureImporter)assetImporter;
        importer.filterMode = FilterMode.Point;
        importer.textureCompression = TextureImporterCompression.Uncompressed;
        importer.mipmapEnabled = false;
        importer.spritePixelsPerUnit = 16; // The family's agreed value.
    }
}
```

- Default compression changes exact colors, so a palette check on the source can pass while the game shows something else. Check Platform Overrides too, because Android and iOS tabs can override the default tab.
- Keep Pixels Per Unit the same across a family, or characters end up different sizes on screen. Keep the sprite's Mesh Type Full Rect when frames share a canvas.
- Use the Pixel Perfect Camera (URP's, or `com.unity.2d.pixel-perfect` on Built-in), with the Assets Pixels Per Unit and reference resolution set. A fractional Game view scale still shows uneven pixels, so review at integer multiples. Its Crop Frame and Grid Snapping settings change what the player sees, so change them only when the task asks.
- Sprite Atlas: Point filter, padding of 2 or more, Tight Packing and Allow Rotation off. Too little padding causes bleed lines.
- Reads through `Texture2D.GetPixels32()` need Read/Write enabled. Use `pixo asset` on the source file for audits instead of changing import settings.
- Keep each `.meta` when replacing a PNG, so pivots and slices survive. A sheet with changed dimensions still needs reslicing.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Palette remapping fixes partial alpha | Check and repair alpha separately; pixelate preserves it |
| Force one palette on every family | Use the approved family rules; environment colors may differ |
| Resize with both width and height blindly | Preserve aspect ratio; unequal dimensions stretch clusters |
| Trim every animation frame independently | Keep canvases or preserve offsets so pivots remain stable |
| Treat nearest sampling as a complete fix | Also inspect source grid, display scale, camera rounding and atlas bleed |

## Done when

- [ ] Selected derivatives match the agreed canvas, alpha and baseline rules (and the user's palette, if set) without unrequested art changes.
- [ ] Native-size, integer-zoom and in-game reviews include animation transitions and actual backgrounds.
- [ ] Output paths and preservation results are checked; unresolved visual defects are named.
- [ ] Use `pixo game playtest` (or ask the user to play in the Game tab, or the Editor on Unity) if motion or alignment needs interaction; a build alone cannot establish art consistency.
- [ ] After integration, inspect `pixo game verify --steps check,build,run --screenshot --json`; identify skipped checks and visually review the screenshot.
