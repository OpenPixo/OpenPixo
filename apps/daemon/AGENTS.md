# Daemon and pixo CLI

Read the [root guide](../../AGENTS.md) and [apps guide](../AGENTS.md) first.
Paths below are relative to `apps/daemon/`. This package owns the local Express
HTTP/SSE API, SQLite persistence, project files, content discovery, agent runs,
static serving and the `pixo` command. Keep the web app behind the HTTP API.

## Source layout

| Work | Start here |
| --- | --- |
| Register services, middleware and routes | `src/server.ts`. Only bootstrap-wide handlers such as health and version belong inline. |
| Register a command | `SUBCOMMAND_MAP` in `src/cli.ts`. Put implementation in the domain's CLI helper, e.g. `src/recipes/recipe-cli.ts`. |
| HTTP endpoints | `src/routes/` and its domain subfolders. Reuse `src/http/` for mounting, origin checks and error handling. |
| Shared services and persistence | `src/services/` for request-independent behavior, `src/storage/` for persistence abstractions. Keep SQLite facade changes in `src/db.ts` when tightly coupled. |
| Projects and local skills | `src/projects/project-access.ts` and `src/services/skill-catalog.ts`. |
| Provider clients and assets | Use the owning domain, e.g. `src/media/`, `src/artifacts/`, `src/plugins/`, `src/registry/` or `src/research/`. Use `src/integrations/` for provider glue without a domain owner. |
| Host process and control plane | `src/sidecar/`. Keep sidecar concepts out of application logic. |

Reserve top-level `src/` files for daemon-wide wiring and primitives. Work in the
owning folder before introducing another utility or directory. Legacy files such
as `src/import-export-routes.ts` and `src/mcp-routes.ts` can stay until touched.
Prefer small, mechanical moves into the owning folder when safe. Preserve public
function names, move corresponding tests and remove temporary re-exports in the
same change where practical. Keep broad moves separate from behavior changes.
Edit TypeScript sources and leave generated `dist/` output alone.

## Routes and commands

1. Define shared requests, responses, SSE events and errors in
   [contracts](../../packages/contracts/). Keep Node, filesystem, process,
   SQLite and Express types local to the daemon.
2. Reuse the domain registrar or export one `registerExampleRoutes(app: Express, ctx: RegisterExampleRoutesDeps)`
   for a new domain. Use `RouteDeps<'http' | 'paths'>` from `src/server-context.ts`
   with only the keys you actually need. Type domain services explicitly. Add
   cross-route dependencies to `ServerContext` and include covered registrars in
   `AllRegisteredRouteDeps` in `src/route-context-contract.ts`.
3. Register in the matching section of `src/server.ts`. Keep the duplicate-route
   guard in place. Parse and validate at the boundary, call services for reusable
   logic and return the existing API error shape.
4. Ship the web and `pixo` paths against the same endpoint in the same change.
   Support `--json` and `--prompt-file <path|->` for long prompts. Explain any
   genuinely inapplicable surface in the PR.

### Who may call a write route

An agent's shell reaches every `/api/*` route on this machine, so a route that
forgets to look at the caller silently works for it. Every POST, PUT, PATCH and
DELETE route gives one of these answers, and
`tests/http/write-route-coverage.test.ts` fails for a route that gives none.

| The route | Do this |
| --- | --- |
| works on the game in its path | Wrap the handler in `projectCallerRoute` from `src/http/project-caller.ts` |
| belongs to the user alone and its handler ignores tokens | Add it to `USER_ONLY_ROUTES` in `src/http/agent-token-boundary.ts` |
| is a user action the desktop app signs | Add it to `HOST_ACTIONS` in `packages/contracts/src/api/user-approval.ts`; `src/http/host-action-boundary.ts` then asks for the approval. With `'tool'`, a working token of the same game passes too, so the handler still checks its operation |
| learns its game from the body or a run, or checks another way | Call `authorizeProjectCaller` where there is a game, and name the route in `tests/http/write-route-exceptions.ts` with its kind and reason |

- The shared check runs token, game, local origin, storage access and plan
  approval in that order. State the `operation` a token needs and whether the
  request is a `write`. Never copy those steps into a route.
- An agent's write waits for the user to approve the plan. Set
  `whilePlanning: true` only for a step of planning itself, such as choosing the
  art style, and list the route in `ALLOWED_WHILE_PLANNING` with the reason.
- `authorizeProjectRequest` and `authorizeProjectToolRequest` decide storage
  access only. Neither looks at a token, so neither is enough on its own.
- Keep a route's present refusal code and text through `refusals`. The CLI and
  the prompts act on them.
- An `open` exception is the one claim nothing checks. Its reason says what an
  agent could do with the route and why that is fine.
- Before tightening a route, check which `pixo` commands call it with a token.
  A request without one counts as the user's.

### Project access and user approvals

- Read the [daemon data directory contract](../../docs/daemon-data-directory.md)
  before creating, moving or documenting daemon data. Run token and origin
  checks before project storage checks. Validate file access against the
  resolved project root, including for imported folders.
