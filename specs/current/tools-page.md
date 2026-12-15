# OpenPixo Tools page (工具)

Status: draft, 2026-12-08. Built 2026-12-08 on `feat/tools-page`, not yet merged. Splits picture-in workflows out of 生成
(`asset-generator.md`) onto their own page. Recipe format, runs, quotes and
adoption stay as `asset-generator.md` and `openpixo-phase4-studio.md` define them;
this spec changes where some recipes are shown and lets them start from an
uploaded picture.

## 1. Why

生成 is a prompt page: type what you want, get results. Some recipes do not start
from words. The 8-direction walk starts from a character and runs in two steps
(sheet, then clip); background removal, pixel art and image-to-3D start from a
picture. On 生成 these are hard to find:

- The walk sheet needs a character saved in a game, so 生成 hides it when no game
  is picked, and it cannot start from a picture the user uploads.
- Its second step appears only as a button on a sheet result.
- The free picture tools appear only under a result made on 生成.

Reference (reviewed 2026-12-08): an AI media site that keeps its prompt page and a
separate gallery of single-purpose tools, grouped by category. Each tool opens its
own page: the upload in the middle, only that tool's controls at the side, the
price on the button, no prompt to write.

## 2. Decisions

Made with the owner, 2026-12-08:

1. **Two pages.** 生成 starts from words. **工具** starts from a picture the user
   already has. A recipe is a preset on one or a tool on the other, never both (the free
   tools stay as buttons under 生成 results too, §4, and image-to-3D stays 生成's 3D tab,
   one of its plain recipes).
2. **The name is Tools / 工具**, not Apps. "App" already means OpenPixo itself and
   AI apps such as Codex in the UI, and 应用 reads as installed software.
3. **"Tool" means only this page.** 生成's wording for a user's own model
   ("Set up tools", "Made with your own tool") becomes "your own model" (Codex counts, so
   not "key").
4. **Every paid step stays a visible click** (`asset-generator.md` decision 9). A
   multi-step tool shows its steps on one page; nothing chains two spends.
5. **Asset studio** groups 生成, 工具 and the available 角色 page. 工具 also opens 动态角色. Both character features keep their existing availability checks and detail links.

## 3. Which recipes are tools

A recipe opts in with `pixo.recipe.tool: { "group": "animation" | "picture" | "3d" }`, with
an optional `title` / `description` (and `_i18n`) for its card when the recipe's own title
names only its first step.
Its **steps** are the action recipes whose `acts.recipes` names it (the walk sheet's
step is `sprite-walk-8dir`); a step has no `tool` field of its own.

| Group | Tool recipe | Steps |
| --- | --- | --- |
| animation | `sprite-walk-sheet-8dir` 8 方向行走 | `sprite-walk-8dir` |
| animation | `sprite-idle-sheet-8dir` 8 方向待机 | `sprite-idle-8dir` |
| animation | `sprite-walk-sheet-side` 侧视行走 | `sprite-walk-side` |
| animation | `sprite-idle-sheet-side` 侧视待机 | `sprite-idle-side` |
| animation | `sprite-attack-sheet-side` 侧视攻击 | `sprite-attack-side` |
| animation | `character-turnaround` 角色三视图 | none |
| picture | `act-cutout` 智能抠图 | none |
| picture | `act-remove-bg`, `act-pixel-art`, `act-reduce-colors`, `act-resize`, `act-trim` | none |
| 3d | `model-from-image` 图生 3D 模型 | none |

A tool's title on 工具 is the job, not the first step: the walk sheet recipe shows as
"8-direction walk" there. The cards for 角色 and 动态立绘 are built in, not recipes,
and show only when those pages are available.

`generatePresets` leaves out every recipe with `tool`, so the walk sheets, the
turnaround and image-to-3D move off 生成's presets. 生成 keeps its prompt presets
(icon set, nine-slice UI, tiles, PBR, skybox, parallax, VFX frames, audio).

## 4. Starting from a picture

The character tools (the five sheets and the turnaround) take **either** a saved
character **or** a picture:

- A new optional input `picture` (`image-ref`) next to `character`, and `character`
  is no longer `required`. A recipe-level `oneOf: [["character", "picture"]]` says
  exactly one must be given; the manifest schema, quote and run reject neither or both.
