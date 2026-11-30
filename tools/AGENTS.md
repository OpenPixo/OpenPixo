# tools/AGENTS.md

Follow the root `AGENTS.md` first. This file only records module-level boundaries for `tools/`.

## Active tools

- `tools/dev` provides `@openpixo/tools-dev` and the `tools-dev` bin. It is the only currently active local development lifecycle control plane.
- `pnpm tools-dev` manages daemon -> web -> desktop.
- `pnpm tools-dev run web` runs foreground daemon + web for the Playwright webServer flow.
- `pnpm tools-dev inspect desktop ...` inspects the desktop runtime through sidecar IPC.
- `tools/pack` provides `@openpixo/tools-pack` and the `tools-pack` bin. The active slice is packaged artifact build/install/start/stop/logs/uninstall/cleanup/list/reset plus release artifact preparation. Windows is the release lane; the inherited mac lane and Linux AppImage lane (with optional containerized builds) still exist but are not OpenPixo release targets yet.
- `tools/serve` provides `@openpixo/tools-serve` and the `tools-serve` bin. It owns local fixture services such as `tools-serve start updater`.
- `tools/release` provides `@openpixo/tools-release` and the `tools-release` bin. It owns release metadata, storage publishing, release reports, and notification-facing file/data contracts; artifact build, cache, installer, payload, and smoke work stays in `tools/pack`.

## Retired tools

- `tools/pr` / `@openpixo/tools-pr` / `pnpm tools-pr` has been retired from this repository. Maintainer PR-duty workflows live outside the product workspace; do not restore an OpenPixo-local PR-duty tool without a new explicit maintainer decision.

## Packaging scope

- Keep `tools-pack` focused on packaging/runtime control, release artifact preparation, and the packaged-updater acceptance harness. The updater product surface and launcher handoff live in `apps/desktop` and `apps/packaged`; do not duplicate that application logic in the tool.
- Pack-specific Electron builder resources belong under `tools/pack/resources/`; do not reference app/docs/download assets directly from pack logic.
- Namespace controls packaged data/log/runtime/cache paths. Ports are transient transport details and must not participate in path decisions.
- There is no root `pnpm build` aggregate. Use package-scoped builds for source packages and `pnpm tools-pack ...` for packaged artifact build/install/release flows.

## Orchestration boundary

- Tool tests follow the root test-location rule (`tests/` sibling to `src/`; root `AGENTS.md` "Boundary constraints").
- Orchestration layers must consume primitives from `@openpixo/sidecar-proto`, `@openpixo/sidecar`, and `@openpixo/platform`.
- Do not hand-build `--pixo-stamp-*` args, process-scan regexes, runtime tokens, process roles, or duplicate namespace/source args in `tools/dev`, future `tools/pack`, or packaged launchers.
- Port flags and the env names `tools-dev` exports (`PIXO_PORT`, `PIXO_WEB_PORT`) are defined in root `AGENTS.md` "Local lifecycle".

## Validating lifecycle changes

- For local web runtime loops, prefer `pnpm tools-dev run web --daemon-port <port> --web-port <port>`.
- Desktop, on a GUI-capable machine: run `pnpm tools-dev`, then `pnpm tools-dev inspect desktop status`.
- Stamp/namespace changes must validate two concurrent namespaces and run desktop `inspect eval` plus `inspect screenshot` for each namespace.
- Path/log changes must run `pnpm tools-dev logs --namespace <name> --json` and confirm log paths are under `.tmp/tools-dev/<namespace>/...`.

## Common tools commands

```bash
pnpm --filter @openpixo/tools-dev typecheck
pnpm --filter @openpixo/tools-dev build
pnpm --filter @openpixo/tools-pack typecheck
pnpm --filter @openpixo/tools-pack build
pnpm --filter @openpixo/tools-serve typecheck
pnpm --filter @openpixo/tools-serve build
pnpm --filter @openpixo/tools-release typecheck
pnpm --filter @openpixo/tools-release build
pnpm --filter @openpixo/tools-release test
pnpm tools-dev
pnpm tools-dev start web
pnpm tools-dev run web --daemon-port 17456 --web-port 17573
pnpm tools-dev status --json
pnpm tools-dev logs --json
pnpm tools-dev stop
pnpm tools-dev check
pnpm tools-dev inspect desktop status --json
pnpm tools-dev inspect desktop screenshot --path <png-path>
pnpm tools-pack win build --to nsis
pnpm tools-pack win install
pnpm tools-pack win inspect --expr "document.title"
pnpm tools-pack win cleanup
pnpm tools-serve start updater
```

`pnpm tools-pack mac …` and `pnpm tools-pack linux …` targets also exist (see `tools-pack --help`) but are not OpenPixo release targets yet.
