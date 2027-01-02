# Web app

Read the [root guide](../../AGENTS.md) and [app boundaries](../AGENTS.md) first. Paths below are relative to `apps/web/`. For edits under `src/components/chat/` also read the [chat component guide](src/components/chat/AGENTS.md).

## Web CSS ownership

- `src/index.css` contains ordered imports only. Keep tokens, resets, primitives, shell layout and deliberate global contracts in `src/styles/`. Group domain styles by owner, such as `viewer/` and `workspace/`. Document ownership of new global selectors for theme hooks, external content or cross-component layout.
- Use a colocated `Component.module.css` for new UI. Migrate nearby legacy selectors when small and testable. Keep large mechanical moves separate from behavior or styling changes.
- Preserve cascade order and specificity. Compare expanded imports before and after mechanical splits. For module migrations, typecheck and verify the affected path with a focused test, build or visual check.

## Web component reuse

Use `@openpixo/components` primitives such as `Button` and `VisuallyHidden`. Avoid new uses of legacy classes `primary`, `primary-ghost`, `ghost`, `subtle`, `icon-btn` and `sr-only`. Semantic HTML is appropriate for content and specialized controls. Add missing general primitives with CSS Modules to [packages/components](../../packages/components/) and keep product workflows and layout in the app. Next.js transpiles this package from source in development.

## i18n keys

- Add each UI key to both dictionaries in `src/i18n/locales/`, `en.ts` and `zh-CN.ts`. `Dict` in `src/i18n/types.ts` takes its keys from `en.ts`, so typecheck fails when `zh-CN.ts` misses a key or has an extra one. Put notes about a key in `en.ts`. Run the locale test below.
- `src/i18n/translate.ts` registers the dictionaries. `src/i18n/index.tsx` resolves a supported manual choice, then desktop OS language, browser languages and finally English. Chinese language tags map to `zh-CN`. Keep content languages and plugin/skill translations independent of UI locales.
- Recipe forms use `label_i18n`, `placeholder_i18n`, `optionLabels_i18n` and, for free text only, `default_i18n` in `pixo.json`. Preserve the original `options` values. Check [recipe translation coverage](../../e2e/tests/recipes/form-translations.test.ts).

## UI animation philosophy

- Default to `cubic-bezier(0.23, 1, 0.32, 1)` with roughly 200 ms for entry and 140 ms for exit. Avoid built-in `ease` and never use `ease-in` for UI. Start scale transitions at `scale(0.9)` or above with zero opacity.
- Reuse `.accordion-collapsible` and `.accordion-collapsible-inner` with `.open` for disclosures (grid rows `0fr` to `1fr` plus an opacity fade). Keep transitioning elements mounted and toggle classes so exits can play.

## File previews

[The render-mode helpers](src/components/file-viewer-render-mode.ts) choose the HTML preview transport. Default to URL loading. Use `srcDoc` for forced inline rendering, project-root asset rewriting, local interactions or required storage, focus and redirect guards missing from the URL response. Keep powered preview detection separate.

`FileViewer` keeps both transports available. Align visibility and the active iframe ref, verify every message sender and reject inactive frames for active-document signals. Keep the retired design, comments, slide navigation, palette and tweaks bridges out.

## Chat UI conventions

Before changing rendering, tool calls or execution records, read [the design and decision log](../../specs/current/chat-panel-next.md) and [the delivery plan](../../specs/current/chat-panel-next-plan.md). Treat their schedules and retired features as historical. Check current contracts in `src/runtime/chat/contract.ts` and `src/components/chat/primitives/contract.ts`. Paths in this section start at `src/`.

### Task list

- `components/chat/ExecutionShell.tsx` shows the full inline task list once per turn, with a drawer per step. It is the AI's own to-do list and says so. Never show "step N of M" from it outside that record: users read it as the progress of their game. Only this turn's content can expand. Keep the old `PinnedTodoSlot` out.
- `runtime/tool-events.ts` deduplicates replayed tool uses by ID. Snapshot tools (`runtime/chat/tool-kind.ts` → `isTodoWriteToolName`) can reuse IDs. Pass every snapshot to `runtime/chat/build-turn-blocks.ts` to update the list in place.
- `components/ChatPane.tsx` uses `todosDeclaredByLatestTurn` for the status line. Never carry earlier checklists into a turn that declared none. Keep daemon unfinished-work detection separate.

### Pinned elements and auto-scroll

- `.chat-bottom-float-slot` holds Jump to latest, lit away from the bottom unless the queue is expanded.
- For siblings that change available height, follow `QueuedSendStrip` and the composer slot. Track a ref with `ResizeObserver` and resync on mount/unmount via the pane's `MutationObserver`. Avoid per-character mutation tracking.

### Run status, assets and changes

