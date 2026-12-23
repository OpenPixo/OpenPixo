# Packaging and installer validation

Read the [root guide](../../AGENTS.md) and [tools guide](../AGENTS.md). Before changing a cache node, its key, inputs or outputs, read [CACHE.md](CACHE.md). It covers determinants, materialization, signing, confidence and required tests.

## Packaging boundaries

- `pnpm tools-pack win` owns artifact builds, payload validation, install, start, inspect, logs, stop, uninstall and cleanup. See `pnpm tools-pack win --help` for flags, including namespace listing, reset and IPC diagnostics. Windows NSIS is the release target. The inherited macOS smoke harness and Linux AppImage, headless and containerized tooling remain available for development.
- Keep shared work in named units under `src/` such as `cache/`, `config/`, `launcher/`, `resources/`, `updates/` and `versioning/`. Use `win/` or `mac/` for platform code. A new top-level `src/*.ts` triggers conservative Windows payload validation in CI.
- Mirror ownership in `tests/`. Use the test-only `@/*` alias and `?raw` for source assertions. Avoid depth-dependent `../src/` imports and file URLs.
- Use the shared sidecar launch, discovery, invoke and stop primitives. Keep process identity and IPC in the sidecar packages. Namespace controls packaged runtime paths, including for a namespace-named macOS install. Follow the [daemon data directory contract](../../docs/daemon-data-directory.md) for daemon storage.
- Keep electron-builder inputs under `tools/pack/resources/`. Never depend on Downloads, web public assets or docs assets. Release metadata and publication belong to `tools/release`.

## Isolated Windows builds

Choose a short, unused namespace and task-local output root. Long namespaces can push nested Next.js files over the Windows 260-character path limit during NSIS extraction even if the unpacked build is complete. Reserve long names for path-length tests.

```text
pnpm tools-pack win build --to nsis --namespace <name> --dir <root>
```

- `--dir` selects output, runtime and installation validation roots. Keep the default shared build cache. Supply `--cache-dir` only for cache isolation or cold-cache tests. Use `--portable` for distribution so local runtime roots stay off the artifact.
- A build request alone authorizes no installation, OS registration, installed-app lifecycle, cleanup or release. For an authorized smoke test, pass the same `--namespace` and `--dir` throughout. Inspect the intended install with `pnpm tools-pack win inspect --expr "document.title" --namespace <name> --dir <root>`. Never stop, uninstall or reuse a hands-on instance.
- Check app identity as well as namespace before installation. A beta version can select the public display name and shortcut even under a custom namespace. `reset` can span namespaces. Scope Windows registry inspection and cleanup through `reg.exe` to entries matching the namespace install or uninstaller paths. Preserve user data. Keep NSIS automation logs, markers and timings visible alongside runtime logs.

## Packaged auto-update architecture and harness

Read this section before changing packaged launch, updater behavior, channel identity or installers.

### Architecture map

| Owner | Contract |
| --- | --- |
| `apps/desktop/src/main/updater.ts` and `updater/` | Feed parsing, artifact selection, verification, download store, progress, activation and installer launch. |
| Desktop `runtime.ts` and `index.ts` | Updater IPC (`pixo:update:*`), status events and scheduling. Separate installer launch from explicit quit. The packaged macOS menu mirrors state and opens the renderer dialog. Keep one updater and no Windows/Linux menu action. |
| `apps/web/src/lib/updater.ts` and `apps/web/src/components/` | Normalize snapshots. `UpdaterPopup.tsx` shows ready updates in the rail, `UpdateDialog.tsx` handles menu checks and `RequiredUpdateGate.tsx` handles mandatory updates. Route visible copy and native menu labels through web i18n. |
| `packages/launcher-proto` | Pointer, attempt, desktop handoff shapes and payload selection. Baked installer settings: add one to the table in `src/baked-config.ts` and fill it in `src/config/baked.ts` here. `e2e/tests/packaged/baked-settings.test.ts` follows each to the daemon. Keep `runtime.json` and `attempt.json` as the only payload-version state machine. |
| [Packaged entry](../../apps/packaged/AGENTS.md) | Delegate to the selected payload before starting the outer desktop. Supply the active app version and namespace-scoped update root to desktop main. Keep `install.json` pointing to the physically installed outer executable through every payload change. |
| `apps/daemon/src/sidecar/payload-desktop-handoff.ts` | For historical launchers, confirm and shut down the exact outer desktop via the sidecar client and start the payload with `spawnSidecar`. Preserve the true previous pointer through `prepared` → `armed` → `confirmed`. |

