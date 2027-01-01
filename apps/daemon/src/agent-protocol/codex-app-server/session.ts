/** @module agent-protocol/codex-app-server/session
 *
 * Drives one codex turn over the `codex app-server` stdio JSON-RPC transport.
 *
 * Shape of a turn, from spawn to close:
 *
 *   initialize            -> capabilities handshake
 *   initialized           -> (notification)
 *   thread/start | thread/resume
 *   turn/start            -> the user prompt travels here, not on stdin
 *   …notifications…       -> normalized and handed to the agent-event channel
 *   turn/completed        -> turn is over; the daemon closes the child
 *
 * The daemon still spawns one child per turn and resumes by thread id, so this
 * is a transport swap, not an architecture change: `getDurableSessionId()`
 * returns the same capture-style handle the `exec --json` path reads off
 * `thread.started`.
 *
 * Three defects the ACP transport carries are avoided here BY CONSTRUCTION,
 * and each has a named test:
 *
 *   1. Langfuse's `stdin-write` / `agent-call` spans exist only when the run
 *      records prompt-send marks. ACP never records them because the marks are
 *      wired to the stdin branch, so its tool spans hang off `agent-run`. This
 *      module calls `onPromptSendStart` / `onPromptSendEnd` around the
 *      `turn/start` write, which is this transport's real prompt boundary.
 *   2. ACP files per-step usage under `diagnostic`, where the analytics scan
 *      cannot reach it. Usage here is a plain `usage` agent event — the exact
 *      channel `exec --json` uses.
 *   3. ACP raises `fatal_rpc_error` instead of the `stream_error` failure
 *      detail the Langfuse triage practice queries on. Every failure here,
 *      including a JSON-RPC error response, is emitted as an `error` AGENT
 *      event so it flows through `sendAgentEvent`'s classifier.
 *
 * OpenPixo-owned threads opt into experimentalApi for persistent paginated history.
 * Streaming itself does not require the experimental capability.
 *
 * Threads are never archived. Upstream archived every owned thread after each
 * turn so its internal prompts stayed out of the Codex task list, which made
 * every next turn begin with `thread/unarchive`. Codex refuses to resume an
 * archived thread, even by rollout path, and its unarchive grows with the
 * user's whole Codex history: past 30 s on ~77 GB, so every resumed turn
 * failed once and was retried (C6, 2026-11-22). Threads that earlier versions
 * archived are restored once, on their next turn, and then stay restored.
 */
import { createCodexAppServerNormalizer } from './normalize.js';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { RUN_APPROVAL_TIMEOUT_MS, type AgentApprovalMode, type CodexApprovalDecision, type CodexApprovalRequest } from '@openpixo/contracts';

type JsonObject = Record<string, unknown>;

export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface CodexAppServerSessionOptions {
  child: {
    once?(event: 'close', listener: () => void): unknown;
    stdout: { on(event: 'data', listener: (chunk: unknown) => void): unknown };
    stdin: {
      write(chunk: string, cb?: (err?: Error | null) => void): unknown;
      end(): unknown;
      destroyed?: boolean;
    } | null;
    killed?: boolean;
  };
  prompt: string;
  cwd: string;
  model?: string | null;
  modelProvider?: string;
  suppressReasoningSummary?: boolean;
  config?: JsonObject;
  /** The host's own MCP server in `config` whose tools this turn needs from its first step. */
  awaitMcpServer?: string | undefined;
  reasoning?: string | null;
  serviceTier?: string | null;
  sandboxMode: CodexSandboxMode;
  approvalMode?: AgentApprovalMode;
  resumeSessionId?: string | null;
  /**
   * Internal daemon policy: request paginated history for new threads and
   * restore an owned thread an earlier version archived. Never infer
   * ownership from a thread title.
   */
  manageThreadVisibility?: boolean;
  /** The daemon validated this resume handle against its captured session record. */
  resumeSessionOwned?: boolean;
  imagePaths?: string[];
  clientVersion?: string;
  onAgentEvent: (event: JsonObject) => void;
  onCliReady?: () => void;
  onSessionReady?: () => void;
  onPromptSendStart?: () => void;
  onPromptSendEnd?: () => void;
  onTurnComplete?: () => void;
  /** Escalate against this child only. Report a signal only after it was delivered. */
  onShutdownTimeout?: (onChildSignal: () => void) => void;
}