- `runtime/chat/run-consumer.ts` builds the callbacks for following a run, on every agent and on an own API key, new or picked up after a reload. Recovery goes by the message's `runId`, never by the current setting.
- Keep the fixed-height `RunStatusLine` above the composer in `composerNode`. `runtime/chat/run-status.ts` describes current activity without repeating the step number. While the card of a pending question or approval is out of sight, the line is a button that leads to it (`useWaitingCardInView`). The composer still accepts typed answers. One step has one place to press: when the open question goes on to the next stage, `NextStageLine` stays closed and `StageCardNote` carries what it had to say.
- Queued messages go out one by one, only for the conversation on screen, and only after a turn that finished. After a stopped or failed turn, or a message that never got a reply, they wait for Send now. After a question, an art card or a plan to approve they wait until the user has answered, except for the question under a finished stage. What the user types meanwhile is the answer and goes out at once. Sent while the running reply already shows its question, it is queued with that reply's id and goes out first (`runtime/chat/queue-hold.ts`). They also wait while the approved plan asks the user something, except about a plan file the AI broke itself. That holds while another chat of the game works too, when the page shows the question only afterwards. The queue knows nothing else of other chats: a message goes out, and [the daemon lets the chats of a game take turns](../../docs/architecture.md#chats-of-one-game-take-turns). Until then the status line says which chat goes first, and a queued row offers neither Steer nor Stop and send. No reason shows while a finished reply is still being read back, or the plan after a turn or a switch to another chat, and they go on when that ends or is given up. When a stage starts in a new conversation they come along and follow its first message. A conversation without a message holds them until the first one is out. If the stage's own was refused, it is in the message box, and so it is when the user left the game before the conversation was there. Then the queue stays where it was. `state/queued-chat-sends.ts` stores them, and the sidebar marks a conversation that still holds some.
- `hooks/useRunNotices.ts` follows every active run for the whole app. It drives the taskbar and tells when a run ends in a conversation that is not on screen. `ProjectView` tells about the one on screen. Both go through `runtime/run-notices.ts`, which tells each run once. When a run ended by asking the user, the notice says that instead of "completed".
- A turn that stops for an approval is still `running`. `approvalWait` in the run's status says that it waits, and every surface shows waiting instead of working: the head of the turn, its clock, the sidebar and the taskbar. Only `useRunNotices` tells the user, once per request, also for the conversation on screen. A click on a notice sends `showWaiting`, and the open chat goes to the card. A project that waits still holds its plan, so ask `useProjectRunActive` whether a turn is under way, never the drawn status.
- `AssetGallery` and `TurnChanges` sit outside the execution record. Match new generation paths to `runtime/chat/turn-assets.ts` and `turn-changes.ts`. See [inline assets and status](../../specs/current/chat-inline-assets-and-run-status.md).

### Context indicator

`ContextIndicator` sits at the right of the status line. Its name stays visible, so the bar is not read as the build's progress; the token counts are in its tooltip. `runtime/chat/context-usage.ts` uses `context_usage` reports and can reuse a prior limit for the same agent. Hide it without usage or a known limit, on agent mismatch, and after compaction until a fresh reading. Never estimate. Show reported parts and thresholds, plus the conversation's compaction count.

Preserve the single turn-end line for `context_compacted`. The daemon handles runtime timing, including OpenCode's delayed `compaction_continue` in [json-event-stream.ts](../daemon/src/runtimes/json-event-stream.ts). Hosted windows come from the cloud catalogue.

### Skills used and other signals

- `TurnSkills` lists skills loaded through `skills_loaded` or actually read, excluding mere prompt listings. A [named sub-skill](../../specs/current/secondary-skills.md) replaces the parent with `parent › topic`. See `runtime/chat/turn-skills.ts`.
- `AssistantMessage` offers Continue remaining tasks on the latest eligible run turn with continuable tasks and a callback. A pending complete question form takes priority. Later host notifications must not steal the action.
- Keep `mcp_connection` diagnostics in run events and CLI output, out of live and restored chat.
- `GamePlanBar`, `GamePlanChangeLine`, the Plan view (`components/game-plan/`), `ArtBudgetLine` and `ArtRequestCard` present user decisions. Keep enforcement in the daemon. The Plan view shows the daemon's `view` of the plan and works nothing out from the chat or the file. Above the composer the user gets one question at a time: an unapproved art card in the chat, then the plan (`runtime/chat/plan-question.ts`), then the next stage. An unanswered question form does not hold the plan's question back. `TurnPlanChanges` names a turn's plan changes. The plan file is never a file row or card. Read [game planning](../../docs/game-planning.md) and [art spending](../../docs/hosted-media-and-art-budget.md).

## Commands

Run from the repository root. Choose the tests covering your change. Running the complete web suite requires an explicit request.

```bash
pnpm --filter @openpixo/web typecheck
pnpm --filter @openpixo/web test tests/i18n/locales.test.ts
pnpm --filter @openpixo/web test tests/runtime/chat/run-status.test.ts tests/components/chat/run-status-line.test.tsx
pnpm --filter @openpixo/web test tests/components/chat-scroll-following.test.tsx
pnpm --filter @openpixo/web build
pnpm tools-dev run web
```
