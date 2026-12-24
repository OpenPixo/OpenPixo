import { renderDoneMarker } from './done-marker.js';
import { lastLiveArtRequest } from './art-request.js';
import { emittedRenderableQuestionForm } from './question-form-markup.js';

/**
 * Canonical "did the run's declared work actually finish?" predicate.
 *
 * ONE definition, shared by the daemon run classifier (which stamps
 * `endedWithUnfinishedWork` onto the run/message) and the web chat footer
 * (`unfinishedTodosFromEvents` in apps/web/src/runtime/todos.ts). If these two
 * drifted, the lower-left status surfaces (Pet task center, project pill) could
 * read "Completed" while the chat footer reads "Stopped with unfinished work" —
 * the exact bug (#1247 / #1060) this module exists to make unrepresentable.
 *
 * A TodoWrite task counts as UNFINISHED when its status is anything other than
 * `completed` — i.e. `pending`, `in_progress`, or `stopped` (a task the agent
 * marked failed/canceled). This mirrors the web footer's `status !== 'completed'`
 * filter exactly. Do not narrow this to "pending or in_progress only": excluding
 * `stopped` would make a stopped-only run read "unfinished" in the footer but
 * "Completed" on the pill/Pet widget, reintroducing the divergence.
 */

/** Turn-terminal stop reasons that mean the model was cut off mid-generation
 *  rather than finishing cleanly. A run truncated here is incomplete even if its
 *  last TodoWrite looked done. Shared by the daemon capture path and the persisted
 *  events predicate so the live and reloaded verdicts agree. */
export const MID_TURN_TRUNCATION_STOP_REASONS: ReadonlySet<string> = new Set([
  'max_tokens',
  'max_output_tokens',
  // OpenCode and other OpenAI-shaped runtimes.
  'length',
]);

/**
 * Why the host says a turn stopped before its work was done, although the agent exited normally.
 * - `output_limit`: the last reply used up its output allowance (possibly on thinking alone).
 * - `step_limit`: the runtime reached its step limit, turned tools off and asked for a report.
 */
export const TURN_CUT_SHORT_REASONS = ['output_limit', 'step_limit'] as const;
export type TurnCutShortReason = (typeof TURN_CUT_SHORT_REASONS)[number];

export function isTurnCutShortReason(value: unknown): value is TurnCutShortReason {
  return TURN_CUT_SHORT_REASONS.some((reason) => reason === value);
}

/**
 * Why the latest run of a message was cut short, from its persisted events. A message can hold
 * several runs; each opens with a `done_key`, so an earlier run's mark ends there.
 */
export function turnCutShortReason(events: unknown): TurnCutShortReason | null {
  if (!Array.isArray(events)) return null;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i] as { kind?: unknown; reason?: unknown } | null | undefined;
    if (event?.kind === 'done_key') return null;
    if (event?.kind === 'turn_cut_short' && isTurnCutShortReason(event.reason)) return event.reason;
  }
  return null;
}

/** True when a turn stop reason indicates a mid-generation truncation. */
export function stopReasonIsTruncation(stopReason: unknown): boolean {
  return typeof stopReason === 'string' && MID_TURN_TRUNCATION_STOP_REASONS.has(stopReason);
}

/** True when a single TodoWrite task status represents unfinished work. */
export function todoStatusIsUnfinished(status: unknown): boolean {
  return status !== 'completed';
}

interface CodeRange {
  start: number;
  end: number;
}

/**
 * Only the canonical per-run marker is completion evidence. The prompt asks
 * the model to copy this exact form and explicitly says that a fenced marker
 * is ignored, so this predicate deliberately fails closed on alternate tag
 * spellings and markers inside fenced/inline code.
 */
export function textHasAuthenticatedDoneConclusion(text: unknown, key: unknown): boolean {
  const at = authenticatedDoneMarkerIndex(text, key);
  if (at < 0 || typeof text !== 'string' || typeof key !== 'string') return false;
  return text.slice(at + renderDoneMarker(key).length).trim().length > 0;
}

/** True when the exact per-run marker occurs outside Markdown code. */
export function textHasAuthenticatedDoneMarker(text: unknown, key: unknown): boolean {
  return authenticatedDoneMarkerIndex(text, key) >= 0;
}

