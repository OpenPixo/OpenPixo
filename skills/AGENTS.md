# Functional game skills

Use this directory for workflows an agent can follow while building, testing
or shipping a game, including browser validation, shaders and asset processing.
Put reusable media renders in [design-templates](../design-templates/AGENTS.md).
Keep the [game catalogue scope](../docs/coordination/PHASE1-CATALOG-REVIEW.md).
Do not restore general design, website, marketing or office workflows by bulk import.

## Rule, tool or skill

A skill holds the way to do something, so that the prompt only has to name it. What can be
measured or computed is a `pixo` command that the skill calls. See
[prompt composition](../docs/prompt-composition.md#rule-tool-or-skill).

For a specialized job, answer these four questions before adding files.

| Question | Where the answer goes |
| --- | --- |
| What does the agent need to know? | A focused reference with the decision, exceptions and when to ask the creator. |
| Which behavior must be identical every time? | Reuse the game's owner or an editable game SDK helper. Keep one source of gameplay state. |
| What can we observe or assert? | An existing tool and a small reproducible fixture. Say when the evidence is insufficient. |
| Which choice depends on art direction? | Compare two treatments of the same in-game moment and explain the tradeoff. |

Skip layers a job does not need. See the [HUD examples and implementation plan](../specs/current/specialized-game-skills.md).

## Adding a skill

1. Create `skills/<id>/SKILL.md`. Use a unique lowercase kebab-case `name`,
   an English `description`, specific `triggers` and `pixo.mode: utility`.
   Follow the [skills protocol](../docs/skills-protocol.md) for localized copy.
2. List applicable [engine ids](../packages/contracts/src/api/game-project.ts)
   under `pixo.engines` only for engine-specific work. An omitted list fits all
   engines. An unknown project engine rules nothing out.
3. Give concrete steps, dependencies and checks. An upstream link alone cannot
   supply the workflow. Keep assets and references relative to the skill root
   so the staged copy works. Agents with vision inspect images directly.
   Qualify each mention of `pixo look` (text-only runs on OpenPixo credits only)
   as shown here.

## Discovery and prompts

- Refresh `GET /api/skills` after edits. The daemon rescans on request and
  user entries shadow bundled entries by `name`. Keep ids distinct from design
  templates because project lookup, example and asset routes span both registries.
- The [default selector](../apps/daemon/src/game/default-skills.ts) respects
  Settings and project choices. Built-ins need utility mode and successful
  staging to enter the default index. During planning the built-in list narrows
  to `PLANNING_DEFAULT_SKILL_IDS`. User skills have separate rules.
  Leave a skill that needs an external CLI out of utility mode so it stays out of the defaults.
- Triggers help agents choose what to read. Explicitly selected workflows
  enter the prompt in full. Plain text providers get a bounded fallback for
  enabled skills and no default index. See [prompt composition](../docs/prompt-composition.md#project-skills-and-progressive-disclosure).
- Put the most recognizable jobs in the first sentence of the description.
  The [short index](../packages/contracts/src/prompts/skill-index.ts) uses up to
  170 characters of that sentence and omits triggers. Check its actual output.

## Sub-skills for focused design jobs

Keep narrow jobs such as [health bars](game-ui-hud/references/health-bars.md)
under the parent to save prompt space. Link every `references/*.md` directly
from `SKILL.md`. For a [sub-skill](../specs/current/secondary-skills.md),
use only `en_name` and `zh_name` in frontmatter and link `references/<topic>.md`
in a table row under `## Focused design jobs`.
Add a parent trigger only if needed for discovery. Cover layout, timing,
readability and which decisions need confirmation. Preserve the approved
plan, style reference and parent’s visual rules.

## Focused checks

```sh
pnpm --filter @openpixo/daemon test tests/game/default-skills.test.ts tests/game/skill-references.test.ts
pnpm --filter @openpixo/e2e test tests/localized-content.test.ts
```
