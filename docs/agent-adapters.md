# Agent adapters

OpenPixo delegates the model and tool loop to Codex, Claude Code, OpenCode or
Antigravity.
The daemon resolves the executable, supplies the game prompt and project working
directory, and streams normalized events to the web UI and `pixo` CLI. BYOK uses
OpenCode for the same loop, including filesystem tools.

Related contracts: [architecture](architecture.md), [prompt composition](prompt-composition.md),
[skills](skills-protocol.md), [execution modes](modes.md).

## Runtime definitions and detection

`apps/daemon/src/runtimes/types.ts` defines `RuntimeAgentDef`. Definitions are
data and invocation builders; shared runtime modules own detection, launching,
parsing, cancellation and session recovery. `runtimes/registry.ts` is the source
of truth for the shipped registry:

| Definition | Runtime | Transport |
| --- | --- | --- |
| `defs/codex.ts` | Codex | Native app-server JSON-RPC; optional exec JSON |
| `defs/claude.ts` | Claude Code | Claude stream-json |
| `defs/opencode.ts` | OpenCode | OpenCode JSON events |
| `defs/byok-opencode.ts` | BYOK OpenCode | OpenCode JSON events |
| `defs/openpixo-agent.ts` | OpenPixo credits | Bundled OpenCode JSON events |
| `defs/antigravity.ts` | Antigravity (`agy`) | agy stream-json events |

`agents.ts` is a public re-export barrel. `detection.ts`, `executables.ts`,
`resolution.ts`, `launch.ts`, `invocation.ts`, `models.ts` and `capabilities.ts`
own the corresponding runtime facts. Detection probes the same launch target
that execution uses, isolates probe failures, and publishes availability,
version, authentication diagnostics, models and their source. The streaming
`GET /api/agents?stream=1` response emits each result as its probe settles.

Only these runtimes are selectable. A saved preference naming a removed runtime
must resolve to an available supported runtime, or the normal no-agent state.
Reading the preference does not migrate or delete the user's saved configuration.
This pre-run selection fallback does not retry a failed run with another agent.

## Claude Code

Claude uses `-p --input-format stream-json --output-format stream-json --verbose`.
The composed prompt is one JSONL user message. Stdin remains open until a
clean terminal turn boundary; a mid-tool `tool_use` stop reason does not close
it. Claude is not a steering runtime: a user frame written mid-turn is not acted
on (measured on claude 2.1.259), so `POST /api/runs/:id/steer` refuses it and
the chat offers 「停止并发送」. Native sessions continue with the CLI's session
flags.

`runtimes/claude-stream.ts` translates text, thinking, tool calls, results,
usage and terminal state. Real CLI recordings in
`apps/daemon/tests/fixtures/claude-cli-recordings/` are the protocol evidence.
The daemon guide's [agent runtime conventions](../apps/daemon/AGENTS.md#agent-runtime-conventions)
describe partial-message boundaries and sub-agent exclusions.

Run-scoped MCP configuration supplies project and global extensions without
writing into an imported project's repository. Application approvals use the
existing run approval endpoints and Claude approval MCP integration, gated by
the CLI's advertised flags. Clarifying questions use the shared `<question-form>`
artifact, not a native tool-result answer path.

## Codex

The default transport launches the installed CLI's built-in `codex app-server`
over stdio JSON-RPC. New sessions use `thread/start`; later turns resume the
thread and send `turn/start`. Codex lets one program at a time write to a thread.
When the Codex app holds it, the turn goes on in a `thread/fork` copy, which is
stored for later turns. If Codex cannot copy it, the turn starts a new thread
with the full transcript. Codex approvals and project MCP configuration use
the existing native RPC integration. Codex lists no plain no among the answers
to a request, but takes `decline` and goes on without the step, so it is always
offered; `cancel` ends the turn. A request of Codex or Claude Code that nobody
answers for ten minutes (`RUN_APPROVAL_TIMEOUT_MS`) counts as declined, and the
agent is told that nobody was there. `POST /api/runs/:id/steer` (「引导对话」)
sends `turn/steer` with the running turn's id, so a queued message joins that
turn without stopping it; a server without `turn/steer` is refused as
unsupported. `exec --json` cannot steer.

Early file previews use `item/fileChange/patchUpdated`. The daemon enables
`features.apply_patch_streaming_events` only for a stable server version at
least 0.123.0. Older, unknown and prerelease versions keep completed-file
behavior. See [patch-stream validation](testing/codex-patch-streaming.md).

