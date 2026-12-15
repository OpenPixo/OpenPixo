# Local fixture services

Read the [root guide](../../AGENTS.md) and [tools guide](../AGENTS.md). Keep these services self-contained and deterministic. Put product updater logic in the desktop runtime and publication logic in `tools/release`.

| Fixture | Start on loopback | Read from the JSON result |
| --- | --- | --- |
| Update feed and artifacts | `pnpm tools-serve start updater --platform win --json` | `metadataUrl` |
| Release storage | `pnpm tools-serve start release-storage --json` | `endpointUrl`, `bucket` |

- The updater fixture defaults to macOS. Select Windows explicitly. Use the [updater harness](../pack/AGENTS.md#deterministic-fixture-harness) for a matching channel and version. Test the two version floors separately with `--control-app-version-min` and `--control-launcher-version-min`.
- Let the OS choose the port unless the test needs a pinned one. Keep JSON output machine-readable. Close the server on SIGINT and SIGTERM.
- Add new services as explicit `tools-serve start <service>` branches in `src/index.ts` backed by a fixture module and tests. Run `pnpm --filter @openpixo/tools-serve exec vitest run tests/updater-fixture.test.ts` or the matching storage test. For metadata publishing, include `tests/release-metadata-publish.test.ts`.
