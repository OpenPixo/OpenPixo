---
name: turn-based-rules
en_name: Turn-based, card, puzzle and auto-battle rules
zh_name: 回合、卡牌、消除与自走棋规则
description: "Build the rules of turn-based, card, match, merge, tactics, puzzle and auto-battle games as code that runs without a screen: turn order, card piles, chains and refills, triggers, legal moves, previews, seeded randomness and replays. Use before writing such a game's first rules, and when results, order and animation disagree; not for real-time enemies (enemy-ai-state-machines), tuning numbers (game-balance-data) or online play (multiplayer-networking)."
en_description: "Build the rules of turn-based, card, match, merge, tactics, puzzle and auto-battle games as code that runs without a screen: turn order, card piles, chains and refills, triggers, legal moves, previews, seeded randomness and replays. Use before writing such a game's first rules, and when results, order and animation disagree; not for real-time enemies (enemy-ai-state-machines), tuning numbers (game-balance-data) or online play (multiplayer-networking)."
zh_description: "把回合制、卡牌、消除、合成、战棋、解谜和自走棋的规则写成不依赖画面就能运行的代码：回合顺序、牌堆、连锁与补充、触发效果、合法操作、预览、带种子的随机和回放。适用于第一次写这类规则之前，以及结算结果、顺序和动画对不上时；不用于实时敌人（enemy-ai-state-machines）、调数值（game-balance-data）或联机（multiplayer-networking）。"
triggers:
  - turn-based
  - card game
  - match-3
  - merge game
  - auto-battler
  - tactics
  - puzzle rules
  - 回合制
  - 卡牌
  - 三消
  - 合成
  - 自走棋
  - 战棋
license: Apache-2.0
pixo:
  mode: utility
  category: game-development
  example_prompt: Build the merge board's rules first — swap, merge, fall, refill and chains, with a seed and an ordered list of what happened — then let the scene play that list.
  example_prompt_i18n:
    zh-CN: 先写合成棋盘的规则——交换、合成、下落、补充和连锁，带种子，并按顺序记录发生了什么——再让场景照着这份记录播放。
---

# Turn-based, card, puzzle and auto-battle rules

In these games the rules are the game. The approved plan decides what they are; this skill is about building them so the result is always right, the player can see why, and the animation can be changed freely.

## Rules first, then the show

**The rules settle everything up to the player's next choice. The scene then plays what happened.** Keep them in plain modules that import nothing from the engine, and give them one entry point:

```ts
type Step = { kind: string; source?: string; target?: string; amount?: number; after: Snapshot };
function act(state: State, action: Action): { ok: true; state: State; steps: Step[] } | { ok: false; reason: string };
```

- `act` checks the action, pays its cost, resolves everything it causes and returns the new state with the steps in order. Each step carries the values to show after it, so the view never works out a number itself.
- An effect that needs a choice halfway (pick one of three, choose a target, respond to the opponent) stops there with the pending choice in the state. The answer is the next action.
- The scene plays the steps with tweens, sound and effects. Speeding up, skipping, or leaving the scene halfway changes nothing: the state was already settled.
- A rule that lives in a tween's callback is the usual source of double rewards, results that change with frame rate, and games that hang when an animation is skipped.
- Give every card, piece and unit its own id. Two copies of one card can differ, and a falling piece is the same piece in a new place; the view needs the id to move it instead of redrawing the board.

## Settle these before coding

Write the answers in the plan's terms, next to the code. Offer the user a choice only where the answer changes how the game plays.

- **Order.** What happens first when several things trigger at once: cost, main effect, reactions, deaths, then the win check is a common order. Break ties by something the player can see, such as left to right or front to back.
- **Both sides fall in the same step.** Win, loss or draw?
- **Triggers that trigger each other.** Queue them in order rather than calling them inside each other, and give the chain an end the design can live with.
- **A target that is gone** halfway through a multi-hit or a queued effect: stop, or pick the next one?
- **Rounding.** One rule, applied in one place. The number shown is the number used.

## Randomness

- Use one seeded generator, with a separate stream per purpose (draws, refills, enemy choices, rewards), so buying a reroll does not change the next fight.
- Save the seed and each stream's position with the run. Loading then continues the same run and cannot be used to reroll.
- A preview or an AI trying moves works on a copy, streams included.
- Take the seed from the page address or a debug setting, so a test or a playtest can open the same game again (`pixo game playtest --query seed=7` on a web game).