`PIXO_CODEX_TRANSPORT=exec-json` selects `codex exec --json`. Its JSON parser
captures `thread.started.thread_id`; subsequent turns use `codex exec resume`.
Resume does not receive create-only `--sandbox`, `-C` or `--add-dir` flags.
Detection retains authentication and live-model probes with fallback model hints.

## OpenCode and BYOK

OpenCode runs with `run --format json` and the prompt on stdin. The adapter
discovers models, parses JSON events and captures the native session ID for
later turns. Bundled OpenCode remains a supported executable source.
Run-scoped `OPENCODE_CONFIG_CONTENT` supplies project/global MCP, directory
permissions and provider configuration.

Bundled OpenCode (`openpixo-agent` and `byok-opencode`) keeps its sessions in
its own SQLite file under the daemon data root, set through `OPENCODE_DB`
(`bundledOpenCodeDatabasePath` in `runtimes/env.ts`). Left to its default, it
would share one database with any OpenCode the user installed. A different
OpenCode release can leave a schema there that the pinned copy refuses at
startup ("Database is not empty and has no session table"). A user's own
`opencode` runtime keeps its own database. Conversations from before the
switch hit "Session not found" once and resume by reseeding the transcript.

`byok-opencode` shares this execution path. Provider credentials and model
selection become OpenCode configuration; OpenCode still owns model calls,
filesystem operations and tool execution. DeepSeek, OpenRouter and other
configured API providers remain available through this path. They are provider
choices, not additional CLI runtimes. See [headless BYOK](headless-byok.md).

