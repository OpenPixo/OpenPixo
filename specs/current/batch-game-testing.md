# Batch game testing without the UI

Status: proposal, 2026-12-12. Prototype on branch `claude/brave-colden-04b5af`
(`e2e/lib/batch/`, `e2e/scripts/batch-run.ts`, `e2e/scripts/batch-extract-replay.ts`), replays only.
The CLI gaps in section 3 are built on the same branch; section 7 lists what still needs the owner's decision.

## 1. Why

Testing a game build today means one hand-driven run at a time: a launcher copied
from the last run, scripts that paste into the composer, click question-form options
by label text and poll a "busy" marker every 5 s, onboarding and the new-game dialog
clicked through by hand, results scraped from chat text, the game played with one-off
Playwright scripts. Measured across 11 past runs in `.tmp/*/data/app.sqlite`
(272 agent turns, 21 of them failed):

| | p50 | p90 | max |
|---|---|---|---|
| Planning turn (n=72) | 1.7 min | 6.6 min | 9.1 min |
| Build turn (n=200) | 21.3 min | 58.1 min | 140.6 min |

Time between an agent reply and the next message (the driver, a person or a script):
median 0.7–3.4 min per turn in most runs, 11.9 min in the isometric run (the broken
watcher regex ran every wait to its timeout). That idle time was 2–65 % of each run's
wall time. Agent time dominates the rest and cannot be compressed, only run side by side.

## 2. What the prototype proves

One game = one headless daemon (no web, no desktop window), driven only through the
HTTP API the UI and the `pixo` CLI already use:

1. `startInstance` (`e2e/lib/batch/instance.ts`): own tools-dev namespace and root,
   data dir, fake Windows profile and `CODEX_HOME`, free port, allowlisted environment
   (no `FAL_KEY`, `PIXO_FAL_KEY`, cloud keys or caller `PATH`). Before starting it
   scans `PATH` and refuses if any real `codex`, `claude`, `opencode`, `gemini` or
   `antigravity` is reachable; the only `codex` is the instance's replay shim.
2. Onboarding in one call: `PUT /api/app-config`.
3. New game: `POST /api/projects/game-from-template` with the recorded template and setup.
4. Each turn: `POST /api/runs` with the conversation id, then
   `GET /api/runs/:id/events` (SSE) until `end`. No polling of page text.
5. Reply as data: `GET /api/projects/:id/conversations/:cid/messages`; the
   `<question-form>` ids are parsed from it and the next message's
   `[form answers — <id>]` is checked against the form the previous turn showed.
6. Plan approval: `POST /api/projects/:id/game-plan/approve` (see 3, unchanged).
7. Next stage: `POST /api/projects/:id/game-plan/next-stage-conversation` with the
   UI locale, as the plan bar does.
8. Files: every file the recorded turn wrote must exist in the game folder afterwards.

The agent is `e2e/lib/batch/replay-codex.ts`, a stand-in for `codex app-server`
(the shipping transport, not `exec --json`): each `turn/start` serves the next
recorded turn's text, shell commands with their recorded output, and file changes,
written into the game folder. It swaps the recorded `<pixo-done key>` for the live
one and logs whether the host sent the recorded user message (`matched`), which
catches drift in what the product sends.

Measured on this PC (32 threads, 64 GB), replaying the first 7 turns of 棱弹法师
(5 planning turns, approval, stage-1 conversation, the stage-1 build that wrote
157 files) and of 行囊守卫 (Godot 2D, 404 files):

| Batch | Wall time | Passed | Per game |
|---|---|---|---|
| 1 game | 52 s | 1/1 | daemon start 8.8 s, create 0.6 s, turns 5.5–7.2 s |
| 4 at once | 62 s | 4/4 | |
| 8 at once (4 + 4) | 79 s | 8/8 | start 7.9–10.3 s, 324–348 MB daemon, turns 6.7–12 s |
| 16 at once (8 + 8) | 116 s | 15/16 | one daemon died silently mid-run (see 4) |

The recorded agent time for one of these games was 68 min; the replay takes under
a minute, and 8 games take 79 s instead of ~7 min one after another. Every check
passed in every completed game: all 7 turns `matched`, every answered form had been
shown, the plan was approved after turn 5, all files landed.

A replayed turn costs ~5.5 s of daemon time though the replay itself is instant:
~2.2 s from `POST /api/runs` to agent spawn, ~0.9 s spawn and handshake, ~2.3 s from
`turn/completed` to `runtime_close`. Real turns pay the same; the cause is not
investigated here.