export interface CodexAppServerSession {
  abort(): void;
  listApprovals(): CodexApprovalRequest[];
  respondApproval(requestId: string, decision: CodexApprovalDecision): boolean;
  /**
   * B11 「引导对话」: whether the turn is running and can take another user
   * message through `turn/steer`. False before codex named the turn and from
   * the moment it completed, was cancelled or failed.
   */
  acceptsSteering(): boolean;
  /**
   * Add a user message to the running turn (`turn/steer`). The turn keeps its
   * work; codex reads the message at its next step. Resolves `delivered` only
   * when codex accepted it, `unsupported` when this codex build has no
   * `turn/steer`, and `closed` for everything else (the turn moved on, the
   * child went away, or codex did not answer in time).
   */
  steer(text: string): Promise<CodexSteerOutcome>;
  /**
   * True once codex reported a turn that ended without failing. The run's close
   * classifier reads this so a shutdown that produces no exit code (a signalled
   * kill during teardown) is still recorded as a success.
   */
  completedSuccessfully(): boolean;
  completionShutdownRequested(): boolean;
  /** The prompt could already be running. Never resend it automatically. */
  deliveryUncertain(): boolean;
  /** The chat is open in another program and Codex could not copy it, so no turn began. */
  chatInUse(): boolean;
  /** The thread this turn runs in. A chat in use elsewhere goes on in a copy, with a new id. */
  getDurableSessionId(): string | null;
  getLastSessionPath(): string | null;
  stats(): { unknownNotifications: number; unknownItems: number };
}

/** Keep both close decisions type-checked even when the bootstrap caller is untyped. */
export function codexCloseEvidence(session: CodexAppServerSession | null) {
  return {
    protocolCleanCompletion: session?.completedSuccessfully() ?? false,
    protocolCompletionShutdownRequested: session?.completionShutdownRequested() ?? false,
  };
}

const APPROVAL_METHODS = new Set([
  'item/commandExecution/requestApproval',
  'item/fileChange/requestApproval',
  'item/permissions/requestApproval',
  'execCommandApproval',
  'applyPatchApproval',
]);

/**
 * Codex's embedded model catalog ships `default_reasoning_summary = "none"`,
 * so without this the turn reasons but reports nothing. The `exec` path sets
 * the same value through `-c model_reasoning_summary="detailed"`; on this
 * transport it is a typed per-turn parameter.
 */
const REASONING_SUMMARY = 'detailed';

/**
 * How long restoring an archived owned thread may take before the turn fails.
 * Unarchive grows with the user's whole Codex history: 3,063 ms on a 72 GB
 * `sessions` folder (codex-cli 0.160.0, 2026-11-11), more than 30 s on ~77 GB
 * / 1,100+ rollouts (2026-11-22). It now happens at most once per thread, and
 * a turn is about to spend minutes anyway, so wait; the bound only catches a
 * hung server and stays under the daemon's 10-minute inactivity watchdog.
 */
const UNARCHIVE_TIMEOUT_MS = 5 * 60_000;
// Time only the individual request/response exchanges. A running turn can be
// long, and the separate inactivity watchdog owns that phase.
const HANDSHAKE_TIMEOUT_MS = 90_000;
const SHUTDOWN_GRACE_MS = 3_000;
/**
 * codex connects MCP servers in the background and begins a turn without the ones still
 * connecting, so their tools are missing from the first model step. With 14 servers in the
 * user's own codex settings the planning tool came up after the model had told the user it
 * could not draw the style samples (codex-cli 0.177.4, 2026-12-23). codex reports `failed`
 * at its own startup timeout; this bound only catches a status that never settles.
 */
const HOST_SERVER_WAIT_MS = 30_000;
/** A codex without `mcpServer/startupStatus/updated` says nothing, so stop listening early. */
const HOST_SERVER_SILENCE_MS = 3_000;

/** Paginated history reached app-server in 0.146.0; older and unknown servers keep their default. */
function supportsPaginatedHistory(userAgent: unknown): boolean {
  const version = typeof userAgent === 'string'
    ? /^[^/\s]+\/(\d+)\.(\d+)\.(\d+)(?:\s|$)/u.exec(userAgent) : null;
  if (!version) return false;
  return Number(version[1]) > 0 || Number(version[2]) >= 146;
}

export type CodexSteerOutcome = 'delivered' | 'unsupported' | 'closed';

/**
 * codex answers `turn/steer` at once (it only queues the input on the active
 * turn), so this bound only catches a server that stopped answering. A steer
 * that times out is reported closed and is not written to the transcript.
 */
const STEER_TIMEOUT_MS = 10_000;

/**
 * A codex build that predates `turn/steer` refuses the method name itself:
 * 0.160.0 answers an unknown method with -32600 "unknown variant `…`", and
 * JSON-RPC's own code for it is -32601. Any other error means the method
 * exists and this turn could not take the message.
 */
