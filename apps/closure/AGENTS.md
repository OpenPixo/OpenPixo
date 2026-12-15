# OpenPixo Closure

Read the [root guide](../../AGENTS.md) and [apps guide](../AGENTS.md). Closure supplies independently distributable content through public `@openpixo/standalone` contracts.

- Keep the cold-start marker in `src/fixture.ts` independent of web, daemon, HTTP, IPC, sidecar and shell code. Never import `shells/**`.
- In `src/index.ts`, derive the resource contribution's hash and size from the actual artifact bytes. Keep the entrypoint aligned with the built fixture.
- Closure checks compatibility. A matching injected shell updater can check and download during preparation. Leave installation, process termination and Terminal behavior to explicit shell actions.
- Use the package's normal build output. Keep channel pointers, signature verification, Store layout, generation state and packaging, caching, materialization, promotion, release and workflow commands outside this app.

Run `pnpm --filter @openpixo/closure test` for `tests/closure.test.ts`. Both `test` and `typecheck` build the standalone dependency first.