### Channel identity rules

Only `PUBLIC_RELEASE_CHANNELS` in `packages/release/src/index.ts` defines public channels. Other descriptors, including `prerelease`, are implementation and test inputs.

| `--release-channel` | Required `--app-version` | Windows namespace | Product |
| --- | --- | --- | --- |
| `stable` | `x.y.z` | `release-stable-win` | OpenPixo |
| `beta` | `x.y.z-beta.N` | `release-beta-win` | OpenPixo Beta |

Public Windows builds require `--portable`, the channel namespace and feed, and NSIS. Verify extracted installer and update payload bytes against the materialized build, including on cache hits. Windows code signing is opt-in. When using `--signed`, set `PIXO_WIN_SIGN_PUBLISHER` to the exact certificate subject for the configured signing method and verify the timestamped signatures. Keep signing material out of the cache and credentials out of logs.

Keep app identities, OS protocol registrations, runtime namespaces, shortcuts and feeds independent. Stable registers `openpixo`, Beta registers `openpixo-beta`. Never reuse upstream identity or endpoints. Inspect the resolved config for unintended feed or cloud overrides. Stable requires cloud configuration.

### Release metadata shape

- Packaged desktop updates require the exact `publicUpdateFeedUrl` for the running release channel and [the release trust checks](../release/UPDATE-TRUST.md). Without the channel URL, updates stay off. Keep alternate feeds, version overrides and loopback HTTP confined to isolated fixtures.
- `tools/release/src/openpixo/` owns the public Windows path. `pnpm tools-release openpixo metadata` writes local metadata and checksums. `publish`, `rollback` and `set-min-version` default to dry runs. Never infer permission to publish or override signature checks from local validation.
- With a valid launcher context, prefer `platforms.<platform>.artifacts.payload`. Keep the installer (`installer` on Windows, `dmg` on macOS) for recovery. Require a checksum, preferably `sha256Url`. Verify the download and recheck before install.

**The two minimum versions have different effects.** See `apps/desktop/src/main/updater/feed.ts`.

| Field | Compare against | Result |
| --- | --- | --- |
| `control.launcher.version.{min,url}` | Installed outer version read from its `openpixo-config.json` via the launcher path. Tests can override `PIXO_UPDATE_INSTALLED_VERSION`. | A low or unreadable version with a valid floor forces the installer. A newer launcher schema also forces the installer. Only a satisfiable version floor can offer a same-version reinstall. Preserve `reinstall` reason, versions and optional help URL with localized fallback. |
| `control.app.version.{min,message,url}` | Running app or payload version. Tests can override `PIXO_UPDATE_CURRENT_VERSION`. | Below the minimum, show `required`. Ignore a missing, malformed or unreachable floor and clear the gate after a failed feed read. Wait for active tasks with a strip, never restart automatically, and offer retry, manual download and session continuation after download failure. |

Set the public app minimum through `openpixo metadata --min-version` or `openpixo set-min-version`. Both reject a floor above the offered release.

Keep these **separate release tools** distinct from the public Windows command.

- The storage publisher's launcher policy lives in `tools/release/src/storage/launcher-version-floor.ts`. Pass `RELEASE_LAUNCHER_VERSION_MIN_<CHANNEL>` and `RELEASE_LAUNCHER_VERSION_MIN_URL_<CHANNEL>` through unchanged. Resolve an absent non-stable pair from STABLE as a unit in the resolver. Keep version, HTTPS and maximum-floor checks there. Reject unsatisfiable floors at publication, re-resolve on verification and surface the floor in the summary.
- The release-note pipeline reads `docs/CHANGELOG/v<full-releaseVersion>/<locale>.md`. Its policy requires the default locale when notes exist and warns about missing Stable notes or recommended `en` and `zh-CN` locales. The optional `releaseNote.content` carries a default locale and per-locale URL, media type, hash and size. The updater does not consume it.
- Home highlights use [the separate highlights contract](../../docs/whats-new.md) and `/api/whats-new`. Without an explicit valid `PIXO_WHATS_NEW_URL`, the daemon does no fetch. The checked-in document is empty and has no publisher.

