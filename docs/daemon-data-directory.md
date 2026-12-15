# Daemon data directory contract

This document is the only repository-wide source of truth for daemon-managed data
paths. Every README, guide, deployment note and operational handoff that mentions
daemon data paths points here (or to the root `AGENTS.md` heading of the same name)
instead of restating the rules. Read it before you create, move, describe or
document any path the daemon owns.

## No concrete examples

This boundary is strict.

- Do not introduce concrete filesystem examples for the daemon data directory, recommended data directory, shared data directory, deployment mount, or example data directory.
- If existing code exposes a legacy fallback, treat it as implementation detail or a known escape candidate (below), not as a documentation pattern to copy.
- If a change needs a data-path rule that is not covered here, request a core-maintainer decision in the PR instead of inventing a new convention.

## One data root

The daemon has one active data-root truth source:

- On daemon startup, `apps/daemon/src/server.ts` resolves `PIXO_DATA_DIR` into `RUNTIME_DATA_DIR`.
- All daemon-owned data paths must derive from `RUNTIME_DATA_DIR` or from a constant derived from it, such as `PROJECTS_DIR` or `ARTIFACTS_DIR`.
- `PROJECTS_DIR` is the managed-project root. Imported-folder projects are the explicit exception: they use `metadata.baseDir` for the user-selected external workspace.
- `ARTIFACTS_DIR`, SQLite, app config, MCP config/tokens, plugin state, checkpoint stores, generated files, logs owned by sandbox mode, and agent runtime homes are daemon data and must remain under the resolved daemon data root unless this document names a specific exception.
- Agent subprocesses receive the resolved daemon data root as `PIXO_DATA_DIR`. They must inherit the daemon's truth source instead of guessing their own data path.

## Writer ownership and retention

Only one daemon can own a resolved data root. Startup takes an exclusive
SQLite lock before recovering interrupted runs and media tasks. A second
daemon must use a separate root or wait for the first one to stop. A process
exit releases the lock automatically. Do not remove the lock file.

At startup the daemon log reports run journal counts, bytes and cleanup
candidates. The default is a dry run. Set `PIXO_RUN_JOURNAL_GC=1` before
starting the daemon to remove eligible event streams. This permanently
removes detailed event replay for those runs. Run status, project files
and messages are preserved. A stream must belong to a terminal,
non-resumable run and have no message or media task reference. The run and
stream must both have been inactive for at least 30 days. Active, recently
updated and unrecognized records remain untouched.

Snapshot maintenance separately reports eligible unreferenced chat artifacts.
Set `PIXO_CHAT_ARTIFACT_GC=1` to enable that sweep. Referenced snapshots
remain protected. By default a new capture can use up to 64 MiB per blob,
2 GiB per project and 8 GiB total. Exceeding the limit prevents saving the
new snapshot while the chat message can still finish.

## Development propagation

- `tools-dev` consumes sidecar launch/discovery/lifecycle atomics and owns only developer orchestration policy.
- `tools-dev --namespace <name>` does not, by itself, define daemon data isolation.
- A development run that needs an isolated daemon data root must pass `PIXO_DATA_DIR` into the daemon process environment. After that, the daemon resolves it once and all daemon data paths flow from `RUNTIME_DATA_DIR`.

## Packaged propagation

- `tools-pack` / `apps/packaged` own packaged channel and namespace layout.
- Packaged code resolves the final namespace-scoped daemon data root before spawning the daemon.
- The packaged daemon receives that final data root as `PIXO_DATA_DIR`; daemon code must not infer packaged data paths from app names, Electron `userData`, ports, channel names, or namespace names.

## Sanctioned exceptions

- `PIXO_MEDIA_CONFIG_DIR` is a narrow override for `media-config.json` only. It is not a second daemon data root.
- External tool homes such as `CODEX_HOME` are integration inputs, not daemon data roots. The daemon must not describe them as OpenPixo runtime data.
- Agent/project-cwd skill staging aliases are not daemon data roots.
- Manifest metadata keys and CSS identifiers are semantic namespaces, not filesystem path conventions.

## Known escape candidates

These exist in code and must not be reused:

- Module-level defaults that point at a cwd-relative legacy data directory.
- Helper defaults such as `defaultRegistryRoots()` that recompute a data root from `process.env.PIXO_DATA_DIR` or a cwd fallback instead of receiving `RUNTIME_DATA_DIR`.
- `openDatabase(projectRoot)` calls that rely on its fallback instead of passing the resolved data root.
- Script help text or examples that suggest concrete legacy data directories.

Do not extend these escape patterns. When a fix is obvious, route the path
through `RUNTIME_DATA_DIR` or an explicit data-root argument. When it is not
obvious, block the PR and request core-maintainer guidance.