function authenticatedDoneMarkerIndex(text: unknown, key: unknown): number {
  if (typeof text !== 'string' || typeof key !== 'string' || !key) return -1;
  const marker = renderDoneMarker(key);
  const skipped = markdownCodeRanges(text);
  let from = 0;
  for (;;) {
    const at = text.indexOf(marker, from);
    if (at < 0) return -1;
    if (!skipped.some((range) => at >= range.start && at < range.end)) {
      return at;
    }
    from = at + marker.length;
  }
}

export interface AuthenticatedDoneCaptureState {
  markerTail: string;
  awaitingConclusion: boolean;
  authenticatedConclusion: boolean;
}

/**
 * Incremental live-stream companion to `textHasAuthenticatedDoneConclusion`.
 *
 * `fullVisibleText` is the caller's existing reply accumulator; this state
 * deliberately keeps only a marker-length tail and one boolean. Once a valid
 * marker has arrived without prose, later whitespace deltas do no rescanning;
 * the first non-whitespace delta authenticates the conclusion in O(1).
 */
export function advanceAuthenticatedDoneCapture(args: {
  fullVisibleText: string;
  delta: string;
  key: string;
  state?: Partial<AuthenticatedDoneCaptureState> | null;
}): AuthenticatedDoneCaptureState {
  const previous: AuthenticatedDoneCaptureState = {
    markerTail: args.state?.markerTail ?? '',
    awaitingConclusion: args.state?.awaitingConclusion === true,
    authenticatedConclusion: args.state?.authenticatedConclusion === true,
  };
  if (previous.authenticatedConclusion || !args.key || !args.delta) return previous;

  const marker = renderDoneMarker(args.key);
  const candidate = `${previous.markerTail}${args.delta}`;
  const markerArrived = candidate.includes(marker);
  const next: AuthenticatedDoneCaptureState = {
    ...previous,
    markerTail: candidate.slice(-(marker.length - 1)),
  };

  if (markerArrived && textHasAuthenticatedDoneMarker(args.fullVisibleText, args.key)) {
    if (textHasAuthenticatedDoneConclusion(args.fullVisibleText, args.key)) {
      next.authenticatedConclusion = true;
      next.awaitingConclusion = false;
    } else {
      next.awaitingConclusion = true;
    }
  } else if (previous.awaitingConclusion && args.delta.trim().length > 0) {
    next.authenticatedConclusion = true;
    next.awaitingConclusion = false;
  }
  return next;
}

/**
 * Persisted-event form of `textHasAuthenticatedDoneConclusion`. A `done_key`
 * without its matching marker is not evidence; neither is a marker without a
 * visible final answer after it.
 */
export function eventsHaveAuthenticatedDoneConclusion(events: unknown): boolean {
  if (!Array.isArray(events)) return false;
  let key = '';
  let text = '';
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    const record = event as { kind?: unknown; key?: unknown; text?: unknown };
    if (!key && record.kind === 'done_key' && typeof record.key === 'string') {
      key = record.key.trim();
    } else if (record.kind === 'text' && typeof record.text === 'string') {
      text += record.text;
    }
  }
  return textHasAuthenticatedDoneConclusion(text, key);
}

