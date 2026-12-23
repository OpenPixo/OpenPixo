---
en_name: The first minute of play
zh_name: 开局第一分钟
---

# The first minute of play

Part of the game-design-doc skill; read its SKILL.md first. This file is for writing the "one minute of play" the user confirms during planning, and for checking a built game's opening against it. It decides what the player does, learns and feels in order. It never decides the look: the style reference and the user's choices in planning do. How prompts on screen look belongs to `game-ui-hud`'s `references/tutorial-prompts.md`, when that skill is listed.

## Write it as a timeline

Use a few beats in the player's language. At each beat, say what the player can tell, what they do and what changes. Estimate times where useful. A platformer might open like this.

```text
0:00  The game opens on the forest; the fox is already standing on a log. Pressing → runs.
0:05  A gap with grass below. Pressing jump clears it; falling just lands in the grass.
0:12  First coin trail arcs over a stump: the player learns the jump arc by following it.
0:20  A slime faces away. Jumping on it squashes it with a pop and a coin.
0:35  Two slimes, one facing the player; it lunges after a squash-and-flash warning.
0:50  A checkpoint flag, then a ledge with a view of the castle: the goal.
1:00  The player has run, jumped, stomped and dodged once, and knows where to go.
```

You write and revise the timeline. Changes to it that alter the core loop, verbs or win and loss rules go back to the user via `<question-form>`, as the parent skill says.

## Match the opening to the game

- **Make the first input matter.** In a quick action game aim to play within five seconds. In other games, taking a commission, choosing a reply or confirming a team role can be the first meaningful action. Show what that choice changes.
- **Lead into the core action.** Keep the information needed to act. Remove steps that only delay it.
- **One new thing at a time**, each introduced where failing costs nothing, then used where it matters (see `level-design-tilemap`'s `references/level-layout.md` for platformers, when listed).
- **Early feedback.** In a fast game, a pickup or a door opening within fifteen seconds can demonstrate the rule. For a shared action, show what is pending and how the player knows it succeeded.
- **Show the goal by the end of the minute**: the castle on the horizon, the timer and the first wave, the board with a target score.
- **Keep early failure cheap** when retries are part of the game. Make the recovery action obvious.
- **Teach through the scene** where possible. Keep text that carries the story or informs a decision.
- **The first minute shows the game's identity**: the genre's hook should be visible by the end (the build choice, the drift, the combo, the twist).

## Genre notes

| Genre | The first minute should include |
| --- | --- |
| Platformer | Run, jump, one hazard, one enemy, one checkpoint, the goal in view |
| Survivor-style action | Auto-attack hitting enemies within seconds, the first XP gems, the first level-up choice before 1:00 |
| Top-down adventure | Movement, one interaction (talk, open), one threat, the direction of the first objective |
| Puzzle | One solved puzzle that teaches the rule, one that uses it slightly differently |
| Racing | Countdown, first turn, the first overtake or a position change |
| Card or tactics | One turn with an obvious good play, its outcome animated, the enemy's response |

## Check a built game against it

After building the opening, compare the observed actions and feedback with the confirmed timeline.

- On Godot 4 or web, `pixo game playtest --script - --duration 30 --json` covers up to 30 seconds per replay. Capture events within that window. For later beats of a web game add `--fast`: `--duration` is then game time, up to 1200 seconds, and `--player <file>` plays on after the script. Elsewhere, check them from a reachable checkpoint or by playing through manually. A fresh replay from the start cannot establish what happened in the second half. On Unity, use the Editor.
- Inspect captured frames directly or use `pixo look` (text-only runs on OpenPixo credits only). Mark each beat as observed, different or untested. Separate timing differences from missing actions or unclear feedback.
- Report the comparison to the user in the same plain words as the timeline.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Instructions with no action to take | Teach the first relevant action in context |
| All verbs introduced in the first room | Core verb first, others one at a time |
| The first enemy can kill on contact | First threats are safe to learn on |
| The minute described in features ("double jump, dash, combo system") | What the player does and sees, second by second |
| The goal is revealed only after several minutes | Show it by the end of the minute |
