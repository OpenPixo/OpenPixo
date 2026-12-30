---
name: game-key-image
en_name: Game key image
zh_name: 游戏效果图
description: Make the game's key image first, one believable gameplay screen that becomes the style master, then grow the style bible, UI kit and UI components from it. Use for planning's style samples, for a new area or a changed look before its art is made, for the game's UI art, before each screen's code to break its target into layers (拆图), and when the user names a game whose look they want.
en_description: Make the game's key image first, one believable gameplay screen that becomes the style master, then grow the style bible, UI kit and UI components from it. Use for planning's style samples, for a new area or a changed look before its art is made, for the game's UI art, before each screen's code to break its target into layers (拆图), and when the user names a game whose look they want.
zh_description: 先做游戏的效果图：一张像真实游戏画面的图，作为风格母版；再从它延展出风格圣经、UI 规范板和界面组件。用于规划时的画风样图、新区域或新画风开始做美术之前、游戏的界面美术、每个画面写代码前把它的目标图拆成图层（拆图），以及用户说想要某个游戏那样的画面时。
triggers:
  - key image
  - style sample
  - style master
  - game screenshot mockup
  - UI kit
  - look like a real game
  - 效果图
  - 画风样图
  - 风格母版
  - 游戏界面美术
  - 像真的游戏
  - screen breakdown
  - 拆图
license: Apache-2.0
pixo:
  mode: utility
  category: game-assets
  example_prompt: Make 3 key images of the confirmed game, each in a different look with the same screen layout, and ask me to pick one as the style master.
  example_prompt_i18n:
    zh-CN: 为已确认的玩法做 3 张效果图：画面布局相同、画风不同，让我挑一张作为风格母版。
---

# Game key image

The key image is a screenshot of the finished game, made before the game exists. The one the user picks becomes the **style master**: later pictures are made from it, and its **Style DNA** goes word for word into their prompts.

Asked for "a game", an image model draws a poster: one big hero, dramatic light, detail everywhere. A gameplay screen has a fixed camera, characters at play size, a world built from repeated pieces, a play layer that stands out from a calmer background, and a HUD. So ask for "a real in-game screenshot, exactly what a player sees", give it concrete content, and judge the result as a player would. Keep prompts short: in a blind test (2026-12-11) a long list of rules and bans gave plainer pictures.

**What decides.** The user's words, the confirmed minute of play, the game's rules and Game setup. The looks, layouts, counts and sizes in these files are what games of a kind usually do; use them for what this game leaves open. The system prompt's media section owns tools, sizes and paying; its planning section owns how many images planning may make and how the pick is recorded.

**The saved master.** Read it with `styleGet` in Plan mode, or `pixo style get "$PIXO_PROJECT_ID" --json` after approval. With `autoReference: true` the host attaches `referenceImage` to supported image generation and image recipes, so leave it out of your own call, keep separate subject images, and name pictures by role. Otherwise it is advisory: pass it as `image` in Plan mode or `--image` after approval when matching it. Only the user can turn automatic reuse on or off, or change the image. `--no-reference` is for a picture meant to explore a different look; it is no way around an error.

| File | Read it |
| --- | --- |
| [references/looks.md](references/looks.md) | At step 2: the looks, their installed styles and how to choose candidates |
| [references/screen-layouts.md](references/screen-layouts.md) | At step 3: how an engine would build the world, and each genre's screen; at step 6: the other screens' usual layouts |
| [references/prompt-templates.md](references/prompt-templates.md) | Before every prompt: the Style DNA, the templates, text on images |
| [references/ui-kit.md](references/ui-kit.md) | At step 6, when the stage adds styled menus or HUD frames |
| [references/picture-parts.md](references/picture-parts.md) | At step 6 in a 2D Phaser or Godot game, before each screen's code: cut its picture into the parts the game is built from (拆图), and picture the win, lose, pause and shop moments |
| [references/screen-breakdown.md](references/screen-breakdown.md) | At step 6 in other engines, before each screen's code: break its target into layers (拆图), make them from the target, review row by row |

**When each part runs.** Planning is read-only: steps 1–5, through the structured planning actions alone, with no shell commands and no `art/` files. After approval, each stage does the part of step 6 it needs. A new area repeats steps 3–5 from the master, as `concept/key-<area>.png`.

