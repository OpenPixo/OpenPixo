# E2E test guide

Read the [root guide](../AGENTS.md) and [test efficiency rules](../docs/testing/test-efficiency.zh-CN.md)
first. Use the [coverage index](../docs/testing/e2e-coverage/README.md) to locate
existing checks. Historical coverage snapshots do not define current CI.
Paths here are relative to `e2e/`.

## Before running a suite

The Vitest and Playwright configs remove agent CLIs, `*_BIN` settings and provider
keys from the environment that every test and daemon inherits
([isolation.ts](lib/tools-dev/isolation.ts)). The harness starts `tools-dev` with
`--no-env-file`. An open `OPENPIXO_LIVE_*` gate switches the removal off for the
whole run, so name only the live test file. `PIXO_E2E_*_BIN` still runs the real
CLI you point it at. Scripts in `scripts/` started outside these configs are not
covered. Use temporary server mocks and fixtures. Never use real provider
accounts, keys, or a hands-on installation.

Live provider tests and real-agent captures spend quota. They require explicit
user approval **for that run**. Check the per-provider gates in
`tests/openpixo/live-codex.test.ts` and the [batch guide](../docs/testing/batch-quality.md)
as applicable. Report offline, replay and live evidence separately.

## Directory layout

| Location | Ownership |
| --- | --- |
| `specs/**/*.spec.ts` | Small set of long-running, independent core capability chains such as `specs/dialog/main.spec.ts`. |
| `tests/**/*.test.ts` | Focused cross-app, cross-runtime and repository resource checks, including harness behavior. Root script and workflow helper contracts go in `tests/scripts/`. |
| `ui/*.test.ts` | Flat Playwright files only. Keep visual captures in `visual-*.test.ts`. |
| `resources/*.ts` | Flat declarative fixtures and scenario lists. |
| `lib/` | TypeScript helpers. The e2e-local alias `@/*` maps here. |
| `scripts/` | Approved package entrypoints. The root `scripts/guard.ts` enforces layout and script allowlists. |

## Spec and test model

Start with the core workflow and extract repeated or high-risk behavior into
focused tests. A well-defined infrastructure contract can be tested directly.
Prefer inspection through HTTP, sidecar IPC, tools-dev/tools-pack, logs, reports
and captures for non-UI chains. Mock external services at the server boundary.
Keep browser route stubs out of these chains.

Use a browser only for transitions that require the running UI. Extend an
existing flow when it already creates the project, conversation or retry
state. Keep one browser check per distinct cross-layer transition and assert
component details in `apps/web/tests/` at the repository root. Put reusable
logic in a pure package or test helpers in `lib/`. Never borrow another app's
private implementation as a shared helper.

## Naming and tools

- Prefix test names with `[P0]`, `[P1]` or `[P2]`. Prefer short basenames
  (usually three words or fewer) and use folders where allowed. Vitest runs
  `specs/` and `tests/` in Node. Keep JSX, TSX, jsdom, React harnesses and
  Testing Library out of e2e.
- `lib/tools-dev/` alone owns namespace and path construction, port allocation,
  lifecycle, URLs and JSON status, log and check calls. Keep it free of test
  frameworks. Never hand-spawn tools-dev or hardcode ports. Isolate both the
  namespace and [daemon data](../docs/daemon-data-directory.md).
- In Vitest, await `createSmokeSuite(...)` from `@/vitest/suite`. Use
  `suite.with.toolsDev(...)`, `suite.with.env(...)`, `suite.with.pathEntry(...)`
  and `resolvePackagedSmokeNamespace(...)` for scoped resources. Keep Vitest
  helpers in `lib/vitest/`. Write curated output via `suite.report.save(...)`
  or `suite.report.json(...)`. Consumers use the final report path.
- In UI tests import `test` and `expect` from `@/playwright/suite`. Direct
  `@playwright/test` imports are for types and low-level helpers. The suite
  provides a dynamic `baseURL`, failure attachments and an isolated daemon,
  web runtime and data root per worker. Use `clusterTest` only when the spec
  manages its own isolated runtimes. CI and callers own workspace prebuilds.
- Release resources in reverse order, even after partial startup. Stop only
  owned processes. On success remove scratch and keep curated reports. On
  failure preserve scratch, logs, mock requests, screenshots and report pointers
  for diagnosis. Do not commit local artifacts.

## UI test stability rules

