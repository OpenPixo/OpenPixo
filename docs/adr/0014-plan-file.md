# ADR 0014: Keep the approved plan as a project file and the decisions in the daemon

Date: 2026-12-25. Status: accepted by the repository owner's explicit instruction.

Applies [ADR 0003](0003-project-folder-is-source-of-truth.md) to the plan of a
game, and names the part of a plan it does not cover.

## Context

A plan is approved once and then lives for the whole build. While it was only
the approved message, a change the user asked for existed in one conversation.
A new conversation, another agent or a compacted session went back to the old
plan. Nobody could see what had been agreed, how a stage really came out, or
which message a change came from.

ADR 0003 makes the game's folder the source of truth, so that agent work and
what the user sees rest on the same files. That fits the text of a plan. It
does not fit the user's decisions: an agent can write every file in that
folder, and so can any other program. A yes stored there could be written by
the model that needs it.

## Decision

- The text of an approved plan is a project file, `openpixo-plan.md`. The
  agent edits it with the file tools it already has, and the user can read it,
  keep it in version control and take it along with the game.
- The daemon keeps the decisions: which changes the user agreed to, how far
  each stage is, the art budget, and the list of changes with the message each
  came from. The file repeats some of this for the reader. The daemon never
  reads it back from there.
- The daemon finds changes by comparing the file with its record when a run
  ends. It does not depend on the agent reporting them.
- Adding or dropping a stage, or more pictures in a stage, waits for the
  user's yes in the app. Other changes the user asked for apply at once and can
  be taken back until they are built.
- An edit made outside a turn is shown to the user before anything is built
  from it.
- Undo takes the plan back together with the game.

## Alternatives

- **The whole plan in the daemon, changed through a tool.** Every runtime would
  need that tool, and one has no safe way to get it in Plan mode. The user could
  not open the plan or take it along.
- **Everything in the file, progress and approvals included.** The agent could
  approve its own changes.
- **A block the agent repeats in chat.** It is lost with the conversation, as
  before.

## Consequences

- The file format has to survive what agents and people really write: lost
  marks, renumbered headings, other line endings. The reader is tolerant, and an
  edit it cannot read is reported and never taken over in part.
- The daemon cannot tell a change the user asked for from the agent's own idea.
  The prompt asks for the difference, and the list shows the message behind each
  change.
- A game folder taken to another computer brings the text along and approves
  nothing there. The progress and the list of changes stay with the project.
- The rules are in [game planning](../game-planning.md#the-plan-file).
