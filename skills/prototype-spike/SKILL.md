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

1. On **Turn 1**, use `prototypes/<name>/` or, in Unity, `Assets/Prototypes/<name>/`. Record the question, success criterion and original entry in that folder's `README.md`.
2. Build only what answers the question inside the prototype folder. Explain the controls and give players a quick reset they can use on the target device, such as `R` on keyboard or a touch button. Keep tunable values inside the spike.
3. Make the spike reachable and use the matching engine checks below. Exercise the action in the question and record what happened.
4. **Keep the spike available for play.** Explain how to start it on that engine. End Turn 1 with a `<question-form>` asking for the user's verdict (`PROCEED`, `PIVOT`, or `KILL`).
5. On **Turn 2**, record the user's verdict and findings in the same README. Restore any entry you changed so the main game boots normally again.

Add `--project <id>` when `PIXO_PROJECT_ID` is absent.

- **Web and Godot 4** — Use `pixo game verify --steps check,build,run --screenshot --json` for web or `pixo game verify --steps check --json` for Godot. Exercise the spike with `pixo game playtest --script - --json`. If visual evidence is needed, inspect one frame directly or with `pixo look` (text-only runs on OpenPixo credits only). The user can click Run in the Game tab.
- **Unity** — Use `pixo game verify --steps check --json`. Add `,build` when a player build is in scope and configured. Use existing PlayMode tests and give the scene path and Editor Play steps. Unity does not support `pixo game playtest` or Game tab Run.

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
- In Unity, use `Assets/Prototypes/<name>/` with its own scene and `.asmdef`. Keep the main game independent of the spike. Resolve compile errors because they block Play and batch checks. Editor Play runs the open scene, so change the build scene list only for a requested player build.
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

- [ ] The prototype README records the question, success criterion, original entry and verdict (`NOT ASSESSED` on Turn 1 → user's verdict on Turn 2).
- [ ] Record the applicable engine checks and observed outcome. Keep the verdict at `NOT ASSESSED` when the question could not be tried.
- [ ] Turn 1 leaves the spike runnable with a `<question-form>` for the user's verdict. Turn 2 restores the original entry with nothing outside the prototype folder altered.