1. **Set up each test independently.** Browser storage and routes are per test.
   Daemon config and projects can survive across files on one worker. Reset
   config and create independent projects. Unless testing entry or creation,
   seed config, create via API and navigate directly. Any shard must work
   without predecessors. Do not hide dependencies with serial groups.
2. **Match the file's mocking model.** For mocked entry flows use
   `applyStandardMocks(page)` from `@/playwright/mock-factory` in `beforeEach`
   or its individual helpers. `routeAgents` and `fulfillAgentsRoute` serve
   JSON and `?stream=1` SSE including terminal `done`. In real-daemon flows
   use `createFakeAgentRuntimes` from `@/fake-agents` with `agentCliEnv`.
   BYOK OpenCode detection uses the `opencode` entry. The fake Codex CLI
   exercises `exec-json`, so report app-server coverage separately.
3. **Wait for the required state.** Arm response waiters before triggering
   actions. Check method, path and success before dependent reloads. A late
   fetch can remount Home after `gotoEntryHome` returns, so check that transient
   state survives the update. Use reveal helpers and check actionability.
   Never force-click inside an inert or collapsed container.
4. **Diagnose missing signals.** An enabled send button can precede streamed
   agent availability. Prefer a non-mutating readiness check. Retry a submit
   only when repeated attempts cannot duplicate writes. Distinguish a missing
   POST from an unaccepted response as `sendPrompt` in `ui/real-daemon-run.test.ts`
   does. Use `T.short`, `T.medium`, `T.long` or `T.xlong` from `@/timeouts`.
   Investigate the missing condition before increasing a timeout.
5. **Investigate first-attempt failures.** Functional CI retries once with
   a fresh worker. A clean retry can mask leftover state, startup problems or
   a readiness race. Capture initial diagnostics and reproduce with the same
   file grouping and worker settings. Visual tests have zero retries.

## CI coverage

[ci.yml](../.github/workflows/ci.yml) runs selected files and filters. Even
manual `ci_mode=full` selects workloads, without guaranteeing every UI test runs.
Verify the files and titles actually selected for the change.

- `ui_p0` runs registered `[P0]` groups in `lib/playwright/suites.ts`.
  `project-runtime` also runs `critical-extras` for `@merge-extra` cases.
  Respect group worker settings, including fully parallel `workspace-restoration`.
- `playwright_critical` normally runs as a fallback when UI critical coverage
  is required and P0 groups are disabled. Only its matrix files with
  `@critical` qualify. Tags alone never enroll a file.
- Functional config excludes `visual-*.test.ts`. The `playwright_visual` job
  uses `playwright.visual.config.ts` and the visual matrix in
  [scopes.json](../.github/config/scopes.json). Check registration, coverage
  lists and topology tests in `tests/packaged-smoke-workflow.test.ts` and
  `tests/scripts/scopes.test.ts` when changing groups.

## Commands

From **e2e/**, choose only the relevant checks. Use file paths for single
cases. Do not add root aliases or one-off package scripts.

```sh
pnpm typecheck
pnpm test tests/tools-dev/vitest-suite-env.test.ts
pnpm test tests/tools-dev/inspect.test.ts
pnpm exec tsx scripts/playwright.ts list-ui-groups --json
pnpm exec playwright test -c playwright.config.ts ui/app-restoration.test.ts --list
pnpm exec playwright test -c playwright.visual.config.ts --list
```

For browser execution, ensure Chromium and the needed workspace outputs are
ready. CI builds `@openpixo/desktop` (`build`) and `@openpixo/web` (`build:sidecar`)
before Playwright. Remove `--list` and specify the affected file to run it.
CI uses `pnpm exec tsx scripts/playwright.ts run-ui-group workspace-restoration`
for that group. The helper's `clean` command deletes local UI reports and runtime
artifacts, so save failure evidence first.

Reproduce carry-over by running the suspect files together with `--workers=1`
or `PIXO_PLAYWRIGHT_WORKERS=1`. For split independence set
`PIXO_PLAYWRIGHT_FULLY_PARALLEL=1` and run each half with `--shard=1/2` and
`--shard=2/2`. Separate processes cannot reproduce same-worker carry-over.
For wider checks, `test:p0` and `test:p0p1` filter Vitest, while
`test:ui:p0` and `test:ui:p0p1` filter functional Playwright. Use Playwright's
`--list` to confirm browser selection.
