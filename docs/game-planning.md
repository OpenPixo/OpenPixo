# Game planning and user questions

Read this before changing the new-game setup dialog, the plan gate, the planning
prompt text, or how the agent asks the user a question. Prompt wording itself is
covered by [prompt-composition.md](prompt-composition.md#new-game-plan).

## Setup dialog

- Every new game starts in `NewGameDialog`, one screen where nothing is required. In order: the idea with an optional [design document, pictures or folder](#handing-over-a-design), the look, the scope (`gameSetup.scope`: quick / crafted [default] / long), one line naming the engine, optional starter assets (owned or free Workshop packs, ready Pixo Motion characters and Living CGs), and a "More settings" fold with title, genre (including one in the user's own words), perspective, gameplay systems, folder and auto-kickoff.
- The look is a starting point. Zero looks leaves it to chat, one is stored as `art.styleId`, and two or three as `art.styleOptions`, the looks to compare. The agent then makes one sample of the user's own game per compared look, while planning or, without the planning tool, first in stage 1, and none of them is the game's style until the user picks a sample. The window promises samples only if the agent can make pictures. Pointing at a look, or reaching it by keyboard, shows its picture larger (`new-game/LookPreview.tsx`). A written description (`art.direction`) works with or without a look. From the CLI, `--style a,b` on `pixo project game-setup` does the same.
- No answer hides or locks another. Other answers only change the order of the looks (`new-game/style-order.ts`), and a picked look always stays in sight. A pixel look shapes the suggested screen size only when every picked look is pixel art, and is never saved as the user's own pixel size. Looks that fail to load never block creation.
- The launcher suggests the external default in Project locations, then the last parent chosen for a successful creation, then the system Documents games folder. The folder name adds one child to that parent. When it is taken and the user did not type it, the launcher uses the next free number (`my-game-2`); only a typed name is reported as taken. Editing or cancelling never saves a location. The desktop host can renew a grant for a folder picked in this session. Other external folders still require Browse to confirm access.
- Every perspective (2D, HD-2D, 3D) and every starter engine (Phaser 2D, Godot 2D, Three.js 3D, Godot 3D) stays available to all users regardless of experience level. OpenPixo picks the engine and says so in one line; "Change" lists them all, and that list starts open for someone who answered "Experienced". With no perspective set, the automatic engine follows a look that is only 2D or only 3D. When no look settles it, it is 3D if the user's own words clearly ask for a 3D game (`new-game/idea-view.ts`) and 2D otherwise. That takes a 3D starter this computer can run, the engine line says why, and the words never choose a genre kit.
- The latest pick wins, in the open. Picking an engine that cannot do an earlier perspective or gameplay system sets that answer back to "Decide in chat", with a notice and Undo. A later perspective that the picked engine cannot do shows which engine would be used instead, with a button to keep the picked one.
- Under More settings, choose a genre and optionally a perspective, world layout, combat and progression. The last three are independent choices in `gameSetup.architecture`. Unset fields leave the choice open. The CLI accepts `--perspective`, `--world`, `--combat` and `--progression` on `pixo project create-game` and when setting up a project with `pixo project game-setup`.
- A project with `isometric-2d`, `rooms`, `active` and `loot` can start from a plain Phaser or Godot 2D project. Selecting `isometric-3d` instead offers compatible 3D starters. Horde survival offers a top-down Phaser kit and visual novels offer Phaser and Godot story kits. The launcher considers installed engines and the Workshop pack, and prefers a compatible basic starter when no kit fits. A manual choice takes priority while it fits; otherwise the launcher uses the closest starter on the same engine, then its own recommendation, and submits the one the engine line names.
- The daemon checks declared camera and gameplay constraints before creating the project or copying a starter into it. An explicit conflict returns `INVALID_REQUEST`. Starting with a kit keeps the usual planning and approval steps.
- Preview the same constraints without creating a project with `pixo project game-templates --genre survivors --perspective isometric-2d --world rooms --combat active --progression loot --json`. This read-only call uses `GET /api/game-templates`. The optional query fields are `genre`, `perspective`, `world`, `combat`, `progression` and `modules`. When a genre is supplied the response skips unrelated kits. It lists compatible starters in `templates` and conflicts for excluded starters in `excluded`, with the requested and supported values for each field. A plain starter can accommodate a choice without implementing it yet. The unfiltered catalogue keeps its original response shape.
- The launcher can recommend a dedicated kit, a basic web starter with a playable module, or a plain starter. The [web starter setup](../game-templates/README.md#web-starter-setup) uses the selected genre, view and architecture. For example, a top-down tactics project with a board and turn-based combat gets the Phaser tactics loop plus the `map` and `combat` helpers. Explicitly choosing active combat leaves the tactics module out. The agent still needs plan approval to implement project-specific rules. Editing saved setup does not rewrite an existing game.
- Launching a new game from the Workshop ("Start a new game with this pack") opens `NewGameDialog` pre-bound to that asset pack, auto-installs the pack (and any selected Pixo Motion assets) immediately after project creation, and includes their installed location in the kickoff message so the agent builds with real art from turn 1. A pack or character that could not be added is named, with a retry, before the game opens, and the message mentions only what is really there. A pack picked while signed out says so first and offers the sign-in.
- There is no release screen: no stores, systems, Steam features, price or milestone.
- New questions must change what gets built and stay few. `apps/web/src/components/new-game/setup-routing.ts` holds the routing rules.
- A plain idea typed on Home opens `NewGameDialog` before a project exists. The window shows all of it, and what the idea box says on Create is the first message word for word, at any length. Only the stored `pitch` is shortened, after a whole sentence or word (`shortenGamePitch`).
- A start that binds to a project the dialog cannot make (a plugin, a skill, a folder, other attached context) is created as before, and `ProjectView` opens `GameSetupDialog` and holds the first message when `newGameNeedsSetup` says so: a new game with no setup at all. It asks the same questions on one screen, plus players, languages, screen, controls and notes under "More settings". Its idea is kept only as the pitch, so that box stops at the pitch's limit and says so. Nothing is required, and skipping it continues in chat. A project never asks twice: a saved setup, however short, or a skip (kept in the browser's local storage) settles it, also after a restart.
- The finished sample stays one click, and an imported game with work in it is never interrupted.
- An engine counts as installed when Settings names it, it is on PATH, or, for Godot on Windows, it sits where the zip, Steam, Scoop or winget put it (`apps/daemon/src/game/godot-locate.ts`). For Unity only an Editor counts: the Unity CLI on PATH shares the name `unity` but is not one. The Editor is found in Unity Hub's editor folders, and a project uses the one matching its `ProjectVersion.txt` (`apps/daemon/src/game/unity-locate.ts`). Unity has no starter; after approval the agent creates the project in a subfolder with the Unity CLI (`unity projects create`). A Godot path in Settings may be the folder Godot was unpacked into. The "open the project folder" link is hidden beside the missing-engine panel, and importing Godot's own program folder is refused with `ENGINE_INSTALL_FOLDER`, because it would skip setup and make the engine's folder the game.
- Answers the popups no longer ask (palette, pixel size, art source, comparable games, studio, and older setups' release answers) are kept when a setup is edited, and the CLI still sets them. Release answers still become build requirements in `renderReleaseRequirements`; Steam is otherwise mentioned only when `steamLater` is set.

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

## Planning in chat

- Every new game, any size, is planned in chat and approved with one button. That approval is the only confirmation. Until 2026-12-30 planning was five numbered steps with a yes to each: "Make me a cozy fishing game." took eleven questions in six cards, three of which only asked whether the answers just given were right, and a complete two-page design took three rounds of "confirm".
- What the user said, wrote in a document, showed in a picture or chose in Game setup is decided. Each reply says in a line or two what it took as decided and what the agent chose itself, and the user can correct that in chat at any time. A question is for something open that changes the game: up to three in one card, with options that say what the player will do or see. A short idea takes two or three cards, a complete design none or one, and once nothing is open the same reply is the plan.
- The size is a question when the user gave none. Each option says what the game then has, how many build stages that is, each with a wait and an approval, and how long until they can first play. The recommended one can be played today and grows.
- A card with several questions has "You decide the rest" beside "Skip". It keeps the answers already given, and the message says "Decide the rest for me.", so the next reply is the plan. A question marked "(skipped)" takes the agent's recommendation.
- The user sees 2–3 samples of the look, or on a runtime without the planning tool settles the look in words, and stage 1 begins by making the samples. A picture the user gave and wants the game to look like is the look itself, so no samples are made. The pick guides later art. Only the user can [enable automatic reuse](hosted-media-and-art-budget.md#reuse-a-style-image-for-game-art) or replace an automatic reference. Only a palette the user set is a requirement.
- The engine is OpenPixo's choice, said in a sentence. It is a question only when the one the project was made with is missing on this PC, or when an experienced user left it open.
- The plan has two parts. First what the user reads in two minutes: the name on a line of its own ("Game plan: …" or "游戏计划：…"), one minute of play, what the finished game has, and the stages. Below the heading "Notes for the builder" or "制作备注" (`GAME_PLAN_NOTES_HEADINGS`) stands what only the building agent and the app need, such as the engine line, the target picture and the art list. The chat folds that part away and hides the "Screen target:" lines (`gamePlanForReader`). In the plan file it is the text after the stages. A plan that has a stage only below that heading is shown and counted whole, so no stage can get lost in it.
- The plan gives the engine a line of its own ("Engine: …" or "引擎：…") and lists as few stages as the size needs, up to 6, or the number the user asks for (1–12, `GAME_STAGE_MAX`), each with the screens it adds. A stage opens with a short name on a line of its own, because the name is its title in the app and is repeated at the top of every build reply. Every screen the style reference does not show gets its own layout image before it is built, and is checked beside it with `pixo game verify --screenshot --compare <image>` (2026-12-06: screens built from element lists came out as webpages). After approval the plan becomes [a file in the game's folder](#the-plan-file), and the agent builds one stage per turn ("阶段 1 / 共 4：…"), says how to try it, ends with a `<question-form>` and waits. It lists art before generating it. Each stage's frames are read beside the approved minute of play: a rebuilt stealth game (2026-12-23) called its gecko hidden while it sat turquoise in front of a blue painting, where the plan said it turns blue.
- The agent works out and writes into the plan how long the game lasts and where those minutes come from, what the player has to do, buy or decide, with what somebody loses who leaves each of these out, and why to play again. With an agreed length, each stage of the plan says how much of it that stage adds. For a round longer than about three minutes it says what new thing arrives when, and what money or points still buy after the first win. In a game of levels or rooms it says what each asks of the player that the one before did not. A story told once needs no reason to replay.
- The plan names the parts every finished game has: a title screen, the controls shown on screen, a pause with music and effects volume, every ending with a way back to a new game, and what is saved. Each gets a stage, usually the last, and its art is counted. The last stage also rewrites `README.md` for the game, which until then is the starter's manual. A part the game has no use for is named as left out. For a 3D game the plan says how characters and props are made, says that shapes built in code look simpler than the sample, and counts only pictures the player will see.
- Before the last stage is complete, the agent plays from the title to an ending and into a second game, then plays whole rounds: as somebody who never looks and has to lose, as a good player who has to be able to win, and as that good player again for each thing the game teaches, sells or lets the player choose, leaving out only that one. Each time a player has to feel what is missing. Until 2026-12-31 the third was "one who ignores the game's own rule", and two agents took somebody who hardly played at all: he lost, and nobody saw that joining two soldiers or blocking a ball changed nothing. A number in the user's design may move for this, because what the design promises comes before it, and the reply says which. Something new has to arrive until close to the end. It puts the measured minutes beside the promised length, already in the stage that lays out the whole world, and a game under half of it is not finished. When runs are meant to differ, every start takes a new shuffle, and it starts the game twice to see that. Three finished games (2026-12-25) promised 40, 20 and 25 minutes and took 21 seconds, 87 seconds and about 12 minutes; one of them dealt the same cards at every start, and no report said so. A web or Godot game plays these rounds in seconds with `pixo game playtest --fast --player`, up to an hour of game time, and the results it reports come from the game itself: a 3D voyage (2026-12-25) was reported as won on every run by a model its agent wrote, while the same player lost every run in the game. It plays once with the mouse alone and once with the keys alone when the game takes both. It then answers four questions about the game in play and fixes the two weakest answers: what moves while the player does nothing, how long the player only watches, what a late minute or level asks that the first did not, and which big moment is small or silent. Asked for "the three weakest things", two rebuilt games (2026-12-23) named only slips against their layout images. An older plan without the finishing parts gets a question first. In three newcomer builds on 1.1.2 (2026-12-23) no plan named any of these parts, so none was built, and two finished games could be won without the idea they were about. In the third, an eight-minute horde game, a player who stood still reached the last minute, three different sensible players won with the same score, and the last new thing came at 4:49.
- A quick game has its size settled, so one or two short cards are enough. A game that already exists is not interviewed.
- Text: `renderGamePlanBlock` and the per-turn `renderGamePlanTurnNote` (`packages/contracts/src/prompts/openpixo-game.ts`), and for an approved plan `game-plan-progress.ts` beside it. App config `gameExperience` reaches the prompt as an explicit input.
- Approval binds the full text and message ID of the displayed proposal. A complete proposal has 1–12 consecutive lines beginning with `Stage 1:` or `阶段 1：`, and ends with `Ready for approval.` or `等待批准。` on its own line. It begins at the line with the game's name, or in a plan made up to 1.1.4 at the label `Step 4 of 5` or `第 4 步 / 共 5 步`. Notes on the work may come before that. `api/game-plan-reply.ts` finds the plan in a reply for this check and for the plan file, so both count the same stages: an overview of the stages in a list, or a list of art per stage under a later heading, adds none. A question, a failed turn or another reply cannot grant approval. The proposal has to be the latest turn of its own conversation. What another conversation of the project says does not count, and neither does a message passed into the turn that wrote the plan (stored with `steeredRunId`) or `/compact` with its summary. The daemon (`latestReviewTurns` in `routes/game-plan.ts`) and the chat (`latestReviewTurn` in `runtime/chat/review-turn.ts`) keep the same rule. Once the chat has gone on after a plan, that plan can no longer be approved, because the app cannot tell an answered question from an agreed change. The bar then stays open and says so, with one button that asks for the complete plan again. While the latest reply asks something itself (a form or an art card), the bar stays closed, because that answer comes first. The daemon refuses the older one with `GAME_PLAN_PROPOSAL_OUTDATED`. The prompt asks for a plan well under 8,000 characters (`GAME_PLAN_TARGET_CHARS`), because the user reads all of it. The hard limit is 48,000 (`GAME_PLAN_RECORD_MAX_CHARS`): the recorded plan sits in the cached part of every build prompt, so it only stops runaway replies. When the latest successful reply ends waiting for approval, or has one of those opening lines and lists the stages from the first one on (in a table or with a dash only when it also names the approve button), but fails a check (longer than 48,000 characters, no approval line, no stage line or more than 12, a stage numbered out of order or written without its colon, or a target line that is not one image inside the project), `gamePlanProposalCheck` lists every reason. The bar opens with them and its buttons disabled, `GET /api/projects/:id/game-plan` returns them as `proposalProblems`, and `pixo game plan` prints them, and one button in the bar sends them to the agent as a message. While the bar is open, the suggested next steps under a reply are hidden. If the message that starts the first stage cannot be sent yet (signed out, out of credits, no agent), it waits in the message box. A reply about a single stage is an answer and gets no reasons. A table beside the stage lines, such as the levels of the game, adds no stages. Review the proposal and the selected image before approval. For the CLI, inspect `pixo game plan --project <id>`, then pass the displayed fingerprint to `pixo game plan approve --project <id> --revision <sha256>`. Approving the plan never changes the art budget. Use `pixo game plan budget` separately.
- Each stage is built in a fresh conversation of the project (`POST /api/projects/:id/game-plan/next-stage-conversation`, `pixo game plan next-stage`), because one conversation that holds a whole game gets cut down to a summary several times. The approve button opens it for stage 1, and the plan is built in the chat it was approved in only when no new one can be opened. The option that goes on in the question at the end of a stage opens it for the next one (`nextStageAnswer` in `packages/contracts/src/api/game-stage.ts`: the option value `next-stage`, or a label that goes on to exactly that stage), and so do the line above the message box and “Go on” in the Plan panel. The line stays closed while such a question waits, so the user has one place to go on from: see [one place to go on](#one-place-to-go-on). What the user wrote beside that choice goes along. The card is on screen some seconds before its turn ends, and an answer given then waits for that. Once a later stage has begun, the card no longer marks its conversation as waiting for the user. Any other answer is about the stage just built and stays in its conversation, and so does going on when the new one cannot be opened. Its first message names the stage. [The daemon keeps how far each stage is](#who-decides-what), so which stage comes next does not depend on the conversation it is opened from. Only a plan without numbered stages goes by that conversation's last stage label and completion line. To hand off a finished stage, the successful turn needs a matching stage label and an explicit final line of `Stage complete.` or `阶段完成。` before the question form, and the plan file needs the stage's `Built:` line. The label is the first line that opens with one, so progress notes a runtime streams into the same reply (Antigravity) may precede the report. The daemon checks the passing input replay from this run, plus any required comparison. In an engine without `pixo game playtest` the user's own try takes the replay's place. While something is missing, the line above the message box says what, and one button asks the agent for it. Beside a question that goes on, a note says that the agent does this first. When the check itself could not be read, the button checks again. The Plan panel has a “Go on” button when the next step is only to let the agent continue. These buttons send a message only when they are pressed. Opening the conversation changes nothing in the record. The stage they tried is finished when the run that builds the next one ends.

### Reading a design document

A developer may bring a finished design. In one run (2026-12-27) planning saw only the first 16 KB of a
124 KB page, every way to go on was refused, and the user pasted the rest by hand.

- The planning tool's `read` returns a long file in numbered parts. The closing note says which part this
  is, how many there are and how to ask for the next (`part: 2`). A part holds 16,000 bytes or 390 lines,
  because the bundled OpenCode drops whatever passes 16 KB or 400 lines, and it ends after a whole line or
  character. `apps/daemon/src/runtimes/plan-file-text.ts` cuts the text.
- A web page longer than one part comes as its text: headings, lists, table rows, links and the path of each
  picture stay, while styles, scripts and embedded files are left out. Other long files lose only embedded files.
  The note says so, and `source: true` returns the file as written, for a game that lives in its page.
- The planning prompt asks for the whole document before the first reply, and for a plain word when
  something could not be read (`renderDesignDocumentPlanningRule`).
- The tool-loop guard counts each part as a call of its own (`READ_WINDOW_KEYS` in `tool-loop-guard.ts`).
- To check by hand, put a long page into a new game's folder and ask for a plan of it. The chat shows
  one read per part, and the first reply covers rules from the end of the page.

### Handing over a design

- The idea field of both setup windows takes files, a whole folder, or either dropped onto it: documents
  (`.md`, `.txt`, `.html`), up to 10 of 20 MB, and pictures, up to 40 of 8 MB. Home attachments follow the same
  rules. `packages/contracts/src/api/design-files.ts` decides what is taken, for the windows and the CLI alike.
- They are copied into the game. Single pictures go to `art/references/`, a document to `references/`, and a
  folder to `references/<folder>/` with its structure, so the links in a page still lead to its pictures. The
  setup lists them (`gameSetup.documents`, `art.references`), the first message carries the documents, and
  pictures embedded in one are saved beside it as for a chat attachment.
- A folder is often a working folder with drafts and older versions deeper down. Files at its top come first when
  a limit is reached, hidden folders and `node_modules` are skipped, and the window counts what else was left
  out. Word and PDF files are named with the advice to save them as `.html` or `.txt`.
- An idea that names a path outside the game (`C:\…`, `~/…`, `file://…`) gets a notice under the field with the
  button to add that file or folder. It goes away once a file or folder of that name was added.
- `pixo project create-game … --design <file or folder>` does the same from the command line. A path that is
  wrong or holds nothing usable makes no game. For a game that exists, copy the file with `pixo files upload`
  and list it with `pixo project game-setup <id> --document <path in the game>`: each copy into an existing game
  asks the user, and only a new game can ask once for all of them.
- To check by hand, open New game, type `C:\Games\design.html` into the idea, and use the button that appears.
  Add a folder with a page and more than six pictures, then create. `references/` holds the folder, the first
  message shows the page, and planning reads it to its end.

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

## Reviewing a plan in a batch

The [batch runner](../e2e/scripts/batch-run.ts) pauses a real game when a complete proposal is ready. Read that game's `proposal.json` in the batch output and check the plan and its visual target. To approve it, resume the same batch with `--resume --only <game-name> --approve-revision <sha256>`, using the revision from that file. Each revision applies to one game. A changed proposal requires another review. Normal user confirmation and the [live provider gates](../e2e/AGENTS.md) still apply.

Offline replay can reproduce a recorded approval only when the replayed turn succeeds, the recording matches and the proposal text is identical.

## Plan state and the gate

- The state is daemon-owned `metadata.gamePlan`, stamped at creation: `POST /api/projects` for kinds that can be a game, game-from-template except the finished sample, and an import of an empty folder. No stamp means no gate. It holds the status, the text the user approved and the starters copied in for it. What happens to an approved plan afterwards is in [the plan file](#the-plan-file). `skipDiscoveryBrief` (`pixo project create --skip-plan`) opts out for scripted use.
- Only the user approves: the bar above the composer (`apps/web/src/components/chat/GamePlanBar.tsx`) or `pixo game plan approve`, both through `POST /api/projects/:id/game-plan/approve`. That route takes a request for the user's only through `requireUserApproval` (see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md#who-is-the-user)): never an agent's token, any time with the desktop app's signature, and without one only while no agent run is active in any project. It also waits while this project has a run, so the plan recorded is the agent message the user just read. Do not add a path where the model's output ends planning, including a reserved form id.
- While planning, `startChatRun` forces Plan mode. The host excludes project and global MCP servers, copies no skill files into the game, and keeps the project read-only. The prompt still lists the planning skills, and the planning tool opens them where they are installed ([prompt composition](prompt-composition.md#project-skills-and-progressive-disclosure)). The only game outputs are planning samples and advisory style choices. The user still controls automatic reference reuse and spending.
- When supported, the daemon supplies one run-scoped stdio server (`pixo mcp plan`, implemented in `apps/daemon/src/runtimes/plan-mcp-server.ts`). Its `plan` tool takes structured actions for reading visible project files and the listed skills ([long files come in parts](#reading-a-design-document)), image samples under `concept/`, task status, looking at images, styles, recipe inspection and game content. In an approved game its `planEdit` action changes one passage of the plan file, the only thing a Plan mode turn can change there. It rejects unknown actions and fields. The host fixes the project, daemon URL and token. Requests use the usual project, budget and media checks. No shell command is parsed or evaluated.
- Codex receives the read-only sandbox even when a local override requests full access. The app-server transport receives the planning tool through private thread configuration. Claude Code runs with strict MCP configuration and a restricted list of built-ins. Antigravity must advertise support for the required deny settings, runs without permission bypass and gets no planning tool ([why](agent-adapters.md#no-planning-tool-in-plan-mode)). On a runtime without the host planning tool the prompt input carries `planTool: false`. Step 2 says the style samples come right after approval and settles the look in words. The written plan's stage 1 opens with the samples, and the first build turn makes them and waits for the user's pick before other art.
- OpenCode, including the bundled and BYOK variants, runs without automatic permission grants. The base configuration denies every tool except the planning tool and the local task list. The optional guard checks tool names again and never enables a shell. Both preview and guard plugins use the version of the selected executable. If a version is unknown or a plugin cannot load, the shell remains disabled. Recheck the recorded protocol and an isolated fake-model run before certifying a different OpenCode version.
- A generation is refused (`OUTPUT_IN_PROGRESS`) while a queued or running task of the project is still writing the same file, so a slow first try cannot land later and replace a picture the user already picked. The refusal names the running task (`taskId`, `nextStep: wait-for-task`): nothing failed. The agent waits for it, and asks again afterwards if it needs a different picture.
- `apps/daemon/src/routes/game-plan.ts` refuses recipes and non-image media from an agent token (planning images have no count; paid ones are bounded by the user's art budget, see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md)), and refuses `pixo game scaffold`.
- After approval `pixo game scaffold` copies a starter beside what the project already has: the plan file, `concept/`, `references/`, and the user's or agent's own `AGENTS.md`, `README.md` and `.gitignore` stay. It checks every file before writing the first, and answers `PROJECT_NOT_EMPTY` when another file is in the way. When the approved plan picks another engine, it also takes the place of the starter the project was made with, as long as nobody has changed or added a file in it (`copyGameTemplateInto` in `apps/daemon/src/game/templates.ts`). What Godot writes when that game is run is no such change: the `.uid` or `.import` beside a file of the old starter goes with that file. When the new starter is not a Godot one, the `.godot` cache and the `.import` beside the user's own pictures and sounds go too, except in `assets/packs/`. The pictures stay, and Godot makes the cache again after an undo. The files of a copy made by an agent count as its run's own (`run-file-writes.ts`). `metadata.gamePlan.starters` names that run and every file the two starters do not have in common, also one the copy left alone. Copies take their turn among the project's undo points, so two chats that ask at the same moment get one swap after the other. A chat stopped while it waits gets none. So undoing one of two chats that worked at the same time takes the swap back only if that chat made it. A swap the user made by hand goes back with either. The files of a starter move as one (`apps/daemon/src/projects/starter-swaps.ts`): when the swap stays, a starter file the undone chat edited stays as it is. When the swap goes back, so does what another chat changed in those files, and the undo names them first. When another chat swapped again since, the whole starter from before comes back.

## The plan file

An approved plan becomes `openpixo-plan.md` at the root of the game's folder
(`GAME_PLAN_FILE`). The agent edits it with its own file tools, like any other file of
the game. The daemon reads it back when a run ends, however it ends, and records what
changed. Two things are kept apart:

- **What the game is going to be** is the file: the text before the stages, the stages,
  how each finished one came out, and the text after them.
- **What the user decided** is the daemon's: the yes to a change, how far each stage is,
  the art budget, and the list of changes with the message each came from. The file shows
  progress and changes on lines the app writes. Editing those lines changes nothing.

[ADR 0014](adr/0014-plan-file.md) says why.

### Who decides what

| What happens | What the app does | Who decides |
|---|---|---|
| A stage gets built | It is ready to try once the reply names the stage and says it is complete, the file says how it came out, an input replay passed in that run (on the game itself, not on [a worker's copy](prompt-composition.md#workers-and-waiting)) and any required [first-screen comparison](#reviewing-the-first-screen) holds. Otherwise it stays "being built", with what is missing. A later turn that adds the missing line or passes the missing replay is enough, also when its reply does not call the stage complete again. After a turn that was stopped, it has to have worked on the game as well. A later turn that changes the game and is stopped, or has no replay, takes it back to that. Notes (`.md`, `.txt`) at the root or in folders such as `docs/`, and pictures in `concept/` or `art/references/`, are not the game | The daemon, from its own checks |
| The engine has no `pixo game playtest` (Unity and others) | The replay is not asked for. The agent says what to try, and the user's own try is the check | The user |
| A stage is finished | The user goes on, in chat or in a fresh conversation. A chat that has built no stage, such as one opened to add a stage, offers to build it right there. It counts when the run that builds the next stage ends. That run names the stage in its reply, or answers the message that opened the conversation for it. A reply that names the next stage without having made anything or asking for art is an answer and moves nothing. When a turn was stopped before it named a stage, the next turn is told that it may have been building the next one. Or they mark it finished, which they cannot do while the app asked for its `Built:` line and it is missing. The last stage only ends that way, so the agent tells them where. The plan page then says that the game is finished and offers to play and to share it, until something new is agreed. They can open it again, and then it comes before the stage they are trying | The user |
| A stage with pictures was just built | A fresh agent [looks at it beside its pictures](#a-fresh-look) and goes back to work, once for each stage. The user can play meanwhile, stop it, or go on instead | The app starts it |
| A stage came out differently from the plan | The agent writes a line starting `Built:` (`做出来：`) at the end of the stage. Without that line, and one on [what each of its screens still lacks](#what-a-screen-still-lacks), the stage does not count as built. An edit that leaves an earlier note out does not lose it. When the stage is built again, the turn is told to bring its line up to date | The agent writes it, the daemon looks for it |
| The user asks for a change in chat | The agent changes the file and builds it. The list shows the change with the user's words. It can be taken back until it is built. A change to the text around the stages counts as built once every stage is. A change to the stage they are trying is built first, under that stage's label, and the app does not offer the next stage before that. When only the words of the plan were wrong, the turn sent to build it plays the stage, finds it in place, and that counts. One that is taken back after a turn worked on it, or a built stage that is dropped, is named to the next turn that builds, which takes it out of the game | The user, by asking |
| The change adds or drops a stage, or a stage needs more pictures than before | The daemon notices by comparing the plan before and after the run. An amount that is not one plain number ("about 10") cannot be compared, so it counts too. The change waits, and turns are told to build only what was approved. When the plan is full, the app asks about the stage to drop before the one to add | The user, in the app. A yes in chat is not enough |
| Something small in a finished stage | It is simply fixed. Anything bigger becomes a new stage, which waits | The user, by asking |
| The agent has an idea of its own | It asks first and leaves the file alone | The user |
| A turn is undone, or the conversation is taken back with its files | The plan returns to that moment with the game. What was asked for since then stays in the list as not done, and the next turn is told not to build it. What the user decided in the app since then stays decided where it still fits: a yes, a change taken back, an outside edit they accepted. What another turn added is asked about again when the plan has no room for it any more. For a moment before the app kept a record, the progress is worked out from the replies up to then | The user |
| The file was edited outside a turn | The app shows what differs. Nothing is built from the edit, and only `Built:` lines are taken from it, until the user accepts it or puts the app's copy back. Accepting is for the version that was shown: a newer edit is asked about again. The yes is to what the edit itself changes, not to a change that was already waiting | The user |
| An agent's edit cannot be read | The daemon keeps its record, leaves the file as it is and tells the next turn to repair it. The user can put the app's copy back instead. The next turn then hears what they had asked for, and makes it again only when they ask | The agent repairs it, or the user undoes it |

The daemon cannot tell whether an edit was the user's wish or the agent's idea. The prompt
asks for the difference, and the list shows the message behind every change, so an
unwanted one can be seen and taken back.

### What the file looks like

```markdown
<!-- openpixo:plan -->
> OpenPixo: a line the app writes

# Night Orchard

You pick glowing fruit before the owls wake.

## Stage 1: Pick one tree <!-- s1 -->

> OpenPixo: finished

A tree, a basket and one sleeping owl.

Pictures: 5

Built: The basket is a hat. It holds 12.

---

## Art

Nine pictures in all.

<!-- openpixo:changes -->

## Changes

- Changed stage "Pick one tree" (built). The user said: "can the basket be a hat?"
```

- The mark (`<!-- s1 -->`) keeps a stage the same stage when its title or number changes.
  An agent that renumbers the headings often renumbers the marks with them, so a stage with a
  known title or text is that stage, whatever its mark. A number alone decides only when nothing
  else in the file is recognised. A new stage has no mark, and the app gives it one. A new stage
  under a dropped one's number is a stage dropped and one added.
- `Pictures:` or `图片：` is the amount the daemon compares: one plain number. Several such
  lines add up. A first number on a stage that named none counts as more.
- `Built:` belongs to the note on how a stage came out. A line of the approved plan that starts
  that way becomes `To build:` (`要做出来：`), because nothing is built yet. Reading the file back
  also takes the note with a date, a dash, a full stop or as a heading (`NOTE_LINE`).
- `Still missing: Town = the wall, a cart` (`还缺：城镇 = …`) belongs to that note too, one line for each screen of the
  stage that has a picture. See [what a screen still lacks](#what-a-screen-still-lacks).
- A stage line of more than 60 characters in the approved plan is split: its first sentence, or what
  stands before a colon, dash or bracket, is the title, and the rest opens the stage's text.
- The file lists the newest 40 changes. The app has all of them.
- A stage that waits for a yes has no number. Stages that were begun keep their place, so a
  number the user has heard does not move to another stage.
- A plan has at most 12 stages (`GAME_STAGE_MAX`). A file without stage headings, with too
  many stages, with merge conflict marks or that is too long cannot be read. The app never
  writes over such a file unasked.

### How a turn learns where the plan stands

The cached part of the prompt carries the plan as it was when the agent's session began.
Each turn gets a "Game plan" note with the current stage and its label, what changed since
that copy, what waits for a yes and what is missing. It names what was agreed and is not
built yet, what the game may still have although it left the plan, and what was taken back or
undone, because the chat still says it is in the plan.
The note and the file win over the copy and the chat.
See [prompt composition](prompt-composition.md#new-game-plan).

A Plan mode turn in an approved game cannot write files. It changes the plan through the
planning tool's `planEdit` action, which replaces one passage and is read like any other
edit. The same limits hold, and the next turn that builds makes the change. When the file
changed during a Plan mode turn that did not use `planEdit`, the edit counts as made outside.
Antigravity has no planning tool, so there the agent repeats the change and it goes
into the file in the next turn that builds. Text-only providers and compaction turns are
told about the plan and change nothing.

Conversations that build [take turns](architecture.md#chats-of-one-game-take-turns). Should two
overlap all the same, only the first can finish a stage, and the other is told to do what its
message asks and leave the stage open. Runs lost to a crash
or a restart are settled from the file the next time the plan is read.

### Games approved before there was a file

The daemon works out the first record from the approved text and the stage labels in the
project's successful replies. A label alone does not open a finished stage again, and a label with
fewer stages than the plan belongs to a side job. The next turn writes the file. Stages finished that way have
no note on how they came out, so the agent is told to look at the game itself. A plan
without numbered stages gets no file and no record. It keeps the approved text, and its
stage is read from the conversation.

When a plan is approved in a folder that already holds an `openpixo-plan.md`, the old file is
kept beside the new one under a free name.

A copied game keeps its plan and progress. When a project is pointed at another folder that
already holds a game, the plan is not written into it. The file alone approves nothing: a
folder imported as a new project keeps it as an ordinary file, without a gate or progress.

### Routes and commands

`GET /api/projects/:id/game-plan` returns the plan as `view`, and a `game-plan-changed`
project event tells open pages to read it again. The three routes for the user's decisions
use [requireUserApproval](hosted-media-and-art-budget.md#who-is-the-user) and wait until
this project has no run.

A yes starts nothing. Where the AI is next, the line above the message box that took the yes then has a
button that sends "go on" in the user's name (`GamePlanChangeLine.tsx`), as the Plan page has. It stays
while something agreed for the stage the user is trying is not in the game yet.

| Decision | Route under `/api/projects/:id/game-plan` | Command |
|---|---|---|
| Say yes to a change or take it back | `POST /changes/:changeId` | `pixo game plan change approve\|take-back <changeId>` |
| Finish a stage or open it again | `POST /stages/:stageId` | `pixo game plan stage finish\|reopen <stageId>` |
| Accept an outside edit or put the app's copy back | `POST /file` | `pixo game plan file accept\|restore` |

Accepting names the version by the `hash` the view came with, and an answer for another version
is refused. A yes to a change names it by its `after` text in the same way, because another turn
can have asked for more since.

`pixo game plan` prints the stages and the changes. `pixo game plan check` shows how the
file reads right now. `pixo game plan edit` is the command for `POST /edit`, the one route
here an agent's token may call.

The format, the comparison and the notes are pure functions in contracts
(`api/game-plan-file.ts`, `api/game-plan-record.ts`, `prompts/game-plan-progress.ts`). The
daemon's part is `apps/daemon/src/game/plan-record.ts` (how a record moves on),
`plan-keeper.ts` (the file and the runs) and `plan-store.ts`. For a project whose plan the
daemon keeps, checkpoints leave the plan file out, because the daemon takes the plan back
itself. In any other project it is a file like the rest.

## Game shape

- A game is the whole window, not a webpage with a game in it (`renderGameShapeBlock`).
- The folder picked on Home becomes the project's `metadata.baseDir` through the existing working-dir handoff, not a `linkedDirs` reference.
- `pixo game verify`, `playtest`, run and engine detection work on every project, managed or not.

## Reviewing the first screen

Identify the chosen gameplay image with one plain line in the plan, `Gameplay target: concept/hero.png` or `画面目标：concept/hero.png`. Any PNG, JPEG or WebP inside the project counts, including the user's own reference such as `references/ui/combat-hud.png` (2026-12-22; only `concept/` and `art/` counted before, and such a plan could never be approved). Other images in the proposal are never selected implicitly. When no image was selected, omit that line. The Phaser starter seeds an editable `src/visuals.json` when the plan is approved
or the starter is copied, whichever happens last. The agent checks placement, states and
scaling against the picture before coding. See the [Phaser visual kit](../game-templates/phaser3-vite/files/VISUALS.md).
A screen [cut from its picture](picture-parts.md) has `picture` in place of drafted components, and its cut
files are the evidence.

First preview the setting and actors, then the HUD with one illustrated action, then that
action in play. Keep rewards, maps and other screens for later stages. The game panel shows
the captured frame during a run and lets the user launch it. One comparison against the
active screen's target and a short input replay should fit into 60–90 seconds.

For a Phaser starter with a recorded target, opening the next stage in a fresh conversation
requires a successful live screenshot comparison and a passing input replay on the same
revision. The kit records the visible components at the first click or keypress before
an action can change scenes. The daemon rechecks the first screen's
inventory, images and target against that evidence. When one changed since (a later stage adding
shared pieces, say), the proof is stale: the next-stage line, `pixo game verify`, the game view and
the agent's per-turn note (`renderFirstScreenProofTurnNote`) name the screen and what changed. A game
that opens on an intro captures that screen again with `--wait-for <state field>=<value>` or `--delay`. Projects without a selected image keep
their existing workflow. The agent asks for visual acceptance before advancing in chat.
The player decides whether the result matches the reference.

Codex, Claude Code and Antigravity work by [the lean rules](prompt-composition.md#the-lean-rules), which do not wait for this comparison.

## Matching every screen with its picture

A stage can name the picture of each screen it builds, one line a screen:

```md
Screen target: World map = concept/screen-map.png
界面目标：选关页 = references/design/03.jpg
```

This works in any project and engine, apart from the single `Gameplay target:` line above.
`gameStageScreens` reads the lines. The Plan page, `pixo game plan` and the note of a building
turn say how each screen stood at its last `pixo game verify --screenshot --compare <picture>`:
not compared, compared, how many problems, or that the picture is missing. The daemon keeps the
last comparison of every picture (`gameScreenStates`). While no stage has such a line, that note
lists the screen-sized pictures in `references/` and `concept/` (`screenSizedPictures`) and asks
for the lines, so a plan older than them is compared too. A later change to the game does not reset
it, and it holds no stage back. Only the first screen's own review above does, and its
comparison fails on the faults below too.

A comparison captures the screen at the size of a 16:9 picture and gives two images: both
screens whole, and six spots close up at the screenshot's own size. In a Phaser or Godot 4 game
the capture also measures what is drawn
([game-drawing.ts](../packages/contracts/src/api/game-drawing.ts)). It names:

- pictures shown more than 1.3 times their size (a backdrop 1.6), or squeezed out of proportion, each
  once, and again where it is shown twice as large or half as large as that;
- text under 16 px on a 1280×720 screen, or 18 px in Chinese, Japanese and Korean;
- in a Phaser game, fonts asked for by name that the game never loaded, and missing pictures;
- beside a picture ([picture-match.ts](../apps/daemon/src/game/picture-match.ts)), pieces shown 8%
  larger or smaller than in the picture, or in a clearly different colour, and in a Phaser game a
  backdrop in focus on more than a fifth of its open area where the picture is not, or the reverse.

A piece is found in the picture by its rim. One that is not found there, because it has another
shape or place, is not judged: the close-ups are for that. The screen has to be in the state the
picture shows (same level, progress and locks), which only the agent or the user can tell.

Beside a picture any of these fails the check. Without one they are only reported. Glows, pixel
art and small parts of a level are left out. Other engines get the close-ups alone, so nothing
is measured there. A passed comparison says that nothing was measured as wrong. Whether the
screen looks like its picture is still for the user to say.

A Phaser screen also reports on itself (`window.openpixoVisuals()`): which parts are there, and
which left their place, lost their proportions or hold text that is too long. Only the starter's
visual kit measures that. In a test round on 2026-12-30 six of seven games wrote the report by hand
with a fixed empty list, and their agents called it "zero visual issues". The capture now sees from
outside whether the kit drew the screen (`visual.measured`). When it did not, the result starts with
a note that the layout was not measured.

A Godot game is measured from its scene tree
([playtest-godot-drawing.ts](../apps/daemon/src/game/playtest-godot-drawing.ts)), only beside a
picture, and at every compared capture of a replay too, which reports the faults and does not fail:
sprites, texture rects and buttons, progress bars, frames in nine parts, and labels, named by their
texture's path. A frame counts as pulled where its margins are missing or need clearly more room than
it has. Pictures of the interface are judged from about 30×30 px on a 1280×720 screen, those of a level from six
times that, because stones and planks are cut to length on purpose. The ground a game repeats may lie
flat in its small map. What a panel hides, and what a game paints in `_draw()`, is left out. When
nothing can be measured, or the project's own warning settings refuse the script, the result has no
`drawing`. A figure is
looked for by its own outline from 0.55 to 1.9 times its size, and its lines and its colours must
agree on the place and the size. That takes the same drawing in both: a hero who is painted anew in
another pose is not found. Nothing is said about the size of a progress bar, a thin strip or a narrow
pole, which fit almost anywhere. In 堕天 (2026-12-29) this named the portrait in the bag and at the smith,
shown at 259×324 where the design has about 184×230, and nothing that was not so. Its hero came out
two thirds as wide as the one in the design, but as tall and in another pose, so that stayed for the
eye.

### Start here

An agent opens a web game right at a screen to put it beside its picture (`--query at=finale`). The user had no such way in and
played whole rounds to see one repaired moment again (2026-12-31). So the daemon keeps every place an agent's check opened the
game at, with its first picture and the plan's pictures it was put beside there (`openings-store.ts`), and the plan's view names
them (`GamePlanView.openings`, `GameScreenView.opensAt`). A seed alone opens the start, so it does not count, and the same place
with other dice is the same place. A screen first reached ten seconds in is not where the parameters lead. Comparisons alone
were not enough: of the games of that day most had one, while their agents had opened up to six places by name.

The user finds them as “Start here”: in the Playtest menu with their pictures, above what the computer plays, and under each
picture of the Plan page. A place without a screen of the plan has the agent's own word for a name (`gameOpeningName`). The game then runs under an address of its own for every start (`gameStartUrl`), so a moment such as the result never
writes into the user's saved game, and is the one the agent saw. A line above the game says where it started and leads back to
the beginning. When the AI changes the game, the same moment is loaded again. Agents are asked for nothing: a game without such
parameters shows no entry, and Godot games have none yet.

### One place to go on

A first-time user (2026-12-30) had four things to press for one step when stage 1 was done: the question under the
reply, a one-time hint, the line above the message box with two buttons, and “a question is waiting” right below the
question. Now one of them asks at a time.

- A question that is still open and has the option that goes on (`offersNextStage`) is the place. Under the last
  stage any open question is, because nothing follows it. `NextStageLine` stays closed, and what it would have said
  stands under the card without a button (`StageCardNote`): what a screen still lacks, or what the AI does first.
  Without such a question the line opens as before.
- A change to the plan that waits for a yes comes first. The card then cannot be sent, and says so.
- The status line leads to a waiting card only while the card is out of sight (`useWaitingCardInView`).
- In a chat that has built no stage, both the card and the line build the next stage right there.
- A turn the user stopped leads on as a finished one does, because the stage is as ready as it was. A failed one does not:
  what went wrong comes first (`turnToGoOnFrom`).
- A plan has one approve button.

### A fresh look

Builders wrote down what their screens still lacked, wrote "Stage complete" and offered to polish it. That happened in ten
builds in a row, and a rule against it changed nothing. So the app sends the stage back to work itself (2026-12-31).

- When the turn that built a stage for the first time ends in the open window, and the stage has a `Screen target:` line, the
  window opens a conversation and sends `renderFreshLookKickoff`. Its agent has not built the game. It plays up to every screen
  that has a picture, lays the whole screen beside it, and repairs what the game lost, the biggest first. It keeps what plays
  better than the picture, and what the plan changed on purpose ([a picture is not always playable](prompt-composition.md#new-game-plan)).
- It leaves how the game plays alone. For a day it also played a whole round by itself and changed what it found too easy or
  dull. In one game that moved the treasures and made digging slower, before the user had played it once. Three of four AI players would
  rather have gone on with that version, three of four would have shown a friend the other one (2026-12-31).
- So that round is the user's to ask for: “Let the AI play a round and improve it” on the same message (`PlayRoundContext`). It
  says first that the game may play differently. The click sends `chat.freshLook.playMessage` in this conversation, as the
  other buttons of the app do (`runtime/chat/app-ask.ts`), so it waits in the queue while the look still works, and it has no
  API or command of its own. It asks whether a whole round gives the feeling the plan promises. A plan that promises calm keeps its
  calm. It is offered once, while the user is trying that stage and no other conversation works on the game.
- It uses `POST /api/projects/:id/game-plan/next-stage-conversation` with `look: true`, or `pixo game plan next-stage --look`.
  The daemon keeps `looks` in the plan's record: `due` when the stage is ready for the first time, `done` once the
  conversation is open. `GameStageView.look` says `due`. A game built before 2026-12-31 has none, and neither does an engine
  the app cannot play.
- The window leaves the conversation in which the stage was reported, so the new one opens with the news: the stage is ready to
  play, a button leads to how to play it, and the words for the agent are folded (`FreshLookMessage`). Two makers had missed the
  moment their game was done (2026-12-31).
- While it works, or the next stage is built, the question at the end of the stage is held and says where the AI is. A message
  written there begins by itself when the other conversation is done, because [the chats of a game take turns](architecture.md#chats-of-one-game-take-turns).
- It waits for the user where they come first: a question about the plan or its art, a queued message, words in the message
  box, or an answer given to go on. Opening a game never starts it. Then the button for
  [what a screen still lacks](#what-a-screen-still-lacks) opens it.
- Nobody typed its first message, so a line under it says that the app wrote it, that the game can be played meanwhile, how
  long it takes and that it can be stopped (`isFreshLookKickoff`).
- Tried on a finished camp (41 minutes) and a finished card duel (33 minutes), without a new picture. Somebody who saw both
  versions without knowing which was newer took the later one on 16 of 16 screens.

### What a screen still lacks

A comparison measures sizes and frames. It cannot say that a town has no wall. So a stage that is
called complete says it, in its section of the plan file under the `Built:` line, one line for each
of its screens that has a picture, the biggest gap first:

```md
Built: The town can be walked through, and everyone in it talks.
Still missing: Town = the wall, the wooden gate, two carts
还缺：商会 = 没有
```

- `gameStageScreenLacks` reads the lines, also when several stand on one line, when they are a list
  below the label, or when they name the picture instead of the screen. A line that names no screen
  counts only in a stage with one screen. `nothing` or `没有` means that nothing is missing.
- `gameStageIsNoted` needs the `Built:` line and one of these for every screen. Until then the stage is
  not ready to try, as without a `Built:` line (`built-note`), and the next turn is told which screens it
  left out. Writing the lines takes no new replay and is no change of the plan. A stage finished before
  2026-12-29 is left alone. One that is finished again after that needs them.
- A line names what the user, with the picture beside the game, would miss or find plainer. What the AI
  added is no gap, and neither is what a later stage brings or that another hero, item or moment shows.
  What differs for a reason goes in the `Built:` note.
- Every building turn is told the names of the screens it has to say something about. It is also
  told which screens of finished stages still lack something, so that it takes off their lines what it brings.
- The lines of the stage at hand go along with every building turn, with the request to look at those screens again
  after the game changed and to take off what is there. In a real build of 2026-12-30 one line went through all later turns word
  for word, long after the game had what it named.
- When a run changed the game, left a line word for word and did not put that screen beside its picture again, the
  daemon marks the line as old (`oldLacks` in the plan record, `lacksOld` in the view). The chat no longer says it. The
  Plan page and `pixo game plan` say that it was missing before the game last changed. A new comparison or a new
  line ends that.
- The AI makes what is missing before it calls the stage complete. If that takes art that nobody has
  approved, it first asks for all of it. After a no, the lines stay as they are and the stage can close.
- The offer of the next stage names the first things that the screen with the biggest gap lacks and says how many
  other screens lack something. Its link opens the Plan page at the stage's screens, where each line stands under its
  picture, the biggest gap first (`gap`). `pixo game plan` prints them too.
- Both places have a button that asks the AI in the chat to add what is missing. It approves no art: the
  AI first says which pictures that takes and how many.
- The app cannot tell whether a line is true. The checker answers for every screen with a picture too.

In 堕天 (2026-12-29) the town had come out without its wall, gate, trees and carts. The AI wrote "the
details of the town are simplified", its project notes said that all approved art was made, and the
user was never asked for more. The first real lines, a few hours later, named the town's gaps and also
everything else that differed, in the order of the plan. The offer showed them all, cut off after four rows, and
never got to the town.

### Moments nobody has seen

Agents called stages complete without having looked at what the player waits for. In the first test round
(2026-12-29) a camp game told its player that everyone grows antlers at the ritual, and the game had none: its check of that
evening never pressed a key of the ritual. So OpenPixo keeps a list of its own.

- `gamePlanMoments` (`packages/contracts/src/api/game-moments.ts`) reads the places and story moments from the
  plan's "The whole game" / "整个游戏", each with its stage: list items, plain lines or a table, in either language. A
  big moment that is a screen of the stage and is left out there is added. A plan without that section has no list, and nothing is said.
- A capture or burst names what it shows: `{"capture":"last","moment":"The launch"}`, or `moment` beside `burst` in a
  player's answer. Without a name only two things count: a picture called exactly like the moment, and a capture put
  beside the one picture the plan names for it. A label such as `boss` alone says nothing.
- The daemon keeps the newest picture of each beside the project's test results (`game/moments-store.ts`), apart from the
  results themselves, which go after ten newer ones. A round counts when it failed, too. Two things do not count: a game
  that `--query` opened on a screen without a key pressed, and a copy of the game from before the turn. Undoing a run
  forgets what later rounds saw.
- Below the pictures of a `--fast` round, `playtest.overview` draws the whole round on one line of time
  (`api/game-course.ts`, `game/course-picture.ts`): what the game says it is doing, every press with the longest pause and the
  longest time with the same keys held marked, and up to five numbers of its state, health first, each from zero. In grey stands the same player's last round in another
  version of the game's code (`game/course-store.ts`, `round-<player>.json` beside the results). `playtest.course` says the
  same in words. It judges nothing. On 2026-12-31 three new games had passed every check, and nobody could lose any of them.
- `pixo game playtest` and `pixo game verify` end with the names of the current stage that nobody has seen, the big moment
  first. `pixo game moments [--json]` (`GET /api/projects/:id/game/moments`) lists all of them, with each picture's
  path and the plan's words below it. It never holds a stage back.
- After a stage the line above the message box, or the note under the question that goes on, names up to three of them to the user, beside what a screen lacks. The line's button
  asks the AI to play to all of them. Under the reply that finished the last stage the line opens for this alone, because nothing
  else would say it there.
- A picture proves that the moment was reached, not that it shows what the plan promises. The app cannot see missing antlers. Whoever opens
  the picture beside the plan's words can.

`pixo game freeze --before-turn` answers "is it easier now?". It copies the game and puts back every file this turn changed, from
the turn's own checkpoint. The same `--player` then plays both, with `--frozen <id>` for the older one. Files in
`checks/` stay as they are now, so a player written this turn can play the older game. Packages stay the installed ones.

### Pictures inside a design document

An HTML or Markdown design attached to a new game often holds its screens as encoded text. The
upload saves pictures of at least 200 px to `references/<document>/` with a `pictures.md` that
says what each shows, and the message names them. A loose document does not stop a starter from
being copied. An `index.html` or any code does.

In the game this came from (2026-12-26), twelve finished screens were given and four were
compared. All four passed while a 260 px frame was drawn 840 px high on five screens. A level
select then passed with every piece repainted a little smaller, before a castle that had lost its
depth of field.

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

- A card stands once in a reply. When the agent repeats a card id, the last complete one counts (`keepLastQuestionForms`). When Antigravity loses its connection inside a reply it writes the whole reply again, and `reply_restarted` takes the broken one back from the stored message and the open chat.
- There is exactly one mechanism for clarifying user intent: the `<question-form>` markdown artifact the model emits inline. `AssistantMessage.tsx` renders `QuestionFormView` directly inside the originating assistant message, and answers flow back as the next user message (`formatFormAnswers` in `packages/contracts/src/artifacts/question-form.ts`, re-exported by `apps/web/src/artifacts/question-form.ts` → `POST /api/runs`). `pixo conversation messages` lists the forms a reply asks and `pixo chat answer` sends the same answer text; it is refused inside an agent run, because the answers are the user's. There is no separate Questions tab or native tool card.
- `<question-form>` is valid on any turn when essential information is missing, and it is how a new game is planned. Its canonical JSON syntax, supported controls and answer contract live in the shared game prompt (`packages/contracts/src/prompts/openpixo-game.ts`). An option may carry `picture`, a project-relative image: the card then shows the pictures to choose from, and an option whose picture cannot be loaded keeps its words. `parseOption` accepts no address outside the project. Do not invent a native question tool or stdin answer path; the stdin side (no `AskUserQuestion` wiring, no tool-result endpoint, steering is the other direction) is in [`apps/daemon/AGENTS.md`](../apps/daemon/AGENTS.md#agent-runtime-conventions).
- `runAskedUserQuestion` in `apps/daemon/src/runtimes/run-artifacts.ts` powers the `run_finished.asked_user_question` analytics signal by scanning the run's streamed text for a complete renderable question form (reassembled across `text_delta` chunks), not by detecting any tool call.