## 3. Question 1: which steps skip the UI, and what is missing

| Step | Today | Headless (HTTP) | CLI |
|---|---|---|---|
| Onboarding choices | clicked | `PUT /api/app-config` | `pixo config set <key> --value-json` |
| New game from the dialog | clicked | `POST /api/projects/game-from-template` | `pixo project create-game` |
| Send a message | Lexical paste | `POST /api/runs` + `conversationId` | `pixo run start --conversation` |
| Wait for the turn | busy-text poll | `GET /api/runs/:id/events` until `end` | `pixo run wait` (new), `run watch`, `run start --follow` |
| Read the reply | scrape chat | `GET …/conversations/:cid/messages` | `pixo conversation messages` (new) |
| Answer a `<question-form>` | click by label | send `[form answers — id]` text | `pixo chat answer` (new) |
| Approve the plan | plan bar | `POST …/game-plan/approve` | `pixo game plan approve` |
| Next stage, new conversation | button | `POST …/next-stage-conversation` | `pixo game plan next-stage` |
| Codex permission requests | click | `/api/runs/:id/approvals` | `pixo run approvals`, `run approve` |
| Play the game | ad-hoc Playwright | game verify / playtest routes | `pixo game verify --screenshot`, `pixo game playtest` |

Built (2026-12-12), each over the endpoints the chat already calls:

- `pixo conversation messages <cid> --project <id> [--last <n>] [--json]`: the
  conversation without run events; `--json` adds, for each agent reply, the
  question forms it asks.
- The web's `<question-form>` parser and `formatFormAnswers` moved to
  `packages/contracts/src/artifacts/question-form.ts` (the web file re-exports them),
  so the CLI reads forms and writes answers exactly as the chat does.
  `pixo chat answer --project <id> --conversation <cid> [--form <id>] [--pick recommended|first] [--answer <q>=<label>]… [--answers-json <json>] [--dry-run] [--follow] [--json]`
  answers the newest reply's form; questions not given take the option marked
  "(recommended)", else the first. It refuses inside an agent run (`PIXO_TOOL_TOKEN`
  set): answering is the user's step. That is a guard rail, not the plan gate: an
  agent's shell can already reach `POST /api/runs`, and planning ends only through the
  user-only approve route, which is unchanged. Like `pixo run start`, it sends the new
  message only, not the web's full transcript.
- `pixo run wait <runId> [--timeout <s>] [--json]`: one summary when the run ends;
  exit 0 only when it succeeded.

User-only routes stay as they are. The approve route takes an unsigned request for
the user only while no run is active on that daemon; with one game per daemon the
harness approves between turns and never needs more. Running several games in one
daemon would make every approval wait for every other game's run, which is one
reason for one daemon per game. Nothing here adds a token, a signature bypass or a
model-driven approval.

## 4. Question 2: N isolated instances

- One shared install (this worktree's `node_modules` and built `dist`); per instance:
  namespace, tools-dev root, data dir, fake home, `CODEX_HOME`, port, game folder,
  all under one batch output folder. No web server and no Electron, so an instance
  is one daemon process (~330 MB).
- Replays: 8 at once is comfortable on this PC; at 16 the per-turn cost roughly doubles
  and wall time still drops (8.3 games/min against 6.1 at 8 and ~1.1 one at a time).
- Crashes: at 16 one daemon disappeared mid-run with no log line and no Windows error
  record; its run stayed `queued`. That fits this PC's random Node crashes (2–8 % of
  runs), but the cause is not confirmed. The runner checks whether the daemon is still
  alive when a game fails and reruns it once in a fresh instance; tested by killing one
  game's daemon on purpose: detected, rerun, passed.
- Real agents are limited by things replays never touch: the owner's ChatGPT/Codex
  usage windows (parallel games burn them N times faster), CPU and GPU for engine
  builds and playtests, and whether parallel Codex processes can share the owner's
  `~/.codex` login safely. None of that is measured yet; start real batches at 2–3
  games and measure.

## 5. Question 3: replay or real model

Every past run is already a recording. The daemon keeps each turn's user message,
normalized events and run id in `app.sqlite`, and the checkpoint store keeps the game
folder before (`refs/openpixo/checkpoints/<id>`) and after
(`refs/openpixo/checkpoint-results/<id>`) each run; the checkpoint commit subject
names the run id. `batch-extract-replay.ts` turns a finished run into a bundle in
under 10 s (棱弹法师, 7 turns: 37 MB, mostly concept PNGs). Record once = run the game
once for real; nothing extra to switch on.