## Steps

1. **Read the inputs:** the minute of play, Game setup (perspective, display, controls, languages), the user's art words, any picture they attached, any game they named.

2. **Choose the moment and the candidates** ([looks.md](references/looks.md)).

   **The moment** is one the player can really reach, showing the main action in progress. Settle what they are deciding, what they need to see to decide it, which pieces are on screen and how many, and what changes next. Reuse any `game-flow-review` decisions. Say it in one line when you show the options.

   **The candidates** all keep the user's own visual choices and differ in something seen at a glance:
   - how the game is rendered (pixel, painted, cel, 3D) where the words leave that open
   - where the words fix the rendering: the same look at another time of day, in other weather or in another area, lit by the scene's own lights

   Candidates that differ only in palette, pixel size or outline weight come out looking like the same picture.

   With only a genre to go on, include the look most players picture for it. When the user's words contradict Game setup's style, the words win and the reply says so. An attached picture or a named game gives the traits the user asked for; the confirmed camera, controls and rules stay.

3. **Lay out the screen once for all candidates** ([screen-layouts.md](references/screen-layouts.md)): how an engine would build this world, then what sits where. Counts, readouts and controls agree with the rules, so a board with two empty slots shows two gaps and a gecko hidden by its colour has the colour of the wall behind it. Describe each actor by what is visible: build, hair or hat, clothes, colours. Keep a quiet moment quiet and a crowded one crowded. When fighting has its own screen, the sample shows the screen where the player spends most of the game.

4. **Write one Style DNA per candidate** ([prompt-templates.md](references/prompt-templates.md)): a short paragraph built from its installed style. State the signature a fan would name first at full strength. Once the user picks it, its wording stays.

5. **Make the key screens.**
   - **Generate** with template 1. In Plan mode use the `pixo_plan` tool's `concept` action with `model`, `prompt`, Game setup's `aspect` (such as `16:9`, `9:16` or `1:1`), `styleId: "none"` and an unused `concept/style-<n>.png` as `path`, then `wait` with the returned task `id`. If generation is unavailable, follow the planning instructions for describing styles. After approval use `--size` at Game setup's shape (such as `1536x864` or `864x1536`), `--background scene`, `--style none` and `--prompt-file -`.
   - **Attach only the user's own pictures** to a new candidate. Made from another candidate, it shows the user one look twice.
   - **Test** each against the screenshot test below. Where the host offers it, use `look` with `path` and `question` in Plan mode, or `pixo look <path> --question "Can the player tell what to do and read its cues at play size? Do the visible controls and counts fit this moment?"` (text-only runs on OpenPixo credits only) after approval. Otherwise look at it directly. Fix one thing per retry, within the host's art and spending rules.
   - **Show them** by path, each with its look, how well the action reads and its weakest point. Recommend the closest fit and ask for the pick with `<question-form>`. A change the user asks for is an edit of their pick, saved as the next version.

