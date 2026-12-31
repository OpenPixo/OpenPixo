---
name: game-art-set
en_name: Matching game art set
zh_name: 风格统一的游戏美术
description: Generate new sprites, animation frames, props, icons, tiles, backgrounds or 3D-model concept images that match the game's style reference, from one shared style line and approved originals, and change one part of a figure in all its pictures (a striped shirt, another hat). Use when a stage needs new art or the user wants existing art to look different; not for key images or planning's style samples (game-key-image), processing existing files or fixing pixel grids.
en_description: Generate new sprites, animation frames, props, icons, tiles, backgrounds or 3D-model concept images that match the game's style reference, from one shared style line and approved originals, and change one part of a figure in all its pictures (a striped shirt, another hat). Use when a stage needs new art or the user wants existing art to look different; not for key images or planning's style samples (game-key-image), processing existing files or fixing pixel grids.
zh_description: 按游戏的风格参考图生成新的角色、动画帧、道具、图标、瓦片、背景或 3D 模型概念图：共用一句风格说明，并以确认过的原图为准；也能把角色的某个部位在所有图片里一起改掉（上衣换成条纹、换一顶帽子）。适用于某个阶段需要新美术，或用户想改已有美术的样子时；不用于效果图和规划时的画风样图（game-key-image）、处理已有文件或修像素网格。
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
  - change a colour
  - recolour a character
  - another hat
  - 换颜色
  - 换装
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

Everything on screen should look like it came from one game. Three shared inputs do that:

1. **The anchor**: the style image the user chose.
2. **The style line**: one sentence describing it, word for word in every prompt.
3. **Approved originals**: a new state, variant or neighbour is made from the picture already approved, never from its description alone.

The user's choices, the approved plan and this game's own design come first; sizes and examples here are starting points. The system prompt's media section owns tools, sizes, sheets, frame checks, the art list and paying. This skill covers what goes into a prompt and how to judge the result.

## Steps

1. **Find the anchor.** Run `pixo style get "$PIXO_PROJECT_ID" --json` and read `referenceImage` and `autoReference`.
   - `autoReference: true`: the host attaches the image to supported image generation and image recipes. Leave the anchor out of the examples below; still pass subject images such as a character design. Only the user can turn this on or off, or change the image.
   - Otherwise the saved image is advisory: pass it yourself where the model or recipe takes a reference. With none saved, use the one the plan names, or ask the user to choose or make one (`game-key-image`), then record it with `pixo style reference "$PIXO_PROJECT_ID" <path>`.
2. **Write `art/style-sheet.md` once**, or reuse it (below).
3. **List what this stage needs**, one row per image or sheet: id, what it is, its visible features, size and path. What a screen's picture shows is cut from that picture (`game-key-image`, 拆图) and is not made again: list its edits, and new art only for what no picture shows. Reuse existing art where it already does the job. A new area or look starts with its key image. Leave changing values and button states out of painted art. Get the list confirmed the way the system prompt says; this skill adds no approval of its own.
4. **Order the whole list at once** where approved screens or designs already show the look: the pictures are painted side by side, and group by group the user waits for each group. Only a look nobody has seen yet gets one first image to check, because a wrong one is cheaper to fix than a wrong set.
5. **Check every result** (below), then put it in the game and look at it beside the existing art: `pixo game verify --steps check,build,run --screenshot --json`, and a playtest for anything that moves.

## Focused design jobs

When the task is one of these, also read the file named here before making or placing art. It adds the method for that job; the game's style reference, the style sheet and the confirmed plan still decide the look.

| Job | Read |
| --- | --- |
| Places in an isometric (2:1) game: the map file, `pixo game map` to check and draw it, rooms and their walls, the painted ground, solid things, ways, the small map. Read it before any other isometric work. Also for any floor, board or road a finished picture already shows, in any view | [references/isometric-map.md](references/isometric-map.md) |
| Isometric (2:1) art: the `pixo asset iso` kit for blocks, walls and furniture, ground blocks, wall runs, props, characters at one scale | [references/isometric-kit.md](references/isometric-kit.md) |
| Putting isometric sprites in the engine: foot anchors, solid cells, draw order, walls from the floor, light, facing | [references/isometric-world.md](references/isometric-world.md) |
| Places in a painted side-view game (platformer, runner, side-scroller): the map file, `pixo game map` to check its jumps and draw it, ground with slopes and cliffs of any length from one painted sheet, ledges, what lies behind, feet in the grass. Not for pixel art | [references/side-view-map.md](references/side-view-map.md) |

## The style sheet

```text
Anchor: concept/style-2.png
Style line: Hand-painted storybook style, soft gouache texture, warm light from the top left, thick dark-brown outlines, simple flat shading.
View: side view; props and pickups face the camera
Heights: next to the player, e.g. slime about half, door well over head height
Sizes: the pixel size of each kind, in proportion to the heights
Palette: only if the user set one
```