- With a picture, the picture is the design reference where the character's images
  were. With no game, it is an upload (`POST /api/generate/references`,
  `pixo recipe reference`), as on 生成. Its file name names the results
  (`character-<hash>` for an upload, whose name is its hash). Names stay ASCII so
  every engine takes the folder; a name with characters that have no ASCII form
  (`勇者.png`) ends in a short hash of the whole name, so two such pictures never
  share a folder.
- `needsGame` is set only when a character is the sole way in, so these tools work
  with no game picked.

The picture tools (`act-*`) already take `source`; on 工具 it comes from an upload or
a game file instead of a 生成 result. Under 生成 results they stay as the 免费工具
buttons, unchanged.

## 5. The pages

**Rail:** 工具 sits right after 生成. Routes `/tools` and `/tools/<recipe id without
openpixo/>`; the game picked at the top is shared with 生成's last choice.

**Gallery `/tools`:** one section per group (角色动画 · 图片处理 · 3D · 角色与立绘),
each card the tool's first example as before → after (`examples`), its name and one
line; local tools say 免费. Paid tools show their price on the tool page, where each
step is quoted before it runs.

**Tool page `/tools/<id>`:**

```
┌ 工具 / 8 方向行走                         [游戏: 无 ▾] ┐
│                                   │ 角色   [上传图片] [从游戏选] │
│  empty: the example before → after │ 画风   [卡通][手绘][Q版][像素] │
│  then: the sheet                  │ ───────────────────────── │
│  then: the walk, 8 ways, playing  │ ① [画 8 方向图      ⚡N]   │
│                                   │ ② [做成行走动画 ⚡M] (after ①)│
│  this tool's history ▢ ▢ ▢        │ 帧数 21 / 7                  │
└──────────────────────────────────────────────────────┘
```

- The controls are the recipe's inputs, rendered as 生成's preset form does
  (`RecipeRunner`); a step's inputs other than `source` sit under its button.
- Step 2 is enabled once step 1 has a usable result; its source is the result the
  user picked. Running step 1 again keeps earlier sheets in the history strip.
- Results are ordinary recipe runs: they show in 生成's history too, and the
  detail panel (保存到游戏 · 下载 · 再来一次) is 生成's `ResultDetail`.
- Prices come from the quote route; a higher price or a short balance stops and
  asks, as on 生成.

## 6. CLI and contracts

- `RecipeSummary.tool?: { group; steps: string[] }`, filled by the catalogue.
  Manifest schema gains `tool` and `oneOf`.
- `pixo recipe list --tools [--json]` lists tool recipes with group and steps.
  Running is unchanged: `pixo recipe run <tool> --input picture=<ref>`, then each
  step with `--source-run --candidate`.
- No new endpoint: 工具 reads `/api/recipes` and runs through `/api/generate/*`.

## 7. Delivery

One change, because the CLI flag, the manifest fields and the page land together
(AGENTS.md "Capability exposure"):

1. Contracts: `tool`, `oneOf`, `RecipeSummary.tool`. Catalogue fills `tool.steps`
   from `acts.recipes`; `needsGame` follows §4. Executor and quote enforce `oneOf`
   and resolve `picture`.
2. Manifests: `tool` on the recipes in §3; `picture` + `oneOf` on the six character
   tools, with README and example updates.
3. CLI `list --tools`.
4. Web: Asset studio navigation, routes, gallery, tool page, `generatePresets` filter, both
   locales; 生成's own-model wording (§2.3).

Tests: catalogue and manifest schema (`oneOf` rejects neither and both), executor
with a picture and no game, CLI `list --tools`, router, gallery and tool page
components (steps gate, price line), preset filter. Then the real 工具 page in the
app: gallery, an upload, the walk sheet, the walk.

## 8. Acceptance

- With no game, a user uploads a character picture on 工具 / 8 方向行走, sees the
  8-direction sheet, presses step 2 and gets the walk sprite sheet; the run is in
  生成's history and saves into any game.
- With a game, the same tool offers the game's characters and files.
- 生成 no longer lists the walk sheets, turnaround or image-to-3D as presets; its
  result tool buttons are unchanged.
- `pixo recipe list --tools --json` matches the gallery.
- No 生成 text uses "tool" for a user's own model.
- `pnpm guard`, `pnpm typecheck`, focused daemon, contracts and web tests.

## 9. Not in this spec

New tools (variations, restyle, new angle, extend, upscale by model), editing on a
canvas, and moving 角色 or 动态立绘 into 工具.