## What the player can do and see

- **One function answers "is this allowed, and if not, why?"** Buttons, drag targets, the AI, bots and `act` all use it. The reason goes to the player: not enough energy, no target, wrong phase.
- **Preview with the real rules.** Run the action on a copy and show its result before the player commits. Show random parts as a range or an unknown, and keep hidden information hidden.
- **Show what is coming** when planning is the fun: enemy intent, the next piece, turn order, what a full row would do.
- **Input returns as soon as the rules are settled.** Let the player speed up or skip the show, and either accept or visibly refuse an input made during it. A first drag swallowed without a sign reads as a broken game.
- **Pieces are told apart in one glance** at play size, by colour and shape, and so are their ranks, in whatever way the screen's target draws them. The event's numbers and praise stay off the pieces the player is about to use.

## Is the decision interesting?

Correct rules can still be dull. Play a few turns, or let two simple bots with different strategies play many. Outside puzzles with fixed answers, where finding the one answer is the point, look for:

- a move that is always best, or information that gives the answer away: add a cost, a risk or something uncertain
- turns with only one sensible action
- every success paying the same small step, in a game that promises big moments. A moment players shout about needs a rule that can leap: a chain that multiplies, a rare shape that jumps ranks, a gamble that pays off. Presentation cannot supply it.

Bring what you find to the user as an option. It is their design.

## By kind of game

Use the part that fits; many games mix two.

**Cards.** Piles are ordered lists of card ids. Decide when an empty draw pile reshuffles, what a full hand does with a draw, and when a played card reaches the discard pile relative to its own effect (a card that draws can otherwise draw itself). After any action the piles together still hold exactly the cards they should.

**Boards that fall and refill (match-3, merge-3).** One wave is: find every group, resolve them all together, fall, refill. Repeat until nothing matches, and return each wave separately so the player sees the chain grow. Groups of one kind that share a cell are one shape: check crosses and L-shapes before straight lines. The merged piece lands where the player moved, and in later waves at one predictable cell. Open with no match already made and at least one move available, and do something fair when no move is left. Record each fall as from-and-to.

**Boards that do not refill (2048, drag-to-merge).** Empty cells are the resource. Settle whether a piece made by a move can merge again in that same move, what brings new pieces, and what a full board means.

**Auto-battle.** Step a fixed tick and count time in ticks. Decide who acts first inside a tick, how a target is chosen and how ties break. A limit or growing pressure ends stalemates. A fight nobody can touch is known before it plays, so keep the result off the screen until the show gets there. Where the player can step in, such as firing an ultimate by hand, resolve only up to that input. Make cause visible: who hits whom, what saved or lost the fight, and a short summary by unit afterwards.

**Tactics grids.** Search reachable cells by movement cost and show the path and the expected exchange before confirming. Movement can be undone until it reveals something or an attack is made.

**Puzzles with fixed answers.** Prove each level by replaying a stored solution or running a solver. Restart is instant, and past states are kept if the design has undo. Whether to tell the player a position can no longer be won is a design choice, and only some puzzles can work it out quickly.

## Check it

1. Run the rules without a screen, as part of the project's own check. The Phaser starter's `check` script runs `checks/view.ts` with Node, so add `checks/rules.ts` beside it; in Godot, run a script with `--headless --script`. Cover:
   - the cases you settled above, each from a hand-written state to exact steps and values
   - one seed and action list played twice, with identical steps
   - many random legal games, each played to its end or a turn limit, with what must always hold checked after every action: no card lost or doubled, no hole where a refill was due, no health below zero, always a legal action or an ending
2. Expose phase, turn and the values that matter through `window.openpixoState()` (web) or `openpixo_state()` (Godot). Play one full turn with real input in `pixo game playtest`, with a labelled capture after the show ends and another after it is skipped. The playtest reads the state only when checks are given: pass them with `--assertions-file`, and compare the state with what the frame shows.
3. Save in the middle of a turn, reload and finish it: same result.

For win rates and pacing over many games, continue with `game-balance-data`. For making the big moment land, `game-feel-juice`.
