# GitHub automation guide

Read the [root guide](../AGENTS.md) first. Paths below are relative to
`.github/`. Keep PR validation decisions in [ci.yml](workflows/ci.yml) and
trusted writes in the existing atoms. Use typed handoffs for new consumers.
Do not restore upstream publishing, contributor bots, automatic fork approvals,
or business-specific follow-on workflows ([ADR 0006](../docs/adr/0006-full-hard-fork.md)).

## Read before editing

Read `workflows/ci.yml`, the affected workflow or composite action in `actions/`,
and the matching tests under [e2e/tests](../e2e/tests/).

| Change | Source of truth |
| --- | --- |
| Artifact names, layout, metadata, validation | `scripts/handoff.py` |
| Runner placement and setup | `config/runners.json`, `scripts/runners.py`, `config/postinstall.json`, `scripts/postinstall.py` |
| Scope, confidence, routing or omission | [CI contract](../specs/current/ci.md), `config/scopes.json`, `scripts/scopes.py` |
| Reusable results and products | [Workload products](../docs/ci/workload-products.md), `config/convergence.json`, `scripts/convergence.py` |
| Delivery text | `templates/` and `scripts/template.py`. Keep templates non-executable. |

## Retained workflows

- `ci.yml` handles PRs, merge groups and manual runs. **Validate workspace**
  checks the plan and required jobs. Manual `ci_mode` accepts `hot` or `full`.
  A nonempty `workloads` input produces **[validate] Selected workloads**, which
  cannot establish merge readiness.
- `catalog-validate.yml` runs independently of the merge gate and does not
  publish. Its long-term scope is undecided.
- `openpixo-release.yml` is a separate manual workflow. Releases follow the
  maintainer runbook. See [packaging](../tools/pack/AGENTS.md) for channel
  identity. Release helpers that require a repository and bot have no defaults.
  Supply `GITHUB_REPOSITORY` and `PIXO_RELEASE_BOT_LOGIN` explicitly.

## Boundaries and safety

All writer atoms require a nonempty `vars.PIXO_REPOSITORY` exactly matching
`github.repository`. Pass that value to the isolated publisher too. Preserve
least privilege and restrict bot tokens to the current owner and repository.
Event data alone cannot authorize a write. Trusted `workflow_run` consumers
execute only trusted default-branch or verified base code. Treat PR artifacts
and head files as untrusted data. Validate provenance and applicable live PR
state before publishing or applying changes.

| Atom in `workflows/` | Contract |
| --- | --- |
| `comment.atom.yml` | Accept final text only. No installs or storage credentials. Bind merge-group notices to the producing run ID and live PR head because the queue SHA is synthetic and the base can move. For ordinary PRs also verify head and base SHAs. |
| `autofix.atom.yml` | Apply only declared paths. Reject forks, drafts, closed or stale PRs. Check head and base, then recheck the fetched head. Never execute the checkout. |
| `report.atom.yml` | Validate capture manifests and live PR state. Build the report with trusted base code and recheck freshness before commenting. |
| `convergence.atom.yml` | Publish immutable results for independently successful workloads after validation, even if a different workload failed. The isolated manual path requires the default branch. |
| `rerun.atom.yml` | Delegate to `scripts/rerun_infra_cancel.py` for at most one retry of jobs lost to infrastructure cancellation. Keep rerun permissions out of `ci.yml`. |

Use file-backed JSON for comments (`jq -n --rawfile`, `gh api --input`).

## Planning and reuse

- Plan on Linux with Python's standard library. Keep runner placement, changed-file
  scope, result reuse and workload commands independent. Hosted Ubuntu and
  Windows are the defaults. Fork PRs use `economic`. Blacksmith is opt-in.
  Cache labels recognized by setup actions do not select a runner.
- Only the planner authorizes omission. Preserve conservative coverage for
  unknown paths, low confidence and unresolved merge-group comparisons. Include
  both sides of renames. Removing a workflow must preserve the confidence
  tiers and routing of surviving files.
- CI can read reusable results and emit handoffs. Only the trusted publisher
  writes results. Identity covers declared inputs, execution class, products,
  policy and schema. Bump the declaration version in config and helper when
  hashing or declaration semantics change. The declaration version (12) and
  storage receipt version (1) are distinct. Reject incompatible versions.
- Postinstall and convergence must use `scripts/lib/postinstall_plan.py`.
  Before removing any helper, search local tools, tests, relative imports
  and emitted `.js` references. A removed release caller does not prove disuse.

## Validation

Run relevant checks from the **repository root**. The direct Python 3 checks
can use `python` or `py -3` on Windows. Vitest planner tests spawn `python3`
by name, and workflow tests also use Bash and `jq`. For workflow edits, parse
the YAML and use `actionlint -color` when available.

```sh
python3 .github/scripts/handoff.py self-check
python3 .github/scripts/scopes.py validate
python3 .github/scripts/convergence.py validate
python3 .github/scripts/postinstall.py validate
python3 .github/scripts/rerun_infra_cancel.py self-check
pnpm -C e2e test tests/packaged-smoke-workflow.test.ts
pnpm -C e2e test tests/actions-cache-workflows.test.ts
pnpm -C e2e test tests/scripts/scopes.test.ts tests/scripts/convergence.test.ts
```

Keep workflow and helper tests in [e2e](../e2e/AGENTS.md). Root `scripts/`
stays test-free. Run the root checks and `git diff --check`. Workflow cleanup
alone does not require launching development or packaged runtimes.
