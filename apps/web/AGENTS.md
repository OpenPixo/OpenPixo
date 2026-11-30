# apps/web/AGENTS.md

Follow the root `AGENTS.md` and `apps/AGENTS.md` first. This file holds the web app's rules: styles, shared components, i18n, motion, file previews and the chat panel. Before editing `src/components/chat/`, also read `src/components/chat/AGENTS.md` (layering, `--chat-*` style seams, degraded states, test rules).

## Web CSS ownership

- `src/index.css` is an import-only cascade entrypoint. Do not add selectors or declarations there; add imports only when a truly global stylesheet is needed, and keep import order intentional.
- Shared global styles belong in `src/styles/`: design tokens, base/reset rules, primitives, app-shell layout, and legacy cross-component selectors that cannot safely be scoped yet. Keep domain-level global files grouped by owner (for example `styles/viewer/` and `styles/workspace/`) instead of adding more large files directly under `styles/`.
- New component-owned UI styles default to CSS Modules next to the component (`Component.module.css`) instead of expanding global stylesheets.
- When touching an existing component with nearby global styles, prefer migrating that component's local selectors to a CSS Module as part of the change if it is small and testable. Do not mix a large mechanical move with behavior/styling changes in the same patch.
- Keep global class names only for deliberate shared contracts: reusable primitives, theme hooks, third-party/content styling, cross-component layout, or selectors that rely on global cascade/specificity. Document any new global selector group with its owning feature.
- CSS refactors must preserve cascade semantics. For mechanical splits, verify expanded import content/order matches the previous stylesheet; for CSS Module migrations, validate the affected UI path with `pnpm --filter @openpixo/web typecheck` and a focused build/test or visual check when practical.

## Web component reuse

- New UI reuses shared primitives from `@openpixo/components` when one exists instead of styling plain HTML elements directly. For example, use `Button` for app buttons and `VisuallyHidden` for screen-reader-only text/status content.
- Do not add new raw primitive classes such as `primary`, `primary-ghost`, `ghost`, `subtle`, `icon-btn`, or `sr-only` for new UI. Those classes are legacy compatibility surface for existing markup until it is migrated.
- If a needed primitive is missing, prefer adding a small focused primitive to `packages/components` with colocated CSS Modules, then consume it from the app. Keep product-specific layout and workflow styling in the app, not in `packages/components`.
- Keep semantic plain HTML when it is content markup or a specialized control that the shared package does not model yet.
- `apps/web` transpiles `@openpixo/components` from source during dev, so component and CSS Module edits work through the normal web dev loop without rebuilding the package.

## i18n keys

- `src/i18n/types.ts` defines `Dict` and the only UI locales, `en` and `zh-CN`. `LocaleDicts` is `Record<Locale, Dict>`: both dictionaries must be complete. Add each new key to `types.ts`, `locales/en.ts` and `locales/zh-CN.ts`; typecheck and `tests/i18n/locales.test.ts` enforce parity.
- The picker offers English and 简体中文. Unsupported saved preferences fall through to supported desktop/browser language detection, then English; Chinese browser language tags use `zh-CN`. Plugin/skill manifest translations and content-language data are separate from the web dictionary and must not be pruned merely because a UI locale is unsupported.
- A recipe's form text lives in its `pixo.json`, not in the web dictionary: `label_i18n`, `placeholder_i18n`, `optionLabels_i18n` and, for free text only, `default_i18n`. A recipe still receives the value in `options`; the schema refuses a translation that could change that. `e2e/tests/recipes/form-translations.test.ts` fails on any recipe that is not fully translated.

## UI animation philosophy

- Default ease-out for UI transitions: `cubic-bezier(0.23, 1, 0.32, 1)`. Built-in `ease` is too weak; `ease-in` is forbidden for UI elements because it feels sluggish.
- Asymmetric durations: enter around 200ms, exit around 140ms. Exit reads as decisive because the user has already chosen to dismiss.
- Accordion expand and collapse uses `grid-template-rows: 0fr -> 1fr` (modern auto height pattern), paired with an opacity fade and the easing above. The shared `.accordion-collapsible` + `.accordion-collapsible-inner` class pair is the canonical implementation; reuse it for new disclosure UI.
- Start scale animations from `scale(0.9)` or higher with `opacity: 0`; never animate from `transform: scale(0)`.
- For elements that show conditionally, keep them mounted and toggle a CSS class (e.g. `.chat-jump-btn-active`). React unmounts skip the exit transition entirely.

## File previews

- `src/components/file-viewer-render-mode.ts` decides URL-load vs srcDoc for plain HTML previews. URL-load is the default; inline assets, local forms, sandbox storage and focus/redirect guards can require srcDoc.
- FileViewer retains both transports and switches visibility, keeping the active iframe ref aligned. Preview message handlers must verify the sending iframe and, for active-document signals, reject inactive transports.
- Design editing, comments, slide navigation, palette and tweaks bridges have been removed.

## Chat UI conventions

