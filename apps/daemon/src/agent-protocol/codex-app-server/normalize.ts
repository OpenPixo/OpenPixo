import { contextUsageParts } from '@openpixo/contracts';
import { createCodexTurnUsage } from '../../observability/codex-turn-usage.js';
/** @module agent-protocol/codex-app-server/normalize
 *
 * Translates codex `app-server` JSON-RPC notifications into the OpenPixo
 * agent-event stream.
 *
 * The design rule here is "one mapping, not two". Everything the daemon already
 * knows how to render from a codex turn — command execution, file changes, MCP
 * calls, web search, todo snapshots, in-stream warnings, fatal errors — is
 * translated back into the `exec --json` FRAME shape and routed through the
 * shipping codex branch of `json-event-stream.ts` (`createCodexFrameHandler`).
 * A second hand-written copy of those ~275 lines would drift from the original
 * the first time either side is touched; going through the original makes
 * transport parity a property of the code rather than a claim in a PR body.
 *
 * "Same frame shape" is not "same information". Where this wire carries MORE
 * than `exec --json` ever did, the extra field rides along on the synthesized
 * frame and the codex branch decides what to do with it — a file change's
 * `diff` (`FileUpdateChange.diff`, required here, absent there) and a
 * command's `stopped_by_agent` (from `item/commandExecution/terminalInteraction`,
 * see `commandStoppedByAgent`) are such fields today. Dropping the diff to keep
 * the frame narrow is what made codex file rows show elapsed time where
 * Claude's showed `+N −M`.
 *
 * These additions cannot round-trip through an `exec --json` frame,
 * because that stream has no shape for them, and are therefore owned here:
 *
 *   - assistant text deltas (`item/agentMessage/delta`)
 *   - reasoning summary deltas (`item/reasoning/summaryTextDelta`)
 *   - raw reasoning deltas (`item/reasoning/textDelta`), used by local models
 *   - token usage (`thread/tokenUsage/updated` carries two counters the
 *     `exec --json` parser has never read)
 *   - live command output and file targets observed during patch generation
 *
 * Unknown methods, unknown item types, and unknown extra fields are ignored
 * rather than raised: the app-server protocol ships no version negotiation and
 * no changelog, so a codex upgrade that adds a notification must degrade to
 * "we render one thing less", never to "the run fails".
 */
import { resolve } from 'node:path';
import { createCodexFrameHandler } from '../../runtimes/json-event-stream.js';
import { redactSecrets } from '../../redact.js';

type JsonObject = Record<string, unknown>;
type AgentEvent = Record<string, unknown>;
export type CodexAppServerEventHandler = (event: AgentEvent) => void;

function isRecord(value: unknown): value is JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Item lifecycle status is passed through verbatim on purpose.
 *
 * `exec --json` spells the in-flight state `in_progress` and app-server spells
 * it `inProgress`, but the codex branch only ever compares status to `failed` —
 * which both wires spell identically — so a camelCase-to-snake_case rewrite
 * here would be code no test could distinguish. If that branch ever starts
 * reading the in-flight spelling, add the mapping together with the assertion
 * that needs it.
 */

/**
 * app-server models a patch kind as a tagged object (`{"type":"update",
 * "move_path":null}`); `exec --json` uses the bare tag string. Anything without
 * a readable tag stays unnamed, which makes `codexFileChanges` reject the whole
 * item — the same conservative behaviour `exec --json` has for an unknown kind.
 */
function execPatchKind(kind: unknown): string {
  if (typeof kind === 'string') return kind;
  return isRecord(kind) ? str(kind.type) : '';
}

/**
 * Bounds on the in-progress command output carried to the client.
 *
 * The 2,000-character cap keeps each partial update small enough for the
 * running command row. The 250 ms minimum interval limits how frequently a
 * chatty command can send those updates to the client.
 *
 * The CAP bounds one event; the INTERVAL bounds how many events a chatty
 * command can produce. Neither alone is sufficient: `yes` would defeat the cap
 * by frequency, and a single `cat` of a large file would defeat the interval by
 * size.
 */
const COMMAND_OUTPUT_LIMIT = 2_000;
const COMMAND_OUTPUT_MIN_INTERVAL_MS = 250;

const CTRL_C = '\u0003';

/**
 * A command ended because the agent stopped it, not because it failed: the
 * agent sent it Ctrl+C while it ran, and it then ended unsuccessfully (Ctrl+C
 * makes most programs exit non-zero; codex reports `status: "failed"`). The
 * 暗影锻炉 build (2026-12-05) showed its own stopped dev server as
 * 「pnpm.cmd dev 失败 9m 14s」. A command that exits cleanly after Ctrl+C is an
 * ordinary success and needs no mark.
 */
