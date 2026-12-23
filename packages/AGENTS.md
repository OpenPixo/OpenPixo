# Shared packages

Read the [root guide](../AGENTS.md) first. Choose the owner by what crosses the boundary. For exact distributions also read the [Standalone guide](standalone/AGENTS.md).

## Package responsibilities

Each directory below is a package under `packages/` with the matching `@openpixo/` name.

| Package | What belongs here |
| --- | --- |
| `contracts` | Web/daemon DTOs, shared wire validators (including plugin payloads), SSE events, errors, examples and the shared game prompt. Keep it pure TypeScript. No Next.js, Express, filesystem, process, browser, SQLite, daemon or sidecar dependencies. |
| `agui-adapter` | Pure conversion of persisted agent and plugin-stage events to AG-UI. Callers own transport and files. |
| `components` | Shared React primitives and their CSS. Depend only on React and its types. Apps own workflows, layout and product styling. |
| `host` | Renderer-facing desktop bridge, detection and helpers. Keep direct `window.__pixo__` access out of UI code. |
| `plugin-runtime` | Pure manifest and marketplace parsing, source adapters, merging, reference resolution, validation, digests and pipeline fallback. The daemon, web and CI inject I/O. |
| `registry-protocol` | Plugin registry schemas and backend interfaces for list, search, resolve, manifest, doctor and optional publish/yank. Implement network and storage elsewhere. |
| `diagnostics` | Daemon and desktop log collection, redaction, manifests, crash discovery and ZIP export. |
| `download` | Resumable, checksum-verified transfers, deduplication, locking, inspection, removal, copy-and-clear and pruning. Callers supply identity and storage base. |
| `metatool` | Reusable hashing, checks and writes for local build metadata. Each tool owns its `meta.json`. Development-only helpers that `tools-dev` and test setups import from source: stale package builds and agent isolation. |
| `release` | Pure channel, version, metadata, storage prefix, namespace and app identity rules. No files, GitHub/R2 calls, builds or workflows. |
| `launcher-proto` | Launcher validation, paths, runtime and cleanup descriptors, target selection and after-quit arguments. Also the settings an installer bakes into `openpixo-config.json` ([baked-config.ts](launcher-proto/src/baked-config.ts)): writing, reading and the daemon's environment names. Launchers own process orchestration. |
| `standalone` | Signed distribution metadata, verified resources, generation state, namespace bindings and handoff to the selected launcher. Keep it independent of apps and shells. |
| `sidecar-proto` | OpenPixo business actions, DTOs and status shapes. |
| `sidecar` | Generic client, process stamp, private transport, resource ownership, generation fencing and lifecycle operations. |
| `platform` | Generic OS primitives, process-contract serialization, command parsing, process matching/search and user toolchain discovery. |

## Removed directories

Do not restore `packages/shared`. Put shared code with the owner above. Keep app-specific parsing, I/O and enforcement in the app.

## Boundary checklist

- Keep control-plane imports out of app business logic. Neither `sidecar` nor `platform` may hard-code product apps, sources, modes or business messages. Only `sidecar` knows the stamp fields and flags.
- Process discovery uses the argv stamp in [stamp.ts](sidecar/src/stamp.ts). Its only fields are `channel`, `namespace`, `source`, `mode` and `app`. Never add IPC or derive identity/state files from a stamp.
- Sidecar derives private endpoints from that stamp and the OS principal. Treat the Windows pipe or principal-scoped POSIX socket as opaque. The digest identifies the endpoint within that scope.
- Development runtime files default to `<project-root>/.tmp/<source>/<namespace>/`. Use `resolveRuntimeNamespaceRoot` in [paths.ts](sidecar/src/paths.ts) for a live context. Packaged runtime bases already sit inside the namespace.
- Keep user toolchain search paths in [platform/src/toolchain.ts](platform/src/toolchain.ts). The daemon executable resolver and packaged sidecar PATH builder use the same helpers.

## Common package commands

Run from the repository root. Substitute the owning package and affected test paths relative to that package. Keep tests in `tests/` beside `src/`. Rebuild consumed outputs before checking downstream packages.

```sh
pnpm --filter @openpixo/contracts typecheck
pnpm --filter @openpixo/contracts test tests/game-setup.test.ts
pnpm --filter @openpixo/contracts build
```
