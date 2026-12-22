---
name: game-feel-review
en_name: Game feel review
zh_name: 手感与爽感检查
description: "Judge how a running game feels by watching bursts of frames, not single screenshots: does the biggest moment build up, hit, last and leave something behind, does it tower over a routine action, and where does nothing happen. Use when the user says a game is flat, weak or not satisfying, and before calling a stage with a big moment done; not for building the effects (game-feel-juice) or finding bugs (playtest-bug-triage)."
en_description: "Judge how a running game feels by watching bursts of frames, not single screenshots: does the biggest moment build up, hit, last and leave something behind, does it tower over a routine action, and where does nothing happen. Use when the user says a game is flat, weak or not satisfying, and before calling a stage with a big moment done; not for building the effects (game-feel-juice) or finding bugs (playtest-bug-triage)."
zh_description: "用连续画面而不是单张截图判断游戏的手感：最大的时刻有没有蓄势、爆发、停留和余韵，是否远远超过普通操作，哪里什么都没发生。适用于用户说游戏平淡、没劲、不够爽时，以及宣布含大场面的阶段完成之前；不用于制作效果（game-feel-juice）或查找缺陷（playtest-bug-triage）。"
triggers:
  - game feels flat
  - not satisfying
  - review game feel
  - judge the payoff
  - 不够爽
  - 没有爽感
  - 手感平淡
  - 检查手感
license: Apache-2.0
pixo:
  mode: utility
  category: game-development
  example_prompt: The merge jackpot feels weak. Watch it frame by frame next to a normal merge, tell me what is missing and fix the weakest part.
  example_prompt_i18n:
    zh-CN: 合成大奖没什么感觉。把它和普通合成逐帧对比着看，告诉我缺了什么，并改掉最弱的地方。
---

# Game feel review

A still can match its target perfectly while the game feels dead. In one build every screenshot passed; a burst of frames showed a merge vanishing in a single frame, a battle that opened with a second of nothing, and most of the board frozen while the fight went on. Look at moments in motion, then say honestly which one is weakest.

If the user asked for a review, end with the findings. If you are building, fix the weakest moment and record it again. Keep it small: one burst of a routine action, one of the moment in question, and one more after a fix usually settle it.

## 1. Choose what to watch

Pick only what the question needs:

- **the routine**: the action the player repeats most
- **the peak**: the biggest win the game can give
- **a wait**: an opening, an enemy turn, an automatic fight, wherever the player only watches
- the moment the user complained about

Write one line for each: what the player should feel, and what the rules just gave them.

## 2. Record a burst

Reach the moment through the game's own rules and input. For a rare one, open a seed or a test start just before it, and remove any shortcut afterwards. Then place named captures across it, starting just before the input:

```json
[
  {"wait": 2000},
  {"capture": "before"},
  {"click": [320, 250]},
  {"capture": "t01"}, {"wait": 60}, {"capture": "t02"}, {"wait": 60}, {"capture": "t03"}, {"wait": 60},
  {"capture": "t04"}, {"wait": 60}, {"capture": "t05"}, {"wait": 60}, {"capture": "t06"}, {"wait": 60},
  {"capture": "t07"}, {"wait": 60}, {"capture": "t08"}, {"wait": 60}, {"capture": "t09"}, {"wait": 60},
  {"capture": "t10"}, {"wait": 300}, {"capture": "t11"}, {"wait": 300}, {"capture": "t12"},
  {"wait": 600}, {"capture": "after"}
]
```

Run it with `pixo game playtest --script <file> --duration 7 --viewport 640x360 --json`. The duration is all the waits added up plus about three seconds: taking frames uses time too, and a tight duration squeezes the last ones together.

- **Record timing in a small window.** Taking a frame takes time and frames share a size limit. In a detailed painted web game, a 640x360 window gave 18 captures about 0.1 s apart; at 1280x720 only 6 fitted, 0.2 s or more apart, and a longer burst failed. Simpler pictures fit more. Use the game's own shape (360x640 for portrait), and scale the click positions to it.
- **Record detail at play size.** A second run at the normal window with captures only at the instants that matter.
- Read the real times from `atMs`. A named capture missing from the report means the limit was hit: record fewer at a time.
- Record the routine and the peak with the same spacing, so they can be compared.
- Godot replays at a fixed 30 fps in a 1280x720 window, whatever `--viewport` says. For Unity, Unreal and Bevy the command is unavailable: ask the user for a short recording, or give them the questions below to answer while playing.

## 3. Watch it in order

Open the overview image (`playtest.overview.path`): it shows every frame with its time on one sheet. Read it as a film, first frame to last, before judging any frame. Then open the one or two frames that decide the verdict at full size, and look closely at the key object.

Ask of each moment:

- **Answer.** What changes in the first frame after the input?
- **Build-up.** Could the player sense the big one coming?
- **Contrast.** Put the peak's strongest frame beside the routine's. Is it obvious which one mattered? A brawler may take over the screen; a cosy or eerie game may do it with one light going out.
- **Place.** Does it happen on the thing that earned it, where the player is looking?
- **Time.** From the first visible change to the last, is it long enough to enjoy, and short enough for how often it happens?
- **Order.** Cause, then hit, then reward. Do they arrive one after another or all in one frame?
- **Reaction.** Does whatever was hit recoil, break, cheer or change its face?
- **Aftermath.** What is different once it is over: a new piece, a changed place, a number that landed?
- **Dead air.** Are there neighbouring frames where nothing moves while the player waits?
- **Clear view.** Can the player still read the result and the next decision?
- **Same world.** Do light, ribbons and lettering look made by the hand that made the characters, or like placeholder shapes and system text?

## 4. Give a verdict

For each moment: what the frames show, with times ("the crown appears at 0.4 s in the top corner and is gone by 0.9 s"), and whether it does what its line promised. Then name **the single weakest moment** and the smallest change that would alter what the player sees.

Say which kind of problem it is:

- **Presentation**: the rule gives something great and the screen mumbles it. Build it with `game-feel-juice` (`references/reward-moments.md`).
- **Rule**: every success is the same small step, so there is nothing to celebrate. Offer the user a rarer, larger win.
- **Art**: the timing works and the effect looks cheap. Make it as art in the game's own style, painted where the game is painted.

After a fix, record the same script again and compare the two sheets. If the moment still looks the same, it probably feels the same. Hit-stop and easing can fall between two frames, so check those in the running game at normal speed or by their timing values, and say which way you checked.

Frames cannot tell you about sound, vibration, smoothness or whether it is fun. Report those as unchecked, and tell the user which moment to play and what to notice.