Decisions and history behind these rules are in `specs/current/chat-panel-next.md` (baseline, task-progress spec, decision log, known pitfalls) and the delivery plan in `specs/current/chat-panel-next-plan.md`; read them before changing the chat render pipeline, tool-call display or execution record. Paths below are under `src/`.

### Task list and Plan pill

- TodoWrite has no pinned card above the composer. The task list appears in full exactly once, inside the turn's execution record, as `执行计划 · N 步` plus one drawer per step (`components/chat/ExecutionShell.tsx`, decisions D29 / B17). Do not reintroduce the removed `PinnedTodoSlot`.
- What is pinned above the composer is the Plan pill (`components/chat/PlanPill.tsx`): a one-line `第 N / M 步` capsule, with the whole list in a hover-only popover that opens upward. `N` is which step is running now (not `{done}/{total}`), and the pill disappears once the run ends or nothing in the list is unfinished. Visibility, `N`/`M`, and the per-step mark live in the pure `runtime/chat/plan-pill.ts`; the component only draws.
- `latestTodoWriteInputFromMessages` is the conversation-level discovery link (used by the pill); `unfinishedTodosFromEvents` (the daemon's own criterion) is untouched.
- Snapshot tools replace the whole list on every call, and some agents reuse one tool id for every update. `isSnapshotTool` (`runtime/chat/tool-kind.ts`) names them; it delegates to the contracts' `isTodoWriteToolName`. `dedupeToolUsesById` (`runtime/tool-events.ts`) drops a replayed `tool_use` with an id it has already seen for every other tool but lets every snapshot call through, and `runtime/chat/build-turn-blocks.ts` applies each snapshot in place, so the latest list is what shows.

### Pinned elements and auto-scroll

- The pill sits outside the `.chat-log` scroll container, so it is wired into the same auto-scroll plumbing as `QueuedSendStrip`: it takes a `containerRef`, `ChatPane`'s `ResizeObserver` observes that element, and the pane-level `MutationObserver` re-attaches the observation whenever it mounts or unmounts. Any future pinned element there needs the same three pieces or new messages stop scrolling into view.
- The pill renders before `QueuedSendStrip` in DOM order so a growing queue pushes it up instead of overlapping it.

### Run status, assets and changes

- The run status line (`components/chat/RunStatusLine.tsx`, derived by the pure `runtime/chat/run-status.ts`) sits directly above the composer inside `composerNode`, is always mounted at a fixed height, and says in plain words what the run is doing now. It does not repeat the pill's `N / M`.
- Images, audio and video a turn made are shown outside the execution record by `components/chat/AssetGallery.tsx`; its detection rule is `runtime/chat/turn-assets.ts`. The files a turn changed are listed beside them by `components/chat/TurnChanges.tsx` (`runtime/chat/turn-changes.ts`). All of it is specified in `specs/current/chat-inline-assets-and-run-status.md`; new generation paths must match that rule.

### Context indicator

- The context indicator (`components/chat/ContextIndicator.tsx`, derived by the pure `runtime/chat/context-usage.ts`) sits at the right end of the run status line and shows only what a runtime reported through `context_usage` events: OpenCode's step totals against limits the daemon knows (`apps/daemon/src/runtimes/context-limits.ts`), Codex's last call against its stated window, Claude Code's last message against the window in its `result` frame. No limit means it is not mounted; nothing is estimated.
- Its popover lists what the runtime said the last call was made of (`ContextUsageParts`), where it compacts, and how often this conversation has. Hosted models take their window per model from the cloud catalogue.
- A `context_compacted` event leaves one line at the end of the turn. OpenCode marks a compaction only after the fact, with a synthetic `compaction_continue` text after the summary step, so `apps/daemon/src/runtimes/json-event-stream.ts` holds a turn-ending step's text until it knows that step was not the summary (recording: `apps/daemon/tests/fixtures/opencode-cli-recordings/`).

### Skills used and other signals

- The skills a turn used are named at the top of the message by `components/chat/TurnSkills.tsx` (`runtime/chat/turn-skills.ts`): the daemon's `skills_loaded` event plus the skill files the agent read. Being listed in the prompt does not count as used. A read of a named sub-skill (`references/<topic>.md`, `specs/current/secondary-skills.md`) shows as "<skill> › <sub-skill>" in place of its parent.
- Continuing a turn's remaining tasks (`onContinueRemainingTasks`) has no rendered home yet; `AssistantMessage` still accepts the prop.
- MCP startup connection status (`mcp_connection` events) is not shown in chat, live or restored; run events and CLI diagnostics keep it (`specs/current/chat-panel-next.md`).
- The plan bar (`GamePlanBar`), the art budget line and art cards (`<art-request>`) are web surfaces for approvals the daemon enforces; their rules are in `docs/game-planning.md` and `docs/hosted-media-and-art-budget.md`.

## Commands

```bash
pnpm --filter @openpixo/web typecheck
pnpm --filter @openpixo/web test
pnpm --filter @openpixo/web build
pnpm tools-dev run web --daemon-port <port> --web-port <port>
```
