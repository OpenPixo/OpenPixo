# Game planning and user questions

Read this before changing the new-game setup dialog, the plan gate, the planning
prompt text, or how the agent asks the user a question. Prompt wording itself is
covered by [prompt-composition.md](prompt-composition.md#new-game-plan).

## Setup dialog

- Every new game starts in the setup dialog, one question per screen.
- The first time only, it asks the user's experience unless first run already did (app config `gameExperience`, also in Settings and `pixo config`). Every game, it asks the size (`gameSetup.scope`: quick 2–4 hours / crafted 3–15 days / long 1 month+, last answer preselected).
- A first-timer sees only 2D views and only the Phaser and Godot starters.
- There is no release screen: no stores, systems, Steam features, price or milestone. Languages sit under 更多设置, and only a long project offers one "以后想上 Steam" checkbox (`release.steamLater`).
- New questions must change what gets built and stay few. `apps/web/src/components/new-game/setup-routing.ts` holds the routing rules.
- A plain idea typed on Home opens `NewGameDialog` before a project exists, and the text becomes its first message word for word.
- A start that binds to a project the dialog cannot make (a plugin, a skill, a folder, other attached context) is created as before, and `ProjectView` opens `GameSetupDialog` and holds the first message when `newGameNeedsSetup` says so. Closing it continues in chat.
- The finished sample stays one click, and an imported game with work in it is never interrupted.
- An engine counts as installed when Settings names it, it is on PATH, or, for Godot on Windows, it sits where the zip, Steam, Scoop or winget put it (`apps/daemon/src/game/godot-locate.ts`). A Godot path in Settings may be the folder Godot was unpacked into. The "open the project folder" link is hidden beside the missing-engine panel, and importing Godot's own program folder is refused with `ENGINE_INSTALL_FOLDER`, because it would skip setup and make the engine's folder the game.
- The required answers in `wizard-state.ts` ask more of a new game than `gameSetupStepComplete` asks of a stored setup, so older projects and scripted setups are not called unfinished. A stored setup counts as started with a genre plus a size or (older setups) platforms.
- Older setups' release answers are kept and still become build requirements in `renderReleaseRequirements`; Steam is otherwise mentioned only when `steamLater` is set.

## The five steps in chat

- Every new game, any size, walks 玩法 → 画风 → 引擎与技术 → 计划 → 制作 in chat, one step at a time, each confirmed by the user and labelled in the user's language ("第 2 步 / 共 5 步：画风").
- Setup answers are starting points to confirm, not settled facts.
- Gameplay ends with a "one minute of play" the user confirms. Art shows 2–3 samples of the game and the pick becomes the style reference; only a palette the user set is a requirement.
- The plan lists 3–6 stages. After approval the agent builds one stage per turn ("阶段 1 / 共 4：…", read from the conversation, no daemon state), says how to try it, ends with a `<question-form>` and waits. It lists art before generating it.
- A quick game keeps every step, short. A game that already exists is not interviewed.
- Text: `renderGamePlanBlock` and the per-turn `renderGamePlanTurnNote` (`packages/contracts/src/prompts/openpixo-game.ts`). App config `gameExperience` reaches the prompt as an explicit input.
- Approval records the newest agent message as `metadata.gamePlan.approvedPlan`, so build turns see the plan whatever the transcript keeps.
- The user can build the next stage in a fresh conversation of the project (`POST /api/projects/:id/game-plan/next-stage-conversation`, `pixo game plan next-stage`). Its first message names the stage, read from the last stage label, so stages stay without daemon state.

## Plan state and the gate

- The state is daemon-owned `metadata.gamePlan`, stamped at creation: `POST /api/projects` for kinds that can be a game, game-from-template except the finished sample, and an import of an empty folder. No stamp means no gate. `skipDiscoveryBrief` (`pixo project create --skip-plan`) opts out for scripted use.
- Only the user approves: the bar above the composer (`apps/web/src/components/chat/GamePlanBar.tsx`) or `pixo game plan approve`, both through `POST /api/projects/:id/game-plan/approve`. That route refuses an agent's token and waits while a run is active, which is the only time an agent has a shell. Do not add a path where the model's output ends planning, including a reserved form id.
- The gate is not prompt wording. While planning, `startChatRun` forces Plan mode, and Plan mode is read-only on every runtime (`apps/daemon/src/runtimes/read-only-turn.ts`): Codex gets the `read-only` sandbox with no approvals, Claude Code loses its edit tools and the host answers its permission requests, OpenCode gets deny rules.
- `apps/daemon/src/routes/game-plan.ts` refuses recipes and non-image media from an agent token (planning images have no count; paid ones are bounded by the user's art budget, see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md)), and refuses `pixo game scaffold`.

## Game shape

- A game is the whole window, not a webpage with a game in it (`renderGameShapeBlock`).
- The folder picked on Home becomes the project's `metadata.baseDir` through the existing working-dir handoff, not a `linkedDirs` reference.
- `pixo game verify`, `playtest`, run and engine detection work on every project, managed or not.

## Asking the user questions

- There is exactly one mechanism for clarifying user intent: the `<question-form>` markdown artifact the model emits inline. `AssistantMessage.tsx` renders `QuestionFormView` directly inside the originating assistant message, and answers flow back as the next user message (`formatFormAnswers` in `apps/web/src/artifacts/question-form.ts` → `POST /api/chat`). There is no separate Questions tab or native tool card.
- `<question-form>` is valid on any turn when essential information is missing, and it is how a new game is planned. Its canonical JSON syntax, supported controls and answer contract live in the shared game prompt (`packages/contracts/src/prompts/openpixo-game.ts`). Do not invent a native question tool or stdin answer path; the stdin side (no `AskUserQuestion` wiring, no tool-result endpoint, steering is the other direction) is in [`apps/daemon/AGENTS.md`](../apps/daemon/AGENTS.md#agent-runtime-conventions).
- `runAskedUserQuestion` in `apps/daemon/src/runtimes/run-artifacts.ts` powers the `run_finished.asked_user_question` analytics signal by scanning the run's streamed text for a complete renderable question form (reassembled across `text_delta` chunks), not by detecting any tool call.
