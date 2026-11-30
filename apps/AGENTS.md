# apps/AGENTS.md

Follow the root `AGENTS.md` first. This file only records module-level boundaries for `apps/`.

## Active apps

- `apps/closure`: independently distributable OpenPixo Closure content. During the cold-start phase it owns only a Web/daemon-independent lifecycle fixture and component contribution; do not add shell, Store, channel, or generation policy here.
- `apps/web`: Next.js 16 App Router + React 18 web runtime. Entrypoints live in `apps/web/app/`; the main client shell is `apps/web/src/App.tsx`. Web rules (CSS, shared components, i18n, motion, previews, chat panel) are in `apps/web/AGENTS.md`. During local `tools-dev` web runs, `apps/web/next.config.ts` rewrites `/api/*`, `/artifacts/*`, and `/frames/*` to `PIXO_PORT`.
- `apps/daemon`: Express + SQLite local daemon and `pixo` bin. It owns REST/SSE APIs, agent CLI spawning, skills, artifact persistence, static serving, and daemon-managed data. Before describing or changing daemon data paths, read the **Daemon data directory contract** (`docs/daemon-data-directory.md`); it is mandatory and must not be restated here. Daemon code rules are in `apps/daemon/AGENTS.md`.
- `apps/desktop`: Electron shell. Desktop does not guess the web port; it reads runtime status through sidecar IPC and opens the reported web URL.
- `apps/packaged`: Thin packaged Electron runtime entry. It starts packaged daemon/web sidecars, registers the `openpixo://` entry protocol, and delegates desktop host behavior to `apps/desktop`.

## Daemon layout

- `apps/daemon/src/` contains only daemon app source.
- `apps/daemon/tests/` contains daemon tests.
- `apps/daemon/src/sidecar/` contains the daemon sidecar entry.
- CLI/agent argument definition changes belong in `apps/daemon/src/runtimes/defs/`; stdout parser changes belong with the matching runtime helpers and parser tests.

### Router layout

- Existing daemon domain endpoints belong in the matching daemon route file; avoid adding route handlers directly to `apps/daemon/src/server.ts` unless the route is bootstrap-wide or has no clear domain owner.
- New route registrars should be wired into the matching semantic section in `server.ts`; keep sections broad and reuse existing sections before adding a new one.
- Bootstrap-wide routes describe daemon availability or startup metadata shared by every domain. `/api/health` and `/api/version` stay in `server.ts` because they only report process-level status.
- Domain routes describe a product capability or data model. `/api/active` belongs in `apps/daemon/src/routes/active-context.ts` because transient UI focus is its own domain, while chat routes own persistent conversation and run state.
- Add endpoints to an existing route file when they share the same domain language and dependency set. Split a new module under `apps/daemon/src/routes/` when the endpoint introduces a distinct domain or has little dependency overlap with existing route modules.

## Test layout

- App tests follow the root test-location rule (`tests/` sibling to `src/`; root `AGENTS.md` "Boundary constraints"); preserve source-relative subpaths inside `tests/` when useful.
- `apps/web/tests/` contains web-owned Vitest tests and uses `*.test.ts` / `*.test.tsx`.
- Playwright UI automation belongs in `e2e/ui/`; do not add Playwright suites or UI automation helper scripts under `apps/web`.

## Sidecar awareness

- App business layers must not import sidecar packages or branch on `runtime.mode`, `namespace`, `ipc`, or `source`.
- Keep sidecar awareness in `apps/<app>/sidecar` or the desktop sidecar entry wrapper.

## Packaged runtime

- Packaged web uses Next.js SSR through the web sidecar; do not put Next output under daemon `PIXO_RESOURCE_ROOT`.
- Packaged `PIXO_RESOURCE_ROOT` is for daemon non-Next read-only resources. The authoritative bundled-tree list lives in `tools/pack/src/resources/index.ts` and currently includes skills, design templates, official and registry plugin data, frames, prompt templates, and baked plugin-preview metadata.
- Packaged data/log/runtime/cache paths must be namespace-scoped and must not depend on daemon or web ports.
- Daemon↔web packaged traffic still uses an HTTP origin/port because Next.js dev server and SSR proxy paths assume HTTP origins; switching to Unix sockets would require patching Next internals. The invariant is that data/log/runtime/cache paths never embed ports.

## Common app commands

```bash
pnpm --filter @openpixo/web typecheck
pnpm --filter @openpixo/web test
pnpm --filter @openpixo/web build
pnpm --filter @openpixo/daemon typecheck
pnpm --filter @openpixo/daemon test
pnpm --filter @openpixo/daemon build
pnpm --filter @openpixo/desktop typecheck
pnpm --filter @openpixo/desktop build
pnpm --filter @openpixo/packaged typecheck
pnpm --filter @openpixo/packaged build
```