function commandStoppedByAgent(item: JsonObject, run: { interruptedByAgent: boolean } | undefined): boolean {
  if (!run?.interruptedByAgent) return false;
  const exitCode = num(item.exitCode);
  return exitCode !== undefined ? exitCode !== 0 : str(item.status) === 'failed';
}

/** Item types whose `exec --json` branch ends an assistant-message run. */
const BOUNDARY_CLEARING_ITEM_TYPES = new Set([
  'command_execution',
  'file_change',
  'mcp_tool_call',
  'web_search',
  'todo_list',
]);

/**
 * Convert one app-server `ThreadItem` into the `exec --json` item shape, or
 * null when this module has no honest translation for it.
 *
 * `agentMessage` and `reasoning` deliberately return null: their text is
 * delta-driven and owned by the normalizer directly.
 */
function toExecItem(item: JsonObject): JsonObject | null {
  const id = str(item.id);
  switch (item.type) {
    case 'commandExecution':
      if (!id) return null;
      return {
        id,
        type: 'command_execution',
        command: str(item.command),
        aggregated_output: str(item.aggregatedOutput),
        exit_code: num(item.exitCode) ?? null,
        status: str(item.status),
      };
    case 'fileChange': {
      if (!id || !Array.isArray(item.changes)) return null;
      return {
        id,
        type: 'file_change',
        changes: item.changes.map((change) =>
          isRecord(change)
            ? {
                path: str(change.path),
                kind: execPatchKind(change.kind),
                // `diff` is app-server-only and REQUIRED there (`FileUpdateChange`
                // in codex's generated protocol, 0.151.0); `exec --json` has no
                // such field. Forwarding it is what lets the codex branch report
                // `+N −M` instead of an elapsed time, and forwarding it only when
                // present keeps the synthesized frame identical to the exec wire
                // on the rollback transport. The frame is transient — the branch
                // counts the lines and drops the patch, so nothing this large
                // reaches the event stream or the message store.
                ...(typeof change.diff === 'string' && change.diff.length > 0
                  ? { diff: change.diff }
                  : {}),
              }
            : {},
        ),
        status: str(item.status),
      };
    }
    case 'mcpToolCall':
      if (!id) return null;
      return {
        id,
        type: 'mcp_tool_call',
        server: str(item.server),
        tool: str(item.tool),
        arguments: isRecord(item.arguments) ? item.arguments : {},
        result: item.result ?? null,
        error: isRecord(item.error) ? item.error : null,
        status: str(item.status),
      };
    case 'webSearch':
      if (!id) return null;
      return {
        id,
        type: 'web_search',
        query: str(item.query),
        action: isRecord(item.action) ? item.action : null,
      };
    default:
      return null;
  }
}

export interface CodexAppServerNormalizer {
  /** Route one server-to-client notification. Never throws on bad input. */
  handleNotification(method: string, params: unknown): void;
  /** Counters for notifications/items this build had no mapping for. */
  stats(): { unknownNotifications: number; unknownItems: number };
}

