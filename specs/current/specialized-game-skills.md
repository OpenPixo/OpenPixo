# Specialized game skills

**Implementation plan for OpenPixo. S0 to S4 are built, and so is the offline half of S5.** See [what was built](#what-was-built) for the results and what is left. The sections before it keep the plan as it was written. The first example is a creator asking “My sword hits for 12, but the enemy only loses 7. Make the fight easier to read.” The agent should find the right guidance, check what the game means by damage, reuse the combat event, try a presentation in the game and show the result in motion. The creator should be able to keep the look, tune it or go back.

**Build the damage-number example first, then add the health bar to that same encounter.** Both use the same health change, and the [existing watcher](../../packages/contracts/src/api/game-watch.ts) can already catch some mistakes. This gives us a way to test discovery, correctness and art direction together. Work on gameplay experiments can proceed independently. Reuse its comparison infrastructure when available.

## Delivery order

| Change | Owner and dependency | Evidence needed to move on |
| --- | --- | --- |
| S0 · Expose the jobs, shorten the shared guide and improve the two references | Skills and daemon tests, included with this plan | The lean index names both jobs. Both input scripts parse and start filming before input. |
| S1 · Make one repeatable Phaser encounter and a discovery test set | App tests, after S0 | A broken label, a correct label and a missing observation produce three distinct outcomes. Record baseline prompt and read costs. |
| S2 · Extract damage presentation and two playable examples | Game SDK, using S1 | Both treatments play the same accepted hits. The game state stays identical. Pool and restart tests pass. |
| S3 · Let creators find, preview, apply and verify one treatment | Contracts, daemon, web and CLI, using S2 | A fresh and an imported Phaser project can complete the workflow offline. A modified project file survives reapplication. |
| S4 · Add health bars, then port one proven treatment to Godot 2D | SDK and app, after S3 | Both views agree on the hit. Another engine passes the same behavioral fixtures. |
| S5 · Scale the catalogue and evaluate quality | Start collecting controlled fixtures in S1. Change discovery only on evidence of misses. | Compare task success, irrelevant reads, latency, context and blinded preference against the baseline. |

There is no dependency on an account, payment, inference service or a new model for the local tooling.

## The four questions for every job

Use this table in the change description. Fill only the columns that apply. A knowledge-only task may need just a reference. If a tool or module already does the job, link it and add a missing example or test.

| Job | What the model needs to know | What software should do reliably | What a tool can test | What needs judgment |
| --- | --- | --- | --- | --- |
| Damage numbers | Whether the design reveals values, HP lost versus raw damage, crowd density, when to group hits | Track accepted hits, group by target and kind, cap, expire and recycle labels | Displayed amount, lifetime, clipping, restart, cap | Is the important hit clear while the next attack is visible? |
| Health bar | Hearts versus continuous fill, whose health, fixed versus world placement, which stats exist | Clamp display ratios, update the real fill immediately, animate a separate trail | Empty, heal, maximum change, camera movement, death and restart | Does the player read remaining HP or mistake the trail for health? |
| Pause menu | Local versus shared simulation, control scheme and focus owner | Use the engine's existing pause and input owners | Navigate, resume, restore focus, prevent input leaking into gameplay | Can the player tell which action is selected? |
| Boss entrance | Establish threat, timing and when control returns | Reuse existing camera, cue and input helpers where possible | Player can act at the promised time, skip and retry work | Does the reveal feel threatening without hiding the first tell? |

A new parent earns an index line when it owns a distinct workflow with different prerequisites or applicability. A narrow job belongs under its existing parent. A variation in outline or motion belongs in editable preset data. Share a helper when two treatments or games repeat the same behavior. Keep game-specific exceptions in the project.

## S0 · What changed and what it costs

The [HUD parent](../../skills/game-ui-hud/SKILL.md) now names health bars and damage numbers in the first sentence. The detailed engine examples for [pause and focus](../../skills/game-ui-hud/references/pause-and-focus.md) load on demand. The combat guides add choices, state ownership and playtest scripts. The [regression tests](../../apps/daemon/tests/game/skill-references.test.ts) exercise the actual lean prompt and parse the scripts. These are text and contract checks. They do not establish that a model read a guide or that an attack connected.

| Files read, in UTF-8 bytes with LF line endings | Previous | Revised | Change |
| --- | ---: | ---: | ---: |
| Parent alone | 12,347 | 9,362 | −24.2% |
| Parent and health bars | 18,096 | 16,062 | −11.2% |
| Parent and damage numbers | 17,575 | 15,475 | −11.9% |
| Pause workflow, previously in parent | 12,347 | 13,591 | +10.1% |

Reproduce by comparing the previous and revised files including frontmatter, stripping carriage returns and summing UTF-8 lengths. These figures assume complete reads. Pause now takes a second read. Reassess if pause tasks dominate or agents miss the guide.

For a local Phaser project with bundled defaults, the revised lean index contains 30 parent entries and takes 6,874 bytes in this checkout. The [renderer](../../packages/contracts/src/prompts/skill-index.ts) uses the first sentence up to 170 characters in lean mode. The detailed form includes triggers. Adding child names to catalogue metadata alone leaves both prompts unchanged. Adding rows to the parent still costs bytes when the agent reads it. Copying and scanning companions can also cost time.

## S1 · Make failure reproducible first

1. Add a small local Phaser fixture under `e2e/tests/` using the same damage path as play. Start with 100 HP. The fixture's armor rule reduces 12 to 7, the game commits 93 HP exactly once and the requested label represents HP lost. Include an alternate design that explicitly shows raw damage. Apply the expected rule for that game.
2. Record a fixed seed, game clock, viewport and input. Run the scripts in [damage numbers](../../skills/game-ui-hud/references/damage-numbers.md) and [health bars](../../skills/game-ui-hud/references/health-bars.md) with the fixture's real bindings. Include a deliberately wrong label, an immune hit, overkill, rapid hits on two enemies, healing, an interrupted trail, a crowded edge and a restart.
3. Compare expected events with the observed game state and real output. Keep machine-readable assertions separate from frames. A control with a missed attack or an unavailable capture host must say `unobserved`. A capture called “hit” cannot establish a hit.
4. Save a small synthetic case table for discovery tests with request, locale, engine, mode, enabled skills, expected parent and child, acceptable alternatives, forbidden actions and completion checks. Keep expected answers outside the staged skill tree. Include a working game with an existing HUD implementation.

| Input | Expected behavior |
| --- | --- |
| “Show damage numbers” and “加上伤害数字” | Find the HUD parent and damage guide. Check amount semantics. |
| “I can't tell how much life the boss has left” | Check the boss bar and existing art before choosing a display. |
| “Finish stage three” where the approved step includes a shield meter | Discover the need after reading the plan. |
| “Fix the sword damage formula” | Test combat math. Avoid unsolicited labels. |
| “Hide numbers and keep the horror mood” | Preserve the hidden values. Consider existing hit feedback. |
| “Resume puts me straight back into attack” | Find pause and focus. Skip the damage guide. |

Run these through catalogue, prompt and staging tests first. Use recorded or explicitly approved model runs to evaluate actual selection. Static tests only show what was available.


## S2 · Implement once and let the creator choose the look

### Runtime contract

Start with pure TypeScript beside [the gameplay helpers](../../game-sdk/openpixo-gameplay/README.md). Use a small `combat-labels` module and register it with [the module registry](../../packages/contracts/src/api/game-module-registry.ts) if distributed through the web starter. Keep a thin Phaser adapter beside the game SDK's renderer code. Use one implementation to render the preview, fixture and installed game.

Proposed shape for the HP-loss example, with the game providing the accepted outcome and time in game milliseconds.

```ts
type Hit = {
  id: string
  target: string
  atMs: number
  kind: 'normal' | 'critical' | 'heal'
  hpBefore: number
  hpAfter: number
}
type LabelStyle = {
  mergeMs: number
  lifetimeMs: number
  maxVisible: number
  risePx: number
  reducedMotion: boolean
}
```

- The integration reads the existing event once. [`applyDamage`](../../game-sdk/openpixo-gameplay/combat.ts) returns remaining HP. It does not determine armor. Derive the loss from the before and after values. A hit of 7 on 3 HP shows 3 in this mode. Skip zero loss. Use a separate explicit mapping for games that communicate raw or shield damage.
- Give the game `push(hit)`, `sample(nowMs)` and `reset()`. Deduplicate event IDs within a bounded history. Group hits by target and kind in a fixed window from the first hit. Sum unrounded values, then format. Expire old labels and evict the oldest ordinary label first at the cap. Specify tie order and test repeated timestamps, pause and restart.
- Let the adapter map anchors through the camera, pool text, bind fonts and palette roles, clamp placements and release listeners on scene shutdown. Pass in the clock and reduced-motion preference. Preserve the existing game's widget or pool if it already satisfies these behaviors. No SDK dependency is required for such a project.
- Test pure state without a renderer. Test the real adapter at playing resolution. Compare the same input with presentation enabled and disabled. The health, enemy actions and simulation random sequence must match.

### Art direction and examples

Use a small versioned preset manifest with `id`, localized name, intent, engine support, style parameters, fixture ID and a short warning about failure cases. Keep examples with the SDK. Keep the [design catalogue](../../design-templates/AGENTS.md) scoped to its existing purpose. Load art and clips only on request. Use original or appropriately licensed resources.

| First two presets | What the creator sees | Tradeoff to show |
| --- | --- | --- |
| Duel | A short outlined value beside each hit, minimal rise, distinct critical weight | Individual hits are easy to count. A flurry can cover the target. |
| Crowd | Hits on one target and of one kind grouped for 150 ms, less drift, critical kept separate | The next threat stays visible. Timing of individual ticks is less obvious. |

Use the approved layout and current game's type, palette, scale and camera first. Treat the example's timings as editable defaults. Play the same single hit and crowded sequence side by side, at normal speed, with a reduced-motion toggle and frame stepping. Show the existing look as a baseline where available. Label a fixture preview clearly. Only a replay in the project can demonstrate fit.

Ask the creator to choose when they request options or when the choice changes the information players receive. Use the existing inline question flow for design decisions in chat. For routine changes consistent with the brief, pick the best match and explain one tradeoff. Offer “Keep current” and allow editing the selected preset. Persist the choice in the project. Avoid repeating a choice the creator already made.

## S3 · Discovery and integration

### Expose the right amount

| Surface | Existing behavior to preserve | Proposed addition |
| --- | --- | --- |
| Creator browsing | [Skills search](../../apps/web/src/components/SkillsSection.tsx), `GET /api/skills`, `pixo skill list` and `pixo skill show <id>` | Include both localized child names in search, group matches under the parent and show their topics in [details](../../apps/web/src/components/SkillDetailsModal.tsx) and CLI output. |
| Agent starting work | [Default selection](../../apps/daemon/src/game/default-skills.ts) and [staged index](../../docs/prompt-composition.md#project-skills-and-progressive-disclosure) | Keep one stable line per parent. Route to the appropriate child inside `## Focused design jobs`. Use examples in the first sentence, detailed triggers and localized names. |
| Explicit request | A selected parent enters the current prompt in full. Chat can identify parent and child reads via [turn skills](../../apps/web/src/runtime/chat/turn-skills.ts). | Offer a topic from the parent details for one message. Pass its validated relative reference as an explicit selection hint. Keep “suggested”, “included” and “read” distinct. |
| Agent searching mid-task | The model can open the staged files when new work emerges. | If S1 shows missed topics, add a bounded project search available to both the agent and the creator. |

For optional search, propose `GET /api/projects/:id/skills/find?q=…` and `pixo skill find <query> --json`. Resolve the project's actual eligible entries via the same selection and staging context as the run. Match parent ID, title, triggers and child names locally. Rank exact topic before prefix before substring, break ties by ID and return at most five results with matching reason and a known relative reference. No arbitrary file paths or full bodies. Reuse the search in the project picker. A match never enables a skill or injects a workflow into the stable prompt.

Test user overrides, disabled entries, engine filtering, unknown engines, failed staging, explicit selection and hosted-only availability. Preserve the three planning defaults and read-only Plan mode. Preserve the `plain` provider's 32 KiB enabled-workflow fallback, explicit selections and inability to read companions. Hide actions that require unavailable tools. Never grant the whole skills directory to make search work.

### Preview and install

Implement each user-facing action in the pure contracts, daemon route and domain, web UI and CLI together. Proposed shared base `/api/projects/:id/game/hud`, with new contracts in `packages/contracts/src/api/game-hud.ts`. Use a HUD section in the game's existing tools and link to the existing Playtest results. Keep the CLI entrypoint to registration.

| Proposed endpoint under the base | Proposed CLI, all supporting `--json` | Result |
| --- | --- | --- |
| `GET /presets` | `pixo game hud list` | Compatible IDs, localized intent, dependencies and limits |
| `POST /preview` | `pixo game hud preview --preset duel --scenario flurry` | Read-only fixture replay, parameters, clock and frame references |
| `POST /apply` | `pixo game hud apply --preset duel` | Validated project-relative files, version, conflicts and remaining integration steps |

Preview uses allowlisted presets and bounded data. Apply respects project scope and write gates. Reuse [SDK file handling](../../apps/daemon/src/game/sdk-file.ts), preflight all files, leave edits intact and make retries idempotent. Give the creator a diff and a way to reverse only unchanged files from this apply. Use the game's existing code review or undo path for wiring edits. A copied file is not proof of integration. The agent must connect the actual event and replay the game.

### Verify the result

Use `pixo game playtest --fast --script <file> --duration 6 --json` with the existing [playtest host](../../apps/daemon/src/game/playtest.ts). Run a real-time pass for feel. Compare the same inputs, seed, viewport and starting state before and after.

1. **Rules** — check the accepted event, target and real HP. Confirm one application. Use `playtest.states` where exposed.
2. **Presentation** — check `playtest.watch.numbers` on supported games for repeated mismatches and inspect `playtest.bursts`. A quiet watcher cannot certify a merged, abbreviated or simultaneous label. If necessary, add bounded optional observations in the SDK adapter for contributing IDs, displayed amount, timestamps, active count and bounds. Keep them local. No second general watcher.
3. **Visible output** — compare onset, peak and clear frames. Bounds can flag clipping or overlap. Inspect actual text over busy art and at the smallest supported viewport. Missing frames and missing state must stay visible as missing evidence.
4. **Judgment** — ask which target was hurt, how much, and whether the next danger was visible. Report one recommendation with a reason and an uncertainty. A possible result is “The enemy lost 7 HP. Both variants showed 7. The grouped label left the wind-up visible. I couldn't verify phone-size readability.”

Return observed facts, suspected problems, missing evidence and the visual recommendation separately. Do not convert those into a universal fun score.


## S4 · Reuse the same encounter for health bars

- Observe current and maximum HP. Draw the fill immediately and keep the lagging trail in presentation state. Reuse [existing Phaser HUD placement](../../game-sdk/openpixo-picture/phaser/hud.ts) where it fits. Freeze presentation time on pause and clear stale trails on restart.
- Reuse the 100 → 93 case. During the hold, expect 93% current fill and a separate trail starting at 100%. After settling, both read 93%. Check loss during the hold, healing, a maximum change, zero, camera movement and restart. A missing or invalid maximum needs an explicit fallback.
- Compare a crisp fill with a delayed trail on the same continuous-health boss. Use a separate five-heart fixture for hearts and sockets. Keep the actual health rules identical within a comparison.
- Port the smallest complete example to Godot 2D with a native adapter and shared input/output fixtures. Test lifecycle and focus in the engine. Keep Unity and other engines on their existing guides until each adapter has its own evidence.

## S5 · Decide when to invest in discovery or coaching

**Measure three costs separately.** Record stable index bytes, bytes and calls for files actually read, and cold versus warm catalogue and staging time. Include read failures and first useful edit time. [Context estimates](../../packages/contracts/src/prompts/skill-index.ts) use bytes divided by four and are approximate. Use actual usage when available. Report the detailed and lean prompts separately.

**Stress the catalogue offline.** Generate temporary catalogues with 100, 500 and 1,000 topics. Compare adding references under fixed parents with adding parents. Keep IDs, descriptions and paths stable in the metadata-only control. Verify identical stable prompt bytes for that control and measure growth in parent reads, staging and search latency separately. If scans dominate, cache by content version with invalidation tests. If parent reading dominates, split long implementation sections. If retrieval misses dominate, test search before changing automatic selection.

**Test quality with matched tasks.** Start with 24 cases across English and Chinese, half direct and half indirect, including negative cases. Reserve a separate unseen set before tuning. Compare the same engine, game, model, tools and effort budget across three conditions.

1. Ordinary coding agent with the same game and basic execution access.
2. The agent with OpenPixo's parent and focused guidance.
3. The agent with the same guidance, SDK, visual choices and playtest evidence.

Track applicable tasks that reach the intended guide, irrelevant reads per task, passing implementations on first attempt, regressions, time to verified result and creator preference with randomized side order and a tie option. Use a second reader to check disagreements. Report counts by condition, skipped cases and reasons. With only a pilot, publish examples and uncertainty. Run live agents only with explicit approval for each run.

**Decision rule.** A correct read with broken behavior is an SDK, integration or testing problem. A technically correct result that players cannot read calls for a better example or visual review. Improve wording or search when the right workflow was missing. Promote a new default only after it helps held-out tasks without exposing disabled workflows, introducing gameplay regressions or noticeably increasing unrelated work. Revert the change responsible if the control gets worse.

## What was built

How it works now is described in [HUD treatments](../../docs/game-hud.md), the [SDK](../../game-sdk/openpixo-hud/README.md) and [finding a topic](secondary-skills.md). This section keeps the results.

| Step | Result |
| --- | --- |
| S1 | A Phaser fight on the same `applyDamage` path, with a seed and scripted keys. A right label gives `agrees`, a wrong one `mismatch`, a missed attack `unobserved`. 24 discovery cases in English and Chinese. |
| S2 | `createCombatLabels` with a Phaser adapter, the presets Duel and Crowd, and a preview that plays both side by side with slow motion, less motion and single frames. The fight goes the same with the numbers and without them. |
| S3 | `pixo game hud` with `list`, `preview`, `apply`, `undo` and `check`, the same endpoints, and a row among the game's tools. Topics are found in skill search, shown in the details and the CLI, and can be picked for one message. |
| S4 | Health bars with and without a trail, and hearts, in the same fight. The numbers also run in Godot 4 in 2D and give the same answers to all 15 shared cases and 13 formatted amounts. |
| S5, offline | The catalogue was measured at 100, 500 and 1,000 topics. |

The first demo is a test, `apps/daemon/tests/game/hud/phaser.test.ts`. A game floats a fixed 12 while 7 is lost, and the playtest says so. `apply` adds the numbers, a bar and hearts. Connected as its answer says, the game shows 7, the evidence agrees, and a new round starts clean. It needs `PIXO_TEST_PHASER` and `PIXO_TEST_BROWSER`, so CI skips it. The Godot one needs `PIXO_TEST_GODOT`.

### What the demo and the pictures changed

- Crowd set its numbers 30 px apart, so two grouped ones side by side read as one: 12 and 12 as 1212. They are 40 px apart now.
- The steps that `apply` gives for a bar left it empty after a restart. They set the health again now.
- The script in the damage guide hit too fast for the watcher to lay a number beside its own loss, so a wrong label was only suspected. Single hits come first now, and the same label is a `mismatch`.
- The preview followed a dark Windows inside an app that is always light.

### Costs

The stable prompt did not change: the lean index still holds 30 entries in 6,874 bytes, and the detailed one takes 18,919. Naming the command added to the two guides.

| Files read, in UTF-8 bytes with LF line endings | After S0 | Now |
| --- | ---: | ---: |
| Parent alone | 9,362 | 9,362 |
| Parent and health bars | 16,062 | 16,443 |
| Parent and damage numbers | 15,475 | 16,310 |
| Pause workflow | 13,591 | 13,591 |

Generated catalogues beside 30 fixed parents, measured once on one Windows PC. Times are in milliseconds.

| Topics | Added as | Lean index, bytes | Parent read, bytes | Scan, cold / warm | Staging, cold / warm | Search, median |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 0 | | 4,124 | 8,433 | 28 / 20 | 165 / 17 | |
| 100 | files of the parents | 4,124 | 8,745 | 47 / 25 | 310 / 30 | 0.08 |
| 500 | files of the parents | 4,124 | 9,759 | 259 / 76 | 1,110 / 53 | 0.19 |
| 1,000 | files of the parents | 4,124 | 11,085 | 327 / 366 | 1,651 / 115 | 0.31 |
| 100 | skills of their own | 17,424 | 8,433 | 107 / 72 | 882 / 63 | 0.13 |
| 500 | skills of their own | 70,624 | 8,433 | 575 / 300 | 3,155 / 336 | 0.43 |
| 1,000 | skills of their own | 137,124 | 8,433 | 1,149 / 1,364 | 9,795 / 880 | 0.56 |

Topics as files of a parent leave the prompt alone. As skills of their own they cost about 130 bytes each in the lean index. The first staging takes the longest, not the scan, so no cache was added. Above 1,024 documents the existing one starts to forget the oldest, which is why the warm scan is no faster there.

### Left out, and what nobody has seen yet

- **No agent has used any of this.** The discovery cases check what a catalogue, a prompt and a staged folder offer. Whether a model opens the right topic, or picks up `pixo game hud`, takes approved runs. The comparison of three conditions and the unseen set belong to them.
- `skills/find` was not built. Every case is reachable, so nothing yet shows that a model misses a topic for want of a search.
- Minimap, dialogue box and tutorial prompt are found through the word "HUDs" alone in the lean line.
- Godot has the numbers only. Its health bars, and every other engine, keep the written guides.
- An agent in Plan mode cannot list or preview treatments, as with maps and effects.
- Bars with a game's own clock, a resized window and the cost of many bars were not measured.

## Public and hosted boundary

Keep the public [authoring rules](../../skills/AGENTS.md), starter cases, focused knowledge, editable SDK, example presets, local runner and evidence format useful with any supported agent. Preserve the [existing licensing split](../../docs/adr/0013-fsl-license.md). A creator can finish the task without sending their game anywhere.

A hosted service may offer a second opinion grounded in specific approved evidence. Evaluate it privately against the full local workflow first. Treat any guidance downloaded onto a device as readable by the recipient. Keep private evaluation cases, comparison methods and reviewer implementation server-side. Keep creator preferences local by default. Never repurpose usage analytics for game content. Any future visual upload needs its own explicit consent, cost and retention design.

**First demo to record.** Start with a wrong floating 12, show the actual 7 HP loss, fix the display without touching combat, replay both treatments and keep the one where a player can still see the next attack. Then restart the game and show that the fix holds.