The style line says how everything in the anchor is drawn: technique, texture, light, outline, shading. What only one piece has on it, such as a carving or a crest, belongs into the prompt of that piece. In the style line it ends up on every piece. When `art/style-bible.md` exists, its Style DNA is the style line. Changing the style means changing this sheet with the user; adding a style word to a single prompt pulls that image away from the set.

Heights are the game's decision. Take them from the approved screen or the level's tiles, and judge them in the running game: what the player must notice reads first.

## What a prompt says

Subject and visible features, view, how it is framed, the style line, and what must stay out.

- **Name what can be drawn.** "Scary" gives the model nothing; "a mouth too wide for its face, pinprick eyes, long thin arms" does. Choose features that fit this character and this game, and let the important ones be bold.
- **Say what each picture is for, by its number.** The subject goes first and the style image last, which is also where the host puts it when it attaches it: "The same character as image 1. Use image 2 only for rendering style, lighting and outline." Without that, the style image's scenery and characters come along too.
- **Change one thing per retry**, usually a feature that was missing.
- Keep each prompt in `art/prompts/<id>.txt`, so a retry or variant starts from the exact text.

Every call also takes `--size` from the style sheet. When the host attaches the anchor itself, leave out `--image <anchor>`; the numbering stays the same.

| Kind | What its prompt adds | Usual flags |
| --- | --- | --- |
| Character design | single character, full body, facing the way the game draws it, neutral pose, plain background, no ground or shadow | `--image <anchor> --transparent` |
| Character state | "the same character as image 1", then each frame's pose; same proportions, colours and outline throughout | `--sheet 4x2 --frames --image <design> --image <anchor> --transparent`, or `4x4` for two movements of eight frames when it stands no taller than 300 pixels on the screen |
| Small set: pickups, icons, small props | each piece with its features, whole and centred, a silhouette that reads small | `--sheet <grid> --names <a,b,…> --image <anchor> --transparent` |
| Single prop | the whole object, plain background | `--image <anchor> --transparent` |
| Variant of an approved asset | "the same slime as image 1", then only the change | `--image <original> --image <anchor> --transparent` |
| Tile or texture | seamless, flat even light, no perspective, nothing cut at the edges | `--image <anchor>`, then `pixo asset seamless-check`. Isometric games have a painted ground ([references/isometric-map.md](references/isometric-map.md)) or floor blocks ([references/isometric-kit.md](references/isometric-kit.md)), painted side-view games one sheet of ground ([references/side-view-map.md](references/side-view-map.md)) |
| Background layer | which layer, how far, no characters, nothing from the nearer layers | `--image <anchor> --background scene`; nearer layers `--transparent`. A view bigger than the size limit is made at the limit and enlarged with `pixo asset resize`; say so in the list. In a side-view game two or three of them go round without a cut ([references/side-view-map.md](references/side-view-map.md)) |
| Effect: light, burst, trail, ribbon | its shape at full strength, alone; light on black for additive blending, solid parts on transparency | one picture: `--image <anchor>`, with `--transparent` only for solid parts. Something that bursts, strikes, burns or flies is not painted whole: `game-effects`, when listed, draws it in layers and takes painted parts only for things of this world, such as leaves or coins. Something that changes its shape all the time, such as a flame, can play as frames: the `vfx-sequence` recipe, which draws on black and returns transparent frames. `--frames` lines pictures up by their feet, so it suits characters only |
| 3D concept | front view, A-pose with the arms clear of the body (arms held close fuse in the model), whole body, plain light background, even light | `--image <anchor>`, then `model-from-image` with the approved picture |

A cut-out leaves its shadow behind, and without one a figure floats. Where the anchor shows shadows under figures, props or pickups, the game draws them: one soft ellipse under each, on a layer above the ground and below every object, in the anchor's shadow colour and size.

```text
pixo media generate --surface image --model <id-from-system-prompt-Models> --prompt-file art/prompts/slime.txt --image concept/style-2.png --transparent --size 96x96 --output public/assets/enemies/slime.png --json
```

Media and recipe commands use `PIXO_PROJECT_ID`; add `--project <id>` when it is absent. Pick a model that accepts references. Once the game has a style reference, leave `--style` out unless the user asks for one. `--no-reference` skips the automatic image once, for an asset meant to look different; it is no way around an error. A slow model returns a `taskId`: wait with `pixo media wait <taskId> --since <nextSince>`.

## Changing one part of a figure

"Make the coat blue", "give her another hat", "blond hair": one command changes it in every picture and leaves all other pixels as they were. A shader or tint catches whatever has a similar colour (with one blue coat the eyes and the sky in the window turned too), and frames made again come out as slightly different figures.

```text
pixo asset repaint "art/driver/*.png" --part "the coat, also the bit of it seen under the raised arm" --as "mustard leather, same folds and seams"
```