### Activation and recovery

- A payload derives its namespace base from its own executable location before consulting config (`namespaceBaseRootFromPayloadExecutable`). This preserves the installed app's data when a portable payload replaces a local build.
- On normal quit, `updater/apply-on-quit.ts` moves the downloaded payload pointer without writing `attempt.json`. An attempt before delegation would trigger a false rollback. Startup fallback respects `allowSilentUpdates` (on unless false) and refuses while tasks run. Both paths record `autoAppliedKey` only after the pointer reaches disk via `onPointerMoved`. After rollback, leave manual retry available without automatically reapplying the same release.
- Bound feed, checksum and download requests with deadlines. On Windows retry transient rename locks, remove failed JSON temporaries, tolerate recognized Explorer/Finder and temporary files during shape checks, and move the old payload aside before replacement.
- Keep manual `clear-cache` behind the two-stage Settings → About confirmation and the matching IPC and sidecar actions. Reset the download and install freeze to idle. Purge owned release, staging, download and backup files, stale attempts, unconfirmed handoffs and unretained versions. Preserve the running payload, active and last-successful pointers, explicit retained versions, `install.json` and confirmed handoffs. Skip version deletion when retention is unknown. Defer locked files through `cleanup.json`. Clearing cannot cancel an installer helper already launched.

### Deterministic fixture harness

Use the [local fixture service](../serve/AGENTS.md) before real-feed validation.

```text
pnpm tools-serve start updater --json --channel beta --version 99.0.0-beta.1 --platform win
```

Use the returned loopback `metadataUrl` in a development harness or explicitly injected desktop test fixture. Public packaged clients reject these overrides.

```text
PIXO_UPDATE_METADATA_URL=<metadataUrl>
PIXO_UPDATE_ENABLED=1
PIXO_UPDATE_CURRENT_VERSION=99.0.0-beta.0
PIXO_UPDATE_OPEN_DRY_RUN=1
PIXO_UPDATE_AUTO_CHECK=1
```

This checks IPC, UI, progress, checksums, download state and dry-run installer opening. Synthetic bytes cannot establish a working installation.

### High-confidence local user-flow acceptance

For feed selection, channel identity, Windows registry or install behavior, installer launch or visible updater changes, validate the user flow with authorized independent metadata and real artifacts. Use the intended `--app-version`, verify checksums and match installer and channel identities. Keep build, fixture, installed-app and real-feed evidence separate. If authorization or a safe test environment is missing, report the unverified step.

### Validation matrix for updater changes

Use [the lifecycle coverage map](../../docs/testing/updater-lifecycle.md) for the affected node and manual checks. Confirm test paths against the checkout. Include the following focused checks, affected package typechecks, `git diff --check` and the root validation steps.

```text
pnpm --filter @openpixo/desktop exec vitest run tests/main/updater.test.ts tests/main/updater-host-boundary.test.ts tests/main/preload-host-boundary.test.ts
pnpm --filter @openpixo/web exec vitest run tests/components/UpdaterPopup.test.tsx tests/lib/updater.test.ts --maxWorkers=2
pnpm --filter @openpixo/tools-serve test
pnpm --filter @openpixo/tools-pack exec vitest run tests/win-identity.test.ts tests/win-app.test.ts tests/win-builder.test.ts
```

For launcher payload or handoff changes, also run the platform full profile under [e2e guidance](../../e2e/AGENTS.md) on an authorized isolated machine. Validate the exact desktop executable and a real PPTX response, stop completely, cold-start from the installed outer executable and repeat both checks. Full Windows Beta acceptance requires `release-beta-win`. A local smoke namespace gives partial evidence only.
