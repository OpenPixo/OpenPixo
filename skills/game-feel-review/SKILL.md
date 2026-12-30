---
name: game-feel-review
en_name: Game feel review
zh_name: 手感与爽感检查
description: "Watch a running game move, in frames close together, and find what feels wrong before a player does: fights, crowds, hits, movement and big moments. Use before calling a stage with any of these done, and when the user says a game is flat, weak, clumsy or does not feel right; not for building the effects (game-feel-juice) or finding bugs (playtest-bug-triage)."
en_description: "Watch a running game move, in frames close together, and find what feels wrong before a player does: fights, crowds, hits, movement and big moments. Use before calling a stage with any of these done, and when the user says a game is flat, weak, clumsy or does not feel right; not for building the effects (game-feel-juice) or finding bugs (playtest-bug-triage)."
zh_description: "用间隔很短的连续画面观察运行中的游戏，赶在玩家之前找出哪里不对劲：战斗、敌人成群、命中、移动和大场面。适用于宣布含有这些内容的阶段完成之前，以及用户说游戏平淡、没劲、别扭或手感不对时；不用于制作效果（game-feel-juice）或查找缺陷（playtest-bug-triage）。"
triggers:
  - game feels flat
  - not satisfying
  - feels clumsy
  - review game feel
  - watch a fight
  - judge the payoff
  - 不够爽
  - 没有爽感
  - 手感平淡
  - 手感不对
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

A still can match its target perfectly, and a test player can win every run, while the game feels wrong. In one build every screenshot passed; close-together frames showed a merge vanishing in a single frame and a battle that opened with a second of nothing. In another, an action game won all its test runs, and its owner needed three minutes to see that its fights were a muddle. Watch moments in motion, then say honestly which one is weakest.

If the user asked for a review, end with the findings. If you are building, fix what a player would notice, worst first, and film the same moment again. For one complaint keep it small: a burst of the routine, one of the moment in question and one after the fix usually settle it. A new stage gets a look at every kind of moment below that it has.

## 1. Choose what to watch

- **the routine**: what the player does most, from the press to the end of its effect
- **the fullest moment**: as many enemies, pieces or effects as this stage can bring, with the player's own character in the middle of them
- **contact**: the character walking into what looks solid, and standing close to others
- **the peak**: the biggest win the game can give
- **a wait**: an opening, an enemy turn, an automatic fight, wherever the player only watches
- the moment the user complained about

Write one line for each: what the player should feel, and what the rules just gave them.

## 2. Film a burst

A `burst` in a playtest script is a dozen pictures close together, cut to where most moves and put on one sheet. It films while the steps after it go on, so put it just before the input:

```json
[
  {"wait": 2000},
  {"burst": "swing"},
  {"click": [640, 500]},
  {"wait": 1500},
  {"burst": "into-the-wall", "seconds": 2},
  {"key": "KeyD", "down": true}, {"wait": 1800}, {"key": "KeyD", "down": false},
  {"wait": 500}
]
```

Run it with `pixo game playtest --script <file> --duration 8 --json` and open the sheets in `playtest.bursts[].image.path`. `"seconds"` stretches the same number of pictures over a longer moment, `"zoom"` and `"around": [x, y]` choose the cut, and `"zoom": 1` shows the whole window, which is how you see what opens at its edges. `pixo game playtest --help` has the limits.

The fullest moment rarely waits for a script. Let a player play a web or Godot game up to it with `--fast --player <file>`, and have it answer `burst` when the state says the moment is there. It films the first time and ignores the name afterwards:

```js
// The game's state reports what the moment is made of, here how many enemies are near. 5 is as many as this stage sends.
export default (state) => ({ hold: ['KeyD'], ...(state.enemiesNear >= 5 ? { burst: 'crowd', seconds: 1.5 } : {}) });
```

- When your player gets stuck, or something it does has no effect, find out why before you teach it a way around. A person will stand in the same spot with the same axe. In one build a tenth of all swings hit nothing because a candle stand was in the way, and only the test player had learned to step aside.
- Reach a moment through the game's own rules and input. For a rare one, open a seed or a test start just before it, and leave no shortcut a player could find.
- Film the routine and the peak for the same number of seconds, so they can be compared.
- Each picture carries its time. When a web game's pictures lie further apart than you asked, film again in a smaller window.
- For Unity, Unreal and Bevy the command is unavailable: ask the user for a short recording, or give them the questions below to answer while playing.

### Where the hero can walk

