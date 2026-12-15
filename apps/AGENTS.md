# Applications

Start with the [root guide](../AGENTS.md), then read the app guide below. Paths in this file are relative to `apps/` unless stated otherwise.

## Active apps

| App | Owns | Start here |
| --- | --- | --- |
| [Web](web/AGENTS.md) | Next.js App Router, React client, daemon transport and UI | `web/app/` and `web/src/App.tsx`. For the chat panel also read the [chat guide](web/src/components/chat/AGENTS.md). |
| [Daemon](daemon/AGENTS.md) | Express REST/SSE, SQLite, `pixo`, agent processes, skills, artifacts and static serving | `daemon/src/server.ts` and `daemon/src/cli.ts`. Read the [data directory contract](../docs/daemon-data-directory.md) before changing or describing any daemon data path. |
| Desktop | Electron shell, windows, preload and native host behavior | `desktop/src/main/index.ts`. Use `@openpixo/host` for the web/preload boundary. |
| [Packaged](packaged/AGENTS.md) | Packaged sidecar startup, `openpixo://` protocol and desktop handoff | `packaged/src/index.ts`. Keep shell behavior in desktop. |
| [Closure](closure/AGENTS.md) | Independently distributable lifecycle fixture and component contribution | Keep it independent of web and daemon. Keep shell, Store, channel and generation policy out. |

## Daemon layout

The web UI and CLI use the same daemon endpoints and `@openpixo/contracts` types. Keep agent CLI arguments in `daemon/src/runtimes/defs/` and stdout parsing with the matching runtime and its tests.

### Router layout

- Add endpoints to the module that shares the domain and dependencies. Split distinct domains into `daemon/src/routes/` and register them in the closest existing section of `server.ts`.
- Only bootstrap-wide handlers such as `/api/health` and `/api/version` belong directly in `server.ts`. For example, `routes/active-context.ts` owns transient focus (`/api/active`), while chat owns conversations and runs.

## Sidecar awareness

Keep sidecar imports and decisions about `runtime.mode`, namespace, IPC or source in the entry wrappers (`daemon/src/sidecar/`, `web/sidecar/`, desktop main and packaged startup). Business code stays independent of launch mode.

- During `pnpm tools-dev`, `web/next.config.ts` rewrites `/api/*`, `/artifacts/*` and `/frames/*` to the daemon on `PIXO_PORT`. Desktop discovers the web URL from sidecar status. Never guess ports.

## Packaged runtime

- The packaged renderer opens `openpixo://app/`. Resolve the current web sidecar URL per request so a restarted sidecar stays reachable. Node-side requests use real HTTP origins. Ports never define packaged data, log, runtime or cache paths. Keep these namespace-scoped.
- Packaged Next.js SSR runs in the web sidecar. The regular CLI build uses a static export. Keep Next.js output out of `PIXO_RESOURCE_ROOT`, reserved for the daemon's read-only resources. [BUNDLED_RESOURCE_TREES](../tools/pack/src/resources/index.ts) defines the bundle, including game templates and the SDK.

## Test layout

Place app-owned Vitest tests in `<app>/tests/` beside `src/`, mirroring the source path where useful. Use `*.test.ts` or `*.test.tsx`. Cross-app checks go in [e2e/tests](../e2e/tests/) and Playwright suites and UI helpers in [e2e/ui](../e2e/ui/).

## Common app commands

From the repository root, select the owning package and pass specific test files relative to that package. Full web and daemon suites require an explicit request. Follow the root test isolation and spending rules.

```bash
pnpm --filter @openpixo/daemon test tests/active-context-routes.test.ts
pnpm --filter @openpixo/web test tests/i18n/locales.test.ts
pnpm --filter @openpixo/desktop test tests/main/preload-host-boundary.test.ts
pnpm --filter @openpixo/desktop typecheck
pnpm --filter @openpixo/desktop build
```

All five app packages expose `typecheck` and `build`. Use `@openpixo/web`, `@openpixo/daemon`, `@openpixo/desktop`, `@openpixo/packaged` or `@openpixo/closure` as appropriate.
