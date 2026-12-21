# Tools Release

`tools-release` owns release metadata, storage publishing, release reports, and
notification-facing data contracts. Packaged artifact build, cache, installer,
payload, and smoke work stays in `tools-pack`; release workflows compose the two
tools through CLI and file contracts.

OpenPixo's own Windows distribution uses `tools-release openpixo
metadata|publish|rollback|site-manifest` and `site export` (publish/rollback dry-run unless
`--execute`). An unsigned installer requires an explicit `--allow-unsigned`
for publication and for the site manifest. See [update verification](UPDATE-TRUST.md).
Publish only
moves a channel's feed forward, with a conditional write over the pointer it read,
re-running the live version leaves the feed alone, and an older version is refused
so going back is always an explicit `rollback`. Its
channels, R2 layout, signing setup and checklist are in
`openpixo-internal/docs/coordination/PACKAGING.md` ("Public Windows distribution"). The channel
matrix below describes the inherited upstream lanes.

## Verifying the Windows release candidate

Build with a clean checkout of the exact commit you verified. Releases are
verified locally by default: guard, typecheck, the focused tests and the packaged
smoke run on that clean checkout and on the built files. A maintainer may ask
for the full manual CI workflow instead. For a workflow build, retain its run
number. The manual publish action downloads that run's files without rebuilding.

The publisher checks the public repository's annotated version tag against
the current clean checkout before the first storage request. Its message is a
JSON record with these fields.

| Field | Value |
| --- | --- |
| `schema` | `2` for a local record, `1` for a CI record |
| `commit`, `version`, `channel` | Full commit SHA, release version without the v prefix, and channel |
| `clean` | Boolean confirming a clean build |
| `local` | Schema 2 only. Each of [`localChecks`](src/openpixo/release-evidence.ts) (`guard`, `typecheck`, `tests`, `packaged-smoke`) as `{ "command": "<what ran>", "result": "passed" }` |
| `ciRun` | Schema 1 only. Numeric ID of a fresh successful full CI run on that SHA |
| `metadataSha256` | SHA-256 of the exact bytes of metadata.json |
| `artifacts` | Object mapping every artifact filename to its lowercase SHA-256 |
| `checks` | Optional record of the complete [manual acceptance checklist](src/openpixo/release-evidence.ts) |

Write each local command as it ran, so anyone can rerun it on the tagged
commit. A local record names no CI run. Omit `checks` unless the manual
acceptance checklist was actually done: an attached checklist must be complete
and all checks must have passed. Keep actual test results and outstanding
verification with the build.
Create the annotated tag for the verified files using
`git tag -a v<version> <commit> -F <record>`, then push that tag.
The CLI verifies the tag and artifact bytes, and for a CI record the job
results. A new build requires fresh verification. Never put credentials or
local paths in a tag.

## Channel Architecture Snapshot

This matrix is a quick check before changing or validating the stable lane.

| Channel | Workflow / lane | Role | Build source | Publish gate | GitHub Release surface | R2 / storage surface | Linux policy | Dry-run focus |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `beta` | `release-beta` / `beta` | Daily R&D and fast validation | Build the current beta lane artifacts directly | No stable promotion gate | Beta artifacts according to beta policy | Beta channel metadata, feeds, platform manifests, payloads, and reports | Default-disabled in the current validation round | Fast build, cache, updater, and metadata validation |
| `prerelease` | `release-prerelease` / `prerelease` | Stable delivery validation | Build prerelease artifacts directly | The only stable promotion gate | No final stable GitHub Release semantics | Prerelease metadata, feeds, platform manifests, payloads, and reports | Follows stable platform policy, including optional Linux enablement | Complete materials that a future stable release can promote |
| `stable` | `release-stable` / `stable` | Formal public release | Promote from a validated `vX.Y.Z` prerelease, with prepublish validation when requested | Must detect available prerelease artifacts for the exact `vX.Y.Z` target | Installers/packages and matching SHA files only | All other platform artifacts, launcher payloads, manifests, metadata, feeds, and reports | Follows stable platform policy, including optional Linux enablement | `metadata` validates promotion inputs and plan; `prepublish` covers build, smoke, reports, and final publish plan without side effects |

## Stable Quick Check

- Stable must verify an available, usable `vX.Y.Z` prerelease artifact set before
  publication.
- Non-stable channels publish counted versions with a `-<channel>.N` suffix, for
  example `-beta.N` and `-prerelease.N`; stable
  promotion checks must match the prerelease suffix while deriving the stable
  `vX.Y.Z` target.
- Stable promotion depends on prerelease only.
- `--dry-run=metadata` should validate prerelease metadata, materials, and the
  stable publish plan without triggering build or smoke work.
- `--dry-run=prepublish` should run all pre-publication build, smoke, payload or
  installer validation, report, artifact selection, and publish-plan work, while
  stopping before final external publishing side effects.
- Stable GitHub Release assets should contain only user-facing installers or
  packages and matching SHA files.
- R2 remains the complete release/update storage surface for payloads, manifests,
  metadata, feeds, platform reports, and non-GitHub artifacts.
- The stable workflow should stay isomorphic with the other `release-*` lanes.
  Stable-specific policy belongs behind scripts, CLI options, and file
  contracts, not as leaked tool internals in workflow YAML.
