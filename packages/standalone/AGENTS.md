# Standalone package guide

Read the [package guide](../AGENTS.md) first. Standalone owns the trust checks and lifecycle of exact distributions across shells.

## Verify and prepare

1. Keep metadata and receipt schemas versioned and deterministic. Verify signatures and the channel before fetching or materializing components. See [protocol.ts](src/protocol.ts) and [store.ts](src/store.ts).
2. Require exactly one `standalone.launcher` and explicit `sync: true` on **every** resource. Materialize them all before marking a generation prepared. The shell supplies Node for cold start. Keep Node outside the blob catalogue.
3. Address immutable blobs by SHA-256. Reject size, digest and extracted-tree mismatches, including for shell-supplied candidates. Use `@openpixo/download` only for transport. Standalone owns the global content-addressed store, materialization, reachability, quarantine and bounded cleanup.

## Activate and hand off

- Keep preparation, authorization, activation and successful-start acknowledgement separate. Bind transitions to the expected revision and generation. Readiness must match the launcher binding, generation, instance and attachment.
- [FossilHandoffHost](src/bootloader-handoff.ts) selects one launcher per host. A failed import requires a fresh host. Never fall back to a different generation in process.
- Expose shell compatibility to Closure through neutral updater and lifecycle ports. Shells own installer and renderer behavior. Keep sidecar operations behind [LifecyclePort](src/launcher.ts). Process identity, IPC, discovery and stop mechanics belong to `@openpixo/sidecar`.

Expose domain types and library APIs. Keep concrete scene assembly, packaging, build caches, promotion, release workflows and argv handling outside this package. Do not depend on `apps/**`, `shells/**`, `.github/scripts`, `tools/pack` or `tools/release`.

Use the [package checks](../AGENTS.md#common-package-commands) with `@openpixo/standalone`. Focus on `tests/blob.test.ts` for resource integrity, `tests/state-machine.test.ts` for transitions and `tests/bootloader-handoff.test.ts` for launcher selection.
