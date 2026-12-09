# Directory guide

This file is the single source of truth for agents entering this repository. Read it first. It holds what crosses module boundaries: workflow, commands, boundaries and the product invariants that guard money and security. Module and feature detail lives in the layer guides and docs it points to; keep it there.

## Product and fork status

- Maintainer notes: plans, delivery status, the release runbook and the session handoff are kept outside this repository. If a `CLAUDE.local.md` exists next to this file, read what it points to before starting work; never copy those notes into this repository. References written as `openpixo-internal/...` point to those notes.
- This repository is **OpenPixo**, a local agent workbench for independent game developers. It is a full hard fork of `nexu-io/open-design` at `9724c44142ea0afaee3d207f37901b31c66a44ad` (0.25.1); see `docs/adr/0006-full-hard-fork.md`. Do not merge or rebase onto upstream; port upstream fixes by hand when they matter.
- The root is licensed FSL-1.1-ALv2 (`LICENSE`, [ADR 0013](docs/adr/0013-fsl-license.md)); `skills/`, `plugins/`, `prompt-templates/`, `design-templates/`, `game-templates/` and `game-sdk/` stay Apache-2.0 because their contents go into users' games. Keep the upstream Apache text in `LICENSE-APACHE` and the attribution in `NOTICE`.
- Workspace packages use `@openpixo/*` and the root package is `openpixo` (ADR 0009). Runtime identifiers follow ADR 0010. The CLI binary is `pixo` (ADR 0008). The completed naming migration and regression policy follow `docs/adr/0011-remove-upstream-identifiers.md`. Public product naming comes from `packages/contracts/src/product.ts`.
- Slim core ([ADR 0012](docs/adr/0012-slim-core.md)): retired design strategy, the design-system/brand resource domain, stock search, cloud/AMR, team collaboration, billing, cloud publication and product surface switches are deleted (evidence: `docs/coordination/PHASE1-REMOVAL.md`). Ship only game resources and dependencies of recipes, Studio, the Store snapshot and asset tools (inventory and family rules: `docs/coordination/PHASE1-CATALOG-REVIEW.md`). Do not extend inherited surfaces for new OpenPixo work.

## Layer guides

Read the nearest `AGENTS.md` on the way to the files you change, top-down:

- `apps/AGENTS.md`, then `apps/web/AGENTS.md` (and `apps/web/src/components/chat/AGENTS.md` for the chat panel), `apps/daemon/AGENTS.md`, `apps/packaged/AGENTS.md`, `apps/closure/AGENTS.md`.
- `packages/AGENTS.md`, then `packages/standalone/AGENTS.md`.
- `shells/AGENTS.md`, then `shells/terminal/AGENTS.md`.
- `tools/AGENTS.md`, then `tools/pack/AGENTS.md` (with `tools/pack/CACHE.md`) and `tools/serve/AGENTS.md`.
- `e2e/AGENTS.md`, `.github/AGENTS.md`, `skills/AGENTS.md`, `plugins/AGENTS.md`, `design-templates/AGENTS.md`.
- `game-templates/*/files/AGENTS.md` ship inside users' games; they are template content, not guidance for this repository.

## Read before you change

