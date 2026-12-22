# Compare two asset workflows offline

Use `assets` to score existing human reviews. It reads JSON and prints JSON. It
starts no renderer, agent or generation job. The result is independent of the
[playable game benchmark](benchmark-v1.md) and recipe verification status.

## Try a synthetic example

Run from the repository root with the [pinned toolchain](../../AGENTS.md#windows).
These invented observations exercise the scorer. They supply no evidence about
model quality or prices.

```powershell
@'
[
  {
    "task": "inventory", "brief": "Coin, key, bag and bell at 32 px",
    "style": "painted", "required": 4,
    "baseline": [
      { "accepted": 3, "usable": false, "credits": 4, "elapsedMs": 9000 },
      { "accepted": 4, "usable": true, "credits": 2, "elapsedMs": 5000 }
    ],
    "candidate": [
      { "accepted": 4, "usable": true, "credits": 4, "elapsedMs": 9000 }
    ]
  }
]
'@ | pnpm.cmd --filter @openpixo/e2e exec tsx scripts/benchmark.ts assets -
```

Both workflows finish with four accepted icons. The baseline needs a repair
and consumes six credits and 14 seconds. The candidate passes on its first
attempt and consumes four credits and nine seconds.

To score a file, replace the pipe with
`pnpm.cmd --filter @openpixo/e2e exec tsx scripts/benchmark.ts assets .tmp/reviews.json`.
File paths resolve from the repository root.

## Collect paired reviews

Fix one change to evaluate, such as adding a reference image. Keep the brief,
model, settings, required deliverables, target engine and retry budget the same
for both workflows. Review the results blind at the actual playing size. Use
one pair per brief and style. Try pixel art, painted and stylized cartoon art.
Use distinct positive `repeat` numbers for independent repetitions of a pair.

| Task | Suggested brief | Review in the game |
| --- | --- | --- |
| `inventory` | 16 distinct pickups | Match every named cell, check alpha, clipping and readability at 32 px. |
| `character` | One hero across idle, walk and jump | Compare identity, grounded feet, motion and loop seams. |
| `environment` | Path tiles, trees, rocks and buildings | Repeat tiles and check perspective, scale and light. |
| `ui` | Panels, bars and button states | Check resizing, label fit and focus feedback. |
| `isometric` | Terrain, props and a moving character | Test ground contact, grid angle and overlap. |
| `screen` | One playable scene matching a concept | Compare the live scene to its target and exercise the main action. |

Each arm lists attempts in order. Include failed attempts and repairs.
`accepted` counts required items usable **after** that attempt, including items
kept from earlier attempts. `usable` is a human verdict on the entire set or
screen. A pass requires all `required` items. A reviewer can reject a complete
set for mismatched style or poor integration. Record incremental settled
OpenPixo credits and elapsed milliseconds for each attempt. Omit unknown fields
or use `null`. Reserve zero for observed zero.

## Read the report

Each task and style gets separate baseline and candidate rows. `firstPassRate`
is the fraction of sets accepted on the first attempt. `accepted` and
`acceptedSets` count items and whole sets in the final review. Total credits
and time include every attempt, even on abandoned sets. Divide those totals by
accepted sets for cost and time per usable set, or per playable screen for
`screen`. Missing observations leave the affected metrics `null`. Zero accepted
sets leaves both per-set ratios `null`. Compare a metric only when both rows
have a value.
