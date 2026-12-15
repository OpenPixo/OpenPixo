# Working on OpenPixo tools

Read the [root guide](../AGENTS.md) first. Use the tool that owns the change.

| Tool | Responsibility | Next stop |
| --- | --- | --- |
| `pnpm tools-dev` | Local daemon, web and desktop lifecycle, logs and inspection | `tools/dev/src/index.ts`, `tools/dev/src/config.ts` |
| `pnpm tools-pack` | Packaged builds, installer and payload preparation, lifecycle smoke tests | [Pack guide](pack/AGENTS.md), [cache contract](pack/CACHE.md) |
| `pnpm tools-serve` | Local updater and release-storage fixtures | [Fixture guide](serve/AGENTS.md) |
| `pnpm tools-release` | Release metadata, publishing, reports and notification contracts | `tools/release/src/openpixo/cli.ts` for public Windows releases |

Keep PR-duty automation outside this workspace. Restoring `tools/pr` requires an explicit maintainer decision.

## Orchestration boundary

- Use `@openpixo/sidecar-proto` for roles and actions, `@openpixo/sidecar` for launch, discovery, IPC and stop, and `@openpixo/platform` for OS primitives. Never assemble stamp flags, process matchers, runtime tokens or IPC paths here. Pass namespace and source once.
- Follow the root port rules. Use the URLs returned by the lifecycle tool. Keep packaged paths independent of ports.
- Keep tests in each tool's `tests/` alongside `src/`. Each tool exposes `build`, `typecheck` and `test` under `@openpixo/tools-<name>`. For a focused run, use `exec vitest run tests/<file>.test.ts` with the package filter. The exception is `tools-dev`, which uses `exec node --import tsx --test tests/<file>.test.ts`.

## Validating lifecycle changes

Choose an unused namespace for your own processes. Follow the [daemon data directory contract](../docs/daemon-data-directory.md) separately for isolation. For offline tests use the root test environment rules and `--no-env-file` to prevent automatic loading of local credentials. Keep the same namespace and any `--tools-dev-root` override on every call.

| Check | Command from the repository root |
| --- | --- |
| Foreground daemon and web, including Playwright's webServer | `pnpm tools-dev run web --namespace <name> --daemon-port <port> --web-port <port>` |
| Background daemon and web | `pnpm tools-dev start web --namespace <name>` |
| Desktop on a GUI machine | `pnpm tools-dev start --namespace <name>`, then `pnpm tools-dev inspect desktop status --namespace <name> --json` |
| Process status or combined diagnostics | `pnpm tools-dev status --namespace <name> --json` or `pnpm tools-dev check --namespace <name>` |
| Shutdown of your own run | `pnpm tools-dev stop --namespace <name>` |

For stamp or namespace changes, run two namespaces concurrently. In **each namespace**, run `pnpm tools-dev inspect desktop eval --expr "document.title" --namespace <name>` and `pnpm tools-dev inspect desktop screenshot --path <png-path> --namespace <name>`. Check that each result belongs to the expected desktop.

For path or log changes, run `pnpm tools-dev logs --namespace <name> --json`. Check the reported paths under the resolved namespace root. The default log directory is `.tmp/openpixo-tools-dev/<namespace>/logs/`, derived from `SIDECAR_SOURCES.TOOLS_DEV` and the sidecar path helpers.

## Packaging scope

Windows is the release platform. For NSIS build examples, local lifecycle scope and updater acceptance, follow the [pack guide](pack/AGENTS.md). Installer resources belong under `tools/pack/resources/`. Keep the updater and launcher handoff in the apps. Building an artifact does not authorize installation or publication.
