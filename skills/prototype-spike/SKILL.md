---
name: prototype-spike
en_name: Prototype spike
zh_name: 玩法原型验证
description: "When the user asks to try one mechanic or technical question before building it, answer it with a throwaway build in the project's own engine and record a PROCEED, PIVOT, KILL or NOT ASSESSED verdict. Not a new game's planning or a build stage, not production implementation, polish, or a refactor of prototype code into the game."
en_description: "When the user asks to try one mechanic or technical question before building it, answer it with a throwaway build in the project's own engine and record a PROCEED, PIVOT, KILL or NOT ASSESSED verdict. Not a new game's planning or a build stage, not production implementation, polish, or a refactor of prototype code into the game."
zh_description: "在用户要求先试一个玩法或技术问题时，在项目自身引擎中用一次性原型回答，并记录 PROCEED、PIVOT、KILL 或 NOT ASSESSED 结论；不用于新游戏的规划或制作阶段，不用于正式实现、打磨，也不把原型代码重构进正式游戏。"
triggers:
  - prototype a mechanic
  - prototype spike
  - test a mechanic first
  - throwaway prototype
  - 玩法原型验证
  - 一次性原型
license: Apache-2.0
pixo:
  mode: utility
  category: game-development
  example_prompt: Build a throwaway prototype spike to test whether a grapple-hook swing feels controllable across three gaps before adding it to our game.
  example_prompt_i18n:
    zh-CN: 做一个一次性原型验证钩爪摆荡穿过三个跳台的手感是否可控，再决定是否正式加入游戏。
---

# Prototype spike

A prototype answers one question as cheaply as possible, then gets thrown away. The user's question, the project's engine and version and its existing conventions take precedence. Work in the selected project; do not build a separate HTML mockup or switch engines unless the user asks.

Run a spike only when the user asks for one. A new game's planning steps and build stages already settle gameplay with the user, so a spike does not replace them, add a stage or start while the plan is unapproved; offer it in the stage's closing `<question-form>` when a stage raises a question only play can answer.

## Quick path (two-turn spike loop)

1. **Turn 1 — Build & expose for play:** write the falsifiable question and success criterion in `prototypes/<name>/README.md` alongside the original entry scene/config.
2. Build only what answers the question inside `prototypes/<name>/`, include a concise on-screen control legend + `R` instant reset, and expose key feel numbers in `src/tuning.json` / `@export` so the user can tweak them in OpenPixo's **Tune** tab.
3. Point the game's entry at the spike (or add a one-key shortcut from Title), run `pixo game verify --steps check,build,run --screenshot --json` (or `--steps check` on Godot/Unity) and `pixo game playtest`, checking the frame with `pixo look` (text-only runs; otherwise open the image yourself).
4. **Keep the spike active so the user can click Run and play it!** End Turn 1 with a `<question-form>` asking for their verdict (`PROCEED`, `PIVOT`, or `KILL`).
5. **Turn 2 — Conclude & restore:** once the user replies, record their verdict and findings in `prototypes/<name>/README.md`, and **restore the original entry** so the main game boots normally again.

Add `--project <id>` when `PIXO_PROJECT_ID` is absent. Tell the user to click Run in the Game tab to try it interactively (`pixo game run` is user-only).

## Frame one question

| Too broad | One answerable question |
| --- | --- |
| "Is my game fun?" | "Is dodging with a 0.2 s dash and 1 s cooldown satisfying against three chasers?" |
| "Prototype the combat system" | "Does parry-only melee stay readable with four enemies on screen?" |
| "Can the engine handle it?" | "Do 500 bullets with Area2D collisions hold 60 FPS on the target machine?" |

If the question grows while building, stop and narrow it. Two small prototypes answer more than one that tries to answer both.

## Build rules

- Allowed: hardcoded values, globals, copy-paste, debug output, placeholder art and sound, no menus or game over unless they are the question.
- Required: everything lives under the prototype folder. Production code never imports from it and it modifies nothing outside it, except the single entry switch.
- The entry switch is Godot `run/main_scene` in `project.godot`, the Phaser scene list or start scene, or the Unity build scene list. Record the original value in the README and restore it when the spike ends, even on KILL.
- In Unity, the folder is `Assets/Prototypes/<name>/`, because nothing outside `Assets/` is imported. Give it a scene and its own `.asmdef`, so production code cannot reference it and it references production only on purpose. A compile error anywhere still stops Play and the batch check, so delete a broken spike rather than leaving it. Play in the Editor runs the open scene, so the entry switch only matters for builds. Use `--steps check,build` in step 4: Unity has no `run` step or `pixo game run`, so the user plays it in the Editor. Deleting the folder needs its `.meta` removed too.
- Expose the numbers under test as a few named constants at the top of one file so the user can retune them between plays.
- Keep it to one short turn of work. If the engine fights the build, stop, reframe the question or test it a cheaper way, such as a paper or spreadsheet model for economy questions.
- A local build cannot show how a networked mechanic feels under latency. It can show the mechanic is interesting; feel needs real peers or simulated delay.

## Verdicts

| Verdict | When | Next |
| --- | --- | --- |
| PROCEED | The question's success result was observed | Ask the user whether to add the mechanic to the plan; implement it fresh to project standards in the stage they choose |
| PIVOT | Something nearby looked promising | Write the next, different question; prototype again |
| KILL | The result failed, or this is the third PIVOT on one idea | Record why; try a different idea rather than a fourth iteration |
| NOT ASSESSED | Nobody played it, or the build never reached the question | Say what blocked it; claim no result |

Whether something is fun or feels good is the user's call from playing it. Screenshots and passing checks show the build runs and the mechanic is on screen; they cannot establish feel. Building two or three variants of one question and keeping the best usually beats polishing one.

## README to adapt

```markdown
# Dash dodge spike
Question: Is a 0.2 s dash with a 1 s cooldown satisfying against three chasers?
Success looks like: the player dodges on purpose, not by luck, within a minute.
Entry switch: run/main_scene was res://scenes/main.tscn
Status: concluded 2026-11-02
Verdict: PIVOT
Findings: dash felt good; cooldown made the middle of fights passive.
Next question: does a dash that refunds on a perfect dodge keep players engaged?
```

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Clean up the prototype and ship it | Rewrite PROCEED mechanics to project standards; prototype shortcuts become production debt |
| Leave the main scene pointing at the prototype | Restore the recorded entry; the user's game should start where it did |
| Declare PROCEED from a screenshot | Ask the user to play; record NOT ASSESSED until someone has |
| Iterate one idea a fourth time | Third PIVOT forces a KILL decision; a fresh idea usually wins |

## Done when

- [ ] `prototypes/<name>/README.md` records the question, success criterion, original entry, and (`NOT ASSESSED` on Turn 1 → user's verdict on Turn 2).
- [ ] `pixo game verify` and `pixo game playtest` pass and screenshots are checked with `pixo look` (text-only runs; otherwise open the image yourself).
- [ ] Turn 1 leaves the spike runnable with a `<question-form>` for the user's verdict; Turn 2 restores the original entry with nothing outside `prototypes/<name>/` altered.
