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

The key image is a screenshot of the finished game, made before the game exists. Use it as the **style master** for later pictures and paste its **Style DNA** word for word into every prompt.

Check `styleGet` in Plan mode. After approval run `pixo style get "$PIXO_PROJECT_ID" --json`. If `autoReference: true`, the host adds `referenceImage` to supported image generation and image recipes. Do not attach the master twice. Keep separate subject images and refer to them by role when the template's numbering differs. Only the user can enable, change or clear automatic reuse. Otherwise the saved master is advisory, so pass it as `image` in Plan mode or `--image` after approval when matching it.

Asked for "a game", an image model draws key art: a poster with a big hero, dramatic light and detail everywhere. A gameplay screen has a fixed game camera, characters at play size, a world built from repeated pieces, a clear play layer in front of a quieter background, and a HUD. This skill asks for "a real in-game screenshot, exactly what a player sees" with concrete content, and tests each result the way a player would see it. Keep the prompts short: a long list of rules and bans gives plainer pictures (blind test, 2026-12-11; see [prompt-templates.md](references/prompt-templates.md)).

The user's words, the confirmed one minute of play, the actual rules and Game setup come first. The system prompt's media section owns tools, sizes and paying; the planning section owns how many images planning may make and how the pick is recorded.

| File | Read it |
| --- | --- |
| [references/looks.md](references/looks.md) | At step 2: the looks, their installed styles and how to choose candidates |
| [references/screen-layouts.md](references/screen-layouts.md) | At step 3: build methods, HUD rules, each genre's screen; at step 6, before each other screen: the other screens' usual layouts |
| [references/prompt-templates.md](references/prompt-templates.md) | Before every prompt: the Style DNA, the templates, the Avoid line, text rules |
| [references/ui-kit.md](references/ui-kit.md) | At step 6: UI component groups, states, sheets and 9-slice |
| [references/screen-breakdown.md](references/screen-breakdown.md) | At step 6, before each screen's code: break its target into layers (拆图), make them from the target, review row by row |

**When each part runs.** Planning (read-only) runs steps 1–5 through structured planning actions only. Do not run shell commands or write `art/` files. Once the plan is approved, Stage 1 writes `art/style-bible.md` and builds the stage's core gameplay art (`game-art-set`). Build UI kit and component sheets (step 6 / `references/ui-kit.md`, `ui-nine-slice`, or installed Workshop UI packs) in the stage that adds styled HUD/menu chrome. The same stage makes a layout image for each screen it adds that the master does not show, before that screen's code (step 6). A new area runs steps 3–5 with the master (`concept/key-<area>.png`). Use `--no-reference` only for a request that deliberately explores a different look, never to bypass an error.

## Steps

1. **Read the inputs:** the one minute of play, Game setup (perspective, display, controls, languages), the user's art words, any picture they attached and any game they named.

2. **Read the brief and pick the candidates** ([looks.md](references/looks.md)). Use a representative moment the player can actually reach. Reuse any `game-flow-review` decisions. Identify the player's immediate task, what they need to see to act and what changes next. Include these details in the brief.
   - the shape of the play area (wide field, tall field, board, room, track or stage)
   - the visible pieces and counts at this moment (notes, buildings, terrain, hazards, cards, rivals)
   - the readouts and actions the player needs now, with plausible values from the same game state. Some moments need no HUD.
   - for a requested look, its defining light, outline, colour and texture

   Summarize the moment in one line when presenting the options. Use an attached picture for the traits the user requested, preserving the confirmed camera, controls and game rules.

   Then the candidates:
   - Keep the user's visual choices across all candidates. For example, 复古 stays retro and 水墨 stays ink wash. A named reference can guide the rendering without changing the perspective or adding mechanics.
   - They differ in rendering method (pixel, painted, cel, 3D) where the words allow. When the words fix the rendering, the second is the same look at another time of day or in other weather, lit by the scene's own lights, with every object keeping its colour; a scene with no sky shows another area instead. Never vary only the palette, pixel size or outline weight: the model draws those the same.
   - A genre-only brief gets the look most players picture for that genre, plus Game setup's style. A series whose look changed across eras offers its best-known eras.
   - When the words contradict Game setup's style, the words win and the reply says so.