function markdownCodeRanges(text: string): CodeRange[] {
  const ranges: CodeRange[] = [];
  let position = 0;
  let fenceStart = -1;
  while (position < text.length) {
    const eol = text.indexOf('\n', position);
    const end = eol < 0 ? text.length : eol;
    const line = text.slice(position, end);
    if (fenceStart < 0) {
      if (eol >= 0 && /^```(?:\w[\w+-]*)?\s*$/.test(line)) fenceStart = position;
    } else if (eol >= 0 && /^```\s*$/.test(line)) {
      ranges.push({ start: fenceStart, end: eol + 1 });
      fenceStart = -1;
    }
    if (eol < 0) break;
    position = eol + 1;
  }
  if (fenceStart >= 0) ranges.push({ start: fenceStart, end: text.length });

  const inline = /`[^`]+`/g;
  let match: RegExpExecArray | null;
  while ((match = inline.exec(text)) !== null) {
    if (!ranges.some((range) => match!.index >= range.start && match!.index < range.end)) {
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return ranges;
}

/** What a turn left for the user: a form to answer, or art spending to approve. */
export type UserAsk = 'question' | 'art_approval';

/**
 * What the turn handed back to the user, or null when it asked for nothing.
 *
 * `text` is the turn's VISIBLE assistant text. The turn asked when that text
 * rendered a `<question-form>`/`<ask-question>` the user can answer, or an art
 * card the user can approve. This is the one rule for "waiting for the user":
 * the daemon reports a project or a conversation as waiting by it
 * (`listPartitionsAwaitingInput` in apps/daemon/src/db.ts), the web's status line
 * says what it waits for by it (`runtime/chat/run-status.ts`), and the surfaces
 * that judge completeness ask it through `turnEndedByAskingUser`. A question
 * outranks a card in the same turn, because only the question needs an answer
 * before the user can judge the spending.
 *
 * Why completeness has to ask it. A discovery/clarification turn writes its
 * plan with TodoWrite, asks its question, and exits 0 — nothing stopped it, and
 * the user's answer is the continuation. Judging that turn on its last TodoWrite
 * snapshot alone (one `in_progress` + three `pending`, zero `completed`) made
 * every surface assert a *termination cause* it had no evidence for: the chat
 * footer read "stopped with unfinished work" under a form the user was still
 * filling in, and `projectDisplayStatusForRunRow` projected the project as
 * `incomplete`. Run `441ff961-bd66-4c4a-91e7-812f1d489668` (packaged beta
 * 0.21.1-beta.7) is the recorded case: `status: succeeded`, `exitCode: 0`,
 * `signal: null`, no error of any kind, and the next turn — after the user
 * answered — delivered 34 artifacts.
 *
 * Renderable is the whole point of the predicate: a bare `<question-form` tag
 * quoted in prose, or the literal markup inside a generated HTML artifact, is
 * NOT a question. Only a closed block whose body the web parser would actually
 * turn into a form card counts, so an artifact-writing turn that happens to
 * print the tag keeps reporting its real completeness. The same goes for a card:
 * in "ask first" the agent must stop and wait for the click
 * (`api/art-request.ts`), and only a card the chat draws can be clicked.
 *
 * Callers combine this with the run's terminal status themselves, exactly as
 * they already do for `authenticatedDoneConclusion`: a turn the user STOPPED,
 * or one that failed, is stopped whatever it asked on the way out.
 */
export function turnAskedUserFor(text: unknown): UserAsk | null {
  if (emittedRenderableQuestionForm(text)) return 'question';
  return lastLiveArtRequest(text) !== null ? 'art_approval' : null;
}

/** True when the turn ended by handing the baton back to the user. See `turnAskedUserFor`. */
export function turnEndedByAskingUser(text: unknown): boolean {
  return turnAskedUserFor(text) !== null;
}

/**
 * Persisted-event form of `turnEndedByAskingUser`.
 *
 * Reassembles the turn's visible text from `kind: 'text'` events — the same
 * events `eventsHaveAuthenticatedDoneConclusion` reads, and the same array the
 * web chat footer holds — so the reloaded verdict matches the live one.
 */
export function eventsEndedByAskingUser(events: unknown): boolean {
  if (!Array.isArray(events)) return false;
  let text = '';
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    const record = event as { kind?: unknown; text?: unknown };
    if (record.kind === 'text' && typeof record.text === 'string') text += record.text;
  }
  return turnEndedByAskingUser(text);
}

/**
 * True when a TodoWrite `todos` snapshot contains any unfinished task.
 *
 * `todos` is the raw `input.todos` array from a `TodoWrite` tool_use event.
 * A non-array (no plan emitted) is NOT unfinished — the absence of a declared
 * plan means a text-only answer, which must stay "Completed". An empty array is
 * likewise finished.
 */
export function todoSnapshotHasUnfinishedWork(todos: unknown): boolean {
  if (!Array.isArray(todos)) return false;
  return todos.some(
    (todo) =>
      Boolean(todo) &&
      typeof todo === 'object' &&
      todoStatusIsUnfinished((todo as { status?: unknown }).status),
  );
}

/** A TodoWrite tool_use carries its task list under `todos` (Claude / codex
 *  normalized) or `plan` (update_plan style). Mirrors parseTodoWriteInput in
 *  apps/web/src/runtime/todos.ts, which accepts both. */
function todoItemsFromToolInput(input: unknown): unknown {
  if (!input || typeof input !== 'object') return undefined;
  const record = input as { todos?: unknown; plan?: unknown };
  if (Array.isArray(record.todos)) return record.todos;
  if (Array.isArray(record.plan)) return record.plan;
  return undefined;
}

/**
 * 「这是不是一次清单快照」—— **全仓唯一的判据**。
 *
 * Claude/Codex 的 `TodoWrite`、OpenCode 的 `todowrite`、`update_plan` 及 MCP
 * 注入的 `mcp__*__todo_write` 都是清单快照。大小写不敏感,保证渲染和完成判据一致。
 * `write_todos` 等历史工具名仍可存在于已保存会话中,不代表可选择的 runtime。
 *
 * **不要再复制一份。** 需要这个判据的地方从这里 import。
 */
const TODO_TOOL_NAME_RE = /^(?:todowrite|todo_write|update_plan|write_todos)$|(?:^|__)todo_?write$/i;

export function isTodoWriteToolName(name: unknown): boolean {
  return typeof name === 'string' && TODO_TOOL_NAME_RE.test(name);
}

/**
 * Derive "ended with unfinished declared work" from a run's PERSISTED agent
 * events (the `events_json` the daemon writes per event, and the same array the
 * web chat footer reads). Finds the LAST TodoWrite tool_use snapshot and applies
 * the canonical predicate. Returns false when the run emitted no TodoWrite at all
 * (a text-only answer stays "Completed").
 *
 * This lets the project-status projection judge completeness from data that
 * already survives reload — no extra column — while reusing the exact predicate
 * the footer uses, so the two can never disagree (#1247 / #1060).
 */
export function eventsEndedWithUnfinishedWork(events: unknown): boolean {
  if (!Array.isArray(events)) return false;
  // The host saw the run stop at a limit. That outranks the agent's own account: real
  // runs at the step limit wrote the completion marker and then listed what was left.
  if (turnCutShortReason(events) !== null) return true;
  // A max_tokens truncation is recorded on the persisted `usage` event's
  // stopReason. It flags the run incomplete regardless of the TodoWrite state,
  // so a generation cut off mid-stream never reads "Completed" — even after the
  // in-memory run ages out. The last reported reason decides: a runtime that
  // reports every step can cut one short and still go on to finish.
  let truncated = false;
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    const { kind, stopReason } = event as { kind?: unknown; stopReason?: unknown };
    if (kind === 'done_key') truncated = false;
    else if (kind === 'usage' && typeof stopReason === 'string') truncated = stopReasonIsTruncation(stopReason);
  }
  if (truncated) return true;
  // A matching nonce plus a visible conclusion is the agent's authenticated
  // completion declaration. The per-turn contract says to emit this marker
  // only once the work is done, so it outranks an older Todo snapshot.
  // File evidence alone does not have that meaning. Truncation above still wins.
  if (eventsHaveAuthenticatedDoneConclusion(events)) return false;
  // A turn that rendered a question form did not stop with work undone — it is
  // waiting on the user, which `GET /api/projects` already reports separately as
  // `awaiting_input`. Its TodoWrite plan is the work the ANSWER will start, so
  // reading the snapshot as a termination cause projects the project
  // `incomplete` while the user is still filling in the form. Truncation above
  // still wins: a generation cut off mid-form is cut off, not waiting.
  if (eventsEndedByAskingUser(events)) return false;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (
      !event ||
      typeof event !== 'object' ||
      (event as { kind?: unknown }).kind !== 'tool_use' ||
      !isTodoWriteToolName((event as { name?: unknown }).name)
    ) {
      continue;
    }
    return todoSnapshotHasUnfinishedWork(
      todoItemsFromToolInput((event as { input?: unknown }).input),
    );
  }
  return false;
}

/** Extract a TodoWrite tool_use's task array from its input, whether the tool
 *  emitted `todos` or `plan`. Exposed so the daemon capture path folds the same
 *  shape the projection later reads. */
export function todoItemsFromTodoWriteInput(input: unknown): unknown {
  return todoItemsFromToolInput(input);
}
