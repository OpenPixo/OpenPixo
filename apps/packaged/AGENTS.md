# Packaged runtime assembly

Read the [root guide](../../AGENTS.md), [apps guide](../AGENTS.md) and [packaged launch and update rules](../../tools/pack/AGENTS.md#packaged-auto-update-architecture-and-harness). This package assembles Electron and headless startup. Keep product behavior in the owning app.

## Startup boundaries

1. Load packaged config and resolve the launcher in `src/index.ts`. Delegate to the selected payload before starting the outer desktop. Preserve the installed executable for recovery.
2. Keep runtime paths scoped by namespace and independent of ports. Follow the [daemon data directory contract](../../docs/daemon-data-directory.md) before changing path propagation. Use `@openpixo/sidecar-proto`, `@openpixo/sidecar` and `@openpixo/platform` for process identity, lifecycle and IPC.
3. Start daemon and web through `src/sidecars.ts` before desktop main. Keep the desktop-auth gate aligned with bridge availability, including deferred desktop startup. Check the headless path when changing shared startup. The daemon and web inherit nothing: add a variable the installed daemon needs to `src/child-env.ts` and to the list in `tests/child-env.test.ts`. Provider keys never go to the web process.
4. Keep Next.js SSR in the web sidecar. Reserve `PIXO_RESOURCE_ROOT` for read-only daemon resources defined by `tools/pack/src/resources/index.ts`.
5. Use the daemon's HTTP URL for main-process requests. The renderer enters through `openpixo://`. In `src/protocol.ts`, resolve the current web URL per request because a restarted sidecar may move. Return 503 when unavailable. Propagate cancellation, quiesce before retirement and restrict transient retries to GET and HEAD. Never retry cancellation or local resource exhaustion.

## Focused checks

From the repository root, select matching tests under `apps/packaged/tests/`. For example, run `pnpm --filter @openpixo/packaged exec vitest run tests/entry-handoff.test.ts tests/sidecars.test.ts tests/protocol.test.ts`. Package `typecheck` builds desktop first. Launcher and update changes also require the [updater validation matrix](../../tools/pack/AGENTS.md#validation-matrix-for-updater-changes).
