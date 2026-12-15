---
name: game-art-set
en_name: Matching game art set
zh_name: 风格统一的游戏美术
description: Generate new sprites, animation frames, props, icons, tiles, backgrounds or 3D-model concept images that match the game's style reference, with one style sheet and a fixed prompt template per asset family. Use when a stage needs new art; not for key images or planning's style samples (game-key-image), processing existing files or fixing pixel grids.
en_description: Generate new sprites, animation frames, props, icons, tiles, backgrounds or 3D-model concept images that match the game's style reference, with one style sheet and a fixed prompt template per asset family. Use when a stage needs new art; not for key images or planning's style samples (game-key-image), processing existing files or fixing pixel grids.
zh_description: 按游戏的风格参考图生成新的角色、动画帧、道具、图标、瓦片、背景或 3D 模型概念图：一份风格说明，每类素材一个固定的提示词模板。适用于某个阶段需要新美术时；不用于效果图和规划时的画风样图（game-key-image）、处理已有文件或修像素网格。
triggers:
  - game art
  - matching sprites
  - consistent art style
  - generate sprites
  - style reference
  - 生成游戏美术
  - 风格统一
  - 生成角色图
  - 生成道具
  - 风格参考图
  - isometric art
  - 等角美术
license: Apache-2.0
pixo:
  mode: utility
  category: game-assets
  example_prompt: Make the stage 2 art from the style reference — the slime enemy with idle and hop frames, coin, key and heart pickups, and a grass tile — list it with the credits first, then generate and wire it in.
  example_prompt_i18n:
    zh-CN: 按风格参考图做第 2 阶段的美术——史莱姆敌人（待机和跳动帧）、金币、钥匙和爱心拾取物、一块草地瓦片——先列出清单和积分，再生成并接进游戏。
---

# Matching game art set

Keep lighting, view, outlines and detail consistent across the set. Use three shared inputs.

1. **The anchor** is the style image the user chose. Check how it is attached before using the examples below.
2. **The style line** is one sentence to reuse verbatim in each prompt or recipe style field.
3. **A family template** gives each kind of asset a consistent prompt.

The media section of the system prompt owns how to call the tools: sizes, `--sheet` for small art, `--sheet --frames` for characters that move, `frames check`, and the art list and art card. Follow it. This skill only adds what goes into each prompt and how to check that the result matches the game. The user's choices and the approved plan come first.

## Quick path

1. **Find the anchor.** Run `pixo style get "$PIXO_PROJECT_ID" --json`. Read `referenceImage` and `autoReference`.
   - With `autoReference: true`, the host attaches the image to supported image generation and image recipes. Omit the anchor from the examples below. Keep explicit subject images such as the character design or layout. Only the user can enable, replace, disable or clear an automatic reference.
   - Otherwise a saved image is advisory. Pass it as shown below when the model or recipe accepts a reference. With no saved image, check the plan. If it names none, ask the user to choose an existing image or use `game-key-image`. Record their pick as advisory with `pixo style reference "$PIXO_PROJECT_ID" <path>`.
2. **Write or reuse `art/style-sheet.md`** (format below). Write it once per game; later stages read it and add only new families.
3. **Write the asset list:** one row per image or sheet with id, family, concrete features, final size and output path. A new area or a changed look starts with its key image (`game-key-image`), listed first and made first; the area's tiles, props and characters are then made to add up to that screen. Choose the focal element for each screen from the player's current task. Reuse the game scene or an existing asset when it already tells the story. Request new art only where the current stage needs it. Keep changing values and interaction states out of the flattened artwork. A full-screen background is listed at the game's size in Game setup; when that exceeds the 1536 px long-edge cap, note that it renders at the cap and is upscaled with `pixo asset resize`. Show and confirm it exactly as the build rules in the system prompt say (art list, or the art card when it spends credits); this skill adds no approval step of its own.
4. **Make the first image of each family, check it, then the rest.** A wrong first image is cheaper to fix than a wrong set.
5. **Check every result** against the review list. Retry only within the approved scope and host spending rules. Change one part of the prompt at a time and report persistent failures.
6. **Wire the art in and see it in the game** next to the existing art (`pixo game verify --steps check,build,run --screenshot --json`, and a playtest for anything that moves).

## Focused design jobs

When the task is one of these, also read the file named here before making or placing art. It adds the method for that job; the game's style reference, the style sheet and the confirmed plan still decide the look.

| Job | Read |
| --- | --- |
| Isometric (2:1) art: the `pixo asset iso` kit for blocks, walls and furniture, ground blocks, wall runs, props, characters at one scale | [references/isometric-kit.md](references/isometric-kit.md) |
| Putting isometric sprites in the engine: foot anchors, draw order, walls from the floor, light, facing | [references/isometric-world.md](references/isometric-world.md) |

## The style sheet

`art/style-sheet.md` holds only these fields, filled from the anchor and the plan:

```text
Anchor: concept/style-2.png
Style line: Hand-painted storybook style, soft gouache texture, warm light from the top left, thick dark-brown outlines, simple flat shading.
Avoid: photo realism, 3D render look, gradients on outlines, text, watermark, drop shadows.
View: side view (platformer); props and pickups face the camera
Palette: (only if the user set one) art/palette.hex
Heights: player 1.0, slime 0.6, door 1.6
Sizes: player 128x128, slime 96x96, pickups 64x64, tiles 64x64
```

When `art/style-bible.md` exists (written by `game-key-image`), the style line is its Style DNA, word for word, and the view and heights come from its camera line. Otherwise, to write the style line, look at the anchor and describe five things: medium or technique, texture, light direction, outline, shading. Write what you see, not mood words. Never add extra style words to a single prompt; when the style should change, the user changes the sheet. Pick sizes from the media section's size table and keep them in proportion to the heights row.

## Turn vague words into features

A weak prompt says how something should feel ("cute", "scary", "powerful"). A strong prompt says what is visible. Before writing a row, turn each mood word into 3–5 features of shape, proportion, colour or material:

| Word | Features |
| --- | --- |
| cute | head a third of body height, round shapes, short limbs, big eyes set low |
| scary | mouth too wide, pinprick pupils, long thin limbs, hunched pose |
| heavy / strong | wide base, small head, thick forearms, armour plates |
| magical | glowing core, floating parts, one accent colour used nowhere else |
| valuable | gold with one bright highlight, simple readable shape, small sparkle |

The features go in the asset row and in the prompt, after the subject.

## Family templates

Fill `<…>` from the sheet. These examples assume a manual anchor. With automatic reuse, drop `--image <anchor>`. The host appends it after the subject. For a character state with one design, the design becomes image 1 and the anchor image 2.

| Family | Prompt | Usual flags |
| --- | --- | --- |
| Character design | `<subject>, <features>. Single character, full body, centered, <view>, facing right, idle pose. Use Image 1 ONLY for rendering style, lighting and outline weight; do not include scenery or characters from Image 1. <style line> Plain flat background, no ground, no shadow, no text. Avoid: <avoid>` | `--image <anchor> --transparent --size <sheet size>` |
| Character state | `The same character as image 2, <state>: frame 1 <pose>, frame 2 <pose>, … Same proportions, colours and outline in every frame. <style line>` | `--sheet 3x2 --frames --image <anchor> --image <design> --transparent --size <sheet size>` |
| Small set (pickups, icons, small props) | `<what the set is>: <piece 1 + features>, <piece 2 + features>, … Each one whole, centered, <view>, bold readable silhouette. Use Image 1 ONLY for rendering style. <style line> No text.` | `--sheet <grid> --names <a,b,…> --image <anchor> --transparent --size <piece size>` |
| Single prop | `<subject>, <features>. Single object, whole object visible, centered, <view>. Use Image 1 ONLY for rendering style. <style line> Plain flat background, no shadow, no text.` | `--image <anchor> --transparent` |
| Tile / texture | `<surface>, <features>. Seamless tileable texture, top-down, flat even lighting, no perspective, no objects cut off at the edges. Use Image 1 ONLY for rendering style. <style line>` | `--image <anchor> --size <tile size>`, then `pixo asset seamless-check`  An isometric game uses floor blocks instead ([references/isometric-kit.md](references/isometric-kit.md)). |
| Background layer | `<place>, <features>. <far / middle> layer only, wide view, no characters, nothing in the foreground. <style line>` | `--image <anchor> --background scene`; nearer layers `--transparent` |
| 3D concept | `<subject>, <features>. Front view, A-pose with arms 40 degrees from the body, legs slightly apart, whole body visible, plain light-grey background, even lighting, no shadow. <style line>` | `--image <anchor>`, then use the approved concept in `model-from-image` if the stage includes a 3D model |

Keep on-screen proportions coherent across families: typically `player ≈ 1.5× tile`, `common enemy ≈ 0.75–1.0× tile`, `boss ≈ 2.2–3.0× tile`, `pickup ≈ 0.45× tile`. A new variant of an approved asset passes that asset as image 2 and describes only the change ("the same slime, but blue and twice as wide").

## Generating, Workshop packs, and character tools

Media and recipe commands inherit `PIXO_PROJECT_ID`. Otherwise add `--project <id>`. Before spending credits on generic tiles, icons or VFX, check installed **Workshop packs** (`assets/packs/<pack>/PACK.md`), or search free/owned packs with `pixo store list --kind asset-pack --json` and `pixo store install <name> --json`. When the host offers these features and the stage calls for them, check **Animated Characters** (`pixo character sample --json` or `pixo character mine --json`) and **Pixo Motion** (`pixo motion list --json`).

This example passes an advisory reference. Omit `--image concept/style-2.png` when automatic.

```text
pixo media generate --surface image --model <id-from-system-prompt-Models> --prompt-file art/prompts/slime.txt --image concept/style-2.png --transparent --size 96x96 --output public/assets/enemies/slime.png --json
```

