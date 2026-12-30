---
name: game-balance-data
en_name: Game balance data and simulation
zh_name: 游戏平衡数据与模拟
description: "Tune game stats, economy and progression curves, or compare seeded combat and economy simulations. Add a pipeline for CSV, JSON or spreadsheets when needed. Not business financial modeling or a mandatory data-system rewrite."
en_description: "Tune game stats, economy and progression curves, or compare seeded combat and economy simulations. Add a pipeline for CSV, JSON or spreadsheets when needed. Not business financial modeling or a mandatory data-system rewrite."
zh_description: "调节游戏属性、经济与成长曲线，或编写带固定种子的战斗或经济模拟；按需增加表格、CSV、JSON 数据管线，不用于商业财务建模，也不强制重写数据系统。"
triggers:
  - game balance data
  - economy simulation
  - difficulty curve
  - spreadsheet to game data
  - CSV game stats
  - 游戏数值平衡
  - 经济模拟
  - 难度曲线
license: Apache-2.0
pixo:
  mode: utility
  category: game-development
  example_prompt: Tune enemy HP, weapon damage, XP curve, and upgrade costs so the first 5 minutes feel rewarding and balanced.
  example_prompt_i18n:
    zh-CN: 调节敌人血量、武器伤害、经验曲线与升级价格，让前 5 分钟的战斗节奏既爽快又平衡。
---

# Game balance data and simulation

The user's balance goal and the project's existing rules, engine, version and authoring source take precedence. For a review, report findings and proposed values without changing the game. For a requested change, tune only the affected values.

## Quick path

1. Choose the requested metric and inspect its runtime formula and data source: hits to kill, first-upgrade time, wave failure or resource exhaustion.
2. Record the baseline and target range, including player strategy and units.
3. Inspect exposed values with `pixo game tuning list --json`. When applying a change, use a returned ID with `pixo game tuning set <id> <value> --json` or edit the existing authoring source for unlisted values.
4. Compare the baseline and candidate using the same scenarios and, for stochastic rules, the same seeds.
5. After edits, run `pixo game verify --steps check --json` for Godot or Unity, or `pixo game verify --steps build --json` for web. Play the affected interaction and compare the actual result with the prediction. For a changed price, check affordability, the amount charged and the balance after returning.

Add `--project <id>` when `PIXO_PROJECT_ID` is absent. Tuning discovers supported Godot literals, scene values, `tuning.json` and `src/tuning.json`; it does not edit arbitrary CSV, curves or Unity ScriptableObjects. Re-list after structural edits. In Unity, edit the ScriptableObject's `.asset` or the serialized value on the prefab, and check that a scene override is not hiding the change.

## Match the work to the question

| Request | Smallest useful method |
| --- | --- |
| One stat feels wrong | Change one owned value; measure the affected encounter |
| A whole level range spikes | Plot values and marginal gains over the range plus boundary points |
| Economy has random rewards | Paired seeded trials with several player strategies |
| Difficulty or pacing over a whole run, several seeds or strategies | Simulate many runs with the game's own formulas, seeds and no rendering. Check a representative case in the game |
| Designers need spreadsheet editing | Add deterministic conversion into the existing runtime format |
| Does every choice matter? The last check before a game is finished | Give the same seeds to one good player, and to that player again for each thing the game teaches, sells or offers, leaving out only that one |
| Runtime and simulation disagree | Reconcile formulas, timing and rounding before tuning the numbers |
| "Check the balance" of a whole system | Audit every owned value against its target, then the broken shapes below |

## Audit a whole system

Compare each owned value with its stated target first: a design range, a cap or a formula's intended output. A value outside its range is an outlier; report it with its number and range. A value with no target anywhere is listed as `no stated range — not judged`, never counted as balanced. Then look for the shapes that values within range can still produce:

| System | Check | Broken shape |
| --- | --- | --- |
| Combat | Options at the same cost and tier, axis by axis | One choice is at least as good on every axis, so the others are never picked |
| Combat | Defense, healing and regeneration stacked to their caps | Net incoming damage reaches zero: an unkillable state |
| Economy | Every source and sink as a rate per minute at several stages | A loop that returns more than it costs; income growth outpacing sink growth |
| Economy | Each purchasable at the point it unlocks and later | An item that is never worth buying at any stage |
| Progression | Power and requirement curves on one plot | Dead zones with no meaningful gain; one level that jumps capability |
| Progression | Grinding an early area or skipping one | Either strategy breaks the intended pacing |
| Progression | Each upgrade at its highest level, as a count the player can feel: hits to beat each enemy, hits survived, seconds saved | The count never changes (+96% attack against 2 health is still two hits), so the player pays for nothing |
| Each thing the game teaches, sells or offers | The good player without it, one thing at a time (never uses the hook, never upgrades, always takes the first card). Leaving out several at once proves nothing: that player loses anyway | The result is about the same, so the thing decorates the game instead of driving it. Raise what it is worth, or what leaving it out costs, until a player would miss it |
| Difficulty | What the winner still had: moves, health, time, potions, over several seeds and an ordinary player | It wins a "hard" level with more than half of it unused, so nothing was ever at stake. Count the narrow wins and the narrow losses, not only the wins |
| Random rewards | Expected attempts per rarity, including any pity counter | Pity triggers later than designed or resets on the wrong event |