function isUnknownMethodError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  if (error.code === -32601) return true;
  return typeof error.message === 'string' && /unknown variant `turn\/steer`/u.test(error.message);
}

/** `default` is the daemon's synthetic "user did not choose" sentinel. */
function chosen(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'default') return null;
  return trimmed;
}

function isRecord(value: unknown): value is JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * PatchUpdated reached app-server in rust-v0.123.0 (upstream #18289).
 * 0.122.0 already had the internal event but did not forward it to clients.
 * Read the running server's version, not another `codex` found on PATH. The
 * first user-agent token is client-name/CODEX_VERSION; later tokens include
 * OS and client versions and must not be mistaken for the server version.
 * Unknown and prerelease builds keep the existing completion-only behavior.
 */
function supportsPatchStreaming(userAgent: unknown): boolean {
  if (typeof userAgent !== 'string') return false;
  const match = /^[^/\s]+\/(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?(?:\s|$)/u.exec(userAgent);
  if (!match) return false;
  return Number(match[1]) > 0 || Number(match[2]) >= 123;
}

/** Codex only learns that a step was refused. It would tell the user that they refused it. */
const UNANSWERED_APPROVAL = 'No one answered your request for approval in OpenPixo in time, so it was denied. The user may be away. '
  + 'Do not ask for it again or get it another way on your own. Finish what you can without it, then tell the user which step still needs their approval.';

/**
 * Codex reads "rejected by user" as a no to that one command and may do the same thing with another its sandbox allows.
 * The card promises the user that the step is skipped. Work on the project's own files never depended on the answer.
 */
function refusedApproval(request: CodexApprovalRequest): string {
  const asked = (request.reason ?? request.command ?? request.paths.join(', ')).replace(/\s+/gu, ' ').trim().slice(0, 400);
  return `The user answered Deny in OpenPixo${asked ? ` to this request of yours: "${asked}"` : ' to your request'}. `
    + 'That is a no to the thing itself and not only to this command, so do not get it another way, inside the sandbox either. '
    + 'Work on the project\'s own files goes on as usual. If something they asked for needs it, leave that out, '
    + 'and tell them in your reply what is missing and that it needs the step they refused.';
}

export function attachCodexAppServerSession(
  opts: CodexAppServerSessionOptions,
): CodexAppServerSession {
  const {
    child,
    prompt,
    cwd,
    sandboxMode,
    resumeSessionId,
    onAgentEvent,
    onCliReady,
    onSessionReady,
    onPromptSendStart,
    onPromptSendEnd,
    onTurnComplete,
  } = opts;

  const normalizer = createCodexAppServerNormalizer((event) => {
    if (event.type === 'error') fatalReported = true;
    onAgentEvent(event);
  }, Date.now, cwd, () => threadId, onAgentEvent);
  const pending = new Map<number, (frame: JsonObject) => void>();
  const steerWaiters = new Set<(outcome: CodexSteerOutcome) => void>();
  const approvals = new Map<string, { rpcId: string | number; request: CodexApprovalRequest; permissions?: JsonObject; timer: ReturnType<typeof setTimeout> }>();
  /** Kept for their cards, which say what became of them. */
  const unanswered: CodexApprovalRequest[] = [];
  const decoder = new StringDecoder('utf8');
  const filePathsByItem = new Map<string, string[]>();
  let nextId = 1;
  let buffer = '';
  let threadId: string | null = null;
  /** Agents this turn's agent started. What they ask is the user's to answer, like its own requests. */
  const workerThreads = new Set<string>();
  let turnId: string | null = null;
  let rolloutPath: string | null = null;
  let cliReadySeen = false;
  let promptSent = false;
  let turnRejected = false;
  let aborted = false;
  let fatalReported = false;
  let turnEnded = false;
  let turnSucceeded = false;
  let handleReported = false;
  let terminalReceived = false;
  let childClosed = false;
  let requestPaginatedHistory = false;
  let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  let interruptTimer: ReturnType<typeof setTimeout> | undefined;
  let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
  let hostServerTimer: ReturnType<typeof setTimeout> | undefined;
  let hostServerStatus = '';
  let forcedCompletionShutdown = false;
  const ownsThread = !resumeSessionId || opts.resumeSessionOwned === true;
  let patchStreaming = false;
  let inUseElsewhere = false;

  function write(frame: JsonObject, onWritten?: () => void): boolean {
    const stdin = child.stdin;
    if (!stdin || stdin.destroyed || childClosed) return false;
    try {
      stdin.write(`${JSON.stringify(frame)}\n`, () => onWritten?.());
      return true;
    } catch {
      // A child that exited before reading stdin surfaces through the daemon's
      // exit/close handlers; a throw here would take the daemon with it.
      return false;
    }
  }

  function respondApproval(requestId: string, decision: CodexApprovalDecision, status?: 'timed-out'): boolean {
    const approval = approvals.get(requestId);
    if (!approval || turnEnded || childClosed || !['accept', 'decline', 'cancel'].includes(decision)) return false;
    if (approval.request.availableDecisions && !approval.request.availableDecisions.includes(decision)) return false;
    const legacy = approval.request.method === 'execCommandApproval' || approval.request.method === 'applyPatchApproval';
    const result = approval.permissions
      ? { permissions: decision === 'accept' ? approval.permissions : {}, scope: 'turn' }
      : { decision: legacy ? { accept: 'approved', decline: 'denied', cancel: 'abort' }[decision] : decision };
    if (!write({ jsonrpc: '2.0', id: approval.rpcId, result })) return false;
    clearTimeout(approval.timer);
    approvals.delete(requestId);
    onAgentEvent({ type: 'approval_resolved', requestId, decision, ...(status ? { status } : {}) });
    if (approval.permissions && decision === 'cancel' && !aborted) interruptTurn();
    if (decision === 'decline') void steer(status ? UNANSWERED_APPROVAL : refusedApproval(approval.request));
    return true;
  }

  /** Nobody is there. The build goes on without the step instead of standing still until they are back. */
  function expireApproval(request: CodexApprovalRequest): void {
    if (!respondApproval(request.requestId, 'decline', 'timed-out')) return;
    unanswered.push({ ...request, status: 'timed-out' });
  }

  function clearApprovals(cancel: boolean): void {
    for (const [requestId, { timer }] of approvals) {
      if (!cancel || !respondApproval(requestId, 'cancel')) {
        clearTimeout(timer);
        approvals.delete(requestId);
        onAgentEvent({ type: 'approval_resolved', requestId, decision: 'cancel' });
      }
    }
  }

  function interruptTurn(): void {
    if (threadId && turnId) {
      write({ jsonrpc: '2.0', id: nextId++, method: 'turn/interrupt', params: { threadId, turnId } });
    }
  }

  function receiveApproval(rpcId: string | number, method: string, params: JsonObject): void {
    if ([...approvals.values()].some((entry) => entry.rpcId === rpcId)) return;
    const requestThread = typeof params.threadId === 'string' ? params.threadId
      : typeof params.conversationId === 'string' ? params.conversationId : null;
    const worker = requestThread !== null && workerThreads.has(requestThread);
    if (requestThread && threadId && requestThread !== threadId && !worker) {
      write({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'approval does not belong to this thread' } });
      return;
    }
    // A worker has turns of its own.
    if (!worker && typeof params.turnId === 'string' && turnId && params.turnId !== turnId) {
      write({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'approval does not belong to this turn' } });
      return;
    }
    const profile = isRecord(params.permissions) ? params.permissions : null;
    if (method === 'item/permissions/requestApproval' && !profile) {
      write({ jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: 'permission profile missing' } });
      return;
    }
    const text = (key: string): string | null => typeof params[key] === 'string' ? params[key] as string : null;
    const changes = isRecord(params.fileChanges) ? Object.keys(params.fileChanges) : [];
    const paths = Array.isArray(params.changes)
      ? params.changes.flatMap((change) => isRecord(change) && typeof change.path === 'string' ? [change.path] : [])
      : changes.length > 0 ? changes : [...(filePathsByItem.get(text('itemId') ?? '') ?? [])];
    if (text('grantRoot')) paths.push(text('grantRoot')!);
    const request: CodexApprovalRequest = {
      requestId: randomUUID(), method, threadId: requestThread ?? threadId,
      turnId: text('turnId') ?? turnId, itemId: text('itemId') ?? text('callId'),
      reason: text('reason'),
      createdAt: Date.now(),
      command: text('command') ?? (Array.isArray(params.command) && params.command.every((arg) => typeof arg === 'string') ? JSON.stringify(params.command) : null),
      cwd: text('cwd'), paths,
      ...(profile || params.additionalPermissions || params.networkApprovalContext ? {
        details: JSON.stringify({
          ...(profile ? { permissions: profile, scope: 'turn' } : {}),
          ...(params.additionalPermissions ? { additionalPermissions: params.additionalPermissions } : {}),
          ...(params.networkApprovalContext ? { networkApprovalContext: params.networkApprovalContext } : {}),
        }, null, 2),
      } : {}),
      ...(Array.isArray(params.availableDecisions) ? {
        // Codex lists what its own terminal shows, which has no plain no. It takes one all the same, runs nothing
        // and goes on with the turn, while `cancel` ends it (codex-cli 0.177.4, 2026-12-30).
        availableDecisions: [...params.availableDecisions.filter((value): value is CodexApprovalDecision =>
          value === 'accept' || value === 'cancel'), 'decline'],
      } : {}),
    };
    if (!worker) turnId ??= request.turnId;
    const permissions = profile ? Object.fromEntries(Object.entries(profile).filter(([key, value]) =>
      (key === 'network' || key === 'fileSystem') && value !== null)) : null;
    const timer = setTimeout(() => expireApproval(request), RUN_APPROVAL_TIMEOUT_MS);
    timer.unref?.();
    approvals.set(request.requestId, { rpcId, request, timer, ...(permissions ? { permissions } : {}) });
    onAgentEvent({ type: 'approval_request', ...request });
  }

  function request(
    method: string,
    params: JsonObject,
    onResult: (result: JsonObject) => void,
    onWritten?: () => void,
    onError?: (error: unknown) => void,
  ): boolean {
    const id = nextId++;
    // Setup requests are sequential. Steering can run concurrently and has
    // its own deadline that must never fail the whole turn.
    const handshake = method !== 'turn/steer';
    if (handshake) {
      clearTimeout(handshakeTimer);
      handshakeTimer = setTimeout(() => {
        reportFatal('codex app-server ' + method + ' timed out');
      }, method === 'thread/unarchive' ? UNARCHIVE_TIMEOUT_MS : HANDSHAKE_TIMEOUT_MS);
      handshakeTimer.unref?.();
    }
    pending.set(id, (frame) => {
      if (handshake) clearTimeout(handshakeTimer);
      if (frame.error !== undefined) {
        if (method === 'turn/start') turnRejected = true;
        if (onError) onError(frame.error);
        else reportFatal(rpcErrorText(method, frame.error));
        return;
      }
      onResult(isRecord(frame.result) ? frame.result : {});
    });
    const written = write({ jsonrpc: '2.0', id, method, params }, onWritten);
    if (!written) {
      pending.delete(id);
      if (handshake) reportFatal('codex app-server could not send ' + method);
    }
    return written;
  }

  function acceptsSteering(): boolean {
    return Boolean(threadId && turnId) && promptSent && !aborted && !fatalReported
      && !terminalReceived && !turnEnded && !childClosed;
  }

  /** Settle every steer still waiting for codex; used when no answer can come. */
  function closePendingSteers(): void {
    for (const settle of [...steerWaiters]) settle('closed');
  }

  function steer(text: string): Promise<CodexSteerOutcome> {
    if (!acceptsSteering() || !threadId || !turnId) return Promise.resolve('closed');
    return new Promise((resolve) => {
      let settled = false;
      const settle = (outcome: CodexSteerOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        steerWaiters.delete(settle);
        resolve(outcome);
      };
      const timer = setTimeout(() => settle('closed'), STEER_TIMEOUT_MS);
      steerWaiters.add(settle);
      // `expectedTurnId` makes codex refuse the message if this turn already
      // ended and another began, instead of steering a turn the user never saw.
      const sent = request(
        'turn/steer',
        { threadId, expectedTurnId: turnId, input: [{ type: 'text', text, text_elements: [] }] },
        () => settle('delivered'),
        undefined,
        (error) => settle(isUnknownMethodError(error) ? 'unsupported' : 'closed'),
      );
      if (!sent) settle('closed');
    });
  }

  function notify(method: string, params: JsonObject): void {
    write({ jsonrpc: '2.0', method, params });
  }

  function rpcErrorText(method: string, error: unknown): string {
    const detail = isRecord(error) ? error : {};
    const message =
      typeof detail.message === 'string' && detail.message
        ? detail.message
        : `json-rpc error from ${method}`;
    const code = typeof detail.code === 'number' ? ` (${detail.code})` : '';
    return `codex app-server ${method}${code}: ${message}`;
  }

  /**
   * Surface a transport failure on the AGENT event channel so it reaches
   * `sendAgentEvent` and becomes a `stream_error` failure detail, rather than a
   * transport-private error shape no triage query knows about.
   */
  function reportFatal(message: string): void {
    if (fatalReported || aborted) return;
    fatalReported = true;
    onAgentEvent({ type: 'error', message });
    shutdown();
  }

  function startTurn(): void {
    if (!threadId || promptSent || aborted || childClosed) return;
    promptSent = true;
    const params: JsonObject = {
      threadId,
      input: [
        { type: 'text', text: prompt, text_elements: [] },
        ...(opts.imagePaths ?? []).map((path) => ({ type: 'localImage', path })),
      ],
      summary: opts.suppressReasoningSummary === true ? 'none' : REASONING_SUMMARY,
    };
    const model = chosen(opts.model);
    if (model) params.model = model;
    const effort = chosen(opts.reasoning);
    if (effort) params.effort = effort;
    // Null asks for regular speed. Leaving the field out would run the turn at
    // the speed in the user's own Codex settings while the picker shows Regular.
    params.serviceTier = chosen(opts.serviceTier);
    // The prompt-send boundary for this transport. Marked here, not around a
    // stdin write that never happens, so the Langfuse `stdin-write` and
    // `agent-call` spans exist on app-server runs too.
    onPromptSendStart?.();
    request(
      'turn/start',
      params,
      (result) => {
        const turn = isRecord(result.turn) ? result.turn : {};
        if (typeof turn.id === 'string') turnId = turn.id;
        if (aborted) interruptTurn();
        // `turn/start` resolves when the turn is accepted; completion arrives
        // as the `turn/completed` notification.
      },
      () => onPromptSendEnd?.(),
    );
  }

  /** Start the turn, but not before the host server it needs has settled. */
  function startTurnWithHostServer(): void {
    clearTimeout(hostServerTimer);
    if (!opts.awaitMcpServer || (hostServerStatus && hostServerStatus !== 'starting')) {
      startTurn();
      return;
    }
    hostServerTimer = setTimeout(startTurn, hostServerStatus ? HOST_SERVER_WAIT_MS : HOST_SERVER_SILENCE_MS);
  }

  function noteHostServer(params: JsonObject): void {
    if (params.name !== opts.awaitMcpServer || typeof params.status !== 'string' || params.status === hostServerStatus) return;
    hostServerStatus = params.status;
    if (threadId) startTurnWithHostServer();
  }

  function openThread(): void {
    if (aborted || childClosed) return;
    const shared: JsonObject = {
      cwd,
      sandbox: sandboxMode,
      approvalPolicy: opts.approvalMode === 'skip' ? 'never' : 'on-request',
      ...(opts.modelProvider ? { modelProvider: opts.modelProvider } : {}),
      ...(opts.config || patchStreaming ? { config: { ...opts.config, ...(patchStreaming ? { 'features.apply_patch_streaming_events': true } : {}) } } : {}),
    };
    const onThread = (result: JsonObject) => {
      const thread = isRecord(result.thread) ? result.thread : null;
      const id = typeof thread?.id === 'string' ? thread.id : null;
      if (id) {
        threadId = id;
        const path = typeof thread?.path === 'string' ? thread.path : '';
        if (path) rolloutPath = path;
        // `thread/start` is followed by a `thread/started` notification, but
        // `thread/resume` answers only with this result. Capture-style resume
        // persists whatever handle the run reported THIS turn, so a resumed
        // turn that reported none would let the stored handle go stale and the
        // next turn would start a cold thread.
        reportSessionHandle(id);
        onSessionReady?.();
        startTurnWithHostServer();
        return;
      }
      reportFatal('codex app-server returned no thread id');
    };
    if (resumeSessionId) {
      request(
        'thread/resume', { ...shared, threadId: resumeSessionId }, onThread,
        undefined,
        (error) => {
          const message = rpcErrorText('thread/resume', error);
          // Codex lets one program at a time hold a chat, and the Codex app keeps
          // each one it has opened. It still copies a held chat with its history.
          if (/\balready has an active writer\b/u.test(message)) {
            const copyStartedAt = Date.now();
            request('thread/fork', { ...shared, threadId: resumeSessionId, excludeTurns: true }, (result) => {
              onAgentEvent({ type: 'diagnostic', name: 'codex_thread_in_use_copied',
                durationMs: Date.now() - copyStartedAt });
              onThread(result);
            }, undefined, () => {
              inUseElsewhere = true;
              reportFatal(message);
            });
            return;
          }
          if (opts.manageThreadVisibility !== true || !ownsThread || !/\bis archived\b/u.test(message)) {
            reportFatal(message);
            return;
          }
          // Only a thread an earlier version archived reaches here; once
          // restored it is never archived again, so this runs once per thread.
          const unarchiveStartedAt = Date.now();
          request('thread/unarchive', { threadId: resumeSessionId }, () => {
            onAgentEvent({ type: 'diagnostic', name: 'codex_thread_unarchived',
              durationMs: Date.now() - unarchiveStartedAt });
            request('thread/resume', { ...shared, threadId: resumeSessionId }, onThread);
          }, undefined, (unarchiveError) => {
            onAgentEvent({ type: 'diagnostic', name: 'codex_thread_unarchive_failed',
              message: rpcErrorText('thread/unarchive', unarchiveError) });
            // Do not feed a cleanup error's "no rollout" wording into the
            // daemon's stale-resume detector, which would clear the cursor.
            reportFatal('codex app-server thread/unarchive failed');
          });
        },
      );
      return;
    }
    request('thread/start', requestPaginatedHistory ? { ...shared, historyMode: 'paginated' } : shared, onThread);
  }

  /** Emit the thread id on the session-capture channel, at most once. */
  function reportSessionHandle(id: string): void {
    if (handleReported || !id) return;
    handleReported = true;
    onAgentEvent({ type: 'status', label: 'initializing', sessionId: id });
  }

  function handleFrame(frame: JsonObject): void {
    if (childClosed) return;
    if (turnEnded) {
      // A terminal error can arrive in the same stdout chunk as completion.
      // Drain that evidence, but never reopen a turn or process late requests.
      if (terminalReceived && !aborted && !fatalReported && frame.method === 'error'
          && frame.id == null && isRecord(frame.params) && frame.params.willRetry !== true
          && (!frame.params.threadId || frame.params.threadId === threadId)
          && (!frame.params.turnId || frame.params.turnId === turnId)) {
        normalizer.handleNotification('error', frame.params);
      }
      return;
    }
    if (!cliReadySeen) {
      cliReadySeen = true;
      onCliReady?.();
    }
    const id = typeof frame.id === 'number' || typeof frame.id === 'string' ? frame.id : null;
    if (id !== null && typeof frame.method !== 'string') {
      const resolver = typeof id === 'number' ? pending.get(id) : undefined;
      if (typeof id === 'number') pending.delete(id);
      resolver?.(frame);
      return;
    }
    if (typeof frame.method !== 'string') return;
    if (id !== null) {
      if (APPROVAL_METHODS.has(frame.method)) {
        if (aborted || fatalReported) {
          const legacy = frame.method === 'execCommandApproval' || frame.method === 'applyPatchApproval';
          write({ jsonrpc: '2.0', id, result: frame.method === 'item/permissions/requestApproval'
            ? { permissions: {}, scope: 'turn' } : { decision: legacy ? 'abort' : 'cancel' } });
        } else receiveApproval(id, frame.method, isRecord(frame.params) ? frame.params : {});
        return;
      }
      write({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `unsupported request: ${frame.method}` },
      });
      return;
    }
    if ((aborted || fatalReported) && !terminalReceived && frame.method !== 'turn/completed') return;
    if (frame.method === 'thread/started') {
      const params = isRecord(frame.params) ? frame.params : {};
      const thread = isRecord(params.thread) ? params.thread : null;
      const path = typeof thread?.path === 'string' ? thread.path : '';
      const startedId = typeof thread?.id === 'string' ? thread.id : '';
      if (startedId === threadId) {
        if (path) rolloutPath = path;
        reportSessionHandle(startedId);
      }
      return;
    }
    const params = isRecord(frame.params) ? frame.params : {};
    const rootThread = typeof params.threadId !== 'string' || params.threadId === threadId;
    const knownThread = rootThread || workerThreads.has(params.threadId as string);
    if (knownThread && isRecord(params.item) && params.item.type === 'subAgentActivity' && params.item.kind === 'started'
      && typeof params.item.agentThreadId === 'string') workerThreads.add(params.item.agentThreadId);
    if (frame.method === 'item/started' && knownThread && isRecord(params.item)
      && params.item.type === 'fileChange' && typeof params.item.id === 'string' && Array.isArray(params.item.changes)) {
      filePathsByItem.set(params.item.id, params.item.changes.flatMap((change) =>
        isRecord(change) && typeof change.path === 'string' ? [change.path] : []));
    }
    if (frame.method === 'turn/started' && rootThread) {
      const turn = isRecord(params.turn) ? params.turn : {};
      if (typeof turn.id === 'string') turnId = turn.id;
      else if (typeof params.turnId === 'string') turnId = params.turnId;
    }
    if (frame.method === 'turn/completed' && rootThread) {
      const completedId = isRecord(params.turn) ? params.turn.id ?? params.turnId : params.turnId;
      if (terminalReceived || !promptSent || (turnId && completedId && completedId !== turnId)) return;
    }
    if (frame.method === 'mcpServer/startupStatus/updated') noteHostServer(params);
    normalizer.handleNotification(frame.method, frame.params);
    if (frame.method === 'error' && rootThread && fatalReported) {
      shutdown();
      return;
    }
    if (frame.method === 'turn/completed' && rootThread) {
      terminalReceived = true;
      const turn = isRecord(params.turn) ? params.turn : null;
      turnSucceeded = !aborted && turn?.status === 'completed';
      if (!turnSucceeded && !aborted && turn?.status !== 'failed') {
        reportFatal('codex app-server did not finish the turn successfully');
      }
      onTurnComplete?.();
      shutdown();
    }
  }

  /**
   * End the turn by closing the child's stdin.
   *
   * This is the one lifecycle difference between the two transports, and it is
   * not optional: `codex exec` runs a turn and exits, while `codex app-server`
   * is a server that keeps listening. Without this the child never exits, the
   * daemon's close handler never fires, and the run sits in `running` forever
   * with its answer already delivered. Measured on codex-cli 0.149.1, stdin EOF
   * shuts the server down with exit code 0 in roughly 250ms — a normal clean
   * exit, so nothing downstream needs a special case for it.
   */
  function shutdown(): void {
    if (turnEnded) return;
    clearApprovals(false);
    turnEnded = true;
    closePendingSteers();
    pending.clear();
    clearTimeout(handshakeTimer);
    clearTimeout(hostServerTimer);
    clearTimeout(interruptTimer);
    if (opts.onShutdownTimeout && !childClosed) {
      shutdownTimer = setTimeout(() => {
        if (childClosed) return;
        opts.onShutdownTimeout?.(() => {
          forcedCompletionShutdown = turnSucceeded && !aborted && !fatalReported;
        });
      }, SHUTDOWN_GRACE_MS);
      shutdownTimer.unref?.();
    }
    const stdin = child.stdin;
    if (!stdin || stdin.destroyed || childClosed) return;
    try {
      stdin.end();
    } catch {
      // The child already went away; its exit handler owns the run from here.
    }
  }

  child.stdout.on('data', (chunk) => {
    buffer += Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk);
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let frame: unknown;
      try {
        frame = JSON.parse(line);
      } catch {
        // codex writes structured frames only; a non-JSON line is noise from a
        // wrapper script, not a protocol failure. Dropping it keeps a chatty
        // shim from failing an otherwise healthy run.
        continue;
      }
      if (isRecord(frame)) handleFrame(frame);
    }
  });

  child.once?.('close', () => {
    childClosed = true;
    if (!terminalReceived && !fatalReported && !aborted) {
      reportFatal('codex app-server closed before turn/completed');
    }
    clearApprovals(false);
    clearTimeout(handshakeTimer);
    clearTimeout(hostServerTimer);
    clearTimeout(interruptTimer);
    clearTimeout(shutdownTimer);
    pending.clear();
    closePendingSteers();
  });

  request(
    'initialize',
    {
      clientInfo: {
        name: 'openpixo',
        title: 'OpenPixo',
        version: opts.clientVersion ?? '0.0.0',
      },
      capabilities: { experimentalApi: opts.manageThreadVisibility === true, requestAttestation: false },
    },
    (result) => {
      // New threads use paginated history where the server has it. An
      // existing history is resumed as it is and never converted.
      requestPaginatedHistory = opts.manageThreadVisibility === true
        && supportsPaginatedHistory(result.userAgent);
      patchStreaming = supportsPatchStreaming(result.userAgent);
      notify('initialized', {});
      openThread();
    },
  );

  return {
    abort(): void {
      if (aborted || childClosed || turnEnded) return;
      aborted = true;
      clearApprovals(true);
      // Cancel the turn rather than only signalling the process: codex keeps
      // the thread alive and reports `turn/completed` with status
      // `interrupted`, so a later resume still finds it.
      interruptTurn();
      if (!promptSent) shutdown();
      else if (!turnEnded) {
        interruptTimer = setTimeout(shutdown, SHUTDOWN_GRACE_MS);
        interruptTimer.unref?.();
      }
    },
    listApprovals(): CodexApprovalRequest[] {
      return [...unanswered, ...[...approvals.values()].map(({ request }) => request)].map((request) => ({ ...request, paths: [...request.paths] }));
    },
    respondApproval: (requestId, decision) => respondApproval(requestId, decision),
    acceptsSteering,
    steer,
    completedSuccessfully(): boolean {
      return turnEnded && turnSucceeded && !fatalReported;
    },
    completionShutdownRequested(): boolean {
      return forcedCompletionShutdown;
    },
    deliveryUncertain(): boolean {
      return promptSent && !terminalReceived && !turnRejected;
    },
    chatInUse(): boolean {
      return inUseElsewhere;
    },
    getDurableSessionId(): string | null {
      return threadId;
    },
    getLastSessionPath(): string | null {
      return rolloutPath;
    },
    stats() {
      return normalizer.stats();
    },
  };
}