Replays (free, deterministic, ~1 min a game) are right for:
- harness and daemon regressions: plan gate, form round-trip, approval, next stage,
  run lifecycle and SSE, app-server event normalization, checkpoints and file landing,
  per-turn overhead, crash recovery;
- drift in what the product sends (`matched` per turn);
- UI regressions on real content: a finished replayed instance holds a real
  conversation and game, ready for Playwright screenshots of the web or desktop;
- the playtest and eval tooling itself, on a fixed game.

A real model is needed for anything about output quality: prompt, skill or guide
changes (the isometric guide test), a new model or agent CLI version, art and play
quality. A replay cannot show how the agent would react to a changed prompt.

Limits of the prototype's bundles: tool output capped at 4,000 characters; runs
imported from a folder (no `templateId`) are not replayed yet (they could start from
the first checkpoint's tree); hosted media tasks and art approvals are not replayed;
bundles hold private game text and absolute paths, so they stay in ignored `.tmp/`
folders or `openpixo-internal`, never in this repository.

## 6. Question 4: the batch runner

```jsonc
{
  "parallel": 3,
  "games": [
    { "name": "ricochet-replay", "mode": "replay", "replay": ".tmp/replays/ricochet", "turns": 7 },
    { "name": "iso-library", "mode": "real", "agent": "codex", "model": "…",
      "template": "phaser3-vite", "setup": { "…": "the new-game dialog's answers" },
      "idea": "做一个夜里的图书馆小游戏…",
      "answers": [ { "step": 1, "pick": "recommended" }, { "step": 2, "pick": 1 }, { "step": 4, "text": "…" } ],
      "approve": "after-plan", "stages": 1, "timeoutMin": 150,
      "playtest": { "preset": "smoke", "frames": 6 } }
  ]
}
```

Per game: isolated daemon → onboarding → create → turns until the plan (answers
matched by step, falling back to the option marked recommended) → approve → each
stage in its own conversation → `pixo game verify --screenshot` and
`pixo game playtest` frames → stop. One report: per-turn timings, token usage from
`usage` events, forms shown and answered, plan state, files, frames, failures. The
eval judge is a Claude desktop session, not the API, so the runner writes the eval
packet and the session scores it.

Real mode needs the owner's go-ahead per batch, with the game count and a turn cap
stated up front, and runs with `CODEX_HOME` set to the owner's login and real `codex`
on that instance's `PATH` only.

### Real mode (built 2026-12-12)

`batch-run.ts --real --replay <bundle> --copies N --stages S` runs N games with the
owner's own Codex (`real-runner.ts`). The bundle gives only the template, setup and
first message; after that the runner answers like a user who takes every
recommendation: the option marked recommended, else the first that does not ask to
adjust; approve when the plan message points at the approve button; in a build turn
the option that names a later stage. A stage counts as finished only when the agent
offers a later stage: agents also print the "阶段 1 / 共 3" header when a stage
starts, with an art-list or method question. While a turn runs, a lone
`pixo game verify|install-deps|playtest` permission request is accepted and anything
else declined and listed. `--resume [--resume-message <text>]` continues a game in
the same data folder after a stop.

Each real game also starts the web server and a hidden desktop window (`--no-desktop`
leaves them out): without the desktop, `pixo game playtest` cannot capture the game,
and the agent then either stops to ask or reports the stage as unverified.

First batch (the isometric guide test, 2 games, GPT-6.1-Sol high, plan + 2 stages):
both games reached stage 2. Agent time per game: plan 7–8 min, stage 1 13–29 min,
stage 2 8–12 min, about the same as the hand-driven run. Two Codex processes shared
the owner's `~/.codex` login without trouble. No permission request came up in
either game. Without a video model connected, both agents stopped in stage 1 to ask
how to make the walk animation.

## 7. Open decisions

1. (Done: the CLI gaps in section 3.)
2. (Done: real mode, section 6. Still open: how far to trust the "take every
   recommendation" policy, and whether real batches should score their games with
   the eval judge.)
3. Where bundles and batch reports live: `.tmp/replays/` here, or `openpixo-internal`.
4. A CI lane that replays a few bundles on every PR (needs bundles CI may read; today
   they are private).
5. Whether to look into the ~5.5 s fixed daemon cost per turn.
