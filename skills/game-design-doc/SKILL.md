---
name: game-design-doc
en_name: One-page game design document
zh_name: 单页游戏设计文档
description: "Write a one-page game design document on request or review the scope of an existing game. During new-game planning, use the focused guidance on the first minute of play and optional gameplay twists in chat."
en_description: "Write a one-page game design document on request or review the scope of an existing game. During new-game planning, use the focused guidance on the first minute of play and optional gameplay twists in chat."
zh_description: "按需编写单页游戏设计文档，或评估已有游戏的范围。规划新游戏时，在对话中使用开局第一分钟和玩法亮点的专项指导。"
triggers:
  - one-page GDD
  - game design document
  - define core loop
  - scope my game
  - scope creep
  - 游戏设计文档
  - 核心循环
  - 游戏范围取舍
  - 范围蔓延
  - first minute of play
  - 开局第一分钟
  - game feels boring
  - 游戏不好玩
license: Apache-2.0
pixo:
  mode: utility
  category: game-development
  example_prompt: Audit our current prototype and write a concise one-page docs/GDD.md with the core loop, win/loss rules, and scope cuts.
  example_prompt_i18n:
    zh-CN: 检查当前原型并编写一页简明 docs/GDD.md，明确核心循环、胜负规则与范围取舍。
---

# One-page game design document

Use the user's scope, existing GDD, project conventions, engine and version.

- **New-game planning** stays read-only. Use the focused design jobs below for what is still open; they add no question and no confirmation of their own. After approval, follow the confirmed stages.
- **Scope review** compares proposed work with the agreed game. Report findings in the reply. For a broken path between screens and gameplay, `game-flow-review` covers the player action and its consequences when available.
- **Written design** follows the quick path when requested. Revise only the affected sections. Continue authorized implementation without introducing a separate approval step.

## Quick path

1. Read existing design notes and inspect only the prototype files needed to distinguish current behavior from proposals.
2. Identify the player fantasy, central decision and repeatable action → consequence loop.
3. Define entry, progress, and any win, loss, retry or persistence rules. For open-ended play, describe what changes after a cycle.
4. Fit a first playable slice to the agreed scope. Name the cut systems and observable acceptance cases.
5. Save to the project's existing design path, or `docs/GDD.md` if none exists. Check one complete path and a relevant alternative or failure if present.

If baseline behavior needs inspection, use `pixo game verify --steps check,build,run --screenshot --json` or `pixo game playtest` (`pixo game run` is user-only). A document-only task does not require a build or asset generation.

## Focused design jobs

When the task is one of these, also read the file named here. It adds the method for that job and never decides the game's look.

| Job | Read |
| --- | --- |
| Writing or checking the "one minute of play", onboarding, the opening of a game | [references/first-minute.md](references/first-minute.md) |
| Offering optional twists that make the chosen game more distinctive, or finding why a game feels flat or boring | [references/design-lenses.md](references/design-lenses.md) |

## Decide how much design is needed

| Situation | Response |
| --- | --- |
| Clear single-rule change | Update that rule and its acceptance case |
| Rough idea without a loop | Suggest a loop with explicit reversible assumptions in the plan or the requested document |
| Choice changes the core game, such as co-op vs solo | Ask for the essential decision in a short `<question-form>`; continue independent inspection |
| Broad feature wish list | Select a playable slice and name scope cuts |
| Existing implementation also requested | Use the GDD to guide that work; continue within the authorized request |
| A new system joins an existing slice | Compare it with the saved slice and cut list; name what it displaces |

Avoid a genre interview for decisions the brief or prototype already answers. Mark unresolved choices beside the affected rule instead of silently deciding them later.

## Hold the slice small

- For an unsettled scope, aim for seven or fewer playable outcomes. Propose cuts that leave the loop intact. Preserve any already approved scope and stage order.
- Keep cuts on the page under their own heading. A written cut ends repeated debate; a deleted one returns as a fresh request.
- When proposing a first playable, test the least proven mechanic or technical question early on the core screen.
- When the user names a shipped reference game, record which part of it the slice keeps. It sets a target for feel, not a feature list to copy.
- For a scope check, compare the current plan and recent work (`git log` when the project uses git) with the saved slice and cut list. Report each addition as an addition and propose a cut or an explicit scope change; do not enlarge the slice silently.

