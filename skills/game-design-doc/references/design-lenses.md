---
en_name: Sharpening the gameplay
zh_name: 打磨玩法亮点
---

# Sharpening the gameplay

Part of the game-design-doc skill; read its SKILL.md first. This file is for two jobs: offering the user a few optional twists that make the game they chose more distinctive, while planning; and finding why a built game feels flat when the user says so. It works on the user's own game. It never decides the genre, setting, theme, size, camera or look: the user's choices in setup and planning, and the style reference, do.

## When to use it

| Situation | Use |
| --- | --- |
| Gameplay step, once the kind of game and its theme are clear | Offer up to three twists next to the one minute of play |
| The user leaves the gameplay to you | Propose the genre's usual loop first; then offer up to two twists as extras |
| The user says the game is boring, flat or samey | Check that the intended actions and outcomes work first. If the loop works but feels repetitive, propose up to three changes |
| The user asks for ideas between build stages | Offer up to three twists that fit the next stage |
| The gameplay is fully specified and the user asked for nothing more | Do not use it |
| A quick game | At most one twist, in one line |

## The lenses

Each lens is a question to ask of the user's game. Keep a lens only when the answer is "not yet" and fixing it is cheap in this game. Discard it when it needs a system the first version cannot hold or would change what kind of game it is.

### Verbs and loop

- **The idea at work.** Would a player who ignores the thing this game is about still win? If so, make some moment impossible or costly without it, early enough to teach it.
- **Two jobs per input.** Can one input do two jobs, so the game gets deeper without more buttons?
- **The need that drives the fantasy.** Does what the player needs most come from doing what the game is about, rather than from hiding or waiting?
- **Two-state swing.** Can the game flip for short stretches between hunted and hunter, weak and strong?
- **Out and back.** Can the player go out, bring something back, upgrade, and reach a little further each trip?
- **A borrowed rule.** Can one well-known rule from another kind of game, moved into this one, give it its hook while it stays the kind of game the user chose?
- **A limit as identity.** Would one input, one screen or a fixed short round make the game more distinctive than another feature?

### Challenge

- **Difficulty from the playfield.** Can the game get harder because of what is on screen (piling up, growing, crowding), not only by getting faster?
- **Rise and relief.** Does challenge climb in steps that ease a little at each new level, wave or day, rather than in a straight ramp?
- **Introduce, develop, twist.** Does each new idea get a safe introduction, a real test and one twist before the next idea arrives?
- **The cost of failure.** What does losing take away, can the player win it back, and is the restart quick enough to keep them playing?
- **Help for whoever is behind.** In a game with rivals or several players, should whoever is behind get a small boost?

### Risk, luck and information

- **A riskier, better way.** Is there a riskier way to play that pays more, so beginners play safe and experts move up on their own?
- **Luck before or after.** Does luck set up the situation before the player decides (the deal, the spawns, the map) or decide the result after? Prefer before when a loss would feel unfair.
- **Show or hide.** Would showing what enemies will do and how the rules work turn guessing into planning, or would hiding it make exploring and fear stronger?
- **Two good options.** Does each choice trade one good thing for another, so there is no obvious right answer?

### Progress and reward

- **Growth you can see.** Can the player see how far they have come in the world itself, not only in a number?
- **The next goal in sight.** Can the player always see the next unlock or upgrade they are working toward?
- **Combos inside randomness.** If runs are random, can pieces combine into combos strong enough to feel like breaking the game?
- **A grade for playing well.** Can a rank, grade or score reward playing with skill or speed, not only reaching the end?
- **Knowledge as the key.** Can understanding something (a pattern, a clue, a rule) open the next part instead of an item or a level?

### Pacing

- **Change before it wears out.** When does the main activity start to repeat, and what different moment (a quiet stretch, a puzzle, a shop, a boss) breaks it up?
- **One more round.** Does a round fit in a few minutes and end with a near miss or a new unlock that makes the player start another?

### Story and choices

- **Choices remembered.** Do characters notice and mention what the player did, even when the story does not branch?
- **The input as the feeling.** Can the action the player performs express the feeling of the moment, rather than a press that only moves the text on?

## From lens to twist

1. Say the game in one line, from what the user chose: its kind, theme, core action and goal.
2. Run through the lenses and keep at most three whose answer is "not yet" and that fit the confirmed size. A twist must be buildable within one stage of the plan and need no art beyond what the plan can list.
3. Write each kept lens as one twist in the game's own nouns, in the user's language and plain words: what the player does, what changes, and what they would notice. Do not name the lens.
4. Offer the twists as options in a `<question-form>` about how the game plays that planning asks anyway, with "keep it as it is" among them. When it asks none, write the one that fits best into the plan and say that it is yours. Recommend one when one clearly fits best.
5. Only the twists the user picks go into the one minute of play and the plan. A twist the user turns down is not offered again in this game.

When looking for why a built game feels flat, play or inspect it first, name the two or three lenses whose answer is clearly "no", and propose the fix in the same way. Changes to the core loop, verbs or win and loss rules go to the user via `<question-form>`, as the parent skill says.

You decide which lenses to consider and how to word the twists. The user decides whether any twist enters the game.

## Hard rules

- A lens never chooses or changes the genre, setting, theme, characters, size, camera or art style.
- Never describe a twist as "like" a named game, and never copy a named game's signature mechanic whole. The twist must come from the user's game.
- Never add a twist silently, in planning or in a build stage.
- No design jargon or lens names to the user; describe what the player would do and see.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Six twists, or a twist for every lens that fits | At most three, the cheapest and clearest |
| A twist that turns a platformer into a roguelike or a cosy game into a horror game | Twists sharpen the game the user chose |
| "Add a combo system and a rank screen" | What the player does and notices, in the game's own nouns |
| A twist that needs a new system, new screens and new characters | One that fits within one stage and the planned art |
| Twists offered before the kind of game and its theme are settled | Settle those first; twists come after |
| A twist built because it seemed obviously better | Only what the user picked |
