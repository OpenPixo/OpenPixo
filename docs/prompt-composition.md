# Prompt composition

OpenPixo has one prompt composer: `composeOpenPixoGamePrompt` in
`packages/contracts/src/prompts/openpixo-game.ts`. The legacy designer charter,
metadata-driven design workflows and slim/classic switches have been removed. A
new game is planned in chat first; see [New game plan](#new-game-plan). The user's
own coding agents get shorter instructions: [the lean rules](#the-lean-rules).

## Project coverage and working directory

Template creation, folder import and managed-project creation all supply a real
workspace. The daemon resolves that folder before composition and passes the
same working directory it uses for the agent process. Existing managed projects
without `metadata.baseDir` also use the game composer. Runs without a selected
project use the runtime working directory. An unknown engine asks the agent to
inspect project files; it does not select a second prompt path.

This changes no project metadata or storage layout. All data paths remain governed
by the root [Daemon data directory contract](../AGENTS.md#daemon-data-directory-contract).

## Inputs and order

The shared composer renders base behavior, the essential-question contract,
read-only skill guidance for tool-capable runs, engine profile, project art style, game setup, the
user's game experience, game plan, game shape, game media, asset recipes, verification, waiting and workers, runtime planning notes, user/project
instructions, skills, plugin context and active stages. Optional blocks are omitted when absent.
While a new game is being planned, the engine profile is omitted until an engine is known, and
the recipe and verification blocks are omitted because the host refuses that work.

Each asset recipe entry includes its [catalogue verification state](../apps/daemon/src/recipes/catalog.ts).
For a model-backed recipe, the first status line in its `evals/README.md` must
record a real-provider pass as `Status: passed (0.1.0)` or `Status: verified (0.1.0)`,
using the exact version in `pixo.json`. A version change leaves the earlier evidence
intact. Only verified recipes appear in the recommended group. The agent can still
see unverified recipes in the catalogue and must explain their status before spending. Local tools
can use `Status: passed: local tool` because their [offline tests](../apps/daemon/tests/recipes/local-tools.test.ts)
exercise the bundled manifests directly.

On an approved game built from the plain Phaser or Godot 2D starter, the daemon
reserves up to two of the 22 recipe entries for compatible genre briefs. It
matches the stored genre, perspective, template and engine, then checks any
world layout, combat and progression choices against the brief. It never infers
the genre from the latest message. Kits already supply their own systems. A
matching brief is optional reading via `pixo recipe show` for rules and checks
that fit the approved plan. Running a starter would start a separate agent run.

`apps/daemon/src/game/prompt.ts` adds only daemon facts: the engine profile with its
tools resolved for this run, the resolved project art style, the model catalogue from `game/media-contract.ts`, and the evidence-backed plan-tool note from
`runtimes/plan-tool-note.ts`. The catalogue is filtered to what can run in this run: connected
providers, the Codex image source, and hosted images, audio and 3D models only when this project's art budget can pay
(see [Art budget](#art-budget)). The
shared media text lives in
`packages/contracts/src/prompts/media-contract.ts`; callers without a registry
use its CLI model-discovery guidance. BYOK through OpenCode receives the same
tool-capable game prompt and media policy. A plain text-only provider receives
explicit tool/filesystem limits and no dispatcher, recipe, verification or native
planning-tool instructions.

## Language and experience

`renderLanguageRule` (in the base rules) says everything the user reads is in the user's language:
replies, form copy, step and stage labels, plans and summaries. Until the user writes in another
language that is the UI locale, Simplified Chinese for `zh-CN`. The prompt, Game setup values and
tool output are English for the host, so the rule says they are no language signal and setup values
are translated when shown. The per-turn follow-up protocol restates the locale for resumed turns.

`GameProjectPromptInput.gameExperience` is app config `gameExperience` (`first`, `some`,
`experienced`), passed by `composeDaemonSystemPrompt`. It renders `## Who you are helping` after Game
setup; a first-timer gets plain words, explained terms, concrete examples, smaller steps and no
engine jargon. Absent (not asked yet) renders nothing. It is a stable input in the `instructions` section.

The execution mode keeps its existing wire identifier `design`; it now means
authorized project work. `chat` answers conversational questions without a design
brief. `plan` inspects and proposes work, waiting for execution authorization, and
the host keeps a `plan` turn read-only (`runtimes/read-only-turn.ts`).

## Project skills and progressive disclosure

Enabled project skills are advertised by the pure `renderProjectSkillIndex` in
`packages/contracts/src/prompts/skill-index.ts`, called by the daemon after skill
staging. Each line contains the skill id, display name, one-line description,
literal trigger phrases and the staged `SKILL.md` path. Before matching work,
the agent reads that file and the relevant companion files and names the skill
it used. Enabling a skill does not inline its complete workflow on every turn.

A project does not have to enable anything. `selectDefaultProjectSkills`
(`apps/daemon/src/game/default-skills.ts`) adds index lines for the functional skills that
fit the project's engine (`pixo.engines` in the skill's frontmatter; no field means any
engine, and an unknown engine rules nothing out), minus what the user switched off in
Settings (`disabledSkills`) and what the project added, switched off or selected itself.
A built-in skill must be `mode: utility`, because anything else depends on a tool
OpenPixo does not provide. Default skills are index lines only: text-only providers do
not get them, and one that could not be copied is left out because the agent could not
read it. They stay out of
`activeSkillDirs`, which also becomes each runtime's extra read access. The bundled
`skills/` tree as a whole is never granted (`resolveChatExtraAllowedDirs`): Antigravity
lists every granted folder to its model, and in the 2026-12-17 毒茶 run it read skills the
project never enabled from the OpenPixo checkout, then used the checkout's own CLI and Electron.

The built-in index is filtered by engine. During new-game planning it includes only
`game-design-doc`, `game-flow-review` and `game-key-image` when available.
The actual cost depends on the staged skills.

A skill whose full text is in the prompt never gets read, so the daemon reports it:
`skills_loaded` (`skillIds`) goes out once before the agent starts, for explicit
selections, plugin-bound skills and a text-only provider's inline fallback. A skill the agent reads shows in its
tool calls. The chat combines the two (`runtime/chat/turn-skills.ts`); see
`specs/current/chat-inline-assets-and-run-status.md`.

The daemon copies every enabled, default or explicitly selected skill into the effective
working directory's `.pixo-skills/` tree before spawning Codex, Claude Code,
OpenCode or BYOK OpenCode. A copy that still matches its source is left alone, and a
`.gitignore` inside the tree keeps it out of the `git status` of an imported folder.
Index paths come from successful staging results,
including the actual hashed alias segment. A refused or failed copy uses the
source `SKILL.md` as an absolute fallback, with the existing runtime read-access
policy. Companion paths resolve from the skill directory. These staging aliases
are workspace resources governed by the root data-directory contract's exception.

A read-only turn copies nothing, so it lists each skill under the path its copy would have.
The planning tool's `read` action opens the Markdown files of those skills, and no others,
from where they are installed (`planSkillPaths` and `planSkillsFile` in
`apps/daemon/src/runtimes/read-only-turn.ts`). On a runtime without that tool default skills are
left out. From 1.1.0 to 1.1.2 every planning turn went without: the prompt named the skills,
and no agent could list or open one (2026-12-23).

Explicit `skillId`, `skillIds` and plugin-bound selections keep their complete
bodies in the game prompt; automatic context does not duplicate those canonical skill ids or directories.
Because they cost their full text every time, they stay narrow (2026-11-11): a skill picked with `@` in the
composer rides that one message's `skillIds` and is not written into the project; a project's own `skillId`
shows above the composer as an "every message" chip the user can remove (`pixo project skill <id> --clear`);
and a code recipe run sends only the recipe skills that fit the project's engine (`skillFitsEngine` in
`game/default-skills.ts`), leaving the project's enabled skills to the index.
For tool-capable runs nothing else is added: the daemon does not match the user's
message against skills (2026-11-15). The agent chooses from the index by description,
with trigger phrases listed as examples, and can read a skill partway through a task,
which an up-front match could not. This is how other agent tools route skills, and it
keeps a chance word ("add spikes") from loading a workflow nobody asked for.

The index participates in the stable prompt fingerprint and its skills section.
Completion, follow-up and focus markers retain their separate per-turn host
contract.

A `plain` text-only provider gets inline enabled workflows instead of file-reading
instructions, capped at 32 KiB of UTF-8 including headings and a truncation note.
Truncation preserves Unicode boundaries. Explicit selections remain full and
precede this fallback. The prompt states that companion files are unavailable.

The existing project extensions API (also used by `pixo extensions list --json`)
returns `contextCost`: index-line and full-body bytes plus approximate token counts
using UTF-8 bytes divided by four. The Extensions panel displays both for enabled
skills. These per-skill estimates exclude the shared heading and companion files
and are not a provider tokenizer.

## Project art style input

`GameProjectPromptInput.artStyle` is an explicit optional
`ProjectArtStylePromptInput` containing `id`, localized `title`, `prompt`,
`negativePrompt`, optional `palette`, and optional `constraints`. The daemon
resolves the project's selected style before calling the shared composer; the
composer performs no catalogue lookup, filesystem access or data-path inference.
An absent or null style omits the block.

The `Project art style` block follows the engine profile and precedes the game
media contract. Owner decision (2026-11-16): a style is a starting point, never a
limit on the look. Until the user sets the look, the block states the style's
positive and negative descriptions, palette, pixel size, outline, background and
resolution, says the style samples are made with it, and tells tool-capable runs
that the host adds it to image requests on its own (no `--style`). Once
`projectHasUserArtDirection` (`api/styles.ts`) holds, meaning a picked style reference
(`metadata.styleReference`) or written direction or reference images in Game setup,
the daemon passes the style with `advisory: true` and the block names it as the
starting style: its notes are offered where they fit the user's direction, the user's
direction and the chosen reference win, and `--style <id>` is only for when the user
asks for that look. Text-only runs receive the visual facts without tool-command
instructions. Code-only recipes ignore art styles.

The installed style and the [automatic style image](hosted-media-and-art-budget.md#reuse-a-style-image-for-game-art)
are separate. Saving a sample during planning records an advisory image. Tool-capable
runs check `pixo style get "$PIXO_PROJECT_ID" --json` before generating art.
Only `autoReference: true` tells them the host will attach `referenceImage` to
supported requests. They keep explicit subject inputs and omit the duplicate
style image. The user alone controls automatic reuse.

Style selection and style content are stable prompt inputs. Changing either
changes the composed stable prefix and its fingerprint. Completion, follow-up
and focus markers remain outside that cached prefix in the per-turn host protocol.

## Game setup input

`GameProjectPromptInput.gameSetup` is the explicit optional `GameProjectSetup`
from `packages/contracts/src/api/game-setup.ts`: title and studio, genre, perspective,
optional world, combat and progression choices (`architecture`),
pitch (the start of a long idea; the first message has all of it), similar games, player modes, the game's size (`scope`: quick, crafted or long),
release answers, target platforms,
art direction (who makes the art, installed style id or up to three looks to compare, written direction, palette, pixel grid,
project-relative reference images, style-sample request), the user's own design
documents (`documents`, project-relative), base resolution and
scaling, control schemes and free-text notes. The new-game popups, `pixo project
create-game` setup flags and `GET/PUT /api/projects/:id/game-setup` (also `pixo
project game-setup`) store it as `metadata.gameSetup`; the daemon passes it
through `gamePromptProjectInputs` in `apps/daemon/src/game/prompt.ts`. The
composer does no lookup and renders only answered fields. An absent setup omits
the block.

World, combat and progression are independent choices. Unset fields stay open.
[planGameArt](../packages/contracts/src/api/game-art-plan.ts) suggests assets,
animations and visual checks for the chosen view and systems. For example, a
2D isometric view needs matching tile angles and ground contacts, while a
3D isometric view needs consistent mesh footprints and checks for occlusion.
The suggestions start no generation jobs and authorize no spending.

[planGameComposition](../packages/contracts/src/api/game-composition.ts) derives
helper ids and observable checks independently. A persistent progression choice
calls for saving and reloading test progress even when no helper is copied.
Use the checks for the current stage and report what the input changed.
If the host cannot drive real input or the outcome is unknown, report the loop
as untested and give a manual check. A screenshot alone cannot prove playability.

The plan illustrates the agreed combination in the first minute
and the art samples keep its camera angle. In a 2D isometric build, simulation
uses world coordinates and screen input uses the inverse of the drawing projection.
A 3D isometric build uses an angled orthographic camera and a ray to pick a
surface. An isometric board game keeps its rules in grid coordinates. The
playtest selects cells at opposite edges and checks which cell responds.
For a stage that implements these features, tool-capable runs check targeting and
depth with input, trigger an active ability, or verify the effect of an equipped
item or a temporary upgrade, as applicable.

Owner decision (2026-11-09): the new-game dialog no longer asks where a game is sold.
A new setup's release answers are only `languages` (the UI language plus English by
default) and, for a long project, `steamLater` ("put it on Steam later"). Stores,
desktop systems, Steam App ID and features, first milestone, playtime and price still
render when an older setup, the CLI or a setup file has them. Steam is named only
when `steamLater` is set or a stored setup sells on Steam.

The `Game setup` block follows `Project art style` and precedes the game media
contract. It tells the agent these are the user's requirements and to configure
the engine to match before building features. A chosen style id is also written
to `metadata.artStyleId`, so the existing art-style block carries the style's
content; the setup block only names the id. Text-only runs keep the facts but not
the "open the reference images" tool instruction. More than eight pictures of one
folder are named by that folder. Documents are to be read to the end while planning,
the main one when there are several; after approval the plan wins where they differ.

The block ends with what those answers ask of the build from the first scene
(`renderReleaseRequirements`), because retrofitting it costs far more than starting with it:
string tables and fonts for more than one language; for a desktop store, a desktop build,
a settings screen and per-user saves; for Steam Deck, Valve's controller, resolution and text
rules; for Steam, when to do Steamworks work and tracking generated assets for its AI
disclosure; for `steamLater` without a Steam store, per-user saves and room for a
desktop build, with Steamworks left until the user asks. A setup that answers none of
this renders as it did before.

Setup content is a stable input attributed to the `project` section of
`runtimes/stable-prompt-sections.ts`. The first agent turn after the wizard is an
ordinary user message (the web `kickoffPrompt`), not prompt text. It asks for the open questions
only and then the plan.

While the plan is pending the block takes the setup answers as decided. The agent says what it took
from them, and what the user says in chat wins. A style's own palette renders as a suggestion; only a palette
the user set (Game setup or chat) is a requirement.

## New game plan

Owner decision: every new project is planned in chat before work starts.
`GameProjectPromptInput.gamePlan` carries `metadata.gamePlan`'s status plus daemon
facts: engines this machine can run (`gameEngineOptions` in `apps/daemon/src/game/plan.ts`)
and the installed art styles. The composer does no lookup.

While `status` is `planning`, the `New game plan` block follows `Game setup` and says what the
approval is, how to ask, what to settle (Gameplay 玩法, Size, Look 画风, Engine 引擎) and what the written
Plan 计划 holds. It is one short conversation without numbered steps. The approval is the one confirmation, so
no question only asks whether something is right, and once nothing is open the reply is the plan. This
replaces the five confirmed steps of 2026-11-10 ([why](game-planning.md#planning-in-chat)).

- Gameplay covers the second-to-second actions, what the player is after, how it can go wrong and what makes it fun.
  A run that can read files is told to read `game-design-doc`'s `references/design-lenses.md` before its first
  form and may offer a twist from it as an option there (2026-12-02: linked only from the skill, Flash
  never opened it in planning).
- A design document the user brings is read to its end before the first planning reply, and the agent
  says so when it could not (`prompts/game-design-document.ts`, 2026-12-27). The planning tool returns
  [a long file in parts](game-planning.md#reading-a-design-document).
- A picture of a screen the user gave is the look, and is looked at as that screen in play before the plan: what moves over
  what, what can't be read or hit, what is missing, what can't happen as painted. The plan names each change with its reason
  above the notes and keeps the look (`GAME_PICTURE_IN_PLAY`, 2026-12-31: a picture is not always playable, and a build either
  copied its fault or changed it without a word).
- The agent works out what the idea asks of the player and why to play again, without asking. The written plan
  gives the engine a line of its own and names the finishing parts, and the last build stage builds
  and checks them and rewrites `README.md` for this game. See
  [planning in chat](game-planning.md#planning-in-chat).
- `gameIs3d` decides what is said about characters: by the saved view, else by the starter the approved
  plan names, else by the project's own (`templateId`, or Three.js). A 3D plan says how characters and props are made, and a 3D build is told to
  draw no pose or walk sheets. `hd-2d` keeps the sprite rules.
- A view the user left open is printed as not decided and follows from how the game plays. The user's own words
  about it win over the starter the project was made with.
- A number or size the user gave is the finished game: the stages lead there, and the agent never
  recommends less (2026-12-25: "ten rooms" was planned as five).
- When listed, [game-flow-review](../skills/game-flow-review/SKILL.md) informs the
  first minute, the content of style samples and the screen states in the plan.
  The shared prompt covers existing games and approved stages too. It scopes the
  review to the affected flow and checks shared values against the controls and
  displays they drive. Tool-free prompts keep the screen-content guidance without
  asking the model to read a skill file. See [reviewing player flow](game-planning.md#reviewing-player-flow).
- The same shared prompt sends existing games and approved stages to
  [game-feel-juice](../skills/game-feel-juice/SKILL.md) and its reward file before they build a
  jackpot, rare find or other moment the player should remember, and gives the biggest one its
  own step. On 2026-12-22 a build whose brief centred on a jackpot never opened the skill: its
  description offered it only for tuning existing events and no prompt named it.
- Two more lines there name [turn-based-rules](../skills/turn-based-rules/SKILL.md) before the rules
  of a card, match, merge, tactics, puzzle or auto-battle game are written, and
  [game-feel-review](../skills/game-feel-review/SKILL.md) before a stage with a fight or a big moment is called
  done. Both stay out of planning and text-only prompts. The review records bursts of frames
  because still screenshots passed a game whose merge vanished in a single frame (2026-12-22).
- The look is shown as 2-3 small style samples of the agreed game (`concept/style-<n>.png`) and the user
  picks one or asks for changes; the pick is the style reference the plan names. How they are paid is said once, by
  `planningMediaContract`, for the models this run really has: own tools use no OpenPixo credits,
  budget-paid ones cost about `ART_BUDGET_ESTIMATE_CREDITS.image` each. With no model the agent offers a
  planning budget card only while the user can set or raise a budget (`artBudgetUnset`, see
  [Art budget](#art-budget)); otherwise it describes styles in words with
  concrete differences in rendering, lighting and composition. Planning images have no count (owner, 2026-11-20): the user may ask for as
  many rounds as they like, and paid ones are bounded by their art budget.
- The engine is one sentence, not a question, when it is chosen and ready. A missing
  tool is raised and the user asked to install it or switch, with the starters that run here. While the
  view is open, the plain starters with a view this one lacks are listed too: when the game does not fit
  the project's starter, the agent takes one of those and the plan names it on an `Engine:` line. An unchosen
  engine is taken only from the ready ones, and only an experienced user is asked about it. A quick game prefers Phaser when a ready Phaser
  starter fits the view and gameplay.
- The approve button exists only while the latest reply is the complete plan, so the agent answers a question or a
  yes in chat in a line or two and gives the complete plan again.
- What each screen shows and lets the player do belongs in the plan. Pixel sizes, file names and version
  numbers are left to the build, except for an experienced user.
- `planArt` (`gamePlanArtFacts`) carries two facts from the model catalogue into the plan's art list: whether the
  pictures would be paid with credits, and whether a moving character's directions are drawn on sheets, up to 16 frames each (never when credits pay,
  because the budget covers the hosted clip too). The plan mentions credits only in the first case. It is its own input because a run without the planning tool gets no media section.
- The plan, short and in plain words, lists 3-6 build stages: stage 1 is the smallest playable
  core loop, and each says what the user can try at its end, which screens it adds and which art it
  needs. A stage opens with a short name on a line of its own (`Stage 1: <short name>`), which
  becomes its title and part of its label, and the rest stands below it. A stage that needs
  pictures ends with their number on its own line (`Pictures: 8` or `图片：8`), so a later change
  that needs more can be seen. What follows the last stage has a heading of its own, or it would
  be read as part of that stage. Every screen the style reference does not show gets its own layout image, counted in the
  art (a text-only run writes a short layout in words instead). 2026-12-06, 暗影锻炉: the battle
  screen built from a concept image looked like a mobile game, while the bag and forge screens,
  built from element lists, came out as webpages.

A quick game (`gameSetup.scope === 'quick'`) keeps every step, each short: 2 samples and 3 stages.
The block also tells the agent not to ask where the game is sold, which systems or its price.

The engine profile a run states has its tools resolved for that run
(`promptEngineProfile` in `apps/daemon/src/game/prompt.ts`): a new game is detected
from its folder, and a stored profile keeps its detection but re-resolves each tool
with the configured engine paths. When a tool is missing, the engine block tells the
agent to say so plainly and wait for the user to install it, locate it in Settings or
switch engine before building anything that needs it. Settings has a path for Godot, Unity
and Cocos Creator only; for any other tool the agent asks for a restart after installing.
A package manager the game names but the computer lacks (pnpm, yarn, bun) is not missing
while npm is there: npm stands in for it everywhere (`standInPackageManager`), the app brings
npm, and the engine block tells the agent to use it and never ask for the other one. Before approval the agent makes only the style samples of the art step.
The prompt includes an image-only catalogue and structured `pixo_plan` actions
for samples, style and inspection. Shell examples, asset production guidance
and cloud tool commands appear only after approval.

The agent cannot end planning. It asks the user to press the approve button
(`GAME_PLAN_APPROVE_LABELS`, shared with the UI wording), and `Plan mode` is forced
for the run regardless of the client's mode. Approval requires the exact message ID and full text of
the successful proposal the user saw. A complete proposal includes consecutive stages
and an explicit final line as documented in [Game planning](game-planning.md#planning-in-chat).
The daemon rejects oversize proposals. It stores the plan without host markup as
`metadata.gamePlan.approvedPlan` (`approvedPlanText` in `apps/daemon/src/game/plan.ts`). The
transcript a fresh session is seeded with can drop it (another agent's turns cut it, a long message
is truncated), so the approved block quotes it in `<approved-plan>`; a plan approved before this
falls back to "your last message before their approval".

An approved plan with numbered stages is also [a file in the game's folder](game-planning.md#the-plan-file).
`gamePlan.planFile` says so, and `approvedPlan` is then the plan as it was when the agent's
session began, without what waits for the user's yes. The daemon keeps that copy for each
conversation and agent, so an edit of the plan does not change the cached prefix. The block adds
`renderGamePlanFileRules`: edit the file first when the user asks for a change, ask before an idea
of your own, and write the stage's `Built:` line and
[what each screen still lacks](game-planning.md#what-a-screen-still-lacks) before calling it complete. A Plan mode turn with
the planning tool gets only the part about editing (`renderGamePlanEditRules`). Without a plan file
(a plan without numbered stages, a text-only provider) the block keeps its own words: the stage
comes from the last label in the conversation, and later changes in chat win over the plan.

After approval the block says to build one stage per turn: start with the stage label ("阶段 1 /
共 4：能玩的最小版本") that the turn's "Game plan" note gives, build only that stage, verify it (in an engine without
`pixo game playtest` the user's own try is the check, and a first build turn that has no engine yet is
told so for both kinds), say exactly how to try it, end with a `<question-form>` to go on or change
something, and never start the next stage before the user says so. Before writing a screen the
style reference does not show, it makes that screen's layout image with the stage's art
(`game-key-image` step 6), builds the screen to match it, checks it with `game verify --screenshot
--compare <image>` and names the image in the project notes. In a 2D Phaser or Godot game it cuts that image into the
parts the screen is built from ([picture-parts.md](picture-parts.md)), and pictures each later moment (won, lost,
paused) before building it. Before generating art it lists
what it will make (and the credits, when budget-paid) and waits for the user's OK. The starters
follow while no engine exists, or when the approved plan names another starter than the project's own
(`plannedStarters`): `pixo game scaffold` then [replaces it](game-planning.md#plan-state-and-the-gate). Which of two engines
a line asks for ("from A to B", "A, not B") is for the agent to read: it gets both facts and no order. Every starter copied
in is noted in `metadata.gamePlan.starters` with what the plan in force said of the engine then (`planEngineLines`). Nothing
is offered while the plan still says that. Undoing a swap, or undoing that undo, brings the starter of that time back with its
files (`restoreGameStateWith`), so a swap can be made again. When somebody
has changed the old starter, the command refuses and the agent asks the user before it replaces anything by hand. Both planning and building use the same catalogue
filter. The composer matches the saved genre with `gameGenreId` and checks view and
systems with `gameTemplateMatchesSetup`. Engines whose starters all conflict drop
out of the list. Installed engines without a starter keep their explicit label.
When Unity is among them, the block adds how to create the project with the Unity CLI
(`unity projects create <Name> --path .`). The CLI refuses an existing folder, so the
project goes in a subfolder, which engine detection reads. The block also tells the
agent to hand license failures to the user and to stay out of the Editor logs the CLI
writes, which contain the Unity account's access token.
If there are no compatible choices, the agent explains the mismatch and asks how
to proceed. A starter whose `template.json` lists `genres` is labelled as a kit
with its view and systems. The approved plan, with the changes the user made to it, takes
priority over the kit defaults. The block also says to read a root
`README.md` before the first change, because starters and kits map what they already have there. The status and the recorded plan are stable inputs attributed to
the `project` section, so approval resends the instructions to a resumed session.

A stage starts in a fresh conversation of the same project from the plan approval button, from
“go on” in the question that ends a stage (the prompt gives that option the value `next-stage`),
from the next-stage line (`components/chat/NextStageLine.tsx`, `runtime/chat/next-stage.ts`) or
from “Go on” in the Plan panel. A stage that was just built first gets [a fresh look](game-planning.md#a-fresh-look) the same way. All call `POST /api/projects/:id/game-plan/next-stage-conversation`
(`pixo game plan next-stage --from <id>`). The daemon's record says which stage comes next. The
current one has to be ready to try (its completion line, its `Built:` line in the plan file, a
passing input replay where the engine has one and any required visual comparison) or marked finished
by the user. Opening the conversation changes nothing in that record. A plan without numbered stages
has none, so there stage 1 needs the approved turn, and a later stage needs the label and
completion line of the conversation's latest successful reply. The new conversation's
first message, from `renderNextStageKickoff`, names the stage and says the earlier ones are built and
confirmed. The plan and the project notes reach the new conversation as they reach every run. The
daemon keeps how far each stage is, and the "Game plan" note repeats it.

`renderGamePlanTurnNote` restates the step or stage label and the user's language in the
per-turn slice beside the art budget note. It is static per status, but a resumed session is not
sent the stable prompt again, and these are the rules the user notices when they slip. Beside a
"Game plan" note it is shorter: only that note knows the stage, whether the reply takes a label and
how the engine is checked.

For a plan file `renderGamePlanProgressNote` adds the "Game plan" note to the same slice, outside
the cached prefix. It gives the current stage with its exact label and what is still missing, what
changed in the plan since the conversation's copy, and what waits for the user's yes and must not
be built. When only the `Built:` line is missing it asks for that line and no new replay. For the last
stage it says that the user marks it finished on the Plan page. It names what was agreed for the stage the user is trying and is not built yet, to be
built before the next stage, and what was taken back or undone. It also says when another
conversation is building, when the file was edited outside a turn, when an edit left it unreadable,
and how a turn that cannot write files changes the plan. A turn that must not build gets no order to
build: no label, no completion line. The note goes out with every turn, so it is kept short:
a line per fact, and at most 1,500 characters of changed text, with the rest named and read in the
file. A Plan mode turn gets the plan for reference, the note, the rules for editing the plan and no
build rules.

A project with no `gamePlan` (an imported game, a project from before the rule, a
caller that opted out with `skipDiscoveryBrief`) gets no block and proceeds on
reasonable assumptions. See [game-planning.md](game-planning.md#plan-state-and-the-gate) for the
state, approval and enforcement rules.

## Art budget

The user sets the art budget independently of the plan. An agent may spend up to
that amount on hosted images, audio and 3D models (`game/art-budget.ts`, `routes/art-budget.ts`).
While a project has a budget with credits left and the user is signed in,
`game/media-contract.ts` adds the hosted image, audio and 3D models after every own tool and the media contract
states the rules, audio's limits included. That is a stable input: it moves only when hosted models come or go.

The figures change with every image, so `renderArtBudgetTurnNote` sends them in the per-turn slice with
the host protocol markers, never in the cached prefix. When the budget is used up the note replaces the
"no image model" sentence, because the honest next step is raising the budget. While planning, a used-up budget
counts as unset, so the media section offers the card that raises it. For pictures paid with credits the plan block asks for
an estimate of images and credits, and says the user sets the budget on the art budget line.

Owner decision (2026-11-10): a budget the user saves before approval (the art budget line's Save
button, `pixo game plan budget`) pays for planning's style samples. The plan gate still allows a
planning agent only images, with no count since 2026-11-20, and
`prepareAgentHostedRequest` refuses hosted audio and 3D until approval. No agent path sets a budget.
In a new game with an approved plan, the budget caps spending but is not consent for each piece:
the agent lists the art it will make (and its credits) and waits for the user's OK.

Owner decision (2026-11-11): each project has a spending mode, `ask` (the default) or `auto`
(`ArtSpendingMode` in `api/art-budget.ts`). In `ask` mode the host pays only for art the user
approved on an art card: the agent ends its reply with `<art-request credits="N">` (syntax and parser
in `api/art-request.ts`, taught by "Asking before spending" in the media contract), the chat draws it
with an Approve button, and the click calls `POST /api/projects/:id/art-budget/approve`, which refuses
an agent's token. One approval pays one run at a time, the first that spends from it, up to N and within
the budget; when that run could not finish the list, the rest carries over and the next turn's note says
to finish it without a new card. A refused request gets the `approve-art` next step, which tells the agent to end with a card
rather than report an error. Planning samples draw from the budget directly. Any card shown while planning can set the budget but cannot approve build spending. In `auto` mode the agent says what
it is making and makes it within the budget. The mode and any open approval travel in the per-turn note
(`renderArtBudgetTurnNote`'s `spending`); the card rules are stable text, present whenever something
is paid from the budget. Image recipes run by an agent may be paid from the budget too, one candidate by
default, each candidate priced and reserved like an image before the run starts.

## Agent image model

The user picks the image model the agent makes art with apart from the chat agent: app config
`agentImageModel` (Settings → media, the composer's 生图 chip, `pixo config set agentImageModel <id|auto>`;
`GET /api/media/agent-image-models` and `pixo media image-models` list the choices). Absent means automatic,
today's order: Codex when signed in, then the first own text-to-image model, then hosted images when the art
budget can pay. The daemon reads the pref for every run and passes it to `composeGameSystemPrompt` as
`agentImageModel`, a stable input attributed to the `media` section. `gameMediaModelCatalog` makes it the
`defaultImageModel` when it can run here, ahead of a BYOK provider's own image default; a model the user names in
chat still wins. A hosted pick runs only when the art budget can pay, so it opens no spend path around the budget.
A pick that cannot run (`not-connected`, `needs-art-budget`, `unknown-model`) falls back to automatic, and the
media contract gives the agent one sentence per reason to tell the user. Writes refuse an id that is not a
text-to-image model of this version; reads keep a saved id a later version dropped, so runs report it instead of
breaking.

## Looking at images (hosted agent)

Owner decision (2026-11-15): the OpenPixo-credits agent does not receive pictures in its
conversation. A picture there is sent again with every request, and keeping only the newest
ones (`openpixo-agent/inline-images.ts`) broke the prompt cache each time an old one was
dropped. When `openpixoAgentUsesImageViewer` (`openpixo-agent/runtime.ts`) holds (the cloud
offers `OPENPIXO_AGENT_IMAGE_VIEWER_MODEL` and lists it as reading images, and the run is not on
that model) and the run has a tool token, the daemon declares the model text only to OpenCode
and passes `GameProjectPromptInput.imageLook`. The composer then adds `## Looking at images`
after the game shape: the agent asks `pixo look <path> --question "…"` one question about one
image, and the "if you can view images" wording elsewhere counts a look as viewing. It is a stable
input attributed to the `runtime` section. Without it the prompt is unchanged, so a cloud that
still lists the viewer as text only keeps sending pictures to a model that reads them.

`POST /api/tools/look` (`routes/image-look.ts`, `openpixo-agent/look.ts`) takes only a hosted run's
tool token, reads a project file, a verification image or a staged recipe candidate of that game,
fits it like the agent's own pictures and sends it with the question through the run's gateway
state, so its usage joins the run's hosted totals and out of credits fails the run as usual.
Once the cloud lists a tool with id `look`, the route sends the question and image to that tool
instead, and the look instructions live in the cloud; an older cloud still gets the app's own body.
When the cloud refuses the viewer's model, Flash answers the look with the app's own body and the run goes on.

## Cloud skills, cloud tools and the run context tag (hosted agent)

Owner decision (2026-11-23): OpenPixo may write skills, tools and instructions that stay in its
private cloud and are used only on runs with OpenPixo's hosted models. Local skills are unchanged.

- **Cloud skills** (`cloud-skills/service.ts`) are downloaded for any signed-in account into
  `RUNTIME_DATA_DIR/cloud-skills/`, outside the skill roots, so Settings never edits them. On a hosted
  run, `selectDefaultProjectSkills` adds them (`cloud`) to the default index after the local skills;
  a local skill with the same id wins. They are indexed like any other skill: one line each, the
  file read only when a task needs it.
- **Cloud tools** are listed by the cloud. A hosted run with a tool token gets
  `GameProjectPromptInput.cloudTools`, and the composer adds `## Cloud tools` after the look block,
  one line per tool, sorted (`look` is left out: it has its own block). It is a stable input attributed
  to the `runtime` section. `pixo tool <id>` calls `POST /api/tools/cloud`, which answers in a few lines
  on the run's credits.
- **Run context tag:** the daemon gateway sends every agent request of a hosted run with
  `x-openpixo-context: engine=<id>; phase=planning|building` (`agentRunContext`), fixed for the run.
  The cloud may add its own instructions for that engine and phase to the system prompt; they never
  pass through the app. Because the tag only changes between runs, the prompt cache holds within one.

## OpenCode system prompt and step limit (hosted agent)

OpenCode opens every request with a system prompt it picks by model id; the composed game prompt is the
user message. A model whose id names no family OpenCode knows (Flash, GLM and other non-GPT, non-Claude
hosted models) got OpenCode's terminal default, which says "fewer than 4 lines", "One word answers are
best", no preamble and "After working on a file, just stop". Owner report, 2026-11-15: a one-line menu
request on Flash ran 18 minutes and 77 requests without a word in the chat, and every Flash run on record
spoke only after its last tool call.

`runtimes/opencode-build-agent.ts` sets the hosted run's `agent.build` (the agent `opencode run` uses)
through `buildOpenPixoAgentOpenCodeConfig`. Both levers are OpenCode's own:

- `prompt` replaces the model-family prompt only where OpenCode 1.18.35 would use its default
  (`openCodeUsesDefaultPrompt` mirrors its selection; re-check it when the pinned version moves).
  `OPENPIXO_OPENCODE_AGENT_PROMPT` keeps the default's working rules and asks for a line before the first
  tool call, a line at least every 8 tool calls, work sized to the request and a reply as soon as it is
  done. It keeps the default's limit on proactiveness, made concrete: change only what was asked, no
  extra effects, shortcuts or screens, test only the changed part, save no screenshots or scripts into
  the project (dropping that section let a menu redo add petals and a hotkey, 2026-11-16). GPT and
  Claude models keep OpenCode's prompt for them; the GPT-6 one already asks for progress updates.
- `steps` (`OPENCODE_BUILD_AGENT_STEPS`, 50) caps the model requests of one turn. On the last one
  OpenCode turns tools off and asks for what is done, what is left and what to do next; "continue"
  resumes the cached session. A long build stage can need that word.

The shared verification block also says to size the checking to the request (one verify and one look for
a small change, ideas in the reply, test only the changed part, one-off playtest scripts on stdin), the
look block says a look decides something rather than hunts for polish, the base rules forbid unrequested
features, and the project-notes rule says notes describe the game, not a checklist, evidence or history
(agent-written notes that prescribed a full menu playtest made each later turn repeat it); those apply to
every runtime. `json-event-stream.ts` starts each OpenCode text part on its own paragraph, because the
reply joins the parts and progress lines otherwise run together. `openpixo-agent-prompt-cache.test.ts` runs the real binary to
show Flash receives the OpenPixo prompt and stops at the limit.

Speed, 2026-11-16. A Flash step's own model time is often one or two seconds, so fixed costs set the pace:

- Every bundled OpenCode run gets `snapshot: false` (`openCodeRunExtraConfig`). OpenCode otherwise
  records the whole working tree in a private git repository before and after each model step, about
  1.2 s each in a game folder with art, for its own undo and revert, which OpenPixo never calls. The
  same real-binary test runs 50 steps in 29 s instead of 99 s, and checks no snapshot store appears.
- Visual evaluation targets 60–90 seconds for one comparison and a short replay of the changed
  interaction. The agent shows the playable preview first. The web capture and command deadlines
  bound individual runs. The prompt discourages additional vision calls and asks the agent to
  identify unverified work when time runs out. Web mode can use an installed Chrome, Edge or
  Playwright Chromium in an isolated context when the desktop capture host is absent.
- Every bundled OpenCode run caps one tool call's output at 400 lines or 16 KB
  (`OPENCODE_TOOL_OUTPUT_LIMITS`, OpenCode's `tool_output`; its own cap is 2,000 lines or 50 KB).
  Past the cap OpenCode keeps a command's end and saves the whole output to a file it names.
  A walk turn had grown from 26k to 197k tokens in three minutes by printing folder trees,
  a 47 KB manifest and a 51 KB git status, each paid again on every later request, and spent
  29 credits without generating anything. The hosted agent prompt asks for small output and
  no audit of old attempts, and the media contract's art rules say a make-or-remake request
  starts with the generation and reads the game only to connect the result (every runtime).
- Balance, difficulty and pacing over many runs are measured with a rules-only seeded simulation, never by
  playing the game in real time (2026-12-02). A Codex build of a ricochet roguelite spent 105 of its 165
  checking minutes on 17 real-time replays of all three chapters, about 6 minutes each, while its own rules
  simulation answered the same question in 11 s. The `game-balance-data` skill had told it to "measure actual
  encounters" to confirm a simulation; it now says to check the simulation against one real run per stage and
  tune with the simulation. The verification block also limits a game's own play-driving script to what
  `game playtest` cannot do, run once per stage.
- A playtest whose script fits its duration no longer fails because taking frames made it end a
  moment late (`apps/desktop/src/main/game-capture-playtest.ts`); one such failure threw away 51 s.

## Game shape

The `A game is a game` block is always present. A browser-engine game is one
full-viewport canvas with every screen drawn as an in-game scene; a landing page or a game
in a box is ruled out by name, and web-design skills, including global ones the
runtime loads on its own, must not shape it. Inside the canvas a screen is a game screen, not a
page: menus sit over the game's own scene (panels over the dimmed game are fine), never on a flat
empty backdrop; no unstyled text buttons and no previous and next paging, unless the user asks for it
or the genre draws its menus that way (2026-12-06; the earlier "a place in the game" wording was
dropped on 2026-12-11, when a blind test of layout images preferred the genre's usual floating
panels). This rule is prompt text: a global skill is
loaded by the runtime, outside the host's control. The web starters in `game-templates/` have
the same shape.

## Image generation style merge

Image generation and image recipe runs accept an optional `styleId`. Omitting it
uses the project's default art style until the user has set the look
(`projectHasUserArtDirection`); from then on omitting it adds no style, so a preset's
brushwork, palette, outline and resolution never override what the agent asked for
(`resolveArtStyleForGeneration` in `styles/service.ts`). A pixel game keeps
nearest-neighbour scaling either way (`projectUsesPixelGrid`). An explicit id always
applies; an explicit null requests no style. Other media types and code-only recipes
do not apply image styles.

With a style selected, the effective image prompt is composed in this deterministic order:

1. The request's positive prompt.
2. The style's positive `prompt` fragment.
3. Labeled style constraints, in order: palette, pixel size, outline, effective
   background, effective resolution.
4. One `Avoid: <base negative>, <style negative>` block, omitting empty fragments.

Explicit request background and resolution override the corresponding style
defaults. The constraint text uses those effective values, so it cannot ask for
a different background or resolution from the actual generation request.

## Autonomous art and final image size

The game media contract's `When to make art, and at what size` section tells
the agent to make missing visual assets without being asked for "an image" (in a new game built
from an approved plan after listing them and getting the user's OK, elsewhere on its own), and to pass the final size (`--size`/`--width`/`--height`, long edge at
most `IMAGE_OUTPUT_MAX_EDGE`) and `--transparent` as flags rather than prompt
words. The cap in that text comes from the contracts constant, so the prompt
and the daemon clamp cannot drift apart. After the art-style merge the daemon
adds provider-specific size and keyable-background hints to the provider
prompt only. Provenance keeps the merged request prompt. See
[agent-image-generation.md](agent-image-generation.md) for the request, pixel
shaping and the events a generation produces.

Steps a weaker model misapplies live in the tools, not the text (2026-11-11). Small art in one style and
animation frames are one `media generate --sheet <C>x<R> [--names …] [--frames]` call
(`MediaGenerationRequest.sheet`, `api/media-sheet.ts`): the route writes the layout into the prompt and picks
the grid's shape before anything is priced (`media/sheet-request.ts`), the render carries no size so its
cutout is not cropped to the subject, and `media/image-sheet.ts` cuts the grid from the size actually
returned and writes each piece under its name; `--frames` puts them on one canvas, one scale, feet on one
line. A model draws the same character at another size in every sheet, so `--match <finished frames>` (read
before anything is priced) draws it as large as in another state, compared by the painted surface, pose by
pose (`matchScale` in `assets/ops/frames.ts`); a pose that needs more room gets a larger canvas. `pixo asset frames check|align` measure and fix frames deterministically and answer in numbers plus
one sentence per problem, so a model that cannot see images can judge them. Every image's `file.note` says
what was rendered, what the file became and what it cost (sizes and credits only, never a vendor or link).
The "Small art in one image" and "Characters that move" sections teach only these commands. The two-step
animation recipes need a model that can loop a clip (`loopVideo`). Without one the section and the recipe
list leave them out, and every state is made from frame sheets, one for each direction.

## Music and sound effects

Owner decision (2026-12-17, after the 毒茶 test game shipped with Web Audio synthesis only): the media
contract's `Music and sound effects` section (`GAME_SOUND_LIBRARY_RULES`) sends the agent to OpenPixo's
free [sound library](sound-library.md) with `pixo sound search` and `pixo sound add` before it generates,
synthesizes in code or leaves a game silent. The planning contract says the build can count on the library.
Both are stable text. Whether the user is signed in changes between turns, so neither states it. The
commands answer `notice: "signed-out"`, and the rule says what to tell the user then. The rule also tells
the agent to state no usage terms, because none are published yet.

## Fonts

Owner decision (2026-12-29, after three builds in a row stopped on a raw font download): the website serves
a free [font library](font-library.md) and one line names `pixo font add` in the lean and the detailed prompt
(`renderGameFontRule` in `prompts/game-fonts.ts`). It is there in every turn that can write to a game, since a
font can be missing in any of them, and left out while planning, in a review and for a text-only provider.
Loading a font in each engine is in the `game-ui-hud` skill. The line is stable text: whether the user is
signed in comes from the command.

## Host contracts that remain

| Contract | Single source and consumer |
| --- | --- |
| Questions | The game prompt teaches inline `<question-form>` with a JSON body. AssistantMessage renders QuestionFormView; `formatFormAnswers` sends answers as the next user message. No native question tool, tool-result endpoint or stdin answer injection exists. |
| Asked-question analytics | `apps/daemon/src/runtimes/run-artifacts.ts:runAskedUserQuestion` scans streamed text, including markers split across chunks. It is independent of composer selection. |
| Engine and media | The engine profile, game verification and shared game media contract preserve asset roots, import sidecars, model allowlists, BYOK defaults and failure handling. |
| Runtime planning | `runtimes/plan-tool-note.ts` names Codex update_plan, Claude TodoWrite/TaskCreate/TaskUpdate and OpenCode todowrite. Parser recordings remain the evidence for those names. |
| Completion/follow-up/focus | `packages/contracts/src/prompts/chat-turn-host-protocol.ts` renders keyed per-turn markers outside the cached prefix. |
| Resume/cache | `runtimes/stable-prompt-sections.ts` attributes input drift. The full stable-prompt fingerprint remains the sole decision for resending instructions. The hosted agent resumes its OpenCode session like the `opencode` agent, because GPT-6 reuses a cache only when a request opens with exactly what an earlier one sent, and it charges to write it; `apps/daemon/tests/openpixo-agent-prompt-cache.test.ts` holds that with the real binary. Switching in or out of Plan mode changes the tool list and the stable prompt, so that one turn misses the cache and resends the instructions. |
| CLI and project folder | Two base rules for runs that can build, near the top because Antigravity compacts a long conversation to a verbatim prefix of its first message (about 10k characters in the 毒茶 run), dropping the tool environment, the skill index and the verification block. The standing rules below now carry them through a compaction too. The first gives the `"$PIXO_NODE_BIN" "$PIXO_BIN" <command>` form, says it is what `pixo <command>` in skills and notes means, and says skills are read at their Project skills paths. The second keeps the game self-contained: tools such as `electron` are exact dependencies of the game and no script or config points outside the project folder. `pixo game verify` enforces the second (`game/project-boundary.ts`): the first check or build step fails when a scanned script or config names an absolute path outside the project, or a relative path that leaves it and its git work tree. |
| Project notes | `renderProjectNotesRule` (base rules) names `AGENTS.md` in the game folder as notes for the next conversation: read first, written only as the last step of a turn that can edit. The notes stay a short index of about 60 lines that names longer detail files, such as the art bible or the asset list, with one line each; every turn, read-only ones included, opens a named file when its task touches it. `OPENCODE_DISABLE_PROJECT_CONFIG` also turns off OpenCode's own `AGENTS.md`/`CLAUDE.md`/`CONTEXT.md` lookup, so `runtimes/opencode-project-notes.ts` copies the first one present in the project folder (never its parents) to one path per project and conversation under the daemon data root and passes it as config `instructions`. OpenCode rereads that file on every request and puts it at the top of the system prompt, so the copy is a snapshot per agent session: taken when a session starts, kept while it is resumed, so the agent's end-of-turn edit does not make the next turn's first request miss the cache for the whole conversation (2026-11-16: it cost 124k-161k uncached tokens a turn). A resumed turn whose file differs from the snapshot gets `renderProjectNotesTurnNote` in the per-turn slice, saying the file is newer. The real-binary test in `openpixo-agent-prompt-cache.test.ts` holds the system prompt byte-identical across that edit. Codex loads `AGENTS.md` itself when its session starts. |
| Standing rules (Antigravity) | `composeOpenPixoStandingRules` renders what a run must not lose when its runtime compacts the conversation, from the same input as the game prompt. It covers the project folder, language, question forms and the read-only rule or, on a build turn, the CLI, project-boundary and main verify rules. The skill index comes last, cut on whole lines to stay under 20,000 bytes. It also names the file with the complete stable instructions and says to reread it after a compaction. `runtimes/antigravity-standing-rules.ts` writes both files to a per-conversation folder in daemon data, and agy gets it with `--add-dir` on every turn. agy keeps a workspace folder's rules in its system instruction, which a compaction leaves unchanged ([agent adapters](agent-adapters.md#instructions-that-survive-compaction)). The rule is not part of the stable fingerprint; it follows the inputs that are. |
| `/compact` | `prompts/conversation-compaction.ts` owns the summary request and the transcript cut (`splitAtCompaction`). A `purpose: 'compact'` run sends the request in the per-turn body, so it resumes the cached session with the same tools and stable prompt. A succeeded reply is recorded in `conversation_compactions` (`apps/daemon/src/conversation-compaction.ts`), the resume guard refuses the session that wrote it (`conversation_compacted`), and the web and `pixo conversation compact` send the summary plus later messages. Plan approval skips summaries; Auto does not count them as plan turns. |
| MCP and research | Authenticated MCP guidance lives in `mcp/connected-directive.ts`; the research CLI contract lives in `research/prompt-contract.ts`. They remain tool instructions, independent of design workflows. |

Question forms are allowed on any turn, for missing information that prevents
useful progress and for planning a new game. The canonical contract includes control types, stable ids,
localized labels and option values; retired style surveys and annotation context
are absent. Do not duplicate that text in another composer.

## Reusable starter modules and editable content

In tool-enabled builds, a compatible game setup prompts the agent to inspect
`src/openpixo-view.json` and the installed helpers in `src/openpixo/` before
adding new systems. A genre alone can select a kit. Explicit view and gameplay
choices still take precedence. Planning and text-only prompts omit these commands.

For Phaser kits that consume `src/openpixo-content.json`, inspect
`pixo game content list --json`. Preview generated rows with
`pixo game content generate <kind> --seed <n> --json`. Use
`validate --prompt-file <path|->` and `simulate <kind> --prompt-file <path|->`
on the proposed document. For an approved edit, pass the edited list response
with its original `fileHash` to `pixo game content replace --prompt-file <path|-> --json`.
Check that the running game uses the data. A simulation alone cannot establish playability.

## Scripted playtesting

The verification block teaches `pixo game playtest --script <file|-> --duration <seconds> --json` for gameplay and interaction changes. The shared `GamePlaytestRequest` accepts bounded wait/key/click/move/mouseDown/mouseUp/drag/capture/burst/reload steps, a duration of at most 30 seconds, and a capture interval; at most 24 frames are retained. Web frames travel as JPEG, because the last named pictures of a painted game no longer fitted the 16 MiB reply as PNG; a named picture that still finds no room is named in the step's message. A capture step with `"compare":"<picture in the project>"` is put beside that picture, whole and close up, in `playtest.comparisons[]` (any engine, HTTP too). `game verify --compare` sees only the screen a game opens on, so in 堕天 (2026-12-29) a builder edited the game's entry 28 times to compare 14 screens, all as a new player sees them: empty bag, level 1, nobody to fight. The plan's screens count such a comparison. In a Godot game each one is measured as in a verification, and `comparisons[].drawing` lists what is wrong there for the agent to weigh, without failing the replay. A web replay measures nothing, so it never clears what was found before. Pointer coordinates use the chosen viewport (default 1280×720). `move` hovers or aims, paired `mouseDown`/`mouseUp` steps hold and release the left button, or the right one with `"button":"right"` (also for `click`), and `drag` specifies `from`, `to` and optional `durationMs` for a smooth left-button gesture.

Inside a run `--json` prints a short form (`apps/daemon/src/game/agent-report.ts`): the notes, the pictures to open and what went wrong before the long lists, no picture twice, no single frame that the overview shows already, nothing the tools say on every start. The full answers of three games (2026-12-30) were 2.5 million characters, the short ones are a third of that, and Antigravity cuts the middle out of anything over 10,000. `--report <file>` and a command outside a run keep everything.

A `{"burst":"swing"}` step films what the steps after it do: `GAME_BURST.pictures` pictures close together, cut to where most moves and put on one sheet with their times, in `playtest.bursts[]` and in the game view's last playtest. `seconds`, `zoom` and `around` choose the time and the cut. A `--player` answers `burst: "crowd"` when the state says the moment is there, which is how the busiest fight of a long round is caught. The pictures do not count towards the 24 frames, and a playtest takes `GAME_BURST.perPlaytest` of them. All four hosts share the step (`packages/contracts/src/api/game-playtest-burst.ts`). An overview made from far-apart frames says so underneath and names the step. In 堕天 (2026-12-29) stage 1 passed every check and every counted win, and its owner found eight faults in three minutes: the builder had looked at overviews in which a fighter was 16 pixels tall and the pictures 25 to 60 s apart.

A `{"reload":true}` step closes a web game and opens it again as the same player (`packages/contracts/src/api/game-reload.ts`), with and without `--fast`, up to `GAME_RELOAD.perPlaytest` times. The host loads the page again as a browser does, so localStorage, sessionStorage, IndexedDB and cookies stay and everything else is gone. Held keys are let go first, the clock of the round stands still meanwhile, and a `--player` starts anew and may ask for it once (`reload: true`). `playtest.reloads[]`, the CLI and `notes` compare the plain fields of `openpixoState()` when the game had opened, right before it closed and when it was open again: what is still there, what began anew, and what the first screen does not name. Captures before and after it take assertions as usual, for example `{"step":"after","path":"coins","op":"same","from":"before"}`. An error of the second start fails the playtest like any other. A game that is not back after `GAME_RELOAD.waitMs` ends the replay with that reason, and the report keeps what was seen before. A Godot replay refuses the step and names `--keep-saves`. Agents are told to check that progress survives, and no command could do it: in 2026-12 two builds wrote a browser script of their own, which needs the user's permission, and stood still for half an hour.

`--viewport <WIDTHxHEIGHT>` (each side 320 to 3840, default 1280x720) sets the capture window of a web or Godot game for `pixo game playtest` and `pixo game verify --screenshot`; the UI offers the same choice as a screen-size picker in the game toolbar and the playtest editor. The block tells a portrait or mobile game to check its phone size and a desktop game with wide screens to check one wide size (2026-12-02: a portrait Phaser game's agent hand-rolled a headless-Chrome harness for 540x960 and 1600x900 shots because capture was fixed at 1280x720, about 37 minutes over 57 calls). Script points are validated against the chosen viewport, presets keep their place as a share of the screen at any size, and the report records a requested viewport so `--preset`/`--seed`/`--viewport` replays the same run. A Godot game opens at its project's own size, or at the requested one: its recording is cropped to the size in `project.godot`, so the private copy's settings carry the request (2026-12-29).

`--compare <path>` on `pixo game verify --screenshot` (HTTP `compare`, a project-relative PNG, JPEG or WebP checked by `parseGameCompareTarget` and resolved inside the project folder before the game starts) puts that target picture and the first screenshot side by side at one height in one JPEG, returned as `comparison: { target, image, closeups }` and kept through registration. `closeups` shows six spots of both at the screenshot's own size, and faults measured in a Phaser or Godot game fail the check ([matching every screen](game-planning.md#matching-every-screen-with-its-picture)). Without `--viewport` a 16:9 target, either way up, also sets the size of the capture. The block tells the agent to add it when a screen has a target picture and to judge the layout against it before any detail; the game view's 上次验证 row shows the comparison and its Run + screenshot keeps comparing with the same target. A target the CLI names must exist (a typo stops before the game starts); the target the game view sends again only rides along, so once that image is renamed or deleted the screenshot still runs and the result carries `comparisonSkipped: { target, reason: 'missing' }` instead of a comparison, which ends the carry-over (2026-12-11: a deleted layout image blocked every later screenshot from the view). 2026-12-06: an agent that put a thumbnail of the concept in a grid of eight screenshots called web-like screens "consistent".

The screenshot is taken one second after the canvas appears. `--wait-for <field[=value]>` (HTTP `waitFor: { path, equals? }`) waits until `window.openpixoState()` reports that field, any truthy value or the one after `=`, compared as text; `--delay <seconds>` (HTTP `waitMs`, at most 30 s) sets the wait after the canvas and after the condition. Both capture hosts poll the fixed `GAME_STATE_PROBE` and check the condition outside the page, then fail with the value the game last reported. `--query <name=value&…>` (HTTP `query`, also on `pixo game playtest`) opens a web game with URL parameters. The result records these as `capture` (a playtest as `playtest.query`), and the game view's Run + screenshot sends them again. The block mentions them for a game that opens on an intro and for test layouts (合兵守堤 run, 2026-12-21: the first screen came after a 2 s intro, so a fixed one-second capture could never prove it again, and the agent built a tuning switch to load a test layout).

While that picture is taken, both hosts collect the page's uncaught exceptions and console errors by a playtest's rules (`gamePageErrorText`). Any of them fails the run step with the first few messages, and the picture stays. A file that did not load is named; another site's file (a web font without internet) and a missing `/favicon.ico` are only warnings (`gameLoadFailure`), for playtests too. A page that never gets a canvas is refused with the same messages (2026-12-25: a Three.js game that threw after it made its canvas gave a black picture and `passed`). A hidden window cannot hold the mouse, so both hosts also install `GAME_POINTER_LOCK` before the game's scripts, for screenshots and playtests. It grants a first-person game its mouse lock.

`pixo game playtest --list-presets --json` lists observe, runJump, wasd, clickGrid, drag, random and monkey. Use `--preset <id> [--seed <n>]` or `--script <file|->`. Random and monkey accept a seed from 0 to 4294967295. The report records the seed for replay even when the host chose it. A Godot replay starts with an empty `user://`, like a new player; `--keep-saves` continues with what the replay before it saved. Inspect the frames and errors, plus measured minimum and average frame rates on web.

`--fast` (HTTP `fast`, web and Godot games) plays a whole round of up to one hour of game time in seconds. In a web game `GAME_FAST_CLOCK` (`packages/contracts/src/api/game-fast-playtest.ts`) is installed before the game's own scripts and passes every call through until the first screen is loaded. Then `performance.now`, `Date`, event times, animation frames and timers advance only while the host asks for more. Every timer and frame callback runs a message apart, so promises and input settle in between as in a browser. While the game waits for a file or for decoding, the clock keeps real time (for at most ten seconds each), so a scene that loads does not use up its round. Inside one callback the clock stands still for 50 ms and then moves on, so a search with a time limit ends. A three.js game renders only the frames a picture can show (the clock hears of each renderer through `__THREE_DEVTOOLS__`), which made three 3D games 3 to 7 times faster with a player and 9 to 70 times on their title screens. Its scene still works out where everything is, and what it renders into a texture is never left out. CSS animations, workers and audio elements always keep real time, and a scene fetched with a dynamic `import()` cannot be seen loading. `--player <file>` (HTTP `player`, a `.js` or `.ts` file inside the project that the game's dev server hands out) names a module whose default export gets the live state and the game time ten times per game second and answers with the keys to hold, a key to press, a point to click or move to, or `done`. Input goes through the same trusted path as a script, which runs first. The report has no fps; `playtest.states` holds the plain fields of `openpixoState()` at up to twelve moments and at every capture. When the real time of a capture runs out, when the player fails or when the game stops answering, the run fails with the reason and the game time it reached, and the report keeps the pictures and states up to there. A game that loads its page again carries on in the new page. The command line and HTTP offer both options; the playtest editor in the app does not, because a player is code the agent writes. A playtest used to end after 30 real seconds, so on 2026-12-23 nobody saw that an eight-minute horde game almost played itself. On 2026-12-25 a 3D voyage of 30 minutes got through 5 of them before the time ran out. Its agent judged it by a model of its own, which won every run with every house saved, while the same player lost every run in the game.

`--walk` (HTTP `walk`, Phaser and 2D Godot games) checks that what the player sees is what counts. It sends the hero everywhere with the real keys, on the clock of `--fast`, for three minutes of game time unless `--duration` says otherwise, and draws where its feet went, what stopped them and where it was lost onto the game's own picture (`playtest.walk.image`). `playtest.walk.hits` shows the moments that cost health or pushed the hero. The game reports nothing but its health: in the test round of 2026-12-29 ten of twelve 2D games worked out in their own code what is solid and what hits, so the engine has no shapes to draw, and those games' own reports called everything fine while people walked through painted tables. `GAME_WALKER` (`packages/contracts/src/api/game-walk.ts`) tries WASD and the arrow keys, takes for the hero what answers to them and goes on for as long as a key is held, walks up to the painted things and then tries every side of every place it reaches. In a side view it runs to both ends and jumps where it was stopped or lost before, over a gap as late as it can. A walk that saw little proves little: escape-run (2026-12-30) passed after 16 of 360 steps, because the fox fell into the first gap for three minutes. So when the feet got through less than a third of what the game's camera may show, or the hero fell three times at one spot and never got beyond it, `playtest.walk.short` says how much and where, the playtest fails with that sentence before all others, and the place does not count as walked. A room seen from above that was walked into every corner is a whole one. A camera without bounds tells no size, and then only the falls count. It also draws in blue where everybody else walked, and says which painted things they went through and for what part of their way. Since no game says who they are, a figure is what is about as large as the hero, stays upright, gets somewhere, and changes its picture on the way or is drawn by where it stands. `GAME_WALK_FLIES` keeps out what flies or falls by the name of its picture. Without a hero, as in a tower defence, it only watches the others for a minute. `playtest-godot-walk.ts` is the same walk in GDScript, so change both together. A script runs first, a `--player` then only answers menus, and `--health <field>` names the hero's health when the state calls it something else. It also says where, for how long and behind what nobody could see the hero. In both rounds of the swarm test (2026-12-30) she was gone behind each tree, and the game's own checks knew at every moment where she stood. Ten times a second `GAME_HIDER` (`game-hidden-page.ts`, `playtest-godot-hidden.ts`) measures how much of her painted pixels has painted pixels in front, and the walk goes up to a few big things from behind and waits there a second. `game-hidden.ts` decides for both engines: four fifths covered for a second, where half a step aside does not help. An ordinary fast round that somebody plays says the same (`playtest.watch.hidden`), because the Duke who stood on her comes after two and a half minutes, where no walk gets to. There the hero is whoever goes where the held keys point, more than one way, and stands while none is held; without such a figure it says nothing. The limits come from looking at pictures. At three quarters a hat still shows, and behind a pillar everybody finds the hero again. A cover that turns see-through or an outline drawn above counts as visible. What opens over the hero is a menu, and shaders, masks, tile maps, drawn shapes and darkness are left out, because nobody can tell from outside what they show. It never fails a playtest by what it finds, because feet belong on a rug and hiding may be the game. Not covered: 3D games, somebody drawn as one picture that never changes, who is there only before the hero is found or after three minutes, and whether a shot counts as large as it is drawn. The Playtest menu of the game view offers the same walk.

`playtest.freezes` says when a replay stood still for 200 ms or longer of real time, and where in the round. The CLI prints it and the last playtest in the game view shows it. The fast clocks time each frame of the game themselves (`GODOT_FAST_CLOCK`, `GAME_FAST_CLOCK`), without their own pictures. A web replay in real time reads the browser's long tasks (`GAME_FREEZE_PROBE`). The first moments, while a game still loads, do not count. A Godot recording has no `freezes`, because it is not played in real time. It never fails a playtest: the figure is this PC's, and a loading screen may be meant to stand still. In 堕天 (2026-12-29) every way back to the town froze the game for 0.75 s, and no replay said so.

A private copy of a Godot game stays off the user's screen and never takes the keyboard (`playtest-godot-window.ts`): a recorded window is moved outside the desktop, because Godot does not draw a minimised one and every picture would be the same. A plain check of a game that opens in a window still runs in the project's own folder and shows that window. Beside a picture it runs in a copy too, because `playtest-godot-drawing.ts` adds a script there that writes down what the scene tree shows in the captured frame. The script only reads, and the pictures stay the same byte for byte.

A Godot game takes the same two options. `playtest-godot-fast.ts` starts the private copy without a recording, minimised, at the replay's fixed 30 frames a second, which Godot then works out without waiting. The driver draws only the second before each picture, so particles and shaders have moved in it. Measured 2026-12-29: ten minutes of 堕天, with a player, took 33 s. The player is a `.gd` file inside the project with `func play(state: Dictionary, ms: int) -> Dictionary`; both kinds of player may add `button: 'right'` to a click. A round ends with what was seen so far when the real time runs out (110 s), when the player fails or when the game closes itself. A script that reads `Time.get_ticks_msec()` or the system time is named in the report, because that clock does not run faster with the game. Godot also mixes its sound in real time, even with the silent driver, so the driver ends each sound when it is due on the clock of the game, and `finished` comes as it would for a player (`playtest-godot-heard.ts`). Until 2026-12-30 it did not: a test game with two players for its effects found both busy after the second blow and dropped the other 18. `get_playback_position()` still keeps real time, so a game timed by its music cannot be judged. Before the fast clock a replay ended after 30 s: the agent of 堕天 built a second save system into the game to carry a ten-minute trip from one replay into the next, and played it in a dozen of them.

The Godot 4 engine profile explains that the host replays scripted or preset input in a private copy of the project. Movie capture advances at a fixed 30 fps, so `playtest.fps` is null. Keep the input driver out of the user's project and avoid desktop input or screen capture. Script errors fail the playtest. For a project without C#, `playtest-diagnostics.ts` ignores missing .NET SDK startup errors in both verify and playtest.

For live state checks, add `--assert-genre <id>` or `--assertions-file <path|->` to a script. Only one file can come from stdin. Each named capture must match a unique step in order. For example, `{"capture":"harvest"}` lets the custom assertion array `[{"step":"harvest","path":"harvested","op":"gt","value":0}]` check the result of harvesting. At that instant the game exposes its actual state synchronously through `window.openpixoState()` on web or `current_scene.openpixo_state() -> Dictionary` in Godot. A missing required step, state or field fails the check.

The verification block also says to run each check as its own plain command and to keep its JSON with `--report <file>`, never by chaining, piping, redirecting or assigning it (C20, 2026-11-21: Codex wrapped each Godot check in a new shell shape, so every one asked the user for approval). The cause of those approvals is fixed in the host, not the prompt: a Godot check or playtest gets its own editor-settings, log and `user://` folders under the game's verification artifacts (`apps/daemon/src/game/godot-home.ts`), which the agent's sandbox may write, instead of the user profile, which it may not.

Playtesting reuses verification artifacts. The desktop host only drives a loopback page; agent project commands stay in the CLI child and use the existing verification context/capture/register endpoints. UI and normal CLI callers use `POST /api/projects/:id/game/playtest`. An unavailable renderer or engine is reported explicitly, and does not count as a passing check.

The Verification block defines a playable stage as one whose core loop responded to real input during this run. The agent takes the player actions and expected results from the confirmed first minute of play and the current stage. It checks win and loss when those exist, distinct branches in a story, or a complete cycle and its effect on resources in a simulation. Persistent progress also needs a save and reload check using test data. Each stage ends with a report of what the agent tried and observed. If input or its outcome could not be verified, the agent says the stage is still untested and gives a manual check. A successful capture alone cannot establish playability. Both the build-stage rule and `renderGamePlanTurnNote` point at this definition.

The desktop sidecar hosts capture. A web-only `tools-dev run web` reports `SCREENSHOT_HOST_UNAVAILABLE`. The packaged app and a full `tools-dev` run include the capture host.

### What players would notice about the files

`pixo game verify` also reads the project of a Godot or web game and puts what a player would notice into `result.shipping` (`apps/daemon/src/game/shipping/`, `GameShippingNote` in contracts). The CLI prints the notes with the setting or file behind each one, for the agent, and with `--json` or `--report` puts the same sentences first, as `notes`, together with the one about freezes. The game view says them in the user's words. They never fail the check.

- **Window** (Godot): a game that is cut off on a common screen or stays small on it, because `scale_mode="integer"` grows in whole steps only or stretching is off. A game that sets its scale in code has no note.
- **Uncut sheets**: pictures that ship beside the pieces cut from them, unless the game names the sheet itself. Godot exports every picture in the project, a web build everything under `public/`.
- **Working files**: code, scenes or maps that load from `references/`, `concept/` or `derived/`, where the next tidying-up would break the game.

**Enlarged while it runs.** Every web run with a screenshot also starts a Phaser game in a window as narrow as the preview, enlarges it and compares it with a fresh start in the large window, at the opening and past the title (`GAME_ENLARGED`, `packages/contracts/src/api/game-enlarged.ts`). It is part of `game verify` because agents run that anyway. Only a game that takes the size of its window pays for it, with one to ten seconds. The result is `result.enlarged` with one picture of both, and its sentence comes first in `notes`. It names things that stand still in the fresh start, in two rounds with different dice, and are outside, much smaller or larger, or elsewhere after enlarging. It leaves out things that have no counterpart after enlarging, because a game may show less in a small window on purpose. DOM elements, unnamed shapes and other engines are not seen.

New games avoid the last two from the start. A cut sheet and the painting of `pixo asset iso cut` get `importer="skip"` in a Godot 4.3 or later project (`apps/daemon/src/game/godot-leave-out.ts`), so they stay on disk and out of the game. Import settings that are already there stay. The Godot starters ship `concept/` and `references/` with an empty `.gdignore`. On 2026-12-29 an export of 堕天 was 813 MB instead of 246 MB, its 1920x1080 window was cut off on a laptop, and 17 places loaded from working folders. The rule for pixel art in both game prompts had recommended `integer`. It now names `Camera2D.zoom`.

### Seen from outside, and what a player sees

Every `--fast` round that a script or a `--player` plays (Phaser and 2D Godot) is also watched from outside, without a flag. The result is `playtest.watch`; the CLI prints it as `Seen from outside:` and puts the same sentences into `notes`. In the test round of 2026-12-29 a boss's charge never hurt, balls sank into bombs that were painted larger than they counted, a sword struck sparks without damage and 13 of 15 clicks on an enemy's body did nothing. The agents' own players had passed all of those games, because they steered by the numbers of `openpixoState()`.

One small recorder per engine (`GAME_WATCHER` in `packages/contracts/src/api/game-watch-page.ts`, `playtest-godot-watch.ts`) looks about thirty times per second of game time and writes down what is drawn where. It looks between two frames, while the clock stands still, and only reads. It looks less often when a look gets expensive. The conclusions come from one place on the host, `GameWatcher` (`game-watch.ts`), so change a measure there. Change the notes in both recorders together.

| Finding | What is compared | Left out on purpose |
| --- | --- | --- |
| Touches | Painted pixels of a quick thing and what it meets. How often nothing answered although it usually does, and how deep it lay in the picture when it bounced | Pairs that never answer one another, such as a hero and a bush |
| Blows | A figure's strike on another one, by the picture the other showed, against a health field of the state | Games whose state names no health |
| Clicks, presses | Whether anything changed that does not change by itself | Input during a busy state or right before the next one |
| Numbers | A number that pops up beside a figure and what the state lost | Moments with several losses at once |
| Stiffness | How long a figure keeps one unmoving picture while it acts | Rest, hurt and defeat |
| Taken away by a clock | Things that still bounced about when they were gone, always at the same age: balls without a way out, removed so that the round goes on | What fades out, and what goes at one moment with its round |
| Late blows | How long a strike already lay still on somebody before that one's health fell. A boss's hammer lay on the ground for a third of a second in every sweep | Losses the other one did not show, and what is not a strike by its name |

**What a player hears.** An agent cannot listen, and the closing messages of the test games said so: effects drowned the music, a ball bounced in silence, one crash came four times a second. A second recorder per engine writes down every start of a sound, with the volumes on its way to the speakers. `GAME_HEARD_HOOK` in `game-heard-page.ts` covers Phaser's sound manager, plain Web Audio and audio elements. `playtest-godot-heard.ts` looks at the `AudioStreamPlayer` nodes of a Godot game once a frame, in GDScript and C# alike. Change the notes in both together. `GameListener` (`game-heard.ts`) holds that against the state, the input and the pictures. The result is `playtest.watch.heard`, and each of its lines begins with `Sound:`.

| Finding | What is compared | Left out on purpose |
| --- | --- | --- |
| Silent moments | Health that falls, something won, an end, input that did something, a ball that bounces, and whether a sound started then | Steps, and moments another sound happens to cover, except for health |
| Mix | The loudest fifth of a second of an effect and the music around it, by the files (ITU-R BS.1770) and their volumes | A single loud moment, sounds made in code |
| Repeats | One file eight times or more, at most 0.35 s apart, at nearly the same pitch | What the player asks for with every press |
| Crackling, silence, unheard files | The moments whose peaks could add up to too much, put together from the files, the longest gap, what was loaded and never played | Sums behind a compressor |

Nothing is recorded and nothing sounds. In a web game on the fast clock a source is not even started, and Godot plays to its silent driver. The end of a sound is told when it is due in game time, so a game that waits for it goes on as it would for a player. The files are measured when the round is over, in the page of a web game and with FFmpeg for a Godot game (`game-heard-measure.ts` holds the same measure). In Godot the volume of a player, its distance in 2D and 3D, the buses on its way and an Amplify effect count.

What cannot be told is left out, because a false line sends an agent to repair something that works. In a Godot game:

- Sounds that a setting turned off, by their own volume or on a bus that lets nothing through, get one line that names the bus. The game played them, so they are no missing answers.
- An `AudioStreamPolyphonic` (an animation's audio track is one), a generator, a video or a microphone gets one line that it is not counted. Nothing is then said about silence or the loudness of the whole round.
- A 2D or 3D sound counts from the moment it comes near enough to be heard.
- An `AudioStreamRandomizer` counts as one sound, as loud as its takes are on average.
- When a file could not be measured, nothing is compared. With a sound engine of its own (FMOD, Wwise), or an older Godot whose players do not say what they play, there are no lines at all.
- Several starts of one player within one frame count as one. Reverb, filters and the damping of far sounds in 3D are not worked out. A pitch far from 1 can be 3 dB off.

It reports facts and never fails a check. A round must show a thing several times before it is worth a line, so a short round says less than a long one, and a line is a question to look into and no verdict. A false alarm in every game would teach agents to ignore it: match-three and gear-forge of that round stay silent. Tune it on recorded games before a threshold changes. It does not see 3D games, web games without Phaser, a promise such as the damage a warning sign names before the blow, or a charge that only pushes the hero along: a measure for that never met its case in a recorded round and was taken out.

**What people see at once.** People found four faults in the test round of 2026-12-30 at once that the building agents had in their own pictures and called fine. `playtest.look` (`packages/contracts/src/api/game-look.ts`) says them in the same place, one plain sentence each:

| Finding | How it is known | Silent on purpose |
| --- | --- | --- |
| A background repeats and its ends do not meet | The scene says where a painting begins again (Phaser tile sprites, Godot `texture_repeat`, `Parallax2D`, `ParallaxLayer`, pictures in a row or in a column, also a cropped second copy and paintings that lie over each other a little). The picture of that moment must show a hard line there that stands out from every column near it, in at least three looks and most of them. In glittering water, which is full of lines, everything has to change at once along it. When two different paintings meet there, both are named | Ground tiles under a fifth of the window, paintings with joints everywhere, places something stands in front of, cards that overlap |
| A picture ends in a straight cut inside the screen | One side of its painted part is straight, the other ragged, the painting goes on right up to it without an outline, and at least two looks show the end, or one that leaves no doubt: a wave is only near for a second. The sentence says what helps: paint it on until it leaves the window, let that side fade out, or hide it behind something | Panels, planks, outlined poles, flat tops |
| A figure is painted only down to a straight line, and the line shows | The same shape on its lower side, down to a bust of 48 px. Most things rightly end below, so the picture has to show the figure itself right above the line, a change along nearly all of it, and no line that goes on beside the figure at that height. Figures of one row that are cut on one line are told together | Feet, outlined lower edges, crates, bells and panels. Figures that end where a floor, a ledge or a box begins, also a box the game draws itself. A small portrait on a plain box, as a HUD bar has it |
| A thin line stands where a picture fades out | WebGL repeats a picture whose sides are both powers of two, so a little of its painted side shows at the side where it has faded out. The game says which pictures are drawn that way, and the picture must show a line of that width there and none near it. The sentence names the size: one pixel more, and the line is gone. Web games only, Godot repeats nothing by itself | Pictures of any other size, pixel art (`NEAREST`), cropped ones, and those where no line is seen |
| Art is loaded and never shown | The name it is loaded under stands nowhere else in the game (`apps/daemon/src/game/unplaced-art.ts`), in every playtest | Names put together while the game runs, lists the game itself goes through, rows that hold more than a name and a file |
| Nothing changes in a burst | Its pictures are compared, in every playtest | Anything that moves, even falling snow behind a pause menu |
| Words cannot be read cleanly | The game says which words stand where (Phaser `Text` with its ink, Godot `Label` and `RichTextLabel`), and the picture shows that the edge of the screen cuts them off, other words are printed over them, a long line runs into their letters, or a part lies on nearly their own colour (`game-look-text.ts`) | Words that move, fade, scroll behind a mask or lie under another page, shadows of the same words, struck-out prices, weak joints of planks and bricks, `BitmapText` and buttons of Godot without a painted plate of their own |
| Words lie on the painted frame of their plate | The game says which picture lies under the middle of the words and how it is drawn there, nine pieces included (Phaser `Image`, `Sprite` and `NineSlice`, Godot `StyleBoxTexture`, `NinePatchRect`, `TextureRect`, `TextureButton` and `Sprite2D`, the starters' `PaintedFrame.around` and `plate()`, also when it was made while the game runs). `painted-plate.ts` measures its free middle, and letters must lie on paint that is not found in there, where the picture shows it (`game-look-plate.ts`). The sentence gives the pixels and the letter size that fits, in the numbers of the code. It never asks for a larger plate, because a plate keeps the size it has in the design. A nine-slice that is drawn smaller than its corners is told too, because its ends get pointed | Letters that only come near the frame, the one sign on a key cap, paintings as large as the window and wide pieces of one from its top to its bottom, pictures without a free middle, pictures much smaller than the words, words with a box the game draws itself before them |

The repeats, the cuts, the thin lines and the words need the fast clock, because only there does a picture show the very moment the scene was asked about. `game-look-page.ts` and `playtest-godot-look.ts` name the places, and `playtest-look.ts` reads the pictures one after the other. A line that was hardly looked at gets up to six pictures of its own (`pixo-look#1`), which are not kept. Repeats, cuts, figures and thin lines were tried on 37 games of all rounds, with 93 rounds of play: twelve faults in eight games, all of them there to see, and nothing in the other 29 games. They do not show what a game draws itself (`_draw()`, a canvas, a `RenderTexture`), a join whose sides nearly match, a flat top, a figure whose cut has an outline or lies where another line begins beside it, or a moment that no player and no script reaches: the back of a wave shows only when it catches the hero. The words were tried on 30 games: what is reported is there to see in the pictures, and most rounds report nothing. The frames of plates were tried on 30 games, 27 of them with words on pictures: 11 lines about words and two about one squeezed strip in five games, all of them there to see. Words that lie on a frame are told once, without the line that runs through them there. A plate whose HUD is drawn by hand (`_draw()`, a canvas, a `RenderTexture`), a turned one, a picture on top of words and text as wide as a plain panel go unnoticed. The test for a hard line stays silent at 170 other columns of its two paintings.

**What a player sees.** `play(state, ms, seen)` gets a third argument, also in Godot, where a player with two still works. `seen.things` lists what is drawn in the window now, the topmost first, with name, box and text. `seen.find("target")` gives all of that name and `seen.spot("target")` a point on the biggest one that nothing covers, so `click: seen.spot("target")` clicks the painted body. It is null when the thing is hidden or gone.

**Players that see nothing.** `--player still`, `circles`, `onward` and `masher` come with OpenPixo (`GAME_BLIND_PLAYERS`). They get through titles and choices with the usual keys or a click on a drawn button, then do their one thing. `playtest.watch.round` says how far they got and how the round ended as far as the state tells. A round that one of them wins asks nothing of a player. Their own input is not judged. A project's own player is named with its ending (`still.js`), so the two never mix. The players exist in JavaScript and GDScript (`game-blind-players.ts`, `playtest-godot-blind.ts`), so change both.

## Workers and waiting

Two full Codex builds measured on 2026-12-27 spent 26% and 37% of their time with nothing running but a picture or a
test. Between 26% and 30% of what they read again came from asking whether a command had finished, and neither started a
sub-agent. Two blocks after Verification answer that. Both are left out of Plan mode and text-only runs.

- **Waiting for slow commands** gives the runtime's one way to wait to the end. `pixo media wait` takes several task
  ids and `--wait <seconds>` (110 unless given), and prints one line per task. Its last line, `overview`, names small
  copies of everything finished (below).
- **Workers** hands two jobs to a second agent: an *art worker* for three or more approved files, and a *checker* that
  plays a finished stage or a finished round of requested changes. Code, plan, to-do list, questions and approvals stay with the main agent. Two writers in one
  game break each other's work, so no other job goes to a worker. The art worker is offered when the run may make media,
  the checker when the engine can be copied (web engines and Godot).

In an isometric game both the main prompt and the art worker's guide name `pixo game map` and `pixo asset iso`
(`gameIsIsometric`: the view of the setup, or else what the approved plan says). In 堕天 (2026-12-28) three workers read
the isometric guide and drew plain sheets all the same, because their briefs ordered sheets.

In a side-view game both name `pixo game map` and `references/side-view-map.md` (`gameIsSideView`, told the same way).
Boards and pixel art are left out: pixels do not survive being bent along a slope, and tiles suit them.

A sub-agent never sees OpenPixo's prompt. Its brief therefore starts with `pixo game worker <art|checker>`, which prints
its instructions, written from the same facts as the run's own prompt (`game/worker-guides.ts`,
`renderGameWorkerGuide`). They are kept only while the run lasts and need the run's token
(`GET /api/projects/:id/game/worker/:role`). There is no page for them in the app, because only an agent has a worker to instruct.

An art worker judges its pictures on that overview (`media/overview.ts`, `POST /api/projects/:id/media/overview`). An agent
sends every picture it has opened again with each later request. In the test round of 2026-12-29 (16 games) an art
worker's step took 19 seconds at the start, 84 with 20 pictures open and over two minutes with 40, while it wrote next to
nothing. A page holds about four to six pictures as a JPEG of some 200 KB. Ten of that round's files, 22 MB, fit on two
pages. It shows a sheet by its cut pieces, because those are what the game loads, and marks the empty and cut-off ones. The
pages lie with the project's test pictures and leave with them. Steps that only followed a painting are gone as well: a
`--frames` sheet is measured as it is cut, and `--clips` joins its frames into the sheet the engine loads.

The checker needs a game that holds still. `pixo game freeze` copies the project's files into the run's verification
artifacts, with packages as hard links in a folder of their own. `pixo game verify` and `pixo game playtest` take
`--frozen <id>` to use that copy. The last two copies of a run are kept, and all go when it ends. What happens on a copy
proves nothing about the game as it is: such a result keeps its own record, but it neither finishes a stage, stands as a
screen comparison, nor replaces the latest result in the game view.
The builder has those minutes for the stage's big moment. In the test round of 2026-12-30 builders ran a bot for one to
three minutes and then waited eight to thirteen for the checker, while the moment nobody had watched was the game's weakest.

[Agent adapters](agent-adapters.md#waiting-and-workers) has each runtime's tools and limits.

## The lean rules

Codex, Claude Code and Antigravity get a shorter set of instructions (owner decision,
2026-12-28, after three games built with them). Rules that keep an agent small and
careful also hold a strong model back. The hosted agent, OpenCode and text-only
providers can run a smaller model and get the detailed rules. The agent decides, at the
start of each run (`runUsesLeanPrompt` in `apps/daemon/src/game/lean-prompt.ts`). No
game has been built with both for comparison. To do that, or to go back, start the daemon
with the detailed rules for everyone:

```powershell
$env:PIXO_LEAN_PROMPT = '0'
pnpm tools-dev run web --namespace detailed --daemon-port <port> --web-port <port>
```

### Rule, tool or skill

- A **rule** says what the game needs or what waits for the user's yes, in a sentence, and names the tool or skill.
- A **tool** (a `pixo` command) does what can be measured or computed, the same way for every agent and engine.
- A **skill** holds the way to do it: the order, the commands, the engine traps. An agent opens it when the work needs it.

A character's size is the example. The rule says it stays the same in every state. `pixo asset frames check|align --match`
and `media generate --sheet --frames --match` measure and set it. The `sprite-animation-pipeline` skill says when to run which.
Add new know-how to a tool or a skill first. Put it into a rule only when an agent has to know it before it could look it up.

### What differs

| Detailed | Lean |
| --- | --- |
| The smallest complete change, no effects or features nobody asked for | That holds for a fix. A stage is made as good as it can be within the plan. |
| 60 to 90 seconds of looking at the result | No limit. Play, improve the weakest part, play again. |
| One playable screen first | The agent orders the work inside the stage. |
| New art only for what no picture shows | Whatever the game needs, in the style of its pictures. |
| Every piece of a picture matched before the stage can finish | Look and quality matched. The layout may change. A place may be cut from its picture; interface is always built from the picture's own pieces, never from boxes drawn in code. |
| A stage waits for its first screen's comparison | The comparison is advice. A `Built:` line, one on what each screen still lacks, and a passing playtest are still required. |
| "Keep this turn compact" after a large run | Left out of a building turn. |
| The checker plays for about ten minutes | It plays the whole stage with each character, a loss and a second start included, and never works out a result with a formula. |
| Names the skill to read before a scene, an enemy, a turn-based rule or a big moment | One line: read a skill before writing the part it covers, also where you feel sure. The fight skills are named beside the goal for fights, `game-feel-review` beside "play it again". |
| Skill list with full descriptions and triggers | One line a skill. Error codes, recipes and command details are shortened too. |

Both versions send the checker to `game-feel-review` by its path in this run, because a worker does not see
the list of skills, and have it watch the busiest moment in a `burst`. Until 2026-12-29 the lean rules said to read a skill
"you are unsure of". A strong model is never unsure of a fight, so 堕天 was built without opening one of the three skills about
fights. The reply at the end of a stage now names everything the builder knows is missing or wrong: "some obstacles can be
walked through" had stood only in the game's own `checks/README.md`.

A picture is written down by what stands in it and what each of its panels says, line by line (`screen-breakdown.md` of
`game-key-image`), and an art order passes the picture and names those things. 堕天 had listed "houses and gate" and "item
values": the art worker made up a chapel, and the item box came out without its quality and its gain. What is still missing when
the stage closes goes into the plan file by name, because "the town's details are simplified" told its user nothing to decide on.

Lean adds a goal for the whole game (`LEAN_WHOLE_GAME_GOAL`), a "The whole game" list in
the plan's notes for the builder (every place with its size in screens and its connections, every story moment,
and which picture shows it) and a check of each stage against that list. The user's
approvals, the art list before spending, the stop after a stage, real playtests, text sizes,
real sounds and the length check are the same.

The text lives in `packages/contracts/src/prompts/lean-game.ts` and `lean-media.ts`. The
composer, the media contract, the skill index and the turn note each take `lean`. The keeper
stores it on the open run, so a stage is read by the same rules after a restart. A game
[approved before there was a plan file](game-planning.md#games-approved-before-there-was-a-file)
whose stages cannot be read keeps the normal comparison check.

Do not let the two drift: a rule about approvals, evidence or the plan is one shared text
(`shared` in `renderLeanBuildRules`). When the other agents can work by the lean rules as well,
delete the detailed text, the switch and every `lean` input. Contracts `lean-game-prompt.test.ts` and daemon `game/lean-prompt.test.ts` cover it.

## Validation

Shared prompt behavior is covered by contracts `openpixo-game-prompt.test.ts` (standing rules included) and
`game-plan-prompt.test.ts`; the plan file by contracts `game-plan-file.test.ts`, `game-plan-record.test.ts` and
`game-plan-progress.test.ts`; the Antigravity rules folder by daemon `runtimes/antigravity-standing-rules.test.ts`,
`runtimes/antigravity-standing-rules-run.test.ts` (a real daemon run) and `runtimes/antigravity.test.ts`; the plan gate by daemon `game/game-plan.test.ts`,
`game/game-plan-run-gate.test.ts` and `runtimes/read-only-turn.test.ts`.
Workers and waiting are covered by contracts `game-workers-prompt.test.ts`, daemon `runtimes/agent-work-note.test.ts`,
`game/game-workers.test.ts`, `game/frozen-copy.test.ts` and `claude-background-worker-run.test.ts` (a real daemon run), and web `runtime/chat/worker-rows.test.ts`.
Daemon tests cover game media parity, model policy, Plan mode, skill boundaries,
runtime plan-tool names and stable-prefix drift. Cross-boundary question-form
guards compare the shared contract with the renderer. Session/run tests continue
to cover completion markers, question analytics and resumed conversations.