`openpixo-agent` uses bundled OpenCode and the signed-in account through
the daemon's local gateway. Auto writes a new game's plan with a stronger model
(`openpixo-agent/auto-model.ts`). When the cloud refuses that model, the gateway
sends the same request to Flash, and the rest of that game's plan stays there. A
model the user picked is never replaced; its run fails and says so. For project memory, see the [project notes
contract](prompt-composition.md#host-contracts-that-remain). The daemon
snapshots the first available `AGENTS.md`, `CLAUDE.md` or `CONTEXT.md` in the
project folder. Resuming a session keeps the snapshot and flags changed notes
in the per-turn prompt. Never load contributor notes from a parent directory.

Permission behavior and unsupported approval capabilities are declared by the
runtime; the UI must report those facts rather than imply uniform sandboxing.
The project cwd is the execution root, and explicitly allowed external
directories can widen access. Codex sandbox choices and CLI/provider policy
remain effective as implemented by their runtime helpers.

## Antigravity

`agy` (measured on 1.5.20) runs with `--output-format stream-json` and the
prompt as plain text on stdin, so it takes the same file-backed stdin as
OpenCode. agy reports its own `conversation_id` on `init`; the daemon captures
it and continues later turns with `--conversation <id>`. Models come from
`agy models` (they depend on the signed-in Google account) and go out with
`--model`; reasoning goes out with `--effort`, except for a model whose id already ends in an
effort (`gemini-4-neon-high`): it has no Thinking picker and gets no `--effort`. Windows installs `agy.exe` under
`%LOCALAPPDATA%\agy\bin`. Detection searches this directory. `AGY_BIN` overrides it.

Headless agy cannot ask for a permission. A normal turn passes
`--dangerously-skip-permissions` if the CLI advertises it. A read-only turn
requires an affirmative `--settings` probe, omits that bypass and supplies deny
rules for file writes, commands and MCP. `RUNTIME_CAPABILITY_MATRIX` therefore
marks its approvals unsupported, and the composer says so instead of offering
to ask first. It has no planning tool, so its style
samples wait for stage 1 (see below). The plan is written in chat. Antigravity is not a
steering runtime. Tool steps map onto the canonical cards (`Write`, `Edit`,
`Read`, `Bash`, and `update_steps` as `TodoWrite`). Recordings:
`apps/daemon/tests/fixtures/antigravity-cli-recordings/`. Every turn also
gets a rules folder in daemon data, so the instructions a build needs survive
agy's compaction (see below).

### Instructions that survive compaction

Decision of 2026-12-21, checked offline on agy 1.6.1 after the 毒茶 run (D7).
OpenPixo's instructions reach agy as the first user message. When a
conversation grows, agy replaces the history with a summary that keeps only a
prefix of each earlier request. Of a 98k-character prompt it kept about 22k,
then about 10k, so the tool environment, the skill index and the verify block
were lost. The agent then searched the disk for the CLI and built the game
against OpenPixo's checkout.

agy loads the rules of every workspace folder into its system instruction,
including folders passed with `--add-dir`. A compaction leaves the system
instruction unchanged. Each Antigravity turn therefore stages a folder in
daemon data (`runtimes/antigravity-standing-rules.ts`), one per project and
conversation, and passes it with `--add-dir`. The folder holds:

- `.agents/rules/openpixo.md`, an always-on rule with
  `composeOpenPixoStandingRules`. It gives the project folder, language,
  question forms, the CLI form, the project boundary, the main verify commands
  and the skill index. A read-only turn gets the read-only rule instead of the
  CLI and build rules. The text stays under 20,000 bytes, below agy's 24,000-byte
  cap per rule file. If the skill index is too long, its last lines are dropped.
  The real 毒茶 rule, with 28 skills, was 19.6 KB.
- `openpixo-instructions.md`, the complete stable instructions. The rule tells
  the agent to reread the sections it needs after a compaction.

Both files are rewritten every turn. The folder sits outside the game, so a
read-only turn gets it too. Its deny rules still stop every write. The rule
counts against agy's shared 20,000-token budget for rules. If the user's own
global rules use that budget, agy turns ours into a pointer to the file.

Evidence: agy 1.6.1 runs against a local recorder that stands in for the
Gemini API. Set `modelProvider: "gemini"` with `--settings`, plus
`GEMINI_API_KEY` and `GOOGLE_GEMINI_BASE_URL`, under a separate home folder.
`AGY_CLI_AUTO_COMPACT_OVERRIDE` and a large reported `promptTokenCount` force a
compaction. With the 毒茶 first message, the request after the checkpoint kept
9.9k characters of conversation and none of the verify block, skill index or
tool environment. The 34k-character system instruction was byte-identical
before and after, and carried the whole rule. A Plan turn with the deny
settings loaded the read-only rule. These runs made no model call.

Rejected options:

- **Settings or a system-prompt flag.** agy has neither. `agy -p "/config"`
  lists no settings key for rules or instructions.
- **A custom agent** (`--agent`) can carry its own system prompt. It replaces
  agy's own prompt and toolset, however, and an agent without a `tools` list
  gets only a small read-only toolset.
- **Global rules or a plugin** would change every agy session of the user.
- **Workspace rules in the game** would write into the user's project, including
  during read-only turns.
- **Reordering the prompt** cannot fit what a build needs into about 10k
  characters. A long first message is also cut differently once other
  requests share the summary budget.

Revisit when agy offers a per-session system prompt, or when its compaction or
rule loading changes. Rerun the offline check after an agy update.

### No planning tool in Plan mode

Decision of 2026-12-17, checked offline on agy 1.5.32 after the 毒茶 run (D3).
A Plan turn cannot be given the run-scoped `pixo_plan` server without failing open.

- agy loads MCP servers only from `~/.gemini/config/mcp_config.json`, a workspace
  `.agents/mcp_config.json` (behind workspace trust) and plugins. `--settings`
  takes settings.json keys alone: `agy -p "/config"` lists them, with no MCP key.
  No flag or environment variable defines a server. A workspace file would mean
  writing into the user's project during a read-only turn.
- Rules rank Deny > Ask > Allow, and `mcp(...)` takes `server/tool`, `server/*` or
  `*` with no exclusion (agy CLI permissions and settings docs). An allow for
  `pixo_plan` loses to `mcp(*)`, and no deny can mean "all servers but one".
- Dropping `mcp(*)` is unsafe. `agy -p "/permissions"` shows the `--settings` rules
  as a `global` scope beside the user's saved `shared` grants, which can allow
  other MCP tools by name. Such a tool would run in Plan mode. Denying each other
  server by name misses any server the list does not know about.

So Plan turns keep `mcp(*)`. `readOnlyTurnHasPlanTool` reports no tool for
Antigravity, and the prompt gets `planTool: false`. Step 2 then settles the look
in words and says the samples come right after approval. Stage 1 makes them and
waits for the user's pick ([game planning](game-planning.md#plan-state-and-the-gate)).
In an approved game such a turn cannot change [the plan file](game-planning.md#the-plan-file)
either. The agent repeats the change the user asked for, and it goes into the file in the
next turn that builds.
Revisit when agy gains a per-session MCP server or an exclusion rule. That change
needs a new recording.

## Planning tools

[Plan mode](game-planning.md#plan-state-and-the-gate) excludes external servers,
shell commands and writable directory grants. Codex app-server, Claude with
MCP support and OpenCode get a project-scoped planning tool; Antigravity does not
(see above). `readOnlyTurnHasPlanTool` decides both the injection and what the
prompt promises. In an approved game the tool's `planEdit` action replaces one passage of
[the plan file](game-planning.md#the-plan-file), the only thing a Plan mode turn can change in the game. Its stdio
transport never accepts shell input. The local and bundled OpenCode variants
probe the executable selected for the actual launch. The guard and preview
plugins use that version, and loading the guard leaves the shell disabled.

## Waiting and workers

OpenPixo has no scheduler for sub-agents. The main agent starts them with its runtime's own tool, and
[the prompt](prompt-composition.md#workers-and-waiting) names only two jobs for them.
[`agent-work-note.ts`](../apps/daemon/src/runtimes/agent-work-note.ts) holds what each runtime needs to hear: how to wait for a
slow command once, and how to start a worker. A runtime without an entry gets neither block.

| Runtime | A slow command | A worker | When it is done |
| --- | --- | --- | --- |
| Codex 0.177.4 | `exec_command` hands it back after about 30 s; `write_stdin` waits up to 110 s, and one `exec` script can loop | `spawn_agent` | `wait_agent` returns. A worker still running when the turn ends is lost |
| Claude Code 2.1.312 | Up to the Bash `timeout`, or in the background with a message at the end | `Agent` with `run_in_background` | The CLI goes on after its first `result` until the worker is done, wakes the agent and writes a second one |
| OpenCode 1.18.35 | Up to the Bash `timeout`, 2 minutes unless asked | `task`; the calls of one reply run together | The call returns |
| agy 1.6.4 | Handed back after at most 10 s, with a message at the end | `invoke_subagent` | A message wakes the agent. The turn ends only after its workers |

Checked on 2026-12-27 and 28 with each real CLI against a scripted local model, so nothing here says how
well a real model uses them. Check again before raising a version.

- **Chat**: a worker is one row that runs until the worker is done. What it writes and runs stays out of the
  main reply (`claude-stream.ts`, the Codex normalizer, OpenCode's session filter). Pictures it orders appear under
  its row (`media-task-owners.ts`), because the daemon knows the run they belong to and not the agent. OpenCode
  names the job of a `task` call only once it is over. agy never reports a worker's end, so its row closes with the turn. Claude Code answers a call at once when it runs
  in the background. The rows of workers and of OpenPixo's own checks and pictures wait for its later
  `task_notification` instead; other commands, such as a dev server, keep the first answer.
- **Approvals**: a Codex worker's request reaches the user like the main agent's own. A thread nobody in this run
  started is refused.
- **Usage**: hosted runs count every request, a worker's included. Claude's run total leaves out its workers, whose
  requests are recorded one by one. Codex and agy report the main agent alone.
- **Limits**: hosted OpenCode workers get their own instructions and step limit (`openCodeWorkerAgentConfig`) and
  cannot start workers themselves. A hosted run may have four requests open at once, enough for the main agent and both workers.

## Shared prompt, files and run lifecycle

Every runtime receives `composeOpenPixoGamePrompt`, the resolved project cwd,
enabled skills, extension inputs, engine/media guidance and conversation
context. Outside Plan mode selected skills are staged as project-private copies where possible, and
their bodies and read-only side-file guidance enter the same prompt. See
[prompt composition](prompt-composition.md) for the host protocols.

`claude-stream.ts`, `json-event-stream.ts` (OpenCode and Antigravity) and the Codex app-server helpers
normalize the retained transports into run events. Runtime tools write project
files; the watcher, asset index and file workspace deliver the results. Missing
thinking, tool or usage data stays absent rather than becoming invented values.

Every physical run starts through `internalRunCreation.start(run, analytics,
starter)`. The run service owns persistence, SSE, cancellation, retries,
approvals and analytics. `<question-form>` detection continues to feed
`run_finished.asked_user_question` independently of the selected runtime.
Native-session recovery may reseed a stale session within the same runtime;
it does not silently change agent families.

Daemon data paths follow the root
[data directory contract](../AGENTS.md#daemon-data-directory-contract).
Replay the retained mock CLI recordings for parser changes; see
[`mocks/README.md`](../mocks/README.md). No live provider is needed for those checks.