Report each finding with the values, the formula and a scenario that shows it. Propose the smallest owned change, then rerun the same scenario and seeds after it.

## Optional action-game starting values

Use these estimates only for mechanics already in the design and lacking authored targets. For OpenPixo's **Tune** tab, expose relevant values in the web game's `tuning.json` or `src/tuning.json`, or supported Godot `@export` fields. Confirm the game reads those values.

| Metric | Example starting target | Why |
| --- | --- | --- |
| Fodder enemy TTK | `0.8–1.5 s` (`2–3` starter hits) | Snappy feedback; avoids spongy trash mobs |
| Elite / bruiser TTK | `4–7 s` (`6–10` hits) |Forces dodging at least one telegraphed attack |
| Boss TTK | `35–60 s` across `2–3` phases | Long enough to learn patterns without exhaustion |
| Player survivability | Survives `4–6` common hits + `0.6–1.0 s` i-frames | Prevents unfair instant overlap deaths |
| First upgrade / level-up | Within `25–40 s` of active play | Hooks the player in the opening minute |
| Upgrade cost / XP curve | `Math.round(base * Math.pow(1.22, level))` | Check this exponential cost against late-game income |
| Perceptible upgrade gain | `+20%–35%` per pick | Try a visible change for infrequent upgrades |
| Wave / stage pacing | Sawtooth: ramp 3 waves → brief breather/reward → boss | Constant linear escalation causes fatigue |

## Curve and timing formulas

| Question | Starting calculation | Check before trusting it |
| --- | --- | --- |
| Linear stat | `base + step * level` | Whether levels start at 0 or 1, and stat caps |
| Exponential cost or HP | `base * growth ** level` | End-range magnitude and integer rounding plateaus |
| Diminishing return (armor/CDR) | `cap * value / (value + halfPoint)` | Positive `halfPoint`; net incoming damage never hits 0 |
| Discrete hits to kill | `hits = Math.ceil(HP / Math.max(1, damage - armor))` | `HP / DPS` hides discrete hit thresholds |
| Time to defeat | `windup + (hits - 1) * cooldown` | Startup delay, projectile travel and i-frames |

## Seeded comparisons & data tables

Keep pure combat/economy formulas in plain TS/GDScript/C# functions so a 100-seed script (`seededRandom`) can verify win rates, upgrade timing (`p50`) and non-unkillable bounds in `< 1 s`:

```ts
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
```

- When CSV/JSON tables are requested, keep one authoring source, preserve string IDs, parse floats with `CultureInfo.InvariantCulture` in Unity, and reject duplicate IDs or nonpositive cooldowns with row/column diagnostics.
- Reuse the same seed set (`[0, 1, 42, 999]`) before and after tuning so random variance is never mistaken for balance improvement.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| `HP / DPS` as exact kill time | Count discrete hits and include first-hit timing |
| Edit CSV and generated JSON independently | Regenerate from one source to prevent drift |
| Use a different seed set after tuning | Reuse seeds and strategies so random variation is not mistaken for improvement |
| Average successful upgrades only | Report non-reach rate and conditional timing explicitly |
| Compare random players only | Random play loses for other reasons, and so does somebody who hardly plays. Add the good player who leaves out one thing |
| Treat simulation as playtest evidence | Check the simulation against one real run per stage (same seed and strategy; compare kills, turns and damage taken), then tune with the simulation. A web or Godot game plays that run in seconds with `pixo game playtest --fast --player <file>` |
| Confirm every tuning change with a real-time replay | Rerun the simulation; a real run of the whole game takes minutes and belongs at the end of the stage |
| Call a value with no target balanced | List it as not judged; balance is measured against a stated target |

## Done when

- [ ] A review identifies the evidence, proposed change and how to test it. For implementation, identify the source and before/after values. Preserve existing save IDs or plan a migration.
- [ ] Relevant conversion, exact-case and seeded comparisons are reproducible with recorded commands and assumptions.
- [ ] For implemented changes, separate simulated results from observed gameplay and label untested cases. Use `pixo game playtest --script - --duration 10 --json` for a short encounter on Godot 4 or web, and `pixo game playtest --fast --duration <seconds of game time> --player <file> --json` for a whole round of a web or Godot game. Check campaign balance separately.