3. **Lay out the screen** ([screen-layouts.md](references/screen-layouts.md)). Pick the build method an engine would use, then the genre's screen zone by zone: what, where, how big. When combat has its own screen, the sample shows the screen Game setup's perspective describes, where the player spends most of the game; the other screen comes later from the master.
   - **The moment** shows the main action in progress. Show a busy scene when that pressure is part of play. Keep a quiet moment quiet.
   - **Counts and controls** must agree with the rules. A board with two empty slots shows both gaps. Include a clock, minimap or currency only if it exists and matters here.
   - **Original mechanics** stay visible. Use genre conventions to position content when the brief leaves room. If an essential rule is unsettled, resolve it in the existing gameplay step.
   - **Describe every actor** by visible features (build, hair or hat, clothes, colours).

   All candidates share this layout.

4. **Write one Style DNA per candidate** ([prompt-templates.md](references/prompt-templates.md)): 60–120 English words, built from the candidate's installed style. The signature a fan names first goes in at full strength, never as "restrained" or "subtle", on the play layer, while the background steps back. A DNA is never reworded once written.

5. **Make the key screens.**
   - **Generate:** fill template 1 with the shared layout and content and each DNA. In Plan mode use the `pixo_plan` tool’s `concept` action. Supply `model`, `prompt`, Game setup’s `aspect` (such as `16:9`, `9:16` or `1:1`), `styleId: "none"` and an unused `concept/style-<n>.png` as `path`. Use `wait` with the returned task `id`. If the tool or generation is unavailable, follow the planning instructions for describing styles. After approval use `--size 1536x864` for 16:9 landscape, `--size 864x1536` for 9:16 portrait or `--size 1024x1024` for square, `--background scene`, `--style none` and `--prompt-file -`. Disabling the installed style leaves the image reference unchanged.
   - **For new candidates**, attach only the user's pictures as `image` in Plan mode or `--image` after approval. Reusing another candidate makes the user compare one look twice.
   - **Test and retry:** inspect each candidate against the screenshot test below. When the host offers image inspection, use `look` with `path` and `question` in Plan mode. After approval use `pixo look <path> --question "Can the player identify the action and read its cues at play size? Are the visible controls and counts consistent with the intended state?"` (text-only runs on OpenPixo credits only). Otherwise inspect it directly. For a defect, make one targeted edit and retry within the host's art and spending rules.
   - **Show the candidates:** list each path with the look, how well the action reads and the weakest point. Mention a reference title only when the user requests that comparison. Recommend the closest fit to the brief and ask for the pick via `<question-form>`.
   - **Changes and the pick:** a requested change is an edit with the pick as `image` in Plan mode or `--image` after approval, saved as the next version. Record the pick as the planning section says.

6. **Grow the set from the master** (after plan approval, proportional to each stage):
   - Write `art/style-bible.md` first, with the picked DNA word for word.
   - **Every other screen gets a layout image before its code.** When a stage adds a screen the master does not show (character, inventory, shop, upgrade, map, results, a menu hub, a second mode), make one image per screen from the master at the game's aspect with `--background scene`, saved as `concept/screen-<name>.png`. First identify what brought the player here, what they can decide from the available data and where each action leads. Draw that state as a real screenshot, using [screen-layouts.md](references/screen-layouts.md#other-screens) and template 3. Check it against that task. List these images with the stage's art. The one the user accepts is that screen's target. Name each target in the game's notes (`AGENTS.md`: screen → image path) and build the screen to match it.
   - When a stage adds styled menus, panels or HUD frames and no Workshop UI pack in `assets/packs/` covers them, generate only the groups that stage needs. For direct image generation follow [ui-kit.md](references/ui-kit.md) and save each prompt in `art/prompts/<id>.txt`. The `ui-nine-slice` recipe takes the master's written Style DNA via `--input "style=<style line>"`. Compare each result with the master directly or with `pixo look` (text-only runs on OpenPixo credits only) before continuing.
   - Before a screen's code, break its target into layers ([screen-breakdown.md](references/screen-breakdown.md)). This covers the master, each layout image and every finished screen the user supplied. The art the screen needs comes from its breakdown rows; make each missing layer from the target before the code uses it.
   - These follow the art list and the art card; this skill adds no approval of its own.

7. **Report** what was made, by path, what failed or is missing, and what it cost.

## Camera table

A 2D engine draws with no perspective, but an image model draws like an illustrator: angled camera, receding ground, buildings turned to show a side. So the camera words state the engine's projection outright.

