# Terminal Shell guide

Read the [shell guide](../AGENTS.md) first. Terminal ships equivalent POSIX `/bin/sh` and Windows PowerShell 5.1 carriers. pnpm manages workspace dependencies and tests. The installed shell must work offline without pnpm, TypeScript or a preinstalled Node.

## Build and launch

- Keep `sh/` and `ps1/` aligned with [contract/](contract/). The scene scripts assemble each target from explicit Closure, Standalone, Sidecar and Platform build artifacts. The distribution scripts add signed metadata and public trust and produce a complete offline archive. Any thin installer must pin one immutable archive URL and digest. Never resolve a mutable latest pointer at install time.
- Pin official Node archives in [node-lock.json](node-lock.json) and verify their bytes. At launch, resolve fixed paths inside the installation, verify the executable digest, `node --version` and installed manifest digest, then pass contract JSON and run `runtime/fossil.mjs` with absolute paths. Keep archive identity separate from installed manifest identity.
- Keep release parsing and generation/reference changes out of native scripts. The fossil adapter delegates store, update, activation, rollback and lifecycle transactions to `@openpixo/standalone`. Adapt its `LifecyclePort` through public `@openpixo/sidecar` APIs only.
- Keep the existing `runtime/*.mjs` adapters thin. No TypeScript runtime or `src/` tree. Do not depend on app sources, `.github/scripts`, `tools/pack` or `tools/release` in the distributed shell.

## Focused checks

Read the [lifecycle model](model/README.md) for changes to attachments, retirement or handoff. Keep its TypeScript model test-only. The fixture updater exercises the Electron provider contract, including progress, foreign-reference blocking, defer, forced stop, installer handoff and confirmation by the replacement shell. It has no user-facing update flow.

```sh
pnpm --filter @openpixo/terminal typecheck
pnpm --filter @openpixo/terminal test tests/contract.test.ts
```

Use the package test script to build prerequisite artifacts. For native checks choose `tests/win.test.ts` or `tests/mac.test.ts` on the matching target. Set `PIXO_TERMINAL_NODE_ARCHIVE` to its locked archive or supply the matching filename under `.tmp/terminal-e2e/node/` at the repository root. Report skipped targets separately.