6. **Grow the set from the master**, as each stage needs it:
   - Write `art/style-bible.md` first, with the picked DNA word for word.
   - **Every other screen gets a layout image before its code.** For a screen the master does not show (character, inventory, shop, upgrade, map, results, a menu hub, a second mode), settle what brought the player here, what they decide and where each action leads. Then make one real screenshot of that state from the master, with template 3, [screen-layouts.md](references/screen-layouts.md#other-screens) and step 5's `--size` and `--background scene`, saved as `concept/screen-<name>.png`. List these with the stage's art. The one the user accepts is that screen's target: name it in the game's notes (`AGENTS.md`: screen → image path) and build the screen to match.
   - **Before a screen's code, take its picture apart**: the master, each layout image and any finished screen the user supplied. In a 2D Phaser or Godot game list what is in it and run `pixo game picture <screen>` ([picture-parts.md](references/picture-parts.md)): the game is built from the picture's own pixels. In other engines break it into layers ([screen-breakdown.md](references/screen-breakdown.md)) and make each missing one from the target before the code uses it.
   - **A later moment of a screen** (won, lost, paused, a shop or reward over it) is an edit of that screen's own picture, made before the moment is built and cut the same way.
   - **Styled menus, panels or HUD frames:** use a Workshop UI pack in `assets/packs/` when one fits, otherwise make only the pieces this stage shows ([ui-kit.md](references/ui-kit.md)). The `ui-nine-slice` recipe takes the DNA as `--input "style=<style line>"`.
   - All of it goes through the art list and art card; this skill adds no approval of its own.

7. **Report** what was made, by path, what failed or is missing, and what it cost.

## Camera words

A 2D engine draws with no perspective, but an image model draws like an illustrator: an angled camera, ground running into the distance, buildings turned to show a side. State the engine's projection outright. The framing is a default for a game that does not say.

| Perspective | Camera words | Usual framing |
| --- | --- | --- |
| `top-down-2d` | top-down oblique projection like a 2D tile engine: the camera tilts down from the front at a fixed high angle; the ground is flat like a map; buildings and objects face the viewer, showing their front and more of their top; characters are seen from the same height, top of the head visible, short bodies, each on a small contact shadow; vertical edges vertical, no side walls, no vanishing point, the same size at the top and bottom of the screen | about 20 tiles across, player about 1.5 tiles tall |
| `side-2d` | flat orthographic side view like a 2D platformer engine: platforms seen exactly from the side with a thin top edge; background layers are flat cut-outs behind | about 20 tiles across, player 1.5–2 tiles tall |
| `isometric-2d` | true isometric 2:1 projection like an isometric tile engine: camera 30 degrees down and turned 45 degrees, floor diamonds twice as wide as tall, vertical edges vertical, parallel edges, no perspective, no vanishing point; the floor is made of blocks whose side faces show along its near edges; characters seen from the same angle, facing along a diagonal, feet on a tile centre | player about 1/10 of the height |
| `hd-2d` | 2D sprites on a 3D diorama stage, tilted fixed camera, soft focus only at the top and bottom edges | player about 1/8 |
| `ui-2d` | flat 2D screen with no perspective, the interface over a scene from the game's world that fills the screen; a battle stage that sets fighters near and far keeps that shallow depth (the near one larger, lower left, from behind; the far one smaller, upper right), with the HUD flat | the interface leads |
| `third-person-3d` | third-person perspective camera a few metres behind and above the player, looking slightly down; the ground fills the lower half and recedes | player about 1/3, a vehicle 1/5 |
| `first-person-3d` | first-person view, the held item lower right | held item only |
| `top-down-3d` | high three-quarter 3D camera, fixed angle | player about 1/10 |

In 3D, show the player on the ground with the ground receding: a figure in mid-air against open sky reads as an illustration.

## The screenshot test

At the size it will be played:

- [ ] It passes for a screenshot of a released game in the look the user asked for, and a player can tell what to do next.
- [ ] One camera over the whole image; nobody looks pasted on, and things keep their intended scale.
- [ ] Counts, labels, available actions and disabled states could all be true at once. No icon promises something the game lacks.
- [ ] The play area stands out from what surrounds it, with large surfaces calm and detail kept for characters, props and edges. Detail spread evenly everywhere is what users call ugly.
- [ ] As a small grey thumbnail, the shapes that matter now still stand out.
- [ ] The HUD is drawn in the game's own style and leaves the action clear.
- [ ] Only the text you listed is readable; nothing looks like garbled writing.
- [ ] A picture grown from the master matches its colour, outline, material, light and frames.

When something comes out the wrong size, give its box in pixels in the retry. New versions are saved as `-v2`, `-v3`; nothing is overwritten. A whole new look keeps the layout and gets a new DNA and key screen, and the old master stops being a reference.

## Original work, honestly reported

- A named reference or style word (HD-2D, 吉卜力, 黏土) gives rendering: platform, era, light, line, colour. Prompts carry those in plain words, never a title.
- Characters, creatures, places, items, moves, logo and terms are this game's own. Give each creature a body, material or colour of its own, so a fan could not name what it came from. When the user asks how it compares, point to something only this game has.
- A named game's signature mechanic is offered to the user while planning, never slipped in through a picture.
- A failed generation is reported as failed, with its prompt kept. A placeholder never stands in for it.
