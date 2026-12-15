# Game planning and user questions

Read this before changing the new-game setup dialog, the plan gate, the planning
prompt text, or how the agent asks the user a question. Prompt wording itself is
covered by [prompt-composition.md](prompt-composition.md#new-game-plan).

## Setup dialog

- Every new game starts in `NewGameDialog`, a single-screen launcher: idea/pitch, project scope (`gameSetup.scope`: quick / crafted [default] / long), engine/starter, optional starter assets (owned/free Workshop asset packs, ready Pixo Motion characters/Living CGs, and reference images), plus a collapsible "More settings" fold for optional title, genre, perspective, art direction, folder location, and auto-kickoff.
- Every perspective (2D, HD-2D, 3D) and every starter engine (Phaser 2D, Godot 2D, Three.js 3D, Godot 3D) stays available to all users regardless of experience level; beginners are never hidden from 3D or Three.js, and receive a soft 2D recommendation badge instead.
- Under More settings, choose a genre and optionally a perspective, world layout, combat and progression. The last three are independent choices in `gameSetup.architecture`. Unset fields leave the choice open. The CLI accepts `--perspective`, `--world`, `--combat` and `--progression` on `pixo project create-game` and when setting up a project with `pixo project game-setup`.
- A project with `isometric-2d`, `rooms`, `active` and `loot` can start from a plain Phaser or Godot 2D project. Selecting `isometric-3d` instead offers compatible 3D starters. Horde survival offers a top-down Phaser kit and visual novels offer Phaser and Godot story kits. The launcher considers installed engines and the Workshop pack, and prefers a compatible basic starter when no kit fits. A manual choice takes priority while it stays visible. If a setting hides that choice, the launcher displays and submits the new recommendation.
- The daemon checks declared camera and gameplay constraints before creating the project or copying a starter into it. An explicit conflict returns `INVALID_REQUEST`. Starting with a kit keeps the usual planning and approval steps.
- Preview the same constraints without creating a project with `pixo project game-templates --genre survivors --perspective isometric-2d --world rooms --combat active --progression loot --json`. This read-only call uses `GET /api/game-templates`. The optional query fields are `genre`, `perspective`, `world`, `combat`, `progression` and `modules`. When a genre is supplied the response skips unrelated kits. It lists compatible starters in `templates` and conflicts for excluded starters in `excluded`, with the requested and supported values for each field. A plain starter can accommodate a choice without implementing it yet. The unfiltered catalogue keeps its original response shape.
- The launcher can recommend a dedicated kit, a basic web starter with a playable module, or a plain starter. The [web starter setup](../game-templates/README.md#web-starter-setup) uses the selected genre, view and architecture. For example, a top-down tactics project with a board and turn-based combat gets the Phaser tactics loop plus the `map` and `combat` helpers. Explicitly choosing active combat leaves the tactics module out. The agent still needs plan approval to implement project-specific rules. Editing saved setup does not rewrite an existing game.
- Launching a new game from the Workshop ("Start a new game with this pack") opens `NewGameDialog` pre-bound to that asset pack, auto-installs the pack (and any selected Pixo Motion assets) immediately after project creation, and includes their installed location in the kickoff message so the agent builds with real art from turn 1.
- There is no release screen: no stores, systems, Steam features, price or milestone.
- New questions must change what gets built and stay few. `apps/web/src/components/new-game/setup-routing.ts` holds the routing rules.
- A plain idea typed on Home opens `NewGameDialog` before a project exists, and the text becomes its first message word for word.
- A start that binds to a project the dialog cannot make (a plugin, a skill, a folder, other attached context) is created as before, and `ProjectView` opens `GameSetupDialog` and holds the first message when `newGameNeedsSetup` says so. Closing it continues in chat.
- The finished sample stays one click, and an imported game with work in it is never interrupted.
- An engine counts as installed when Settings names it, it is on PATH, or, for Godot on Windows, it sits where the zip, Steam, Scoop or winget put it (`apps/daemon/src/game/godot-locate.ts`). A Godot path in Settings may be the folder Godot was unpacked into. The "open the project folder" link is hidden beside the missing-engine panel, and importing Godot's own program folder is refused with `ENGINE_INSTALL_FOLDER`, because it would skip setup and make the engine's folder the game.
- The required answers in `wizard-state.ts` still power in-project `GameSetupDialog` editing; older setups' release answers are kept and still become build requirements in `renderReleaseRequirements`; Steam is otherwise mentioned only when `steamLater` is set.

### Planning a combination of modules

For the Phaser and Three.js web starters, choose optional helpers in More
settings. The [registry](../packages/contracts/src/api/game-module-registry.ts)
defines which helpers the game can request. OpenPixo selects a playable kit
from the genre and compatible settings, then resolves the dependencies of
the kit and the requested helpers. Each helper appears only once.

For example, preview an isometric action RPG with quests and crafting.

```sh
pixo project game-templates --genre action-rpg --perspective isometric-2d --world rooms --combat active --progression loot --modules quests,crafting --json
```

Look for `action-rpg`, `quests` and `crafting` in the Phaser starter's
`includedModules`. It also lists dependencies such as `inventory`. In the
setup JSON, record just the requested helpers in `modules`.

```json
{
  "genre": "action-rpg",
  "perspective": "isometric-2d",
  "architecture": { "world": "rooms", "combat": "active", "progression": "loot" },
  "modules": ["quests", "crafting"]
}
```

Save the JSON as `action.json`. Pass the absolute path to an existing parent
folder in place of `<parent>` and choose a new project name.

```sh
pixo project create-game --template phaser3-vite --dir "<parent>" --name MyGame --setup-file action.json --json
```

The `--modules` flag overrides the extra helper list in a setup file.
To change a saved setup, use `pixo project game-setup <id> --modules quests,crafting --json`.
Use `--modules=` to clear the extra helpers. Updating setup preserves existing
project files.

When the starter is installed, inspect `src/openpixo-view.json` for the
resolved list and `src/openpixo/` for the copied files. The action kit
already plays through an encounter. Plan how to connect the additional
helpers to the game. For example, accept a quest, collect a material,
craft a requested item and claim the reward exactly once. Include those
steps in the project's own playtest.

## The five steps in chat

- Every new game, any size, walks 玩法 → 画风 → 引擎与技术 → 计划 → 制作 in chat, one step at a time, each confirmed by the user and labelled in the user's language ("第 2 步 / 共 5 步：画风").
- Setup answers are starting points to confirm, not settled facts.
- Gameplay ends with a "one minute of play" the user confirms. Art shows 2–3 samples of the game and the pick becomes the style reference; only a palette the user set is a requirement.
- The plan lists 3–6 stages, each with the screens it adds. Every screen the style reference does not show gets its own layout image before it is built, and is checked beside it with `pixo game verify --screenshot --compare <image>` (2026-12-06: screens built from element lists came out as webpages). After approval the agent builds one stage per turn ("阶段 1 / 共 4：…", read from the conversation, no daemon state), says how to try it, ends with a `<question-form>` and waits. It lists art before generating it.
- A quick game keeps every step, short. A game that already exists is not interviewed.
- Text: `renderGamePlanBlock` and the per-turn `renderGamePlanTurnNote` (`packages/contracts/src/prompts/openpixo-game.ts`). App config `gameExperience` reaches the prompt as an explicit input.
- Approval records the newest agent message as `metadata.gamePlan.approvedPlan`, so build turns see the plan whatever the transcript keeps.
- The user can build the next stage in a fresh conversation of the project (`POST /api/projects/:id/game-plan/next-stage-conversation`, `pixo game plan next-stage`). Its first message names the stage, read from the last stage label, so stages stay without daemon state.

### Reviewing player flow

Use [game-flow-review](../skills/game-flow-review/SKILL.md) within these steps.
For a new game, identify the player's decision and its visible consequence in the first
minute. Derive each screen's information, actions and state changes before planning
the artwork. Compare styles using the same playable moment. Keep later systems in
their planned stages.

For an existing game, start from the current controls, code and observed behavior.
Follow only the affected path for a local change. For example, if a player can leave
a repair unfinished, check that closing preserves the material and lets them return.
On confirmation, check the changed object and inventory together. Use a second
valid balance to catch numbers baked into artwork. This review adds no planning
step, required document or approval.

## Plan state and the gate

- The state is daemon-owned `metadata.gamePlan`, stamped at creation: `POST /api/projects` for kinds that can be a game, game-from-template except the finished sample, and an import of an empty folder. No stamp means no gate. `skipDiscoveryBrief` (`pixo project create --skip-plan`) opts out for scripted use.
- Only the user approves: the bar above the composer (`apps/web/src/components/chat/GamePlanBar.tsx`) or `pixo game plan approve`, both through `POST /api/projects/:id/game-plan/approve`. That route takes a request for the user's only through `requireUserApproval` (see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md#who-is-the-user)): never an agent's token, any time with the desktop app's signature, and without one only while no agent run is active in any project. It also waits while this project has a run, so the plan recorded is the agent message the user just read. Do not add a path where the model's output ends planning, including a reserved form id.
- The gate is not prompt wording. While planning, `startChatRun` forces Plan mode, and Plan mode is read-only on every runtime (`apps/daemon/src/runtimes/read-only-turn.ts`): Codex gets the `read-only` sandbox with no approvals, Claude Code loses its edit tools and the host answers its permission requests, OpenCode loses its edit tools and gets its shell only through the read-only guard (below). The shell commands left open are the host CLI's concept-art, style, recipe-reading and `look` subcommands (in the bash form and the PowerShell form `& $env:PIXO_NODE_BIN $env:PIXO_BIN …` the prompt gives on Windows, where OpenCode's shell is PowerShell), on OpenCode a few read-only probes (`ls`, `dir`, `cat`, `type`, `git status`, `git log`, and PowerShell's `Get-ChildItem`, `Get-Content`, `Test-Path`), with nothing chained, piped, redirected or evaluated. The one multi-line form is PowerShell's long prompt: a single-quoted here-string piped straight into one such command (`@'` … `'@ | & … --prompt-file -`), or held in one variable that is then piped (`$prompt = @'` … `'@`, then `$prompt | & …`). A single-quoted here-string runs nothing inside it. `look` is open so the OpenPixo-credits agent, which does not see pictures, can check its style samples.
- One function judges every shell command for both Claude Code and OpenCode: `readOnlyShellCommandAllowed` in `apps/daemon/src/runtimes/read-only-shell.ts`. It reads the whole line by the shell's own quoting and refuses anything it is unsure of. Its one source is the JavaScript text `READ_ONLY_SHELL_SOURCE`: the daemon compiles that text, and the guard plugin embeds it unchanged. Never copy it out of compiled code with `Function.prototype.toString`. A bundled daemon (esbuild `keepNames`) wraps inner functions in a `__name` helper the plugin does not have, and every planning command was then refused (2026-12-11).
- OpenCode's permission rules cannot hold the gate by themselves. OpenCode 1.18 asks permission only for the commands its parser finds in a line, and on PowerShell a line can run code without one: `[IO.File]::WriteAllText(…)`, an assignment, a parenthesised argument, a command ending in a lone `-`. So a read-only turn's config denies OpenCode's shell outright, and OpenCode leaves the tool out. The read-only guard plugin (`apps/daemon/src/runtimes/opencode-read-only-guard.ts`, staged next to the tool-preview plugin and listed last) puts the shell back from its `config` hook with the rule table, and its `tool.execute.before` hook checks each command with `readOnlyShellCommandAllowed`. A refusal throws, and OpenCode reports that one call as failed: an edit tool with `READ_ONLY_TURN_MESSAGE`, a shell command with `readOnlyShellRefusalMessage`, which Claude Code's refused shell commands get too. The shell refusal names what still runs and says concept art still works, because a refusal that only said the project was read-only made hosted Flash give up on its style samples and describe them in words (2026-12-11). The guard judges by PowerShell rules only when OpenCode's shell is known to be PowerShell (Windows, no other shell named in the config's `shell` or `SHELL`, PowerShell on PATH). Otherwise it uses the strictest rules, which also cover bash as OpenCode runs it (`eval "<command>"`, which expands `$` and backticks even inside single quotes) and cmd.exe.
- When the guard is missing, the turn has no shell; it never runs unchecked. That happens with an OpenCode version the daemon does not stage plugins for, `OPENCODE_PURE`, a plugin list it cannot extend, a staging failure, or OpenCode failing to load the file. The run then shows a warning (`OPENCODE_READ_ONLY_NO_SHELL_MESSAGE`), and the agent can still read and plan. Check a new OpenCode version against the guard before shipping it: run real bash tool calls through `opencode run` with a local fake model and confirm the PowerShell bypasses above are refused and the host CLI forms still run.
- A generation is refused (`OUTPUT_IN_PROGRESS`) while a queued or running task of the project is still writing the same file, so a slow first try cannot land later and replace a picture the user already picked.
- `apps/daemon/src/routes/game-plan.ts` refuses recipes and non-image media from an agent token (planning images have no count; paid ones are bounded by the user's art budget, see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md)), and refuses `pixo game scaffold`.

## Game shape

- A game is the whole window, not a webpage with a game in it (`renderGameShapeBlock`).
- The folder picked on Home becomes the project's `metadata.baseDir` through the existing working-dir handoff, not a `linkedDirs` reference.
- `pixo game verify`, `playtest`, run and engine detection work on every project, managed or not.

## Reviewing the first screen

Put the selected gameplay image path first in the plan. Approval records that project-relative
target. The Phaser starter seeds an editable `src/visuals.json` when the plan is approved
or the starter is copied, whichever happens last. The agent checks placement, states and
scaling against the picture before coding. See the [Phaser visual kit](../game-templates/phaser3-vite/files/VISUALS.md).

First preview the setting and actors, then the HUD with one illustrated action, then that
action in play. Keep rewards, maps and other screens for later stages. The game panel shows
the captured frame during a run and lets the user launch it. One comparison against the
active screen's target and a short input replay should fit into 60–90 seconds.

For a Phaser starter with a recorded target, opening the next stage in a fresh conversation
requires a successful live screenshot comparison and a passing input replay on the same
revision. The kit records the visible components at the first click or keypress before
an action can change scenes. The daemon rechecks the first screen's
inventory, images and target against that evidence. Projects without a selected image keep
their existing workflow. The agent asks for visual acceptance before advancing in chat.
The player decides whether the result matches the reference.

## Checking a planned loop

During planning, agree on observable changes for the first minute of play.
For a workshop, producing creates stock, selling reduces stock and increases
coins, and reinvesting spends coins to expand capacity. After approval, test
those changes with a script that captures each step by name.

The [assertion presets](../packages/contracts/src/api/game-assertions.ts)
define the ordered labels and state fields to expose. A web game can return a
plain snapshot synchronously from `window.openpixoState()`. A Godot project
can implement `openpixo_state()` on the current scene and return a Dictionary.
Keep each snapshot under 16 KiB. The visual novel preset checks the chosen
branch and an increase in `reloads` after a successful restore.

For a fresh Phaser farming game, use `--starter-inputs life-sim` or choose
the farming check and **Use starter inputs** in Playtest. Press Enter four
times to plant, sleep, harvest and sell, then S to save, R to restart and L
to load. Keep numeric `saves` and `loads` counters outside the saved game.
Increment each only after the operation succeeds. Restart must move the
calendar back. The loaded day, coins, harvested quantity, inventory and
plots must match the sale and save. The separate last-sale undo has its
own `reloads` counter. For existing projects with different state hooks,
update the hook and script together or provide custom checks.

For a fresh Phaser action RPG, select the gameplay check in Playtest and
use the starter inputs, or run the equivalent CLI command.

```sh
pixo game playtest --project <id> --starter-inputs action-rpg --json
```

This supplies the script and the checks together. Captures follow
`move → cast → collect → equip → exit`. The checks include a power increase
after equipping the drop and a room change at the exit. For an action kit
with `runs`, use `--starter-inputs roguelike` instead. It also checks the
currency earned at the exit and the transition from choosing an upgrade
to playing the next floor. If you changed the controls, timing or balance,
provide an input script that matches your game.

The Phaser survival camp and action platformer have separate starter inputs.
Select the matching gameplay check in Playtest or run one of these commands
on a fresh project with its original controls.

```sh
pixo game playtest --project <id> --starter-inputs survival-craft --json
pixo game playtest --project <id> --starter-inputs platformer --json
```

The camp checks gathering, crafting, construction, foraging, eating and
surviving the first night. The platformer checks two strikes, a jump and
horizontal movement. Verify later nights and the final boss separately.

For example, the default Phaser management module accepts Enter for each
suggested action. Save this script as `workshop.json` and start from a fresh run.

```json
[
  {"wait":1000},
  {"key":"Enter","press":true}, {"wait":250}, {"capture":"produce"},
  {"key":"Enter","press":true}, {"wait":250}, {"capture":"sell"},
  {"key":"Enter","press":true}, {"wait":250}, {"capture":"reinvest"}
]
```

```sh
pixo game playtest --project <id> --assert-genre management --script workshop.json --json
```

For custom rules, use `--assertions-file <path|->` in place of the preset.
Supply a JSON array of checks. For example,
`[{"step":"sell","path":"coins","op":"increased","from":"produce"}]`
compares the same field at two observations. Missing fields and out-of-order
steps fail the check. A passing report only covers the recorded state and
rules. Inspect screenshots and interactions separately.

## Editing content after approval

The content editor in Tune and `pixo game content` share the project's
`src/openpixo-content.json`. Its tables cover items, enemies, skills, loot,
cards, encounters, waves, towers, crops and production. Try a seeded preview
before saving a batch.

```sh
pixo game content generate enemies --project <id> --count 20 --seed 7 --json > draft.json
pixo game content validate --project <id> --prompt-file draft.json --json
pixo game content simulate enemies --project <id> --prompt-file draft.json --trials 100 --seed 7 --json
```

Review the rows, then run `pixo game content replace --project <id> --prompt-file draft.json --json`
to save the document. Keep its original `fileHash`. If the file changed, reload
with `pixo game content list --project <id> --json` and reconcile edits first.
The daemon takes a project checkpoint before a changed write when Git is
available. Without Git, keep a separate backup.

The balance simulation estimates outcomes using table values. Verify the
result in the game too. The Phaser starter maps selected rows into its
[action](../game-templates/phaser3-vite/files/README.md#action-rpg-and-roguelike)
and [board](../game-templates/phaser3-vite/files/README.md#turn-and-board-kits)
rules. Other projects need their own table reader.

## Asking the user questions

- There is exactly one mechanism for clarifying user intent: the `<question-form>` markdown artifact the model emits inline. `AssistantMessage.tsx` renders `QuestionFormView` directly inside the originating assistant message, and answers flow back as the next user message (`formatFormAnswers` in `packages/contracts/src/artifacts/question-form.ts`, re-exported by `apps/web/src/artifacts/question-form.ts` → `POST /api/runs`). `pixo conversation messages` lists the forms a reply asks and `pixo chat answer` sends the same answer text; it is refused inside an agent run, because confirming a step is the user's. There is no separate Questions tab or native tool card.
- `<question-form>` is valid on any turn when essential information is missing, and it is how a new game is planned. Its canonical JSON syntax, supported controls and answer contract live in the shared game prompt (`packages/contracts/src/prompts/openpixo-game.ts`). Do not invent a native question tool or stdin answer path; the stdin side (no `AskUserQuestion` wiring, no tool-result endpoint, steering is the other direction) is in [`apps/daemon/AGENTS.md`](../apps/daemon/AGENTS.md#agent-runtime-conventions).
- `runAskedUserQuestion` in `apps/daemon/src/runtimes/run-artifacts.ts` powers the `run_finished.asked_user_question` analytics signal by scanning the run's streamed text for a complete renderable question form (reassembled across `text_delta` chunks), not by detecting any tool call.
