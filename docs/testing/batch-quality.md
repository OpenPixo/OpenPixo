# Measure gameplay quality in batch runs

Run from the repository root. Use `--assess` to score existing evidence offline.
It starts no agent, daemon or game and makes no media requests.

```sh
pnpm --filter @openpixo/e2e exec tsx scripts/batch-run.ts --assess trials.json --out .tmp/quality
```

`trials.json` is an array of observations. For example, this synthetic fixture
illustrates a successful farm loop and a failed price-change request.

```json
[
  {
    "brief": "Harvest one crop",
    "genre": "life-sim",
    "agent": "local A",
    "engine": "phaser",
    "seed": 123,
    "elapsedMs": 12000,
    "generationCredits": 4,
    "repairAttempts": 1,
    "manualRepair": false,
    "firstPlayable": true,
    "snapshots": [
      { "step": "plant", "state": { "planted": 1, "day": 1 } },
      { "step": "sleep", "state": { "day": 2 } },
      { "step": "harvest", "state": { "harvested": 2, "coins": 2 } },
      { "step": "sell", "state": { "day": 2, "coins": 5, "harvested": 1, "inventory": [{"id":"herb","harvest":1,"goods":0}], "fields": [], "saves": 0 } },
      { "step": "save", "state": { "day": 2, "coins": 5, "harvested": 1, "inventory": [{"id":"herb","harvest":1,"goods":0}], "fields": [], "saves": 1, "loads": 0 } },
      { "step": "reset", "state": { "day": 1, "loads": 0 } },
      { "step": "reload", "state": { "day": 2, "coins": 5, "harvested": 1, "inventory": [{"id":"herb","harvest":1,"goods":0}], "fields": [], "loads": 1 } }
    ],
    "modificationChecks": [{ "step": "sell", "path": "coins", "op": "eq", "value": 7 }]
  }
]
```

Keep `brief` stable across agents and engines. Combine the trial arrays from
different runs to compare the same brief and seed. Record only observed seeds.
Add `manualRepair`, `repairAttempts` and `artConsistent` only after checking
the repair log and reviewing the art. A daemon restart or chat nudge is not
evidence of a code repair. Omit unmeasured fields. An empty `snapshots` array
means the probe ran and failed to capture the required states.

The command writes `quality.json` and `quality.md`. Reports show each trial
and the rate per genre among measured cases. A target remains undecided if
any trial lacks a measurement. The initial targets are 90% first playable,
85% core loop, 95% save/reload, 90% requested change, and strictly under 10%
requiring manual repair. Art consistency requires human review.

## Optional real-agent capture

Real batches use the owner's Codex quota and require explicit permission for
that run. Only for an authorized `batch-run.ts --real --replay <bundle>` run,
add `--quality plan.json`. The client checks the plan before launching Codex.
Existing batches without this flag retain their stage-based behavior.

Supply the expected genre and a script tailored to the controls of the brief.
This example uses Enter to advance the selected action of a tower defense kit.

```json
{
  "brief": "Defend the first wave",
  "genre": "tower-defense",
  "firstPlaytest": {
    "durationMs": 2500,
    "script": [
      { "wait": 1000 }, { "capture": "before" },
      { "key": "Enter", "press": true, "holdMs": 100 }, { "wait": 250 }, { "capture": "build" }
    ],
    "assertions": [{ "step": "build", "path": "towers", "op": "increased", "from": "before" }]
  },
  "playtest": {
    "durationMs": 5000,
    "script": [
      { "wait": 1000 }, { "key": "Enter", "press": true, "holdMs": 100 }, { "wait": 250 }, { "capture": "build" },
      { "key": "Enter", "press": true, "holdMs": 100 }, { "wait": 250 }, { "capture": "target" },
      { "key": "Enter", "press": true, "holdMs": 100 }, { "wait": 250 }, { "capture": "clear" }
    ]
  }
}
```

The first stage uses the optional `firstPlaytest` or falls back to the main
script. Give it an input between named captures and an `increased` or
`decreased` assertion on a gameplay value affected by that input. A passing
first-play probe requires a completed run, frames, input support, no page
errors and successful state checks. A blank capture, absent state evidence
or a fallback script without a measurable interaction leaves the score unknown.
An observed action that fails its check counts as a failure. A resumed run
preserves earlier first-play evidence when available. The last stage runs
the full script. Missing or failed final gameplay evidence prevents a
successful real batch result. Check `evidence.json` before sharing it since
snapshots contain project state. The recorded credits are settled project art
charges only. Elapsed time covers the run including quality probes.

The script labels must match the [built-in genre rules](../../packages/contracts/src/api/game-assertions.ts)
and the game's state hook. Use optional `loopChecks` to replace the preset.
Provide `saveChecks` for custom persistence rules and `modificationChecks`
for the requested change. A custom loop without explicit `saveChecks`
leaves persistence unmeasured, even if it contains a step named `reload`.
The farm preset checks successful writes and reads, a restart that changes
the day, and restoration of the sold farm including plots and inventory.
Use `same` for whole JSON arrays or records. Array order matters and object
key order may differ. The story preset checks the saved branch against the
selected branch and requires `reloads` to increase after loading. Unsupported input,
page exceptions and console errors invalidate the final gameplay scores.
The offline command can re-evaluate collected evidence after adding the
human ratings.