export function createCodexAppServerNormalizer(
  onEvent: CodexAppServerEventHandler,
  /**
   * Injectable clock, for the publication throttle only. The parser is
   * otherwise a pure function of its frames; tests drive a whole turn inside a
   * single millisecond, which would let the throttle swallow every update after
   * the first and make an accumulation bug invisible.
   */
  now: () => number = Date.now,
  cwd?: string,
  rootThreadId?: () => string | null,
  /** Told what each patch of the main thread did to its files. The chat's rows leave that out, deletions altogether. */
  onFileStep?: CodexAppServerEventHandler,
): CodexAppServerNormalizer {
  const evaluationUsage = createCodexTurnUsage();
  let emittedCount = 0;
  const emit = (event: AgentEvent) => {
    emittedCount += 1;
    onEvent(event);
  };
  const codex = createCodexFrameHandler(emit);

  let unknownNotifications = 0;
  let unknownItems = 0;
  let planFrameSeq = 0;
  let warningSeq = 0;
  const mcpStartup = new Map<string, string>();
  // High-water mark for the live thinking-token reading; see emitThinkingTokens.
  let highestReasoningTokens = 0;

  // Assistant-message continuity, mirroring the `exec --json` rule: two
  // consecutive assistant messages are separated by a newline, but a tool call
  // between them ends the run and the separator is dropped.
  const messageEmittedChars = new Map<string, number>();
  let previousEventWasMessage = false;
  let lastMessageEndedWithNewline = false;

  // Accumulated reasoning summary per item, indexed by summary part, so the
  // shipping `emitCodexReasoningItem` can do the suffix diffing and the
  // cross-item blank-line join exactly as it does for `exec --json`.
  const reasoningParts = new Map<string, string[]>();
  // Local OSS models may put their reasoning in `content` instead of summary.
  // Keep it under a derived parser item id so a model that emits both forms
  // shows both without one stream's length-based dedupe truncating the other.
  const reasoningContentParts = new Map<string, string[]>();
  /** Who started whom, by thread. */
  const childParents = new Map<string, string>();
  const childTasks = new Map<string, { description: string; startedAt: number; signature: string; terminal: boolean; sequence: number }>();

  /** Route a synthesized `exec --json` frame; report whether it emitted. */
  function routeFrame(frame: JsonObject): boolean {
    const before = emittedCount;
    const consumed = codex.handleFrame(frame);
    return consumed && emittedCount > before;
  }

  /**
   * Commands whose `item/started` has arrived and whose `item/completed` has
   * not. Only this transport can populate it: `exec --json` has no output-delta
   * frame, so a command row there is silent until it exits.
   */
  type RunningCommand = {
    command: string;
    /** The unified-exec session id the agent writes stdin to (`write_stdin`). */
    processId: string;
    /** The agent sent this command Ctrl+C (see `handleTerminalInteraction`). */
    interruptedByAgent: boolean;
    startedAt: number;
    output: string;
    published: boolean;
    lastPublishedAt: number;
    lastSignature: string;
  };
  const runningCommands = new Map<string, RunningCommand>();

  // Patch snapshots may reorder files as more paths arrive. A path-based item
  // id keeps each preview paired with its final row; ordinal ids cannot do so.
  const patchFiles = new Map<string, Set<string>>();
  const completedPatches = new Set<string>();
  let patchTurnEnded = false;

  function patchFileItemId(itemId: string, path: string): string {
    return `${itemId}#${JSON.stringify(cwd ? resolve(cwd, path) : path)}`;
  }

  function handlePatchUpdated(params: JsonObject): void {
    const itemId = str(params.itemId);
    if (!itemId || patchTurnEnded || completedPatches.has(itemId) || !Array.isArray(params.changes)) return;
    for (const change of params.changes) {
      if (!isRecord(change)) continue;
      const rawPath = str(change.path);
      const path = rawPath && cwd ? resolve(cwd, rawPath) : rawPath;
      const kind = execPatchKind(change.kind);
      if (!path || (kind !== 'add' && kind !== 'update')) continue;
      const paths = patchFiles.get(itemId) ?? new Set<string>();
      if (paths.has(path)) continue;
      paths.add(path);
      patchFiles.set(itemId, paths);
      // One small target event per file, independent of patch size/chunk count.
      // Full code and tentative line counts are not needed to show the row.
      emit({
        type: 'tool_in_flight',
        id: `${patchFileItemId(itemId, path)}#0`,
        name: kind === 'add' ? 'Write' : 'Edit',
        input: { file_path: path },
        startedAt: now(),
      });
      previousEventWasMessage = false;
      lastMessageEndedWithNewline = false;
    }
  }

  /**
   * Publish the early form of a running command row.
   *
   * Why the early form and not the settled `tool_use` the `exec --json` branch
   * emits at `item.started`: the client retires an early row into the settled
   * row that shares its id, and it does that by dropping every early row whose
   * id ALREADY has a settled one (`dropSupersededInFlightToolUses` in
   * `apps/web/src/runtime/tool-events.ts`). Forwarding the started frame and
   * then sending output updates would therefore emit events that the client
   * discards without rendering — the row would sit empty for the whole run and
   * every test at this layer would still be green. The settled pair is emitted
   * from `item.completed` instead, which is where the output is final anyway.
   *
   * `startedAt` is the item's own start, never the moment a delta arrived: it
   * is what the row's stopwatch counts from, and it is what the client carries
   * onto the settled row when it retires this one. Reading the clock here would
   * restart the stopwatch on every chunk.
   *
   * The first publication of a call is never throttled — a row must appear when
   * the command starts, which is the entire answer to "where is it stuck". Only
   * the updates that follow are rate-limited, and only when they would say
   * something new.
   */
  function publishRunningCommand(id: string, run: RunningCommand): void {
    const output = run.output.slice(0, COMMAND_OUTPUT_LIMIT);
    const signature = output;
    if (run.published) {
      if (signature === run.lastSignature) return;
      if (now() - run.lastPublishedAt < COMMAND_OUTPUT_MIN_INTERVAL_MS) return;
    }
    run.published = true;
    run.lastSignature = signature;
    run.lastPublishedAt = now();
    emit({
      type: 'tool_in_flight',
      id,
      name: 'Bash',
      input: { command: run.command },
      startedAt: run.startedAt,
      ...(output ? { output } : {}),
    });
  }

  /**
   * `item/commandExecution/outputDelta` — the child's stdout/stderr as it is
   * produced. Recorded against codex-cli 0.153.4 (2026-09-08): one frame per
   * write, `{ threadId, turnId, itemId, delta }`.
   *
   * A frame naming no known running command is dropped rather than raised: the
   * app-server protocol ships no version negotiation, so a codex that reorders
   * or renames its lifecycle must cost one row, never the run.
   */
  function handleCommandOutputDelta(params: JsonObject): void {
    const id = str(params.itemId);
    if (!id) return;
    const run = runningCommands.get(id);
    if (!run) return;
    const delta = params.delta;
    if (typeof delta !== 'string' || delta.length === 0) return;
    // Stop growing the buffer once it can no longer change what is published.
    if (run.output.length < COMMAND_OUTPUT_LIMIT) run.output += delta;
    publishRunningCommand(id, run);
  }

  /**
   * `item/commandExecution/terminalInteraction`: the agent wrote to a running
   * command's stdin (`write_stdin`). Only Ctrl+C matters here: it is how an
   * agent stops its own background command, such as a dev server it started
   * for its checks. `itemId` names the command; the session `processId` is
   * the fallback, because it is the handle the agent itself wrote to.
   */
  function handleTerminalInteraction(params: JsonObject): void {
    if (!str(params.stdin).includes(CTRL_C)) return;
    const byId = runningCommands.get(str(params.itemId));
    const processId = str(params.processId);
    const run = byId ?? (processId
      ? [...runningCommands.values()].find((candidate) => candidate.processId === processId)
      : undefined);
    if (run) run.interruptedByAgent = true;
  }

  function emitMessageText(itemId: string, text: string): void {
    if (!text) return;
    const alreadyEmitted = messageEmittedChars.get(itemId) ?? 0;
    const needsBoundary =
      alreadyEmitted === 0 &&
      previousEventWasMessage &&
      !lastMessageEndedWithNewline &&
      !text.startsWith('\n');
    emit({ type: 'text_delta', delta: needsBoundary ? `\n${text}` : text });
    messageEmittedChars.set(itemId, alreadyEmitted + text.length);
    previousEventWasMessage = true;
    lastMessageEndedWithNewline = text.endsWith('\n');
  }

  function handleAgentMessageDelta(params: JsonObject): void {
    emitMessageText(str(params.itemId), str(params.delta));
  }

  function handleAgentMessageCompleted(item: JsonObject): void {
    const itemId = str(item.id);
    const full = str(item.text);
    const alreadyEmitted = messageEmittedChars.get(itemId) ?? 0;
    if (full.length > alreadyEmitted) {
      emitMessageText(itemId, full.slice(alreadyEmitted));
      return;
    }
    // Nothing new to render, but the message still ended an assistant run.
    if (full.length > 0) {
      previousEventWasMessage = true;
      lastMessageEndedWithNewline = full.endsWith('\n');
    }
  }

  /** Push the accumulated summary of one reasoning item through the parser. */
  function flushReasoning(itemId: string): void {
    if (!itemId) return;
    const parts = reasoningParts.get(itemId) ?? [];
    const text = parts.join('\n');
    if (!text) return;
    codex.handleFrame({
      type: 'item.updated',
      item: { id: itemId, type: 'reasoning', text },
    });
  }

  function handleReasoningDelta(params: JsonObject): void {
    const itemId = str(params.itemId);
    if (!itemId) return;
    const index = num(params.summaryIndex) ?? 0;
    const parts = reasoningParts.get(itemId) ?? [];
    while (parts.length <= index) parts.push('');
    parts[index] = `${parts[index] ?? ''}${str(params.delta)}`;
    reasoningParts.set(itemId, parts);
    flushReasoning(itemId);
  }

  function handleReasoningPartAdded(params: JsonObject): void {
    const itemId = str(params.itemId);
    if (!itemId) return;
    const index = num(params.summaryIndex) ?? 0;
    const parts = reasoningParts.get(itemId) ?? [];
    while (parts.length <= index) parts.push('');
    reasoningParts.set(itemId, parts);
  }

  /** Push raw reasoning content through the same suffix/boundary logic. */
  function flushReasoningContent(itemId: string): void {
    if (!itemId) return;
    const parts = reasoningContentParts.get(itemId) ?? [];
    const text = parts.join('\n');
    if (!text) return;
    codex.handleFrame({
      type: 'item.updated',
      item: { id: `${itemId}:content`, type: 'reasoning', text },
    });
  }

  function handleReasoningTextDelta(params: JsonObject): void {
    const itemId = str(params.itemId);
    if (!itemId) return;
    const index = num(params.contentIndex) ?? 0;
    const parts = reasoningContentParts.get(itemId) ?? [];
    while (parts.length <= index) parts.push('');
    parts[index] = `${parts[index] ?? ''}${str(params.delta)}`;
    reasoningContentParts.set(itemId, parts);
    flushReasoningContent(itemId);
  }

  function handleReasoningCompleted(item: JsonObject): void {
    const itemId = str(item.id);
    if (!itemId) return;
    const summary = Array.isArray(item.summary) ? item.summary.map(str) : [];
    const existing = reasoningParts.get(itemId) ?? [];
    // The completed item is authoritative only when it is longer than what the
    // deltas already produced; a shorter replay must not rewind the stream.
    if (summary.join('\n').length >= existing.join('\n').length) {
      reasoningParts.set(itemId, summary);
    }
    flushReasoning(itemId);

    const content = Array.isArray(item.content) ? item.content.map(str) : [];
    const existingContent = reasoningContentParts.get(itemId) ?? [];
    if (content.join('\n').length >= existingContent.join('\n').length) {
      reasoningContentParts.set(itemId, content);
    }
    flushReasoningContent(itemId);
  }

  function publishChildTask(parentThreadId: string, threadId: string, rawStatus: unknown, label: string, newActivity = false): void {
    if (!parentThreadId || !threadId || parentThreadId === threadId) return;
    // A child that reports back, or writes to another child, has not started an agent of its own.
    if ((childParents.get(threadId) ?? parentThreadId) !== parentThreadId) return;
    for (let above = childParents.get(parentThreadId); above; above = childParents.get(above)) if (above === threadId) return;
    childParents.set(threadId, parentThreadId);
    const taskKey = `codex-agent:${parentThreadId}:${threadId}`;
    const previous = childTasks.get(taskKey);
    const value = isRecord(rawStatus) ? str(rawStatus.status) || str(rawStatus.type) : str(rawStatus);
    if (!value && previous?.terminal) return;
    const status = ['completed', 'done'].includes(value) ? 'completed'
      : ['errored', 'failed', 'notFound'].includes(value) ? 'failed'
        : ['interrupted', 'canceled', 'cancelled', 'shutdown', 'stopped'].includes(value) ? 'stopped'
          : 'running';
    const description = label || previous?.description || threadId;
    const input = { description, threadId, parentThreadId, status };
    const signature = JSON.stringify(input);
    if (previous?.signature === signature) return;
    const terminal = status !== 'running';
    if (previous?.terminal && !terminal && !newActivity) return;
    // A later interaction starts new child work; a settled tool row cannot become live again.
    const restarting = previous?.terminal && !terminal;
    const sequence = (previous?.sequence ?? 1) + (restarting ? 1 : 0);
    const id = sequence === 1 ? taskKey : `${taskKey}:${sequence}`;
    const startedAt = restarting ? now() : previous?.startedAt ?? now();
    childTasks.set(taskKey, { description, startedAt, signature, terminal, sequence });
    if (terminal) {
      emit({ type: 'tool_use', id, name: 'Task', input });
      emit({ type: 'tool_result', toolUseId: id, content: status, isError: status === 'failed' });
    } else {
      emit({ type: 'tool_in_flight', id, name: 'Task', input, startedAt });
    }
    previousEventWasMessage = false;
    lastMessageEndedWithNewline = false;
  }

  /** Codex names a child by its path in the agent tree, `/root/checker`. Only its own name says anything. */
  function childName(agentPath: unknown): string {
    return str(agentPath).split('/').filter(Boolean).at(-1) ?? '';
  }

  function handleChildItem(params: JsonObject, item: JsonObject): boolean {
    if (item.type === 'subAgentActivity') {
      publishChildTask(str(params.threadId), str(item.agentThreadId), item.kind, childName(item.agentPath), ['started', 'interacted'].includes(str(item.kind)));
      return true;
    }
    if (item.type !== 'collabAgentToolCall') return false;
    const states = isRecord(item.agentsStates) ? item.agentsStates
      : isRecord(item.agents_states) ? item.agents_states : {};
    const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(str) : [];
    for (const threadId of new Set([...receivers, ...Object.keys(states)])) {
      const state = states[threadId];
      const label = isRecord(state) ? str(state.nickname) || str(state.name) : '';
      // Completing spawn/wait is not evidence that the child itself finished.
      publishChildTask(str(item.senderThreadId) || str(params.threadId), threadId, state, label);
    }
    return true;
  }

  /** A child's commands and patches are not for the chat, but its files are the run's all the same (`RunSteps`). */
  function noteHelperStep(method: 'item/started' | 'item/completed', item: JsonObject): void {
    if (item.type === 'commandExecution' && method === 'item/started') {
      emit({ type: 'helper_step', step: { type: 'tool_use', id: item.id, name: 'Bash', input: { command: str(item.command) } } });
    }
    if (method === 'item/completed') noteFileSteps(item, emit);
  }

  function noteFileSteps(item: JsonObject, tell: CodexAppServerEventHandler): void {
    if (item.type !== 'fileChange' || item.status !== 'completed' || !Array.isArray(item.changes)) return;
    for (const [index, change] of item.changes.entries()) {
      const file = isRecord(change) ? str(change.path) : '';
      if (!file) continue;
      const kind = execPatchKind(change.kind);
      const movedTo = isRecord(change.kind) ? str(change.kind.move_path) : '';
      const inFolder = (name: string): string => cwd ? resolve(cwd, name) : name;
      // The ids of the chat's own rows (`codexFileChanges`): one edit is noted once.
      tell({ type: 'helper_step', step: { type: 'tool_use', id: `${str(item.id)}#${index}`, name: kind === 'add' ? 'Write' : 'Edit', input: {
        file_path: inFolder(file), ...(movedTo ? { path: inFolder(movedTo) } : {}),
        // Codex sends a new file as its whole text, without any `+`.
        ...(typeof change.diff === 'string' && (kind === 'add' || kind === 'update') ? { [kind === 'add' ? 'content' : 'patch']: change.diff } : {}),
      } } });
    }
  }

  function handleItem(params: JsonObject, lifecycle: 'item.started' | 'item.completed'): void {
    const item = isRecord(params.item) ? params.item : null;
    if (!item) return;
    if (handleChildItem(params, item)) return;
    if (item.type === 'contextCompaction') {
      if (lifecycle === 'item.completed') emit({ type: 'context_compacted', trigger: 'auto' });
      return;
    }
    if (item.type === 'agentMessage') {
      if (lifecycle === 'item.completed') handleAgentMessageCompleted(item);
      return;
    }
    if (item.type === 'reasoning') {
      if (lifecycle === 'item.completed') handleReasoningCompleted(item);
      return;
    }
    /*
     * A command row is owned here for the length of its run, because only this
     * transport can fill it in while it runs (`item/commandExecution/
     * outputDelta`). Routing the started frame would emit the SETTLED row, and
     * a settled row makes every later update invisible — see
     * `publishRunningCommand`. The settled pair still comes from the completed
     * frame below, unchanged.
     */
    if (item.type === 'commandExecution' && lifecycle === 'item.started') {
      const id = str(item.id);
      if (id) {
        runningCommands.set(id, {
          command: str(item.command),
          processId: str(item.processId),
          interruptedByAgent: false,
          startedAt: num(params.startedAtMs) ?? now(),
          output: '',
          published: false,
          lastPublishedAt: 0,
          lastSignature: '',
        });
        publishRunningCommand(id, runningCommands.get(id) as RunningCommand);
        previousEventWasMessage = false;
        lastMessageEndedWithNewline = false;
        return;
      }
    }
    if (onFileStep && lifecycle === 'item.completed') noteFileSteps(item, onFileStep);
    let stoppedByAgent = false;
    if (item.type === 'commandExecution' && lifecycle === 'item.completed') {
      stoppedByAgent = commandStoppedByAgent(item, runningCommands.get(str(item.id)));
      runningCommands.delete(str(item.id));
    }

    if (item.type === 'fileChange') {
      const id = str(item.id);
      if (completedPatches.has(id)) return;
      if (patchFiles.has(id)) {
        // Keep previews live until execution completes, then let the existing
        // parser own final diff counts/results. Split by path so adding an
        // alphabetically earlier file cannot retire a different file's row.
        if (lifecycle === 'item.started') return;
        if (!Array.isArray(item.changes)) return;
        completedPatches.add(id);
        patchFiles.delete(id);
        for (const change of item.changes) {
          if (!isRecord(change) || !str(change.path)) continue;
          // Match the preview's absolute display path as well as its id.
          const path = cwd ? resolve(cwd, str(change.path)) : str(change.path);
          const execItem = toExecItem({ ...item, id: patchFileItemId(id, path), changes: [{ ...change, path }] });
          if (execItem) routeFrame({ type: lifecycle, item: execItem });
        }
        previousEventWasMessage = false;
        lastMessageEndedWithNewline = false;
        return;
      }
      if (lifecycle === 'item.completed') completedPatches.add(id);
    }

    const execItem = toExecItem(item);
    if (!execItem) {
      unknownItems += 1;
      return;
    }
    if (stoppedByAgent) execItem.stopped_by_agent = true;
    const emittedSomething = routeFrame({ type: lifecycle, item: execItem });
    if (emittedSomething && BOUNDARY_CLEARING_ITEM_TYPES.has(str(execItem.type))) {
      previousEventWasMessage = false;
      lastMessageEndedWithNewline = false;
    }
  }

  function handleTokenUsage(params: JsonObject): void {
    const tokenUsage = isRecord(params.tokenUsage) ? params.tokenUsage : null;
    // `total` is the thread-cumulative counter, which is the same semantics
    // `exec --json` reports at `turn.completed` (codex's stream usage has
    // always been cumulative). Keep legacy counters unchanged for resumed threads.
    // Additive v2 separately deduplicates last-call usage within an explicit Turn.
    const total = tokenUsage && isRecord(tokenUsage.total) ? tokenUsage.total : null;
    if (!total) return;
    const usage: Record<string, number> = {};
    const input = num(total.inputTokens);
    const output = num(total.outputTokens);
    const reasoning = num(total.reasoningOutputTokens);
    const cachedRead = num(total.cachedInputTokens);
    const cacheWrite = num(total.cacheWriteInputTokens);
    const totalTokens = num(total.totalTokens);
    if (input !== undefined) usage.input_tokens = input;
    if (output !== undefined) usage.output_tokens = output;
    if (reasoning !== undefined) usage.thought_tokens = reasoning;
    if (cachedRead !== undefined) usage.cached_read_tokens = cachedRead;
    // Codex has always reported cache writes; `exec --json`'s parser simply
    // never read the field. Reporting it here is a strict superset, so the
    // parity comparison holds on every counter the exec path does emit.
    if (cacheWrite !== undefined) usage.cached_write_tokens = cacheWrite;
    if (totalTokens !== undefined) usage.total_tokens = totalTokens;
    if (Object.keys(usage).length === 0) return;
    emit({ type: 'usage', usage, usageScope: 'sessionCumulative', evaluationTurnUsage: evaluationUsage.add(str(params.turnId), tokenUsage) });
    // `last` is the latest model call, which is how much of the window is in use now.
    const lastCall = tokenUsage && isRecord(tokenUsage.last) ? tokenUsage.last : null;
    const usedTokens = lastCall ? num(lastCall.totalTokens) : undefined;
    const contextWindow = tokenUsage ? num(tokenUsage.modelContextWindow) : undefined;
    if (usedTokens) {
      // Codex's inputTokens already includes the cached part.
      const lastInput = num(lastCall?.inputTokens);
      const lastCached = num(lastCall?.cachedInputTokens);
      emit({ type: 'context_usage', usedTokens, ...(contextWindow ? { limitTokens: contextWindow } : {}), ...contextUsageParts({
        freshInputTokens: lastInput === undefined ? undefined : lastInput - (lastCached ?? 0),
        cachedInputTokens: lastCached, cacheWriteTokens: num(lastCall?.cacheWriteInputTokens),
        outputTokens: num(lastCall?.outputTokens), reasoningTokens: num(lastCall?.reasoningOutputTokens),
      }) });
    }
    emitThinkingTokens(reasoning);
  }

  /**
   * The live 「思考中」 reading, from the same notification the billing counters
   * ride on.
   *
   * codex encrypts its reasoning content, so the shell can never show the words
   * — but the COUNT is in the clear and arrives throughout the turn, which is
   * exactly the progress signal claude's `thinking_tokens` frame supplies on
   * its own wire. Emitting the same event here is what puts codex on the slot
   * `ExecutionShell` already renders; nothing downstream needed a new shape.
   *
   * `total.reasoningOutputTokens` is the thread-cumulative counter and the only
   * honest source. Its sibling `last` is per upstream CALL, not per turn: in one
   * recorded turn (codex-cli 0.153.0, 2026-09-04) it read
   * 28, 15, 0, 14, 8, 62, 0, 0 while `total` read 28, 43, 43, 57, 65, 127, 127,
   * 127. A slot fed from `last` would count down mid-thought.
   *
   * The high-water clamp below is belt-and-braces on top of that: codex's own
   * counter has never been observed to retreat, but this reading is a number
   * the user watches climb, and a single rewind reads as a bug in the software
   * rather than in the wire. Zero is withheld rather than emitted — it is the
   * absence of a progress signal, not a progress signal worth a row.
   */
  function emitThinkingTokens(reasoningTokens: number | undefined): void {
    if (reasoningTokens === undefined || reasoningTokens <= 0) return;
    if (reasoningTokens <= highestReasoningTokens) return;
    highestReasoningTokens = reasoningTokens;
    emit({ type: 'thinking_tokens', tokens: reasoningTokens });
  }

  function handleTurnPlan(params: JsonObject): void {
    if (!Array.isArray(params.plan)) return;
    planFrameSeq += 1;
    const items = params.plan
      .filter(isRecord)
      .map((step) => ({ text: str(step.step), status: str(step.status) }));
    if (items.length === 0) return;
    const emitted = routeFrame({
      type: 'item.updated',
      item: { id: `turn_plan_${planFrameSeq}`, type: 'todo_list', items },
    });
    if (emitted) {
      previousEventWasMessage = false;
      lastMessageEndedWithNewline = false;
    }
  }

  function handleError(params: JsonObject): void {
    const error = isRecord(params.error) ? params.error : null;
    const message = str(error?.message) || 'Codex error';
    // `willRetry` is codex's own statement that the turn is still alive. A
    // retrying frame is a status pill, not a run failure — surfacing it as an
    // error would fail runs that go on to succeed.
    if (params.willRetry === true) {
      emit({ type: 'status', label: message });
      return;
    }
    routeFrame({ type: 'error', message });
  }

  function handleTurnCompleted(params: JsonObject): void {
    patchTurnEnded = true;
    patchFiles.clear();
    const turn = isRecord(params.turn) ? params.turn : null;
    if (!turn || turn.status !== 'failed') return;
    const error = isRecord(turn.error) ? turn.error : null;
    routeFrame({ type: 'turn.failed', error: { message: str(error?.message) } });
  }

  function handleWarning(params: JsonObject): void {
    const message = str(params.message);
    if (!message) return;
    warningSeq += 1;
    // `exec --json` delivers the same notice as an in-stream `error` ITEM,
    // which the codex branch renders as a warning pill.
    codex.handleFrame({
      type: 'item.completed',
      item: { id: `warning_${warningSeq}`, type: 'error', message },
    });
  }

  /** Keep native MCP connection feedback nonfatal and scoped to this session. */
  function handleMcpStartup(params: JsonObject): void {
    const name = str(params.name).trim();
    const status = str(params.status);
    if (!name || !['starting', 'ready', 'failed', 'cancelled'].includes(status)) return;
    const error = str(params.error).trim();
    const failureReason = str(params.failureReason).trim();
    const detail = redactSecrets(`${name}: ${status}${error ? ` — ${error}` : ''}${failureReason ? ` (${failureReason})` : ''}`);
    if (mcpStartup.get(name) === detail) return;
    mcpStartup.set(name, detail);
    // Chat coalesces consecutive equal status labels. Publish the latest state
    // of every server so a ready server cannot erase another server's failure.
    emit({ type: 'status', label: 'mcp_connection', detail: [...mcpStartup.values()].join('\n') });
  }

  return {
    handleNotification(method: string, rawParams: unknown): void {
      const params = isRecord(rawParams) ? rawParams : {};
      const root = rootThreadId?.();
      const sourceThreadId = str(params.threadId) || (isRecord(params.thread) ? str(params.thread.id) : '');
      if (root && sourceThreadId && sourceThreadId !== root) {
        const item = isRecord(params.item) ? params.item : null;
        if ((method === 'item/started' || method === 'item/completed') && item && !handleChildItem(params, item)) noteHelperStep(method, item);
        return;
      }
      switch (method) {
        case 'thread/started': {
          const thread = isRecord(params.thread) ? params.thread : null;
          const threadId = str(thread?.id);
          if (!threadId) return;
          routeFrame({ type: 'thread.started', thread_id: threadId });
          return;
        }
        case 'turn/started':
          evaluationUsage.start(str(isRecord(params.turn) ? params.turn.id : params.turnId));
          patchTurnEnded = false;
          completedPatches.clear();
          previousEventWasMessage = false;
          lastMessageEndedWithNewline = false;
          routeFrame({ type: 'turn.started' });
          return;
        case 'item/started':
          handleItem(params, 'item.started');
          return;
        case 'item/completed':
          handleItem(params, 'item.completed');
          return;
        case 'item/agentMessage/delta':
          handleAgentMessageDelta(params);
          return;
        case 'item/reasoning/summaryTextDelta':
          handleReasoningDelta(params);
          return;
        case 'item/reasoning/summaryPartAdded':
          handleReasoningPartAdded(params);
          return;
        case 'item/reasoning/textDelta':
          handleReasoningTextDelta(params);
          return;
        case 'item/commandExecution/outputDelta':
          handleCommandOutputDelta(params);
          return;
        case 'item/commandExecution/terminalInteraction':
          handleTerminalInteraction(params);
          return;
        case 'item/fileChange/patchUpdated':
          handlePatchUpdated(params);
          return;
        case 'thread/tokenUsage/updated':
          handleTokenUsage(params);
          return;
        case 'turn/plan/updated':
          handleTurnPlan(params);
          return;
        case 'turn/completed':
          handleTurnCompleted(params);
          return;
        case 'error':
          handleError(params);
          return;
        case 'warning':
          handleWarning(params);
          return;
        case 'mcpServer/startupStatus/updated':
          handleMcpStartup(params);
          return;
        default:
          unknownNotifications += 1;
      }
    },
    stats() {
      return { unknownNotifications, unknownItems };
    },
  };
}
