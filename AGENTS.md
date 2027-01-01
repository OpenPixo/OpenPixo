# OpenPixo contributor guide

OpenPixo is a local agent workbench for independent game developers. This file
holds the rules shared by every coding agent and contributor in this repository.

## Start here

1. Check the worktree and `git status --short --branch`. Keep existing edits
   intact. If `CLAUDE.local.md` exists here, follow its local pointer before
   starting, even when your agent does not expand `@` imports. Without it,
   continue with the public guides. Never copy private notes into this repository.
2. Read the guides from root to target in the [layer map](#layer-guides).
   When switching repositories, read that repository's own guide and tool pins.
3. Find the [task reference](#read-before-you-change) and the smallest check
   that demonstrates the intended behavior. For a bug, reproduce it first.
4. Before handoff, follow the [validation strategy](#validation-strategy).
   Report what changed, which checks ran, and any unverified behavior.

### Keeping instructions current

- Maintain repository-wide rules here and local details in the owning layer.
  `CLAUDE.md` and `GEMINI.md` point here. Agents that load only one file must
  still follow the layer map. Keep entry files short and avoid parallel rule sets.
- Keep workflow and product decisions in the relevant guide, feature document
  or [ADR](docs/adr/). Verify commands against the owning manifest and flags
  against source. Update links and referenced headings with the change.
- Keep dated status, release procedures and session handoffs in the private
  maintainer notes. References to `openpixo-internal/…` refer there.
  Exclude local runtime data, scratch notes, credentials, caches and test reports.
- The [starter games](game-templates/README.md) ship their own
  `game-templates/*/files/AGENTS.md`. Those are project notes for game authors.
  Keep them specific to the generated game, free of contributor policy or session
  history. See [prompt composition](docs/prompt-composition.md).

## Layer guides

Read each applicable parent before its children. A child adds local requirements.
The root governs cross-layer boundaries, validation and product invariants.

| Work | Guides in order |
| --- | --- |
| Web, desktop, daemon and packaged apps | [Apps](apps/AGENTS.md) → [Web](apps/web/AGENTS.md) → [Chat](apps/web/src/components/chat/AGENTS.md), or [Daemon and CLI](apps/daemon/AGENTS.md), [Packaged](apps/packaged/AGENTS.md), [Closure](apps/closure/AGENTS.md). Desktop starts in Apps. |
| Contracts, components, host, platform and sidecars | [Packages](packages/AGENTS.md) → [Standalone](packages/standalone/AGENTS.md) |
| Distribution shells | [Shells](shells/AGENTS.md) → [Terminal](shells/terminal/AGENTS.md) |
| Local development, packaging, services and releases | [Tools](tools/AGENTS.md) → [Pack](tools/pack/AGENTS.md) and [cache](tools/pack/CACHE.md), or [Serve](tools/serve/AGENTS.md) |
| Cross-app tests, Playwright, workflows | [E2E](e2e/AGENTS.md), [GitHub](.github/AGENTS.md) |
| Resources | [Skills](skills/AGENTS.md), [Plugins](plugins/AGENTS.md), [Design templates](design-templates/AGENTS.md) |

## Read before you change

New here? Read the [overview](README.md) ([中文](README.zh-CN.md)),
[quickstart](QUICKSTART.md), [contributing guide](CONTRIBUTING.md)
([中文](docs/i18n/CONTRIBUTING.zh-CN.md)), [running guide](docs/RUNNING.md)
and [Windows setup](docs/windows-troubleshooting.md).

| Task | Reference |
| --- | --- |
| Architecture, skills, adapters or modes | [Architecture](docs/architecture.md), [skills protocol](docs/skills-protocol.md), [agent adapters](docs/agent-adapters.md), [modes](docs/modes.md), [references](docs/references.md) |
| Game prompt, setup, plans, questions or game verification | [Prompt composition](docs/prompt-composition.md), [game planning](docs/game-planning.md) |
| First login, finished sample or instant play | [First run](docs/first-run.md) |
| Hosted generation, provider naming, recipe spending or budgets | [Hosted media and art budget](docs/hosted-media-and-art-budget.md). Studio and Tools drafts cover the [asset generator](specs/current/asset-generator.md) and [Tools page](specs/current/tools-page.md). |
| Screens cut from their picture, `pixo game picture` | [Picture parts](docs/picture-parts.md) |
| One part changed in all pictures of a figure, `pixo asset repaint` | [Repainting](docs/asset-repaint.md) |
| Places of isometric games, `pixo game map` | [Isometric maps](docs/isometric-maps.md) |
| Ground and places of side-view games, `pixo game map` | [Side-view maps](docs/side-view-maps.md) |
| Visual effects of games, `pixo game effect` | [Effects](docs/game-effects.md) |
| Damage numbers, health bars and hearts, `pixo game hud` | [HUD treatments](docs/game-hud.md) |
| Free music and sound effects for games | [Sound library](docs/sound-library.md) |
| Free Chinese and English fonts for games | [Font library](docs/font-library.md) |
| Characters, moving characters or SDK players | [Characters](docs/characters.md) |
| Agent launch, parsing, stdin, steering or starting a Run | [Runtimes](apps/daemon/AGENTS.md#agent-runtime-conventions), [Run creation](apps/daemon/AGENTS.md#starting-a-physical-run) |
| Chat rendering, tool calls and execution records | [Chat UI](apps/web/AGENTS.md#chat-ui-conventions), [panel spec](specs/current/chat-panel-next.md) and [plan](specs/current/chat-panel-next-plan.md) |
| Web styles, components, i18n, motion or sidebar | [Web](apps/web/AGENTS.md), [session sidebar](specs/current/openpixo-session-sidebar.md) |
| Telemetry | [Usage events](docs/telemetry/usage-events.md). Keep collection opt-in, counts only, sent to OpenPixo's own ingest Worker. |
| Daemon data or broad refactors | [Data directory](docs/daemon-data-directory.md), [maintainability roadmap](specs/current/maintainability-roadmap.md) |
| CI planner, scope, confidence, routing or omissions | [GitHub](.github/AGENTS.md), [CI spec](specs/current/ci.md) |
| Installer, channel identity, updater or cache keys | [Packaged updates](tools/pack/AGENTS.md#packaged-auto-update-architecture-and-harness), [build cache](tools/pack/CACHE.md) |
| Bug fixes, tests and PRs | [Bug follow-up](docs/testing/bug-follow-up.md), [test efficiency](docs/testing/test-efficiency.zh-CN.md), [review guidelines](docs/code-review-guidelines.md) |

## Development workflow

### Windows

Windows is the release platform. Use **Node 24** and **pnpm 10.33.2** from
[package.json](package.json). In a checkout with the ignored local toolchain,
run this in PowerShell from the repository root in each new shell.

```powershell
$toolchain = Join-Path $PWD '.cache\toolchain\node_modules'
$env:Path = (Join-Path $toolchain 'node\bin') + ';' + (Join-Path $toolchain '.bin') + ';' + $env:Path
node --version
pnpm --version
```

Leave global installations alone. For a fresh machine, follow the setup guide
above. Windows may compile `better-sqlite3` through node-gyp and require Visual
Studio Build Tools 2022 or newer. macOS and Linux retain development tooling.

### Common commands

- Run `pnpm install` after changes to manifests, workspace layout, packages,
  command entrypoints, binaries or links. Rebuild consumed package outputs.
- Use **only** `pnpm tools-dev` for local daemon, web and desktop lifecycle.
  For web only, run `pnpm tools-dev run web --namespace <name> --daemon-port <port> --web-port <port>`.
  Use the reported URLs. The tool exports `PIXO_PORT` and `PIXO_WEB_PORT`.
  Never set `NEXT_PORT`.
- Use `pnpm tools-dev status --namespace <name> --json` or
  `pnpm tools-dev logs --namespace <name> --json` to inspect that run.
  Stop only your own run with `pnpm tools-dev stop --namespace <name>`.
  Never stop, uninstall or reuse a maintainer's installed instance.

### Root command boundary

Keep root scripts to repository checks, the four `tools-*` control planes,
install/bootstrap and the existing maintenance backfill. Use package scripts
via `pnpm --filter @openpixo/<package> …`. Do not add root build, test, e2e or
lifecycle aliases (`dev`, `dev:all`, `daemon`, `preview`, `start`).

### Daemon data directory contract

Read the [single data directory contract](docs/daemon-data-directory.md) before
creating, moving or describing a daemon-owned path. Never give a concrete data
path example. Ask for a core-maintainer decision in the PR if the contract
does not cover a case.

`apps/daemon/src/server.ts` resolves `PIXO_DATA_DIR` once into `RUNTIME_DATA_DIR`.
Derive every daemon-owned path from it and propagate it to agents as
`PIXO_DATA_DIR`. An isolated test needs an independent data root as well as a
fresh namespace. Imported projects use their selected external workspace.

### Validation strategy

1. Use focused tests for changed behavior and its integration boundaries.
   **Never run full daemon or web suites locally without an explicit request**,
   including during final regression. Follow the owning guide for commands.
2. Keep offline checks isolated. The daemon and e2e test setups remove agent CLIs,
   `*_BIN` settings and provider keys by themselves, retries included. A test puts
   its own fake in front. **Nothing protects** `pnpm tools-dev` or a script run by
   hand: clear `FAL_KEY` and `PIXO_FAL_KEY`, keep real CLIs off `PATH` and pass
   `--no-env-file`. Daemon and web tests stop on an outdated package build and
   name the command that updates it.
3. **Live provider or model runs require explicit approval for that run.**
   Check [provider gates](e2e/tests/openpixo/live-codex.test.ts). Distinguish
   fixtures, recordings, local builds and real acceptance in results.
4. Before marking ready or publishing, run `pnpm guard`, `pnpm typecheck`
   and the relevant package tests and builds. Inspect the diff. Investigate
   any failing CI lane and rerun the affected checks.

### Bug follow-up workflow

Start with a falsifiable red spec. Verify it passes after the fix. Compare
failures against a clean baseline before calling them pre-existing. For a visible
bug, include a way to verify it by hand. Follow the linked bug playbook.

## Architecture rules

- [Workspace packages](pnpm-workspace.yaml) live in `apps/*`, `packages/*`,
  `shells/*`, `tools/*` and `e2e`. Write project code, entrypoints, tests,
  configs and reporters in TypeScript. Edit source, never generated `dist/`.
  New JavaScript needs a generated, vendor or compatibility justification
  accepted by [guard](scripts/guard.ts).
- In apps, packages and tools, keep tests in a sibling `tests/` outside `src/`.
  Cross-app, cross-runtime and repository-resource checks go in `e2e/tests/`.
  Playwright belongs in `e2e/ui/`. Never import another app's private source
  or tests. Extract shared logic to a pure package.
- Keep sidecar awareness in entry wrappers. Only `@openpixo/sidecar` owns the
  five-field argv stamp, IPC paths and process discovery. Orchestration uses
  its client and atomic operations. Packaged paths depend on namespace, never
  ports. See [package boundaries](packages/AGENTS.md#boundary-checklist).

### Capability exposure (UI/CLI dual-track)

Ship every user-facing capability in **one change** across these surfaces.

1. Define DTOs, SSE unions, errors, task shapes and examples in pure
   [contracts](packages/contracts/src/api/).
2. Add a domain module and [daemon route](apps/daemon/src/routes/).
   The same `/api/*` endpoint serves both clients. Keep `server.ts` and
   `cli.ts` to registration for new domains.
3. Wire [web](apps/web/src/) and a `pixo` subcommand via `SUBCOMMAND_MAP` in
   [cli.ts](apps/daemon/src/cli.ts). Support `--json` and
   `--prompt-file <path|->` for long prompts. Follow `pixo recipe` or
   `pixo game plan`. Explain a genuinely inapplicable surface in the PR.

### Prompt composition

All projects use [composeOpenPixoGamePrompt](packages/contracts/src/prompts/openpixo-game.ts).
[Daemon prompt inputs](apps/daemon/src/game/prompt.ts) supply model and runtime
facts. Use the server-resolved working directory for managed, template, imported
and no-project runs. Keep media, engine, plan, recipes, custom instructions,
skills and plugins explicit. Inspect unknown engines before editing. Preserve
Plan mode and text-only limits. Keep plan-tool names in
[plan-tool-note.ts](apps/daemon/src/runtimes/plan-tool-note.ts) and per-turn
markers outside the cached prefix.

### Agent runtime conventions

Check the [runtime registry](apps/daemon/src/runtimes/registry.ts) for Codex,
Claude Code, OpenCode, its BYOK and hosted variants, and Antigravity. Keep real
CLI recordings and replay them before claiming new version support. Follow
[daemon conventions](apps/daemon/AGENTS.md#agent-runtime-conventions) for
stdin and turn boundaries. Only `classifyRunSteering` admits mid-turn messages
via `POST /api/runs/:id/steer`. Codex app-server supports steering. Claude
keeps stream-json stdin open for turn handling and cannot steer.

## Product invariants

These rules govern agents **inside OpenPixo** across daemon, UI, CLI and prompts.

- **Run creation** must go through
  `internalRunCreation.start(run, analytics, starter)`. Guard enforces this.
- **Questions** use only an inline `<question-form>` artifact. The answer is
  the next user message. No native question tool, tool-result route or stdin answer.
- **Planning** starts new games with setup and one confirmed step at a time.
  A game fills the window. The daemon owns `metadata.gamePlan` and enforces
  read-only Plan mode until the user approves. Model output cannot approve.
  An approved plan is [a project file](docs/game-planning.md#the-plan-file) the agent
  edits. The daemon keeps each yes and finished stage outside it.
  Preserve the [documented exceptions](docs/game-planning.md#plan-state-and-the-gate).
- **First login** shows a working game before asking for payment. Never require
  a plan before the walkthrough. Only an absent `firstRunGuide` can auto-start it.
- **User authority** goes through [requireUserApproval](apps/daemon/src/http/user-approval.ts).
  Reject agent tokens. Signed desktop actions bind to one action and project
  scope, expire and work once. Unsigned requests wait until all runs finish.
  Plan approval, later plan decisions, budget, spending mode and art approvals
  also wait for this project's runs. [Recheck after awaits](docs/hosted-media-and-art-budget.md#who-is-the-user).
- **Art spending** uses only user-set limits and approvals. The daemon prices
  each agent request and reserves synchronously. Agents supply no quote, price
  or request ID. Count the charge until the cloud proves it kept nothing.
  Never release funds on timeout, crash or an unknown result.
- **Hosted media** keeps the upstream provider private unless the user supplies
  their own key. Protect UI, CLI, prompts, state, errors, URLs and logs. Hosted
  links stay inside [the adapter](apps/daemon/src/media/openpixo-hosted.ts).
- **Characters** reserve pricing, orders and portrait generation for the user.
  Agent tokens may read, suggest, make free changes and install into their own
  game. Rebuild cloud answers field by field, download only from the service
  origin and keep production methods private.

## Product and fork status

- Follow [ADR 0006](docs/adr/0006-full-hard-fork.md). OpenPixo is a full hard
  fork at `9724c44142ea0afaee3d207f37901b31c66a44ad` (0.25.1). Port upstream
  fixes by hand. Never merge or rebase onto upstream.
- The root uses [FSL-1.1-ALv2](LICENSE) ([ADR 0013](docs/adr/0013-fsl-license.md)). `skills/`, `plugins/`,
  `prompt-templates/`, `design-templates/`, `game-templates/` and `game-sdk/`
  retain [Apache-2.0](LICENSE-APACHE). Preserve [NOTICE](NOTICE) and attribution.
- Use `openpixo`, `@openpixo/*`, `pixo` and [product constants](packages/contracts/src/product.ts).
  Follow [ADRs 0008–0011](docs/adr/0011-remove-upstream-identifiers.md).
  Preserve the [slim core](docs/adr/0012-slim-core.md) and
  [catalogue scope](docs/coordination/PHASE1-CATALOG-REVIEW.md). Do not restore
  retired surfaces, `apps/nextjs`, `apps/landing-page` or `packages/shared`.

## Git commit policy

Never add co-author trailers or other co-author metadata. Use Conventional
Commit titles. Follow [Contributing](CONTRIBUTING.md) for issue-first work and
exact dependencies. Fill every [PR template](.github/pull_request_template.md)
section, including UI entry screenshots and a red spec for fixes. Review against
the [review guide](docs/code-review-guidelines.md) and touched layers. This
guide prevails on conflicts, including upstream organization rules.

Block on correctness, security, secrets, data integrity, broken boundaries,
contract or migration regressions, missing validation and high-risk maintenance issues.

Keep PR CI in `ci.yml` and its atoms. Retain catalogue validation and the
manual release workflow. Follow the maintainer release runbook. Stable and Beta
have distinct feeds and app identities. Keep app identity, OS protocol, namespace
and updater feed separate from upstream. [Channel tokens](tools/pack/AGENTS.md#channel-identity-rules)
are implementation and test inputs.