- Pick a reference-capable image model from the Models list. Use `--no-reference` on `media generate` or `recipe run` only when this asset should deliberately depart from the game's look. It skips the automatic image once and keeps explicit inputs. Never use it to bypass an error.
- Put each prompt in `art/prompts/<id>.txt`, so a retry or variant starts from the exact text.
- Once the game has a style reference, omit `--style` unless the user asks for one.
- A slow model returns a `taskId` after ~25 s: wait with `pixo media wait <taskId> --since <nextSince>`. Keep at most 2 image jobs in flight after a family's first image passes review.

## Recipes and character cards

Read `pixo recipe show <id> --json` first. Supply only its declared inputs. Follow the host's art budget and approval rules for each step, including retries.

- For a manual anchor, the plain `image` recipe takes `--input "reference=<anchor>"`. The presets `item-icon-set`, `tileset-seamless`, `parallax-layers`, `ui-nine-slice`, `vfx-sequence`, `pbr-texture` and `skybox` take `--input "style=<style line>"` as text. The host handles automatic images separately. Local tools, cutout, audio, video and 3D generation get no automatic image.
- For `model-from-image`, pass the approved subject with `--input "image=<concept>" --input name=<name>`. For `character-turnaround` and the animation sheets below, supply either `--input "picture=<approved-design.png>"` or `--input character=<slug>` for a saved character card.
- For fine edges lost to chroma keying, the hosted cutout takes a project picture with `pixo recipe run act-cutout --input "source=<path>" --wait --json`. Inspect the edges before adoption.

Choose animation recipes by how many directions the character faces. Draw the sheet first, check every facing and the character's proportions, then animate the chosen sheet. For example, run `pixo recipe run sprite-walk-sheet-8dir --input character=<slug> --wait --json`, then `pixo recipe run sprite-walk-8dir --source-run <sheetRunId> --candidate <sheetCandidateId> --wait --json`.

| Motion | Sheet | Animation |
| --- | --- | --- |
| Eight-direction walk | `sprite-walk-sheet-8dir` | `sprite-walk-8dir` |
| Eight-direction idle | `sprite-idle-sheet-8dir` | `sprite-idle-8dir` |
| Side walk | `sprite-walk-sheet-side` | `sprite-walk-side` |
| Side idle | `sprite-idle-sheet-side` | `sprite-idle-side` |
| Side attack, same `--input "attack=<action>"` on both steps | `sprite-attack-sheet-side` | `sprite-attack-side` |

For other states such as a jump, use the character state template with `--sheet <grid> --frames`. Check the frames and export them with `pixo asset export-spritesheet`.

Review the staged files and check results. A `ready` run can contain failed checks. Adopt only the reviewed result with `pixo recipe adopt <runId> --candidate <id> --json` and use the returned paths. For an animation these IDs belong to the second run.

## Review every result

Inspect every generated sheet or candidate with `pixo look <path> --question "Does this match the style anchor's outline/lighting, is the whole subject centered without cropped edges, and is alpha clean with no background halo or text?"` (text-only runs on OpenPixo credits only, otherwise inspect the image directly):

- [ ] Next to the anchor and the other approved images, it looks like the same game: light direction, outline, texture and detail level.
- [ ] Every requested cell contains the intended subject. Check direct sheets for `empty` or `touchesEdge` in `file.pieces`. On recipe results, check the sliced files as well as the original sheet.
- [ ] Cutouts show the full subject against both light and dark backgrounds with no stray shadow, ground patch, frame, text or watermark.
- [ ] Size matches the sheet and height matches the heights row.
- [ ] Every feature in the row is visible.
- [ ] For loose frames, run `pixo asset frames check <frames in order...> --json` and review `summary.ok` and `summary.issues`. A crouch may deliberately be shorter.

If it fails, change one thing in the prompt (usually a missing feature or a stronger "no …") and follow the same approval rules for any regeneration. Do not paint over or crop a bad image to save it; `frames align` is for frames that are right but placed unevenly.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| New style adjectives in each prompt | One style line, word for word; extra words pull each image a different way |
| "A scary toy soldier" | List visible features; the model cannot draw a feeling |
| Six pickups as six calls | One `--sheet` with `--names`, which costs one image |
| Several unrelated assets in one prompt without `--sheet` | `--sheet` lays out and cuts the grid; a free-form group image loses edges and sizes |
| Generating the whole list, then looking | First image of each family, check, then the rest |
| A character state without its design | Pass the design, or every state shows a slightly different character |
| Characters with different sizes on screen | Use the heights row and the sheet's sizes, then check them in the game |
| Arms down on a 3D concept | A-pose at 40°; arms against the body fuse in the 3D model |

## Done when

- [ ] `art/style-sheet.md` exists and every new prompt in `art/prompts/` uses its style line.
- [ ] Everything on the approved list was generated, reviewed and placed at its path; anything that did not pass review is named for the user.
- [ ] The art is wired into the game; a screenshot shows it next to the existing art, and anything that moves was watched in a playtest.
- [ ] The reply says what was made, how many credits it used and what is still missing.