- Find every picture the game loads of this figure (frames, packed sheets, portrait, menu and victory pictures) and name them all in one call. Leave out raw sheets nothing loads. About 25 drawings take one paid picture, and a frame that is also in a packed sheet counts once: `--list` says how many. It belongs on the art list like any other image.
- `--part` says what it is and where, the way somebody points at it, with the bits that are easily missed. `--as` says what it becomes.
- Without `--redraw` only the colours change and the drawing stays. With it the part gets a new shape or pattern. A shape larger than the empty margin of its picture is cut off there, and the command says so.
- A ghost, an afterimage or anything else that can be seen through goes in a call of its own with its own `--name`.
- For a second figure beside the first, such as a red slime next to the green one, copy the pictures and repaint the copies.
- Then look at every drawing in the before and after sheet it names, and at what it is not sure about. When a bit was left out or too much changed, say it more exactly and run it again: it starts from the pictures as they were, which stay in `art/repaint/<name>/before/`.
- What code draws in the old colour, such as a trail, particles or an icon, changes in code.

## Art that already exists

Before spending credits on generic tiles, icons or effects, look at installed **Workshop packs** (`assets/packs/<pack>/PACK.md`), or search with `pixo store list --kind asset-pack --json` and add one with `pixo store install <name> --json`. Where the host offers them and the stage calls for them, check **Animated Characters** (`pixo character sample --json`, `pixo character mine --json`) and **Pixo Motion** (`pixo motion list --json`).

## Recipes and character cards

Read `pixo recipe show <id> --json` first and supply only its declared inputs. The host's art budget and approvals apply to every step and retry.

- For a manual anchor, the plain `image` recipe takes `--input "reference=<anchor>"`. The presets `item-icon-set`, `tileset-seamless`, `parallax-layers`, `ui-nine-slice`, `vfx-sequence`, `pbr-texture` and `skybox` take the style as text: `--input "style=<style line>"`. Local tools, cutout, audio, video and 3D generation get no automatic image.
- `model-from-image` takes the approved subject: `--input "image=<concept>" --input name=<name>`. `character-turnaround` and the sheets below take `--input "picture=<approved-design.png>"`, or `--input character=<slug>` for a saved character card.
- Fine edges lost to keying: `pixo recipe run act-cutout --input "source=<path>" --wait --json`, then inspect the edges.

Choose an animation by how many directions the character faces. Draw the sheet, check every facing and the proportions, then animate the chosen sheet: `pixo recipe run sprite-walk-sheet-8dir --input character=<slug> --wait --json`, then `pixo recipe run sprite-walk-8dir --source-run <sheetRunId> --candidate <sheetCandidateId> --wait --json`.

| Motion | Sheet | Animation |
| --- | --- | --- |
| Eight-direction walk | `sprite-walk-sheet-8dir` | `sprite-walk-8dir` |
| Eight-direction idle | `sprite-idle-sheet-8dir` | `sprite-idle-8dir` |
| Side walk | `sprite-walk-sheet-side` | `sprite-walk-side` |
| Side idle | `sprite-idle-sheet-side` | `sprite-idle-side` |
| Side attack, same `--input "attack=<action>"` on both steps | `sprite-attack-sheet-side` | `sprite-attack-side` |

The animation step needs a model that can loop a video clip. When the media rules say nothing connected can, skip this table and make each state, for each direction, with the character state row above.

Other states such as a jump use the character state row above, joined for the engine by `--clips <state>` on the same call. A `ready` run can still contain failed checks: review the staged files, then adopt the good one with `pixo recipe adopt <runId> --candidate <id> --json` and use the paths it returns. For an animation these IDs belong to the second run.

## Check every result

Look at the `overview` that `media generate` and `media wait` name, a small copy with every sheet cut into its pieces, yourself, or with `pixo look <path> --question "Does this match the style anchor's outline and lighting, is the whole subject inside the frame, and is the cutout clean with no halo or text?"` (text-only runs on OpenPixo credits only):

- [ ] Beside the anchor and the approved images it looks like the same game: light, outline, texture, amount of detail.
- [ ] Every feature you asked for is visible, and it still reads at the size the game shows it.
- [ ] What the game gives a name looks like its name. In one build a "silver compass" was a brass clock and a "red kite" a blue one, because the list only asked for six compasses and six kites. Say in the list what each one shows, then lay every picture beside the name the player will read and go through them all.
- [ ] Each sheet cell holds its own whole subject. The overview marks a cell that is empty or cut off, and `file.warnings` names it; check a recipe's sliced files too.
- [ ] The cutout is clean on light and on dark, with no leftover shadow, ground, frame or text.
- [ ] Frames are whole and steady: `file.note` says so for a `--frames` sheet, `pixo asset frames check <frames in order...> --json` for loose ones. A crouch may be shorter on purpose. `frames align` fixes good frames placed unevenly; a badly drawn one is made again.

## Done when

- [ ] Everything on the confirmed list is made, checked and in the game, and a screenshot shows it beside the existing art. Anything that moves was watched moving.
- [ ] The reply says what was made, what failed or is missing, and what it cost.