## Compact example to adapt

This is a proposed design, not a claim about a bundled template's controls or mechanics:

```markdown
# Rooftop Courier — first playable
Status: proposed; engine/input: retain the current project setup.
Pitch: Deliver a parcel across rooftops while deciding whether coins justify risky detours.
Player/session: one player; a short retryable stage.

## Core loop
Read a landing → choose safe or coin route → run/jump → reach safety →
touch the delivery flag → retry for a better coin total.

## Verbs
- Move/jump: use inspected existing bindings; movement creates route choices.
- Collect: touch a coin; count it once and show immediate feedback.
- Retry: use the project's retry input; restore the round's initial state.

## Rules
- Start at the authored spawn with zero round coins and a readable route.
- Win on touching the flag. Coins improve the result; zero coins can still win.
- Lose on falling below the stage. Retry resets position, coins and result overlay.
- Preserve only the progress explicitly owned by the existing save system.

## Slice (build in this order)
1. Jump arc and landing readability across two rooftop gaps (least proven), exposing speed and jump values in `src/tuning.json` / `@export`.
2. Coins on a risky detour, counted once with feedback.
3. Delivery flag ends the round with a coin total.
4. Fall and retry restore the round, using the project's existing or approved stage art.

## Cut
Shops, combat, extra levels, online scores.

## Acceptance
- Reach the flag with zero coins and with every coin; both paths win once.
- Collect two overlapping coins in one frame; each counts exactly once.
- Fall, retry and finish; coins return and no old result overlay remains.

Open decision: whole-stage retry or checkpoint, if not already established.
```

Keep the page as short as the decision permits; an arbitrary word count is not an acceptance criterion. A production asset inventory or system specification belongs elsewhere only when the task needs it.

## Map rules to the inspected project

- Record actual engine and version, input names, camera and state owners. Label paths as existing or proposed; do not imply an uninspected file already exists.
- Godot: inspect `project.godot` (`run/main_scene` under `[application]`), that scene and affected scripts. A level may own completion while the player owns movement and HUD observes state; preserve existing responsibility boundaries.
- Phaser: inspect `package.json` and the active scene. Hand-placed platforms are not a tilemap; read actual movement and gravity before budgeting jumps.
- Unity: inspect `ProjectSettings/ProjectVersion.txt`, `Packages/manifest.json` and the first enabled scene in `ProjectSettings/EditorBuildSettings.asset`. Record the render pipeline and input backend, and label existing prefabs and ScriptableObjects separately from proposed ones. Measured values live in serialized prefab data, so read those rather than script defaults.
- Preserve the active template's controls and rules for optional and required pickups unless the user requests changes.
- Tie assumptions to falsifiable cases: optional coins means reaching the goal with zero still wins; mandatory coins needs a below-threshold failure case.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| “Fun and replayable” as the core loop | Name actions, decisions and consequences that can be played |
| Feature list without win, loss or retry rules | State each transition and what resets and what persists |
| A large first playable built menus first | Start with a playable core action and propose deferring unrelated features |
| Treat a proposed coin gate as current behavior | Inspect the actual goal condition and label the change |
| Prescribe autoloads or a framework rewrite in the GDD | Map responsibilities only as far as implementation needs |
| Require fresh approval after designing an already requested feature | Continue the authorized implementation; ask only for unresolved material choices |

## Done when

- [ ] Each verb has an outcome. The applicable progress, failure and retry cases agree with the rules.
- [ ] Baseline facts, proposals and open decisions are distinct. Scope changes and difficulty estimates are labelled.
- [ ] For a requested document, report the saved path and next playable result.
- [ ] If implementation was included, run `pixo game verify --steps check --json` for Godot or Unity, or `pixo game verify --steps build --json` for web, and play the acceptance cases. Add `--project <id>` when `PIXO_PROJECT_ID` is absent.