A game's own checks know only what its code calls solid or a hit. The player knows only the picture. `pixo game playtest --walk` compares the two from outside, for a Phaser or 2D Godot game with a hero on the keys: it walks the hero everywhere and draws each step onto the picture. When the game does not open in the place you mean, bring the hero there with `--script` first. A walk that fails with "The walk saw only …" says nothing about the rest of the place: bring the hero past that spot the same way, and walk on from there.

`playtest.walk.image` is the game's own picture with every step in it. Read it as a player would:

- Yellow through something that looks solid: it is not. Through a rug, a shadow or tall grass it is right.
- Red in the open: something unseen is in the way. Red well before a thing: it is wider than it looks.
- A place without yellow that a player would want to reach: find out what keeps them out.
- Pink, where the hero was lost: does the picture there look deadly, and does it from the same distance?

`playtest.walk.hits` shows the moments that cost health or pushed the hero, with what touched it. Health lost to nothing that moves needs something to see. A blow that lands and costs nothing is not a blow. Name the health with `--health` when the state calls it something else, such as `--health player.candles`.

"Nobody could see the hero" names what hid them, and the same picture shows the worst moments. Wherever the hero can go, the player should find them at a glance: what stands in front turns see-through, their outline shows, or that spot is closed. Where hiding is the game, the player still knows where they are.

## 3. Watch it in order

Read the sheet as a film, first picture to last, before judging any one. Look the way someone does who has never seen the code.

What a player notices in the first minutes:

- **Finding yourself.** Put a finger on the player's character in every picture. Is it ever lost under others, an effect or lettering?
- **Hitting what it touches.** Is everything the blow is drawn over hit, and nothing beyond it? Does the hit come in the picture where the two meet?
- **Answer.** What changes in the first picture after the input? Does whoever was hit recoil, flinch or change its face, or go on as if nothing happened?
- **Solid things.** Do walls, trees, furniture and bodies stop what walks into them, or does it pass through? Does a thing that is pushed or dropped go over the edge and land on what is below, or fall through its own shelf? Does the hero stay where it stopped, with ground under its feet?
- **Room.** Do several enemies come at the player from different sides with room between them, or melt into one lump?
- **Proportion.** Is an arrow, a flash or a number the size its cause deserves?
- **Staying in the play.** Does a panel, label or tip open over the action when nobody asked for it?
- **Holding on.** Does a held button or key go on working after a hit, a kill or a pickup?
- **Being told.** Does each panel answer what the player asks of it: what is this, is it better than mine, what do I press? A panel that has a picture owes every line the picture shows.
- **The place they were promised.** Does a place that has a picture hold what stands in it, or other things of the same kind?

What makes a big moment:

- **Build-up.** Could the player sense the big one coming?
- **Contrast.** Put the peak's strongest frame beside the routine's. Is it obvious which one mattered? A brawler may take over the screen; a cosy or eerie game may do it with one light going out.
- **Place.** Does it happen on the thing that earned it, where the player is looking?
- **Time.** From the first visible change to the last, is it long enough to enjoy, and short enough for how often it happens?
- **Order.** Cause, then hit, then reward. Do they arrive one after another or all in one frame?
- **Aftermath.** What is different once it is over: a new piece, a changed place, a number that landed?
- **Dead air.** Are there neighbouring frames where nothing moves while the player waits?
- **Clear view.** Can the player still read the result and the next decision?
- **Same world.** Do light, ribbons and lettering look made by the hand that made the characters, or like placeholder shapes and system text?

## 4. Give a verdict

For each moment: what the frames show, with times ("the crown appears at 0.4 s in the top corner and is gone by 0.9 s"), and whether it does what its line promised. Then name **the single weakest moment** and the smallest change that would alter what the player sees.

Say which kind of problem it is:

- **Presentation**: the rule gives something great and the screen mumbles it. Build it with `game-feel-juice` (`references/reward-moments.md` for rewards).
- **Behaviour**: enemies crowd, ignore a hit or walk through things, or a blow and its picture disagree. That is in `enemy-ai-state-machines`.
- **Rule**: every success is the same small step, so there is nothing to celebrate. Offer the user a rarer, larger win.
- **Art**: the timing works and the effect looks cheap. Make it as art in the game's own style, painted where the game is painted.

After a fix, film the same moment again and compare the two sheets. If it still looks the same, it probably feels the same. Hit-stop and easing can fall between two frames, so check those in the running game at normal speed or by their timing values, and say which way you checked. What you saw and did not fix goes into your reply to the user, not only into a file.

Frames cannot tell you about sound, vibration, smoothness or whether it is fun. Report those as unchecked, and tell the user which moment to play and what to notice.