| Perspective | Camera words | Default view and player size |
| --- | --- | --- |
| `top-down-2d` | top-down oblique projection like a 2D tile engine: the camera tilts down from the front at a fixed high angle; the ground is flat like a map; buildings and objects face the viewer, showing their front and more of their top; characters are seen from the same height, top of the head visible, short bodies, each on a small contact shadow; vertical edges vertical, no side walls, no vanishing point, the same size at the top and bottom of the screen | about 20 tiles across; the player 1.5 tiles tall |
| `side-2d` | flat orthographic side view like a 2D platformer engine: platforms seen exactly from the side with a thin top edge; background layers are flat cut-outs behind | about 20 tiles across; the player 1.5–2 tiles |
| `isometric-2d` | true isometric 2:1 projection like an isometric tile engine: camera 30 degrees down and turned 45 degrees, floor diamonds twice as wide as tall, vertical edges vertical, parallel edges, no perspective, no vanishing point; the floor is made of blocks whose side faces show along its near edges; characters seen from the same angle, facing along a diagonal, feet on a tile centre | about 1/10 of the screen height |
| `hd-2d` | 2D sprites on a 3D diorama stage, tilted fixed camera, soft focus only at the top and bottom edges | about 1/8 |
| `ui-2d` | flat 2D screen with no perspective, the interface over a scene from the game's world that fills the screen; a battle stage that sets fighters near and far keeps that shallow depth (the near one larger, lower left, from behind; the far one smaller, upper right), with the HUD flat | portraits, half the screen at most |
| `third-person-3d` | third-person perspective camera a few metres behind and above the player, looking slightly down; the ground fills the lower half and recedes | about 1/3 for a character, 1/5 for a vehicle |
| `first-person-3d` | first-person view, the held item lower right | held item only |
| `top-down-3d` | high three-quarter 3D camera, fixed angle | about 1/10 |

The sizes are defaults; a genre that frames the player differently keeps its own ([screen-layouts.md](references/screen-layouts.md)). A 3D moment keeps the player on the ground with the ground receding: a player in mid-air against open sky reads as an illustration.

## The screenshot test

Check each applicable point at the intended play size:

- [ ] The result reads as a screenshot of this game in the requested style. A player can tell what to do next.
- [ ] One camera, the table's, over the whole image: ground, buildings and characters share it, and nobody looks pasted on.
- [ ] Actors, props and interactive targets keep their intended scale.
- [ ] Counts, labels, available actions and disabled states could all occur together. No decorative icon promises an unavailable feature.
- [ ] World scenes show their playable surfaces. On a board or menu, the relevant pieces, choice and feedback are easy to find.
- [ ] The HUD and panels use the game's art style and leave the main action clear, including when that action happens inside the interface.
- [ ] At thumbnail size in greyscale, the shapes needed for the current decision still stand out.
- [ ] It is lit, not evenly grey: the play area is the brightest part, the background steps back, and large surfaces are calm while props and edges carry the detail. Evenly detailed texture everywhere is what users call "ugly" next to the game they named (鸦堡 run, 2026-11-20).
- [ ] Only the text the prompt gave is readable; nothing else looks like garbled writing.

Images grown from the master also match it: colour, outline, material, light direction and UI frames.

## Iterating

- Change one thing per retry.
- When an actor or the play field comes out the wrong size, the retry gives its box in pixels ("fits inside x 655–885, y 605–755"). A player already at a size this genre's games use is kept, not shrunk to match the table.
- A new version is saved as `-v2`, `-v3`; nothing is overwritten.
- A whole new look keeps the layout and gets a new DNA and key screen; the old master stops being a reference.

## Rules

- **Original work only.** Take visual traits from a named reference. Keep the game's own characters, creatures, places, logo, terminology, HUD and rules.
  - Prompts name a platform and era, never a title.
  - Moves, items, places and creatures get new names and designs of the user's own. Design each creature and character so a fan could not name the original it resembles: avoid the named game's usual recipe (a common animal in the series' colours, its signature body features), and give each an unexpected body plan, material or colour.
  - When a comparison is requested, point out one visible feature unique to this game.
  - A style word (HD-2D, 吉卜力, 黏土) gives rendering only. A named game's signature mechanic is offered in the gameplay step, never put in silently.
- **No faking.** A failed generation is reported as failed, with its prompt kept; nothing is faked with placeholders.