- For [user-only actions](../../docs/hosted-media-and-art-budget.md#who-is-the-user)
  use `await requireUserApproval` in `src/http/user-approval.ts`. Reject agent tokens
  and require a local origin. Desktop signatures are single-use, expiring and
  scoped to the action and project (or `null`). An unsigned request must wait
  until **all** agent runs finish and receive native confirmation. Recheck `stillHolds()` after awaiting work
  before writing. Plan approval, later plan decisions, art budget, spending mode and
  art approval also wait while the **same project** has a run, even with a signature.
- Change an approved plan only through `GamePlanKeeper` in `src/game/plan-keeper.ts`. It does
  one thing at a time per project and keeps the record and
  [the plan file](../../docs/game-planning.md#the-plan-file) in step. Never take a yes or a
  finished stage from the file: an agent can write it.
- Keep plan approval separate from art spending. For agent spending use the
  [art budget ledger and settlement rules](../../docs/hosted-media-and-art-budget.md#pricing-and-settlement).
  Price in the daemon and keep the check and reservation synchronous. A timeout
  or crash alone never proves a charge can be released.

## Agent runtime conventions

Start with [agent adapters](../../docs/agent-adapters.md) and the shipped list
in `src/runtimes/registry.ts`. Edit invocation flags in `src/runtimes/defs/`.
Keep stream parsing beside the matching runtime helper. Codex app-server
normalization and sessions live in `src/agent-protocol/codex-app-server/`.

Read [prompt composition](../../docs/prompt-composition.md) before changing
prompts. Shared wording belongs in `packages/contracts/src/prompts/openpixo-game.ts`
at the repository root. `src/game/prompt.ts` supplies daemon facts. Keep runtime
plan-tool names and stable-prefix hashing under `src/runtimes/`. For hosted
OpenCode, `src/runtimes/opencode-build-agent.ts` caps steps per turn and replaces
only the default terminal prompt. Recheck `openCodeUsesDefaultPrompt` and the
[read-only planning guard](../../docs/game-planning.md#plan-state-and-the-gate)
when changing OpenCode versions.

Silence alone does not mean that a run hangs. Antigravity prints nothing while one of its
commands stays open, although it waits for our pictures or goes on writing code. Before the
inactivity watchdog stops a run, `runtimes/run-signs-of-work.ts` looks at the run's own media
tasks, its last request with the tool token and changed project files. Two hours without any
output end the run in every case. The chat tells the user what still moves (`deriveRunStatusLine`
in the web app). While the user is asked to allow something, `attempt.waitForUser()` rests the
watchdog and keeps the tool token alive.

On Windows an agent can also be silent because its command asks "Are you sure?" where nobody can
answer. `runtimes/waiting-command.ts` ends only that command, and the agent reads that it failed
and goes on. After two minutes that is a shell command known to ask, and before the watchdog
stops the run any command that used no processor time between two looks.

How a run ends decides what the user reads and whether it starts again:

- OpenPixo's own stop (`abortForToolLoop`, `abortForRoleMarker`) sets `stoppedByGuard`. Its
  explanation is final: later output is not read for another cause and the run is not retried.
- A turn that changed project files and wrote no text succeeded, however the files were written.
  An empty turn that changed nothing visible fails.
- A CLI that did not answer the capability check is asked again with more time. Never store a
  failed check as "supports nothing". Without an answer, a run that needs in-app approval or the
  read-only settings does not start (`AGENT_CHECK_UNANSWERED`).
- A usage limit of the user's own plan (`usage_limit`) resets by itself. An empty balance
  (`hard_quota`) does not. Neither is retried automatically. "5-hour usage limit" is our gateway's
  window (`model_window_limit`, "not charged") only from the hosted agent or with its error code.

### Prompt input and stdin

- Plain-text stdin readers (`runtimeReadsPlainTextPromptFromStdin`) receive the
  whole prompt as file-backed stdin at spawn in `src/runtimes/agent-process.ts`.
  A child must never act on a partial plain-text prompt.
- `spawn()` blocks the daemon for about 10 ms per megabyte of program on Windows, so
  `agent-process.ts` lets cmd.exe start a large agent `.exe`. The child's PID is then
  cmd.exe's. Keep prompts and anything with line breaks or `%` off the command line:
  those start directly and block, and so does every agent where cmd.exe is switched off.
- Codex app-server uses JSON-RPC over stdio. Use the session protocol for its
  prompt and steering.
- Claude sets `promptInputFormat: 'stream-json'` and `--input-format stream-json`.
  Write one JSONL user frame via `encodeStreamJsonUserMessage` and keep stdin
  open until a terminal boundary. Open stdin alone does not enable steering.

### Claude turn boundaries

Preserve all three sources of `stop_reason` in `src/runtimes/claude-stream.ts`.
Support the observed frame shapes without a version gate.

1. `stream_event` → `message_delta` → `delta.stop_reason` is the in-stream
   source on Claude Code 2.1.259 with `--include-partial-messages`.
2. `assistant` → `message.stop_reason` is a legacy fallback for older CLIs and
   compatible forks. It is null on the recorded 2.1.259 frames.
3. `result` → `usage` supplies the terminal fallback even without partial
   messages. A process can emit one result per user turn and keep reading.

Emit `turn_end` after the message's tool calls. `emitTurnEndOnce` deduplicates
by assistant message ID and ignores forwarded sub-agent frames with a non-null
`parent_tool_use_id`. Reset artifact-echo deduplication at a user-turn boundary,
including a result-only boundary. Preserve it across a `tool_use` pause.

In `src/runtimes/chat-run-lifecycle.ts`, `applyClaudeStreamJsonRunBookkeeping`
closes open stdin and clears `run.stdinOpen` on a `turn_end` or `usage` whose
stop reason differs from `tool_use`. Closing mid-tool truncates the follow-up.
An error result (`usage.isError`) still closes stdin but must not set
`turnCompletedCleanly` or hide a failed exit.

### Questions and steering

- Agents ask through an inline [`<question-form>`](../../docs/game-planning.md#asking-the-user-questions).
  The reply arrives as the next user message. Do not wire `AskUserQuestion`,
  a tool-result endpoint or stdin-injected answers.
- `POST /api/runs/:id/steer` delivers user input to an active turn. Its row is
  stored after that turn's reply with `steeredRunId`, so it does not count as an
  answer to a plan, a form or an art card in that reply. Use
  `classifyRunSteering` in `src/runtimes/run-steering.ts` and advertise the
  resolved transport through `AgentInfo.midTurnSteering`. Only Codex app-server
  supports `turn/steer`. Claude ignores mid-turn user frames. Unsupported
  transports get the stop-and-send UI.

### CLI recordings

Keep real recordings and replay them before claiming support for a new CLI
version. For parser changes add focused tests and use the matching protocol.

| Transport | Evidence under `tests/fixtures/` |
| --- | --- |
| Claude Code | [claude-cli-recordings](tests/fixtures/claude-cli-recordings/README.md). Older hand-built fixtures alone miss real turn boundaries. |
| Codex app-server | `codex-app-server/` and the corresponding session/normalization tests. |
| OpenCode, including BYOK and hosted | `opencode-cli-recordings/` |
| Antigravity | `antigravity-cli-recordings/` |

For Claude, Codex **exec JSON** and OpenCode, also replay a session via
[the mock CLIs](../../mocks/README.md). Select a trace with `PIXO_MOCKS_TRACE`
and set `PIXO_MOCKS_NO_DELAY=1`. The Bash wrappers live in `mocks/bin/`. On
Windows invoke `node mocks/mock-agent.mjs --as claude` from the root with a
prompt on stdin. A skipped corpus test provides no replay evidence.
`mocks/scripts/contract-check.sh` calls a live provider.

## Starting a physical Run

Always use `internalRunCreation.start(run, analytics, starter)` from
`src/services/internal-run-service.ts`. Only that service may call
`.runs.start(`. The repository guard enforces this so every accepted Run
installs its analytics lifecycle before startup, including immediate failures.
Preserve admission, cancellation and checkpoint handling before child launch.

- Supply analytics explicitly. Pass `requestAnalyticsContext: null` when there
  is no attributable request. Never invent an identity.
- A continuation inherits the originating Run's identity and task lineage.
  Use `inheritedRunLineageHints` in `src/services/run-analytics-lifecycle.ts`.
  A short Run can hand off before its `analyticsRecovery` record exists.

## Tests and commands

Put focused tests under `tests/` alongside the corresponding source structure.
For a bug, reproduce it with a failing test first. Prefer a pure helper test,
then a route test with `startServer` when necessary. Check that native modules
such as `better-sqlite3` were built for the active Node version.

Run from the repository root, substituting the relevant test file.

```powershell
pnpm --filter @openpixo/daemon exec vitest run tests/run-steering.test.ts
pnpm --filter @openpixo/daemon typecheck
pnpm --filter @openpixo/daemon build
```

Use `pnpm tools-dev run web` for local validation with isolated data and a
dedicated namespace. Follow the [root validation rules](../../AGENTS.md)
for required checks. The full daemon suite and live provider calls each need an
explicit request. Live calls require approval for that run.

`tests/setup.ts` gives every test file its own data directory and removes agent
programs, agent settings and provider keys from its environment. It points
`CODEX_HOME` at an empty folder, because a run can edit the Codex settings file.
Other tools on `PATH` stay.

- A test that needs an agent puts its fake's folder in front of `PATH` or names
  the fake in a `*_BIN` setting. Never restore the original `PATH` or home folder.
- Pass a script fake through `startableAgent()` from `tests/helpers/fake-agent.ts`.
  Windows cannot start a `#!` script, and the daemon then looks for another program.
  The daemon also calls a fake to probe it, so count only real attempts.
- For a new agent program, `*_BIN` setting or provider key, extend
  [agent-isolation.ts](../../packages/metatool/src/agent-isolation.ts).
  `tests/agent-isolation.test.ts` fails until you do.
- A test whose child process runs `dist/cli.js` calls `requireDaemonBuild()` first.
  The automatic build check covers workspace packages, not the daemon's own output.
- Not covered: a program started by absolute path, a key written in a test, and
  requests to a real address. Keep those out of tests yourself.
