# Game planning and user questions

Read this before changing the new-game setup dialog, the plan gate, the planning
prompt text, or how the agent asks the user a question. Prompt wording itself is
covered by [prompt-composition.md](prompt-composition.md#new-game-plan).

## Setup dialog

- Every new game starts in `NewGameDialog`, a single-screen launcher: idea/pitch, project scope (`gameSetup.scope`: quick / crafted [default] / long), engine/starter, optional starter assets (owned/free Workshop asset packs, ready Pixo Motion characters/Living CGs, and reference images), plus a collapsible "More settings" fold for optional title, genre, perspective, art direction, folder location, and auto-kickoff.
- Every perspective (2D, HD-2D, 3D) and every starter engine (Phaser 2D, Godot 2D, Three.js 3D, Godot 3D) stays available to all users regardless of experience level; beginners are never hidden from 3D or Three.js, and receive a soft 2D recommendation badge instead.
- Launching a new game from the Workshop ("Start a new game with this pack") opens `NewGameDialog` pre-bound to that asset pack, auto-installs the pack (and any selected Pixo Motion assets) immediately after project creation, and includes their installed location in the kickoff message so the agent builds with real art from turn 1.
- There is no release screen: no stores, systems, Steam features, price or milestone.
- New questions must change what gets built and stay few. `apps/web/src/components/new-game/setup-routing.ts` holds the routing rules.
- A plain idea typed on Home opens `NewGameDialog` before a project exists, and the text becomes its first message word for word.
- A start that binds to a project the dialog cannot make (a plugin, a skill, a folder, other attached context) is created as before, and `ProjectView` opens `GameSetupDialog` and holds the first message when `newGameNeedsSetup` says so. Closing it continues in chat.
- The finished sample stays one click, and an imported game with work in it is never interrupted.
- An engine counts as installed when Settings names it, it is on PATH, or, for Godot on Windows, it sits where the zip, Steam, Scoop or winget put it (`apps/daemon/src/game/godot-locate.ts`). A Godot path in Settings may be the folder Godot was unpacked into. The "open the project folder" link is hidden beside the missing-engine panel, and importing Godot's own program folder is refused with `ENGINE_INSTALL_FOLDER`, because it would skip setup and make the engine's folder the game.
- The required answers in `wizard-state.ts` still power in-project `GameSetupDialog` editing; older setups' release answers are kept and still become build requirements in `renderReleaseRequirements`; Steam is otherwise mentioned only when `steamLater` is set.

## The five steps in chat

- Every new game, any size, walks 玩法 → 画风 → 引擎与技术 → 计划 → 制作 in chat, one step at a time, each confirmed by the user and labelled in the user's language ("第 2 步 / 共 5 步：画风").
- Setup answers are starting points to confirm, not settled facts.
- Gameplay ends with a "one minute of play" the user confirms. Art shows 2–3 samples of the game and the pick becomes the style reference; only a palette the user set is a requirement.
- The plan lists 3–6 stages, each with the screens it adds. Every screen the style reference does not show gets its own layout image before it is built, and is checked beside it with `pixo game verify --screenshot --compare <image>` (2026-12-06: screens built from element lists came out as webpages). After approval the agent builds one stage per turn ("阶段 1 / 共 4：…", read from the conversation, no daemon state), says how to try it, ends with a `<question-form>` and waits. It lists art before generating it.
- A quick game keeps every step, short. A game that already exists is not interviewed.
- Text: `renderGamePlanBlock` and the per-turn `renderGamePlanTurnNote` (`packages/contracts/src/prompts/openpixo-game.ts`). App config `gameExperience` reaches the prompt as an explicit input.
- Approval records the newest agent message as `metadata.gamePlan.approvedPlan`, so build turns see the plan whatever the transcript keeps.
- The user can build the next stage in a fresh conversation of the project (`POST /api/projects/:id/game-plan/next-stage-conversation`, `pixo game plan next-stage`). Its first message names the stage, read from the last stage label, so stages stay without daemon state.

## Plan state and the gate

- The state is daemon-owned `metadata.gamePlan`, stamped at creation: `POST /api/projects` for kinds that can be a game, game-from-template except the finished sample, and an import of an empty folder. No stamp means no gate. `skipDiscoveryBrief` (`pixo project create --skip-plan`) opts out for scripted use.
- Only the user approves: the bar above the composer (`apps/web/src/components/chat/GamePlanBar.tsx`) or `pixo game plan approve`, both through `POST /api/projects/:id/game-plan/approve`. That route takes a request for the user's only through `requireUserApproval` (see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md#who-is-the-user)): never an agent's token, any time with the desktop app's signature, and without one only while no agent run is active in any project. It also waits while this project has a run, so the plan recorded is the agent message the user just read. Do not add a path where the model's output ends planning, including a reserved form id.
- The gate is not prompt wording. While planning, `startChatRun` forces Plan mode, and Plan mode is read-only on every runtime (`apps/daemon/src/runtimes/read-only-turn.ts`): Codex gets the `read-only` sandbox with no approvals, Claude Code loses its edit tools and the host answers its permission requests, OpenCode gets deny rules. The shell commands left open are the host CLI's concept-art, style, recipe-reading and `look` subcommands (in the bash form and the PowerShell form `& $env:PIXO_NODE_BIN $env:PIXO_BIN …` the prompt gives on Windows, where OpenCode's shell is PowerShell) and a few read-only probes, with nothing chained, piped or redirected. `look` is open so the OpenPixo-credits agent, which does not see pictures, can check its style samples.
- A generation is refused (`OUTPUT_IN_PROGRESS`) while a queued or running task of the project is still writing the same file, so a slow first try cannot land later and replace a picture the user already picked.
- `apps/daemon/src/routes/game-plan.ts` refuses recipes and non-image media from an agent token (planning images have no count; paid ones are bounded by the user's art budget, see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md)), and refuses `pixo game scaffold`.

## Game shape

- A game is the whole window, not a webpage with a game in it (`renderGameShapeBlock`).
- The folder picked on Home becomes the project's `metadata.baseDir` through the existing working-dir handoff, not a `linkedDirs` reference.
- `pixo game verify`, `playtest`, run and engine detection work on every project, managed or not.

## Asking the user questions

- There is exactly one mechanism for clarifying user intent: the `<question-form>` markdown artifact the model emits inline. `AssistantMessage.tsx` renders `QuestionFormView` directly inside the originating assistant message, and answers flow back as the next user message (`formatFormAnswers` in `apps/web/src/artifacts/question-form.ts` → `POST /api/chat`). There is no separate Questions tab or native tool card.
- `<question-form>` is valid on any turn when essential information is missing, and it is how a new game is planned. Its canonical JSON syntax, supported controls and answer contract live in the shared game prompt (`packages/contracts/src/prompts/openpixo-game.ts`). Do not invent a native question tool or stdin answer path; the stdin side (no `AskUserQuestion` wiring, no tool-result endpoint, steering is the other direction) is in [`apps/daemon/AGENTS.md`](../apps/daemon/AGENTS.md#agent-runtime-conventions).
- `runAskedUserQuestion` in `apps/daemon/src/runtimes/run-artifacts.ts` powers the `run_finished.asked_user_question` analytics signal by scanning the run's streamed text for a complete renderable question form (reassembled across `text_delta` chunks), not by detecting any tool call.