| Changing… | Read first |
| --- | --- |
| Anything, as a newcomer | `README.md` / `README.zh-CN.md`, `QUICKSTART.md`, `CONTRIBUTING.md` / `docs/i18n/CONTRIBUTING.zh-CN.md`, `docs/RUNNING.md`, `docs/windows-troubleshooting.md` |
| Architecture, skills, agent adapters, modes | `docs/architecture.md`, `docs/skills-protocol.md`, `docs/agent-adapters.md`, `docs/modes.md`, `docs/references.md` |
| Shared game prompt text or daemon game prompt inputs | `docs/prompt-composition.md` |
| New-game setup, the plan gate, asking the user questions | `docs/game-planning.md` |
| Hosted generation, provider naming, recipe spending, the art budget | `docs/hosted-media-and-art-budget.md`; Studio and recipe runs: `specs/current/asset-generator.md` (draft); the Tools page (工具): `specs/current/tools-page.md` (draft) |
| First-login walkthrough, the finished sample, instant play | `docs/first-run.md` |
| Characters, moving characters, `game-sdk` players | `docs/characters.md` |
| Agent runtimes, stream parsers, stdin, steering, starting a Run | `apps/daemon/AGENTS.md` "Agent runtime conventions" and "Starting a physical Run" |
| Chat rendering pipeline, tool-call display, execution records | `apps/web/AGENTS.md` "Chat UI conventions", `specs/current/chat-panel-next.md`, `specs/current/chat-panel-next-plan.md` |
| Web CSS, shared components, i18n keys, motion | `apps/web/AGENTS.md` |
| The session sidebar | `specs/current/openpixo-session-sidebar.md` |
| An analytics event | `docs/telemetry/usage-events.md` (opt-in, counts only, sent to OpenPixo's own ingest Worker) |
| Any daemon data path | `docs/daemon-data-directory.md` |
| Anything under `.github/`; CI scope routing | `.github/AGENTS.md`; `specs/current/ci.md` before changing planner confidence, routing or omission policy in `.github/config/scopes.json` / `.github/scripts/scopes.py` |
| Packaged updater, release-channel identity, installer | `tools/pack/AGENTS.md` "Packaged auto-update architecture and harness" |
| A packaged build-cache node key | `tools/pack/CACHE.md` |
| A bug fix | `docs/testing/bug-follow-up.md` |
| Tests (adding, repairing, speeding up) | `docs/testing/test-efficiency.zh-CN.md` |
| Daemon-wide refactors | `specs/current/maintainability-roadmap.md` |
| Reviewing a PR | `docs/code-review-guidelines.md` |

## Workspace map

- Workspace packages come from `pnpm-workspace.yaml`: `apps/*`, `packages/*`, `shells/*`, `tools/*` and `e2e`.
- `apps/web` (Next.js 16 App Router + React 18) is the web runtime. `apps/daemon` is the local privileged daemon and `pixo` bin; it owns `/api/*`, agent spawning, skills, artifacts and static serving. `apps/desktop` is the Electron shell, `apps/packaged` the thin packaged entry (`openpixo://` glue only), `apps/closure` the independently distributable Closure content.
- `packages/contracts` is the pure web/daemon contract layer. `packages/sidecar-proto` (business DTOs and action names), `packages/sidecar` (the business-agnostic sidecar client and protocol) and `packages/platform` (generic OS process primitives) split the sidecar stack; `packages/standalone` owns the shell-neutral distribution contract, and `shells/terminal` is the official Node carrier.
- `tools/dev`, `tools/pack`, `tools/serve` and `tools/release` are the dev lifecycle, packaging, fixture services and release metadata control planes; `e2e` owns end-to-end and Playwright tests.
- Content: `skills/`, `design-templates/` (`specs/current/skills-and-design-templates.md`), `plugins/`, `prompt-templates/`, `game-templates/`, `game-sdk/`, and `mocks/` (replay-based mock CLIs for `claude`, `codex`, `opencode`; see `mocks/README.md`).
- `apps/nextjs`, `apps/landing-page` and `packages/shared` have been removed; do not recreate or reference them. Local runtime data, `.tmp/`, `.cache/`, Playwright reports and agent scratch directories stay out of git.

# Development workflow

## Environment baseline

- Node `~24` (`package.json#engines`) is the only supported runtime; Node 22 and older are untested and may hit lockfile or dependency incompatibilities. pnpm is pinned to `pnpm@10.33.2` in `package.json#packageManager`.
- New project-owned entrypoints, modules, scripts, tests, reporters and configs are TypeScript. Generated `dist/*.js` is runtime output; edit the `.ts` source.
- Residual JavaScript is limited to generated output, vendored dependencies, explicitly documented compatibility build artifacts and the allowlist in `scripts/guard.ts`. A new `.js`, `.mjs` or `.cjs` file needs an explicit generated/vendor/compatibility reason and must pass `pnpm guard`.

## Windows

- Windows is OpenPixo's first release platform and the primary development machine. macOS and Linux keep the inherited tooling but are not release targets yet.
- This checkout carries a pinned local toolchain (Node 24.22.1, pnpm 10.33.2) under the ignored `.cache/toolchain/`; it is the normal way to run `pnpm` here. In PowerShell, prepend `.cache\toolchain\node_modules\node\bin` and `.cache\toolchain\node_modules\.bin` to `PATH` first. Do not alter the user's existing global Node/pnpm installations.
- A fresh machine without that toolchain installs Node 24 (`winget install OpenJS.NodeJS.LTS` or https://nodejs.org; check `node --version`) and then pnpm with `npm install -g pnpm@10.33.2`, because `corepack enable` fails with EPERM on Windows (it cannot write shims to `Program Files`). On other platforms Corepack selects the pinned pnpm.
- `better-sqlite3` has no prebuilt binary for win32/Node 24, so `pnpm install` compiles it with node-gyp (~2 min, needs Visual Studio Build Tools 2022 or newer). This is expected, not a version mismatch. Other setup errors: `docs/windows-troubleshooting.md`.

## Local lifecycle

- `pnpm tools-dev` is the only local development lifecycle entry point, so daemon, web and desktop never start with inconsistent env, ports, namespace or log paths. Do not add or restore root lifecycle aliases: `pnpm dev`, `pnpm dev:all`, `pnpm daemon`, `pnpm preview`, `pnpm start`.
- Ports come from the `--daemon-port` and `--web-port` flags. `tools-dev` exports `PIXO_PORT` for the web proxy target and `PIXO_WEB_PORT` for the web listener; do not use `NEXT_PORT`.
- Do not stop, uninstall, or reuse the namespace of a hands-on installed OpenPixo instance that the maintainer marks as intentionally running; use an isolated namespace for tests.
- Commands and lifecycle validation (desktop, stamps/namespaces, log paths): `tools/AGENTS.md`.

## Root command boundary

- Root scripts are reserved for true repo-level checks and tool control planes: `guard`, `typecheck`, `i18n:check`, `i18n:coverage`, `tools-dev`, `tools-pack`, `tools-serve` and `tools-release`, plus install-time setup (`postinstall`, and `bootstrap`, which runs the same script) and the one-off maintenance script `backfill:failed-runs`.
- Do not add root aggregate `pnpm build`, `pnpm test` or e2e aliases. Build/test commands stay package-scoped (`pnpm --filter <package> …`, listed in each layer guide) or tool-scoped (`pnpm tools-pack …`); e2e commands live in `e2e/AGENTS.md`.
- Run `pnpm install` after changing package manifests, workspace layout, command entrypoints or bin/link-related content, or after adding or removing a workspace package, so workspace links and generated dist entries stay fresh.

## Daemon data directory contract

Every daemon-owned data path derives from `RUNTIME_DATA_DIR`, which `apps/daemon/src/server.ts` resolves once from `PIXO_DATA_DIR`; agent subprocesses receive it as `PIXO_DATA_DIR`. Never write a concrete example data path. The full contract (development and packaged propagation, sanctioned exceptions, escape candidates not to reuse) is [docs/daemon-data-directory.md](docs/daemon-data-directory.md); it is the only repository-wide source of truth, and every other document points to it or to this heading. Read it before you create, move or document any daemon data path; when it does not cover a case, request a core-maintainer decision in the PR.

## Validation strategy

- Run focused tests for changed files and affected integration boundaries. Do not run full daemon or web suites locally unless explicitly requested by the user; this also applies to final regression.
- Before marking work ready or publishing it, run `pnpm guard`, `pnpm typecheck` and the package-scoped tests/builds that match the files changed. If CI fails, investigate the failing lane and rerun the relevant focused tests.
- Live model/provider tests (`e2e/tests/openpixo/live-codex.test.ts` per-provider gates) are opt-in only and spend the user's quota; never run them without the user's explicit approval for that run. Tests on a maintainer's machine keep real spend out of reach: clear `FAL_KEY` and `PIXO_FAL_KEY`, and leave every real agent CLI off the daemon's `PATH` and `*_BIN` values, because the daemon's automatic retry can reach one even when a fake binary answered first.
- Elsewhere: e2e harness, Playwright suite and worker rules in `e2e/AGENTS.md`; replaying agent streams through `mocks/` in `apps/daemon/AGENTS.md`; desktop, stamp/namespace and log-path validation in `tools/AGENTS.md`.

## Bug follow-up workflow

A bug fix leads with a red spec: a falsifiable test that goes red before the source change and green after. The full playbook (cheapest layer first, holding scope, baseline comparison, human verification for visible bugs) is in [docs/testing/bug-follow-up.md](docs/testing/bug-follow-up.md).

# Architecture rules

## Boundary constraints

- Tests under `apps/`, `packages/` and `tools/` live in a package/app/tool-level `tests/` directory sibling to `src/`; keep `src/` source-only and do not add new `*.test.ts` or `*.test.tsx` files under `src/`. Playwright UI automation belongs to `e2e/ui/`.
- App packages must not import another app's private `src/` or `tests/` implementation as a shared helper. In particular, `apps/web/**` must not import `apps/daemon/src/**`; web/daemon integration belongs behind HTTP APIs, `packages/contracts`, and app-local provider boundaries.
- Cross-app, cross-runtime, or repository-resource consistency checks belong in `e2e/tests/` when they need to observe more than one app/package boundary; promote reusable logic to a pure package instead of borrowing another app's private source.
- Keep shared API DTOs, SSE event unions, error shapes, task shapes and example payloads in `packages/contracts`; update contracts before wiring divergent web/daemon request or response shapes. `packages/contracts` stays pure TypeScript (rules in `packages/AGENTS.md`).
- App business logic must not know about sidecar/control-plane concepts. Keep sidecar awareness in `apps/<app>/sidecar` or the desktop sidecar entry wrapper.
- Sidecar process stamps have exactly five fields and identity is argv-only; orchestration layers (`tools-dev`, `tools-pack`, packaged launchers) call `@openpixo/sidecar` client/atomic primitives and never expose argv assembly, IPC paths or process scans. Fields, runtime file layout and IPC endpoints: `packages/AGENTS.md`.
- Packaged runtime paths must be namespace-scoped and independent from daemon/web ports; ports are transient transport details only.
- New OpenPixo domains (game harness, asset index and tools, recipes, account, credits, store) go in their own modules and route files; `server.ts` and `cli.ts` get only registration lines.

## Capability exposure (UI/CLI dual-track)

Every user-facing capability must be reachable through both the web UI **and** the `pixo` CLI (`apps/daemon/src/cli.ts`). Shipping a feature with only one of the two surfaces is a regression.

- The CLI is the embeddability contract. Agents running inside OpenPixo (Codex, Claude Code, OpenCode, Antigravity) and external agents drive capabilities such as media generation, asset processing, and recipes through `pixo` subcommands — they do not render the web UI. A UI-only capability cannot be used mid-task by an agent.
- Both surfaces must call the same `/api/*` endpoints; the daemon HTTP layer is the single source of truth, with `packages/contracts` carrying the shared DTOs.
- The CLI form must support `--json` for machine-readable output and accept long-form prompts via `--prompt-file <path|->`, so jobs that pipe through `xargs`, `jq`, and `<heredoc` stay clean.
- Adding a new capability is a three-step closure landed in the same change: HTTP endpoint in `apps/daemon/src/routes/` (legacy `src/*-routes.ts` files stay until touched; see `apps/daemon/AGENTS.md`) with a contract type in `packages/contracts/src/api/`, UI surface in `apps/web/src/`, and `pixo <capability>` subcommand registered through `SUBCOMMAND_MAP`. Do not stage them across PRs.
- If one surface is genuinely not applicable (e.g. an internal-only daemon health probe), say why in the PR body. "I'll do the CLI later" is not a valid reason.
- Existing reference points: `pixo media …`, `pixo extensions …`, `pixo plugin …`, `pixo project …`, `pixo mcp …`, `pixo recipe …`, `pixo game plan …`. Copy that pattern for new capabilities.

## Prompt composition

- Every project uses `composeOpenPixoGamePrompt` in `packages/contracts/src/prompts/openpixo-game.ts`. There is no legacy design composer or core-variant switch. `apps/daemon/src/game/prompt.ts` adds daemon model-catalogue and runtime plan-tool facts; the server passes its resolved working directory for managed, template-created, imported and no-project runs, and prompt composition does not change data paths.
- The shared game media contract, engine profile, game plan, recipes, custom instructions, enabled skills and plugin stages enter through explicit inputs. Unknown engines are inspected before editing. Plan mode and text-only provider limits remain explicit.
- Give every host protocol one source: runtime plan-tool names live in `apps/daemon/src/runtimes/plan-tool-note.ts`, and per-turn done/follow-up/focus markers stay outside the cached prefix. Read `docs/prompt-composition.md` before changing prompt text.

## Agent runtime conventions

- Every productized runtime (Codex, Claude Code, OpenCode, Antigravity) keeps real CLI recordings; a new CLI version is replayed against them before support for it is claimed.
- Claude runs keep stdin open (`stream-json`) as generic mid-turn input infrastructure. The user's mid-turn message (`POST /api/runs/:id/steer`) is admitted only through `classifyRunSteering`; clarifying questions never travel through stdin (see "Product invariants").
- Prompt input formats, stdin bookkeeping, Claude `stop_reason` precedence, recordings and steering: `apps/daemon/AGENTS.md` "Agent runtime conventions". Per-runtime behavior: `docs/agent-adapters.md`.

## Product invariants

These hold across web, daemon, CLI and prompts. Each guards money, security or user trust; the linked doc carries the detail.

- **Run start:** every physical Run starts through `internalRunCreation.start(run, analytics, starter)`; `pnpm guard` enforces it. → `apps/daemon/AGENTS.md` "Starting a physical Run"
- **Questions:** the only way to ask the user anything is the inline `<question-form>` artifact, answered as the next user message. There is no native question tool, tool-result endpoint or stdin answer path. → `docs/game-planning.md`
- **Planning:** every new game is set up in the setup dialog and walked through in chat one confirmed step at a time before anything is built; a game is the whole window, not a webpage. The gate is daemon-owned `metadata.gamePlan` enforced by read-only Plan mode, not prompt wording. Only the user approves a plan: the approve route refuses an agent's token and waits while a run is active, and no model output ends planning. → `docs/game-planning.md`
- **First login:** a new user sees a game work before being asked to pay; there is no required plan step in front of the walkthrough, and only an absent `firstRunGuide` starts it by itself. → `docs/first-run.md`
- **Art spending:** only the user sets an art budget, its spending mode, or approves an art card; those routes refuse an agent's token and wait while a run is active. The daemon prices every agent request itself (an agent supplies no quote, price or request id), and a charge counts as used until the cloud proves it kept nothing; never release on a timeout, crash or unknown failure. → `docs/hosted-media-and-art-budget.md`
- **Provider neutrality:** without a user's own key, nothing names the upstream media provider (UI, CLI, prompts, task state, errors, URLs), and hosted links never leave `apps/daemon/src/media/openpixo-hosted.ts`. → `docs/hosted-media-and-art-budget.md`
- **Characters:** only the user's own requests price, order or paint a portrait; an agent's token reads, makes free changes, installs into its own game and suggests. Cloud answers are rebuilt field by field, downloads come only from the service's own origin, and nothing says how a character is made. → `docs/characters.md`

# Git, PRs and review

## Git commit policy

- Git commits must not include `Co-authored-by` trailers or any other co-author metadata.

## Pull request expectations

- Open PRs with `.github/pull_request_template.md` and fill every section, not just the title. Titles use Conventional Commits. What each section must contain (Why, What users will see, Surface area, screenshots, the red spec for a bug fix) is in `CONTRIBUTING.md` "Review"; the issue-first rule and dependency policy are there too.

## Code review guide

- Use `docs/code-review-guidelines.md` as the review standard, and read the touched directory's `AGENTS.md` first. Where they disagree, this `AGENTS.md` wins, including where ADR 0006 drops upstream organization rules.
- Blocking review feedback focuses on correctness, security/secrets, data integrity, repository boundary violations, contract/migration breakage, missing required validation, or high-risk maintainability issues.

## Inherited GitHub automation

`.github/` keeps only PR CI (the `ci.yml` business layer, its atom workflows and shared helpers), `catalog-validate.yml` (pending a scope decision) and `openpixo-release.yml`, a release workflow that has not been used so far: releases are made from a maintainer's machine following the maintainers' release runbook. Upstream release pipelines, notifiers and organization bots were removed under ADR 0006.

- Read `.github/AGENTS.md` before editing anything under `.github/`. Do not add new business-named follow-on workflows; express new CI follow-ons through `ci.yml` plus the existing atom workflows.
- OpenPixo's release channels are Stable and Beta, on separate feeds and app identities; the upstream release channel model is not OpenPixo policy.
- Packaged identity must stay OpenPixo-specific: never ship a build whose app identity, OS protocol, data namespace, or updater feed reuses the upstream identity or feed (ADR 0005). The channel tokens in `tools/pack/AGENTS.md` ("Channel identity rules") are implementation/test inputs and do not define release policy.

# Common commands

```bash
pnpm install
pnpm guard
pnpm typecheck
pnpm tools-dev
pnpm tools-dev run web --daemon-port 17456 --web-port 17573
pnpm tools-dev status --json
pnpm tools-dev logs --json
pnpm tools-dev stop
```

Package-scoped build/test commands are in each layer guide; packaging (`pnpm tools-pack win …`) is in `tools/AGENTS.md`.
