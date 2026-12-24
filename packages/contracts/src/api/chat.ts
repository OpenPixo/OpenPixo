import type { ProjectFile, ProjectFileKind } from './files';
import type { RunResultPackageResponse, RunWorkspace } from './workspaces.js';
import type { ResearchOptions } from './research';
import type { RunContextSelection } from './context.js';
import type { MediaExecutionPolicy, RunMediaTaskFailure } from './media.js';
import type { TurnCutShortReason } from './run-completeness.js';
import type { AppliedPluginSnapshot } from '../plugins/apply.js';
import type { ChatRunPurpose } from '../prompts/conversation-compaction.js';
import type { McpAuthMode, McpServerConfig, McpTransport } from './mcp';
import type {
  AnalyticsAttributionQuality,
  AnalyticsDistributionMechanism,
  AnalyticsEntrySurface,
  AnalyticsHostProduct,
  AnalyticsPublisherClass,
  TrackingRuntimeType,
} from '../analytics/public-params.js';
import type {
  TrackingRunCancelOrigin,
  TrackingRunFailureCategory,
  TrackingRunFailureDetail,
  TrackingRunRecoveryActionType,
  TrackingRunTerminalTrigger,
  TrackingRunTerminalIntegrity,
  TrackingRunTerminationOrigin,
  TrackingRunTerminalPersistenceErrorType,
  TrackingRunPosthogDeliveryStatus,
  TrackingRunPosthogAcknowledgement,
  TrackingRunPosthogErrorType,
  TrackingRunMatureUnfinishedState,
} from '../analytics/events.js';
import type {
  DeliverableSyntaxRepairState,
  DeliverableSyntaxValidationEvidence,
} from './deliverable-syntax.js';

// The daemon's run-failure taxonomy, re-exported under product-facing names so
// the run-status/error surface can carry the specific cause the daemon already
// classified (see apps/daemon/src/run-failure-classification.ts) instead of
// only the coarse `errorCode`. Same string unions as the analytics events, so
// producer and consumer can't drift.
export type RunFailureCategory = TrackingRunFailureCategory;
export type RunFailureDetail = TrackingRunFailureDetail;
export type RunCancelOrigin = TrackingRunCancelOrigin;
export type RunTerminalTrigger = TrackingRunTerminalTrigger;
export type RunFailureAction = 'relogin' | 'recharge' | 'upgrade' | 'retry' | 'none';

export interface RunTerminalLifecycleStatus {
  version: 1;
  runAttempt: number;
  runtimeGenerationId: string | null;
  terminationOrigin: TrackingRunTerminationOrigin;
  terminalIntegrity: TrackingRunTerminalIntegrity;
  terminalPersistence: {
    status: 'acknowledged' | 'failed' | 'unknown';
    errorType: TrackingRunTerminalPersistenceErrorType | null;
  };
  posthogDelivery: {
    status: TrackingRunPosthogDeliveryStatus;
    acknowledgement: TrackingRunPosthogAcknowledgement;
    attemptCount: number;
    errorType: TrackingRunPosthogErrorType | null;
  };
  unfinishedState: TrackingRunMatureUnfinishedState;
  duplicateTerminalCount: number;
  lateTerminalCount: number;
  reconciliation?: {
    generationId: string;
    integrity: 'recovered';
  };
}

export type ChatRole = 'user' | 'assistant';
export type ChatSessionMode = 'design' | 'chat' | 'plan';
export type ByokChatProtocol =
  | 'anthropic'
  | 'openai'
  | 'azure'
  | 'google'
  | 'ollama'
  | 'senseaudio'
  | 'aihubmix';

export interface ByokChatProviderConfig {
  protocol: ByokChatProtocol;
  apiKey: string;
  baseUrl?: string;
  apiVersion?: string;
  /** Explicit run-scoped provider policy for presets that do not require bearer credentials. */
  requiresApiKey?: boolean;
  /**
   * Run-scoped chat model id selected in the chat UI. Forwarded to the daemon
   * so BYOK-backed utilities (e.g. memory extraction) can honor the user's
   * model picker instead of falling back to a hardcoded default. Optional
   * because some presets (e.g. Ollama) infer the model from baseUrl/protocol.
   */
  model?: string;
}

export interface ByokMediaDefaults {
  imageModel?: string;
  videoModel?: string;
  speechModel?: string;
  speechVoice?: string;
}

export interface ChatRequest {
  agentId: string;
  message: string;
  /** The latest user turn only, used for per-turn telemetry content. */
  currentPrompt?: string;
  /**
   * Canonically framed conversation context before currentPrompt. OD Next uses
   * this explicit field instead of trying to subtract the latest turn from
   * message; ordinary runs continue to consume message unchanged.
   */
  priorTranscript?: string;
  /**
   * True when `message` is a continuation directive for this conversation's
   * last failed run ("continue where you left off; otherwise complete the
   * original request") rather than a self-contained request.
   *
   * Such a directive is only answerable inside the session that heard the
   * original request — and whether that session is actually continued is
   * decided by the DAEMON, not the caller. `evaluateResumeInvalidation` also
   * compares the stored model / cwd / resume cursor, none of which a caller can
   * see: the chat client checks `resumable` + agent identity, and
   * `pixo run continue` checks only `resumable`. So a caller can legitimately ask
   * to continue a turn the daemon then refuses to resume (changing the model in
   * Settings between the failure and the click is the common path).
   *
   * Setting this hands the "what do we actually send" decision to the layer
   * that knows the answer: when the daemon resumes, the directive is sent
   * alone; when it refuses the stored session, the daemon restates the original
   * request from persisted history so the fresh session can act on it.
   *
   * Callers that already ship the full rendered transcript in `message` (the
   * web client, which sends the transcript AND `currentPrompt`) do not need
   * this — their context survives either branch. Callers that send only the
   * directive (`pixo run continue`, external agents driving the daemon) do.
   */
  resumeContinuation?: boolean;
  /**
   * `compact`: this turn is `/compact`. The daemon sends the agent its own
   * summary request in place of the user's words and, when the turn succeeds,
   * records the reply as the conversation's summary (see
   * `prompts/conversation-compaction.ts`).
   */
  purpose?: ChatRunPurpose;
  systemPrompt?: string;
  projectId?: string | null;
  conversationId?: string | null;
  sessionMode?: ChatSessionMode;
  /** Client-minted id for the latest user turn. The daemon pins this row before
   * the assistant row so concurrent best-effort message persistence cannot
   * invert the visible turn order. */
  userMessageId?: string | null;
  assistantMessageId?: string | null;
  clientRequestId?: string | null;
  skillId?: string | null;
  // Per-turn skill ids picked via the composer's @-mention popover. The
  // daemon concatenates each skill's body into the system prompt for
  // this run only — they are NOT persisted on the project. Use this to
  // assemble multiple capabilities (e.g. @web-search + @summarize) for
  // a single turn without binding the project to one of them.
  skillIds?: string[];
  attachments?: string[];
  model?: string | null;
  reasoning?: string | null;
  serviceTier?: string | null;
  /**
   * Run-scoped BYOK provider credentials for the daemon-backed native Codex
   * or upstream BYOK adapter. The daemon must not persist this object; it is
   * translated into provider-specific child environment/configuration only.
   */
  byokProvider?: ByokChatProviderConfig;
  /**
   * Run-scoped BYOK media defaults selected in the chat UI. The daemon uses
   * these to guide OpenCode-backed `pixo media generate` calls for this run only.
   */
  byokMediaDefaults?: ByokMediaDefaults;
  /** UI locale selected by the client, used by prompt composition for user-visible generated UI. */
  locale?: string;
  research?: ResearchOptions;
  context?: RunContextSelection;
  appliedPluginSnapshotId?: string | null;
  pluginId?: string;
  pluginInputs?: Record<string, unknown>;
  /**
   * Run-scoped media execution policy. Omitted means current OpenPixo
   * behavior: media generation is enabled and OD may execute its configured
   * local providers.
   */
  mediaExecution?: MediaExecutionPolicy;
  /**
   * Ask the selected run agent to emit a short title for this first turn.
   * The daemon strips the title marker from visible assistant text and falls
   * back to client-side naming when the marker is absent or malformed.
   */
  titleGeneration?: {
    enabled?: boolean;
  };
  /**
   * Run-scoped tool bundle supplied by an external orchestrator.
   * These servers are made available only to the spawned agent for this run
   * and are never written into the persistent Settings MCP registry.
   */
  toolBundle?: RunScopedToolBundle;
  /**
   * Optional analytics context for the current run_created / run_finished
   * events. The daemon never trusts these for behavior — they only
   * shape PostHog props. `entryFrom` is one of the documented
   * `entry_from` enums; `designSystemRunContext` carries the
   * DS-variant context (source counts, brand description length
   * bucket, DS origin) used by the design_system_project run shape.
   */
  analyticsHints?: ChatAnalyticsHints;
}

export type ChatAnalyticsEntryFrom =
  'new_project' | 'chat_composer' | 'regenerate_from_review' | 'resume_continue' | 'comment' | 'mark' | 'next_step' | 'question_answer';

export type ChatAnalyticsLengthBucket =
  | '0'
  | '1_50'
  | '51_200'
  | '201_500'
  | '500_plus';

export interface ChatAnalyticsHints {
  entryFrom?: ChatAnalyticsEntryFrom;
  projectKind?:
    'prototype' | 'live_artifact' | 'slide_deck' | 'template' | 'image' | 'video' | 'audio' | 'other';
  // Session-dimension run context, computed client-side and stamped onto
  // run_created / run_finished so a session's run sequence is analysable
  // ("did this session reach an artifact, and on which turn?").
  // `turnIndex` is 0-based within the browser analytics session;
  // `isFirstRun` === (turnIndex === 0). `hasExistingArtifact` is true when the
  // project already had a generated artifact when this run was started
  // (project-scoped) — the run is an edit rather than a first creation.
  turnIndex?: number;
  isFirstRun?: boolean;
  hasExistingArtifact?: boolean;
  // Per-project run turn index (0-based, project-lifetime on this device):
  // "within THIS project, which prompt / follow-up number is this?". Unlike
  // `turnIndex` (session-wide, spans all projects and resets each browser
  // session), this persists in localStorage keyed by project id. Optional:
  // omitted when storage is unavailable (SSR / privacy mode).
  projectTurnIndex?: number;
  /** Stable task lineage shared by the initial Run and all recovery Runs. */
  taskExecutionId?: string;
  initialRunId?: string;
  sourceRunId?: string;
  taskRunIndex?: number;
  recoveryActionType?: TrackingRunRecoveryActionType;
  recoveryActionInstanceId?: string;
  // Active execution runtime for THIS run, computed client-side at launch
  // (the only layer that can tell BYOK from amr_cloud). The daemon stamps it
  // onto run_created / run_finished, overriding its own BYOK-blind
  // derivation. Omitted means "let the daemon keep its derived value".
  runtimeType?: TrackingRuntimeType;
  // Analytics-only marker that THIS run is the AI-optimize ("enrich") pass on a
  // programmatically-extracted design system. The web AI-optimize path sets it;
  // the daemon uses it to emit `design_system_enrich_result` and to stamp the
  // `ai_refined` enrichment metadata on success. It carries no execution
  // semantics — omitting it just means the run is not an enrichment pass.
  dsEnrichment?: boolean;
  /** Bounded source attribution for local MCP/plugin initiated runs. */
  entrySurface?: AnalyticsEntrySurface;
  hostProduct?: AnalyticsHostProduct;
  externalPluginId?: string;
  externalPluginVersion?: string;
  distributionMechanism?: AnalyticsDistributionMechanism;
  publisherClass?: AnalyticsPublisherClass;
  attributionQuality?: AnalyticsAttributionQuality;
  pluginWorkflowId?: string;
  logicalRequestDigest?: string;
  logicalRequestDigestVersion?: number;
  /** Daemon-computed and frozen for Plugin generation maturity queries. */
  generationSloWindowMs?: number;
}

export interface RunScopedMcpServerConfig extends Omit<McpServerConfig, 'enabled'> {
  /**
   * Omitted means enabled for this run. The daemon normalizes run-scoped
   * inputs through the same sanitizer as persisted MCP config, but callers
   * should not need to send persisted-settings boilerplate for disposable
   * tool bundles.
   */
  enabled?: boolean;
}

export interface RunScopedToolBundle {
  mcpServers?: RunScopedMcpServerConfig[];
}

export interface RunScopedToolBundleSummary {
  mcpServers: Array<{
    id: string;
    label?: string;
    templateId?: string;
    transport: McpTransport;
    enabled: boolean;
    authMode?: McpAuthMode;
  }>;
}

export type BrowserUseUnavailableReason = 'no-matching-browser-backend';

export type BrowserUseProbeFailureCategory =
  | 'not-probed'
  | 'registry-missing'
  | 'registry-unreadable';

export interface BrowserUseDiscoveryFacts {
  registryPath: string;
  registryExists: boolean;
  socketCount: number;
  candidateCount: number;
  staleCount: number;
  currentSessionIdPresent: boolean | null;
  probeFailureCategory: BrowserUseProbeFailureCategory;
  newestSocketAgeMs?: number;
  staleThresholdMs: number;
}

export interface BrowserUseRunState {
  requested: boolean;
  available: boolean;
  reason?: BrowserUseUnavailableReason;
  diagnostics: BrowserUseDiscoveryFacts;
}

/**
 * Web chat POST /api/runs body. `conversationId` is required (web always has a
 * chat home). `assistantMessageId` is optional: when omitted the daemon mints
 * one so multi-turn native session resume still gets a pin cursor.
 */
export interface ChatRunCreateRequest extends ChatRequest {
  projectId: string;
  conversationId: string;
  /** Client pin id; daemon mints when omitted (API / omit-pin clients). */
  assistantMessageId?: string;
  clientRequestId: string;
}

/**
 * Minimal POST /api/runs shape accepted from MCP / SDK callers that do not
 * manage conversation state client-side. Only `projectId` is required;
 * `message` and `agentId` are optional — the daemon resolves `agentId` from
 * the saved app-config when it is omitted.
 *
 * Callers may optionally bind `conversationId` (and omit `assistantMessageId`);
 * the daemon mints the pin and seeds the user message when the conversation
 * is bound and owned by `projectId`.
 */
export interface McpRunCreateRequest {
  projectId: string;
  /** Optional bound conversation; when set without assistantMessageId the daemon mints a pin. */
  conversationId?: string;
  /** Optional client pin; omit to let the daemon mint when a conversation is bound. */
  assistantMessageId?: string;
  /** Stable id generated once per confirmed user action and reused on transport retry. */
  clientRequestId?: string;
  message?: string;
  agentId?: string;
  skillId?: string;
  /** Explicit per-run Skills. CLI --skill a,b and Web @Skill converge here. */
  skillIds?: string[];
  pluginId?: string;
  model?: string;
  serviceTier?: string;
  pluginInputs?: Record<string, unknown>;
  mediaExecution?: MediaExecutionPolicy;
  toolBundle?: RunScopedToolBundle;
  resume?: boolean;
  analyticsHints?: ChatAnalyticsHints;
}

export const CHAT_RUN_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'canceled',
] as const;

export type ChatRunStatus = (typeof CHAT_RUN_STATUSES)[number];

/** User-facing result delivery, kept separate from agent-process runStatus. */
export type ResultDeliveryState = 'delivered' | 'no_result' | 'delivery_failed';

export type ChatMessageFeedbackRating = 'positive' | 'negative';

export type ChatMessageFeedbackReasonCode =
  'matched_request' | 'strong_visual' | 'useful_structure' | 'easy_to_continue' | 'missed_request' | 'weak_visual' | 'could_not_run' | 'too_slow' | 'incomplete_output' | 'hard_to_use' | 'other';

export interface ChatMessageFeedback {
  rating: ChatMessageFeedbackRating;
  reasonCodes?: ChatMessageFeedbackReasonCode[];
  customReason?: string;
  reasonsSubmittedAt?: number;
  createdAt: number;
  updatedAt?: number;
}

export interface ChatRunCreateResponse {
  runId: string;
  // Daemon-resolved conversation/message ids — populated for MCP /
  // SDK callers that POST /api/runs with only projectId. The web flow
  // normally sends these in already; daemon falls back to the
  // project's default conversation otherwise.
  conversationId?: string | null;
  assistantMessageId?: string | null;
  appliedPluginSnapshotId?: string | null;
  pluginId?: string | null;
  /** Analytics-only data-quality signal; it never changes run reuse semantics. */
  analyticsAttributionMismatch?: boolean;
  /** Other runs of the same project that were already going when this one
   *  started (another conversation's agent, usually). They work in the same
   *  folder at the same time: each run's changes and undo stay its own, but a
   *  file two of them edit is shared. Absent when there are none. */
  concurrentRuns?: ChatConcurrentRun[];
}

export interface ChatConcurrentRun {
  runId: string;
  conversationId: string | null;
}

export type NativeSessionRecoveryState =
  | 'not_applicable'
  | 'no_recoverable_session'
  | 'captured_not_resumed'
  | 'resume_attempted'
  | 'resumed'
  | 'resume_skipped'
  | 'auto_reseeded';

export type NativeSessionHandleKind =
  | 'opaque-id'
  | 'cli-thread-id'
  | 'unknown';

export type NativeSessionAcquisitionMode =
  | 'daemon-specified'
  | 'stream-captured'
  | 'none'
  | 'unknown';

export type NativeSessionContinuationMode =
  | 'native-resume-by-id'
  | 'none'
  | 'unknown';

export type NativeSessionRecoveryReason =
  | 'model_changed'
  | 'cwd_changed'
  | 'conversation_advanced'
  | 'missing_cursor'
  | 'conversation_compacted'
  | 'resume_failed'
  | 'unsupported'
  | 'none';

export interface NativeSessionRecoveryHandle {
  present: boolean;
  kind: NativeSessionHandleKind;
  /** Always null unless a future per-agent rule declares the handle safe. */
  display: string | null;
  /** Stable correlation value for support without exposing the raw handle. */
  sha256: string | null;
  redacted: boolean;
}

export interface NativeSessionRecoveryMetadata {
  agentId: string | null;
  state: NativeSessionRecoveryState;
  acquisition: NativeSessionAcquisitionMode;
  continuation: NativeSessionContinuationMode;
  handle: NativeSessionRecoveryHandle;
  guardReason: NativeSessionRecoveryReason | null;
  fallbackReason: NativeSessionRecoveryReason | null;
  updatedAt: number;
}

export type ChatRunDiagnosticEvidence = 'measured' | 'computed' | 'indirect';
export type ChatRunDiagnosticState =
  | 'available'
  | 'not_collected'
  | 'unsupported'
  | 'upstream_unavailable';

/** One diagnostic value with enough provenance to distinguish a real zero from missing data. */
export interface ChatRunDiagnosticValue<T> {
  state: ChatRunDiagnosticState;
  value?: T;
  evidence?: ChatRunDiagnosticEvidence;
  source: 'openpixo-daemon' | 'agent-runtime' | 'model-provider';
  complete?: boolean;
  definition?: string;
  missingReason?: string;
}

/**
 * Redacted run diagnostics exposed to evaluation clients after a run reaches a
 * terminal state. This intentionally contains counters and durations only: no
 * reasoning text, full tool input/output, credentials, or local paths.
 */
export interface ChatRunExecutionDiagnostics {
  schemaVersion: 1;
  collectorVersion:
    | 'openpixo-execution-diagnostics-v1'
    | 'openpixo-execution-diagnostics-v2';
  collectedAt: number;
  eventStreamCompleteness: 'complete' | 'partial';
  timing: {
    queueDurationMs: ChatRunDiagnosticValue<number>;
    promptBuildDurationMs: ChatRunDiagnosticValue<number>;
    launchPreflightDurationMs: ChatRunDiagnosticValue<number>;
    processSpawnDurationMs: ChatRunDiagnosticValue<number>;
    stdinWriteDurationMs: ChatRunDiagnosticValue<number>;
    firstModelEventWaitMs: ChatRunDiagnosticValue<number>;
    firstVisibleOutputWaitMs: ChatRunDiagnosticValue<number>;
    agentExecutionDurationMs: ChatRunDiagnosticValue<number>;
    toolDurationMs: ChatRunDiagnosticValue<number>;
    artifactWriteDurationMs: ChatRunDiagnosticValue<number>;
    totalDurationMs: ChatRunDiagnosticValue<number>;
    phaseTimingStatus?: string;
    bottleneckPhase?: string;
  };
  modelSteps: {
    count: ChatRunDiagnosticValue<number>;
    totalDurationMs: ChatRunDiagnosticValue<number>;
    averageDurationMs: ChatRunDiagnosticValue<number>;
    p50DurationMs: ChatRunDiagnosticValue<number>;
    p90DurationMs: ChatRunDiagnosticValue<number>;
    maxDurationMs: ChatRunDiagnosticValue<number>;
    over60sCount: ChatRunDiagnosticValue<number>;
    durationSampleCount: ChatRunDiagnosticValue<number>;
    completed: ChatRunDiagnosticValue<number>;
    failed: ChatRunDiagnosticValue<number>;
    cancelled: ChatRunDiagnosticValue<number>;
    incomplete: ChatRunDiagnosticValue<number>;
    retryCount: ChatRunDiagnosticValue<number>;
    reasoningTokens: ChatRunDiagnosticValue<number>;
    reasoningDurationMs: ChatRunDiagnosticValue<number>;
  };
  assistantMessages: {
    count: ChatRunDiagnosticValue<number>;
    totalDurationMs: ChatRunDiagnosticValue<number>;
    averageDurationMs: ChatRunDiagnosticValue<number>;
    maxDurationMs: ChatRunDiagnosticValue<number>;
    durationSampleCount: ChatRunDiagnosticValue<number>;
    completed: ChatRunDiagnosticValue<number>;
    failed: ChatRunDiagnosticValue<number>;
    cancelled: ChatRunDiagnosticValue<number>;
    incomplete: ChatRunDiagnosticValue<number>;
  };
  anomalies: {
    retryCount: ChatRunDiagnosticValue<number>;
    rateLimitedCount: ChatRunDiagnosticValue<number>;
    timeoutCount: ChatRunDiagnosticValue<number>;
    upstreamErrorCount: ChatRunDiagnosticValue<number>;
  };
  tools: {
    total: ChatRunDiagnosticValue<number>;
    succeeded: ChatRunDiagnosticValue<number>;
    failed: ChatRunDiagnosticValue<number>;
    unknown: ChatRunDiagnosticValue<number>;
    durationMs: ChatRunDiagnosticValue<number>;
    byName: ChatRunDiagnosticValue<Record<string, number>>;
  };
  cache: {
    inputTokensEffective: ChatRunDiagnosticValue<number>;
    cacheReadInputTokens: ChatRunDiagnosticValue<number>;
    cacheCreationInputTokens: ChatRunDiagnosticValue<number>;
    uncachedInputTokens: ChatRunDiagnosticValue<number>;
    cacheHitRatio: ChatRunDiagnosticValue<number>;
    firstCallInputTokens: ChatRunDiagnosticValue<number>;
    firstCallCacheReadInputTokens: ChatRunDiagnosticValue<number>;
    firstCallCacheHitRatio: ChatRunDiagnosticValue<number>;
    stablePromptCacheHit: ChatRunDiagnosticValue<boolean>;
    stablePromptCacheMissReason: ChatRunDiagnosticValue<string>;
  };
  environment: {
    agentId: ChatRunDiagnosticValue<string>;
    provider: ChatRunDiagnosticValue<string>;
    requestedModel: ChatRunDiagnosticValue<string>;
    resolvedModel: ChatRunDiagnosticValue<string>;
    reasoning: ChatRunDiagnosticValue<string>;
    agentCliVersion: ChatRunDiagnosticValue<string>;
  };
}

export interface ChatRunStatusResponse {
  id: string;
  projectId: string | null;
  conversationId: string | null;
  assistantMessageId: string | null;
  /** Stable caller request id used to suppress duplicate logical runs. */
  clientRequestId?: string | null;
  agentId: string | null;
  appliedPluginSnapshotId?: string | null;
  pluginId?: string | null;
  status: ChatRunStatus;
  createdAt: number;
  updatedAt: number;
  /** The immutable instant this Run entered its terminal status, when terminal. */
  terminalAt?: number | null;
  cancelRequested?: boolean;
  /**
   * Actor or lifecycle path that requested cancellation. Only `user_stop`
   * (Stop) and `queued_send` (stopped to send a queued message) prove the user
   * explicitly stopped this run; older daemons may omit it.
   */
  cancelOrigin?: RunCancelOrigin | null;
  /** Structured lifecycle or watchdog mechanism that forced termination. */
  terminalTrigger?: RunTerminalTrigger | null;
  /** Metadata-only terminal persistence and delivery state. */
  terminalLifecycle?: RunTerminalLifecycleStatus;
  childPid?: number | null;
  processGroupId?: number | null;
  childExited?: boolean;
  childExitObservedAt?: number | null;
  exitCode?: number | null;
  signal?: string | null;
  error?: string | null;
  errorCode?: string | null;
  /** Coarse failure family the daemon classified this failure into (auth,
   *  rate_limit, model_unavailable, …). Lets the UI refine guidance beyond the
   *  raw `errorCode` — e.g. distinguishing a transient 429 from a hard quota
   *  that share `errorCode: 'RATE_LIMITED'`. Absent on success / older daemons. */
  failureCategory?: RunFailureCategory | null;
  /** Fine-grained failure cause within the category (hard_quota,
   *  cli_not_installed, invalid_api_key, …). Primary key the UI maps to a named
   *  failure type + fix. Absent on success / older daemons. */
  failureDetail?: RunFailureDetail | null;
  /** Recommended recovery action derived from the same failure classification. */
  failureAction?: RunFailureAction | null;
  /** The classifier's own verdict on whether re-running this can help
   *  (`run-failure-classification.ts` → `retryable`). Published alongside
   *  `failureAction` because the two are written independently: a failure can be
   *  `retryable: false` and still carry an action other than `'none'`
   *  (install the CLI, switch model, recharge). Absent on success / older
   *  daemons, and an absent verdict must be read as "no verdict" rather than
   *  as `false` — the classifier's own last-resort `unknown` row is stamped
   *  `retryable: false` by default, so treating absence as a verdict would
   *  strip Retry from precisely the unclassified failures that deserve it. */
  retryable?: boolean | null;
  /** True when this terminal failure can be recovered by resuming the agent's
   *  existing CLI session (a transient upstream drop / inactivity timeout on a
   *  session-resuming runtime), rather than only restarting from scratch. The
   *  chat uses it to offer a Continue affordance; the next turn in the same
   *  conversation resumes the persisted session. Absent/false on success,
   *  non-resumable failures, and runtimes without CLI session resume. */
  resumable?: boolean;
  /** True when a terminal `succeeded` run ended with its declared work
   *  unfinished — the agent left a TodoWrite task in a non-`completed` state
   *  (pending / in_progress / stopped) or the turn was truncated mid-generation
   *  (max_tokens). Lets every status surface (Pet task center, project pill, CLI
   *  --json) avoid reading an incomplete run as "Completed" (#1247 / #1060).
   *  Absent/false = finished, so older daemons stay "Completed" (backward-compat).
   *  Judged by the canonical `todoSnapshotHasUnfinishedWork` predicate so it can
   *  never diverge from the chat footer's `unfinishedTodosFromEvents`. */
  endedWithUnfinishedWork?: boolean;
  /** Set when a `succeeded` run stopped at its output or step limit instead of finishing.
   *  `endedWithUnfinishedWork` is then true too. Sending "continue" resumes the session. */
  cutShort?: TurnCutShortReason | null;
  /** Media generations this run dispatched that the DAEMON itself recorded as
   *  failed. Empty/absent means the host watched none fail — never that the
   *  agent said so. Present so a terminal turn can render the real failure card
   *  (with the task's own retryability verdict) instead of leaving the user with
   *  a green check and an apology in prose. */
  mediaTaskFailures?: RunMediaTaskFailure[];
  /** Authoritative artifact files created or modified by this run. Mirrors
   *  ChatSseEndPayload.artifactCount and run_finished.artifact_count. */
  artifactCount?: number;
  /** Authoritative project-relative artifact files created or modified by
   *  this run. Unlike a before/after browser snapshot, this includes edits to
   *  existing files and excludes untouched reference inputs. */
  artifactPaths?: string[];
  /** Another run worked in the same project folder at the same time. Then
   *  `artifactPaths` lists only the files this run reported writing (its tool
   *  calls and the daemon's writes for it), and a file that is merely new in
   *  the project since the turn began is not this run's. */
  concurrentRun?: boolean;
  /** Filesystem-backed validation of the one canonical artifact entry this
   *  run can deliver. Present for terminal runs when the daemon can inspect
   *  the project; callers must not infer validity from artifactCount alone. */
  deliverableValid?: boolean;
  deliverableValidation?:
    | 'valid'
    | 'not_succeeded'
    | 'no_artifact'
    | 'project_missing'
    | 'entry_missing'
    | 'entry_not_touched'
    | 'entry_unreadable'
    | 'type_mismatch';
  /** Whether the project holds a usable canonical deliverable RIGHT NOW,
   *  regardless of whether this run wrote it. `deliverableValid` answers "did
   *  THIS run deliver" and is the right gate for accepting a completion claim;
   *  this answers "does the user have it", which is what decides whether a
   *  refused turn is worth showing as a failure. A turn that verifies finished
   *  work and correctly changes nothing is `deliverableValid: false` and
   *  `projectDeliverableValid: true`. Present for terminal runs whose strategy
   *  task settled blocked; absent on daemons that predate the split. */
  projectDeliverableValid?: boolean;
  /** Why `projectDeliverableValid` came out the way it did. Run-scoped values
   *  (`not_succeeded`, `no_artifact`, `entry_not_touched`) never appear here. */
  projectDeliverableValidation?:
    | 'valid'
    | 'project_missing'
    | 'entry_missing'
    | 'entry_unreadable'
    | 'type_mismatch';
  /** Canonical project-relative file selected by deliverable validation. */
  deliverableEntryFile?: string;
  /** File kind of deliverableEntryFile, derived from the daemon file index. */
  deliverableArtifactKind?: ProjectFileKind;
  /** Bounded repair-loop state, when the host asked the active Agent turn to repair. */
  deliverableSyntaxRepair?: DeliverableSyntaxRepairState;
  /** Latest parse-only syntax evidence from the Agent tool or run finalizer. */
  deliverableSyntaxValidation?: DeliverableSyntaxValidationEvidence;
  /** Absolute path to the per-run JSONL event log the daemon mirrors
   *  the SSE stream to (see runs.ts `runsLogDir`). Null when the
   *  daemon was launched without event persistence configured. */
  eventsLogPath?: string | null;
  /** Present on daemon run status responses that know the effective run policy. */
  mediaExecution?: MediaExecutionPolicy;
  /** Run-scoped tool bundle summary with secrets and command details redacted. */
  toolBundle?: RunScopedToolBundleSummary;
  /** Prompt cache diagnostics for resume-capable runtime sessions. */
  promptCache?: {
    stablePromptHash: string;
    hit: boolean;
    missReason: 'new-session' | 'missing-stored-hash' | 'stable-prompt-changed' | null;
  };
  /** Sanitized native-session recovery state for resume-capable agents. */
  nativeSessionRecovery?: NativeSessionRecoveryMetadata;
  /** Browser Use availability for runs that requested in-app browser automation. */
  browserUse?: BrowserUseRunState;
  /** Effective storage/provenance for the workspace used by this run. */
  workspace?: RunWorkspace;
  /** Available only after terminal completion; safe for eval/observability clients. */
  executionDiagnostics?: ChatRunExecutionDiagnostics;
}

export type ChatRunResultPackageResponse = RunResultPackageResponse;

export interface ChatRunListResponse {
  runs: ChatRunStatusResponse[];
  /**
   * Projects holding an unanswered `<question-form>` / `<ask-question>`, or an
   * art card nobody approved yet (`turnEndedByAskingUser`).
   *
   * `ChatRunStatus` cannot express "waiting on the user": that state outlives
   * the run that asked, so the run itself reads `succeeded` while the project
   * is still blocked — see `ProjectDisplayStatus.awaiting_input`, which the
   * daemon composes from exactly this set. Callers that render a per-project
   * status from the runs feed need it or they will show such a project as
   * finished.
   *
   * Always a subset of the projects the accompanying `runs` already expose —
   * never the raw query — so it cannot widen what a caller can see. A project
   * that has no visible run therefore never appears here, which is harmless:
   * awaiting_input only arises from a run that asked.
   *
   * Optional: older daemons omit it, and absent means "unknown", not "none".
   */
  awaitingInputProjectIds?: string[];
}

/**
 * `POST /api/runs/:id/cancel` body. Optional: no body is a plain Stop
 * (`user_stop`). `queued_send` says the user stopped the turn to send a queued
 * message now, so the transcript can say so instead of "stopped by you".
 */
export interface ChatRunCancelRequest {
  origin?: 'queued_send';
}

export interface ChatRunCancelResponse {
  ok: true;
  run?: ChatRunStatusResponse;
}

/**
 * B11 「引导对话」 — `POST /api/runs/:id/steer`.
 *
 * Steering is the opposite of cancel-and-resend: the running turn keeps its
 * work and the message is written onto the agent child's still-open stdin, so
 * the model reads it in the middle of the turn it is already executing.
 */
export interface ChatRunSteerRequest {
  /** The user's mid-turn instruction. Must be non-blank. */
  text: string;
}

/**
 * Why a steer was refused. `runtime_unsupported` is permanent for the run's
 * agent; the other two are about this run's stdin having already closed.
 */
export type ChatRunSteerRefusal =
  | 'runtime_unsupported'
  | 'run_terminal'
  | 'stdin_closed';

export interface ChatRunSteerResponse {
  ok: true;
  /**
   * True once the JSONL user frame was handed to the child's stdin. False is
   * never returned with `ok: true` — a failed write is an error response.
   */
  delivered: true;
  /**
   * Id of the `role: 'user'` message the daemon appended to the run's
   * conversation, so a reload still shows what the user said mid-turn.
   */
  messageId: string;
  /** Run status AFTER delivery — still non-terminal, because steering does not stop the turn. */
  run: ChatRunStatusResponse;
}

export interface ChatAttachment {
  path: string;
  name: string;
  kind: 'image' | 'file';
  size?: number;
  /**
   * User-visible attachment order for this turn. Older messages may omit it;
   * consumers should fall back to array position.
   */
  order?: number;
}

/**
 * Present on a run event whose payload the daemon shortened so the event stays
 * within its storage budget (a persisted run event never carries an unbounded
 * payload — see `apps/daemon/src/runtimes/run-event-payload-budget.ts`).
 *
 * The shortened text itself also carries an inline `[pixo: …]` marker
 * naming what was cut, so a client that rebuilds the event without this field
 * still shows that the payload is incomplete. Absent on events that fit, and on
 * every event written before the budget existed.
 */
export interface AgentEventPayloadTruncation {
  /**
   * UTF-8 byte length of the payload before it was shortened: `line` for
   * `raw`, `content` for `tool_result`, the serialized `input` for
   * `tool_use`, the whole serialized event for any other kind.
   */
  originalBytes: number;
}

/** What the runtime said one model call's tokens were made of. Absent means it did not say. */
export interface ContextUsageParts {
  /** Input the model had to read fresh on this call. */
  freshInputTokens?: number;
  /** Input served from the provider's prompt cache. */
  cachedInputTokens?: number;
  /** Input written to the prompt cache on this call. */
  cacheWriteTokens?: number;
  outputTokens?: number;
  /** Thinking the runtime counted; on OpenAI-style usage this is part of outputTokens. */
  reasoningTokens?: number;
}

/** Keeps only the positive whole numbers of an untrusted `context_usage` frame. */
export function contextUsageParts(data: Record<string, unknown>): ContextUsageParts {
  const parts: ContextUsageParts = {};
  for (const key of ['freshInputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'outputTokens', 'reasoningTokens'] as const) {
    const value = data[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) parts[key] = value;
  }
  return parts;
}

export type PersistedAgentEvent =
  // `code` carries the structured API error code for `label: 'error'`
  // status events (e.g. AGENT_AUTH_REQUIRED, RATE_LIMITED). Clients use it to
  // decide error-specific recovery actions.
  // `failureCategory` / `failureDetail` carry the daemon's finer classification
  // for the same failure, so the error card can name a specific type + fix even
  // when many causes share one `code` (e.g. hard_quota vs a transient 429).
  // `retryable` / `failureAction` carry the daemon's VERDICT on that same
  // failure — whether re-running can help, and what the user should do instead.
  // The card reads them off this persisted event, so a reloaded conversation
  // resolves to the same button the live stream did. Both absent on events
  // written before they existed; see the note on `ChatRunStatusResponse` for why
  // absence must not be read as `retryable: false`.
  | {
      kind: 'status';
      label: string;
      detail?: string;
      code?: string;
      failureCategory?: RunFailureCategory;
      failureDetail?: RunFailureDetail;
      failureAction?: RunFailureAction;
      retryable?: boolean;
      /**
       * `label: 'error'` only. Bounded, secret-redacted tail of the agent
       * process's stderr for this run — the original cause behind a generic
       * `detail`. Kept separate from `detail` on purpose: `detail` is the
       * string the failure classifiers pattern-match on, so mixing raw agent
       * output into it would change which card a failure resolves to.
       * Absent when the run wrote no stderr.
       */
      stderrTail?: string;
    }
  | { kind: 'text'; text: string }
  /**
   * This turn's one-time done key. The daemon mints it per run, injects it into
   * the system prompt, and emits this event BEFORE any model output; the chat
   * client then only accepts `<pixo-done key="…"/>` markers carrying this exact
   * value as the process/conclusion boundary.
   *
   * It exists because the boundary used to be a bare `<done/>` that no prompt
   * ever taught — so any turn whose content happened to contain that string
   * (agent quoting HTML, explaining the tag) flipped the boundary and threw the
   * rest of the answer out of the execution shell. A model cannot reproduce a
   * nonce it was never shown, which is what makes the keyed form unforgeable.
   *
   * Persisted with the turn's other events so a reloaded conversation validates
   * against the same key it was recorded with. Messages from before this event
   * existed simply have none — clients MUST fall back to the legacy bare-marker
   * heuristic there rather than treating "no key" as "no boundary".
   */
  | {
      kind: 'done_key';
      key: string;
      /**
       * This physical Run's own wall-clock span.
       *
       * A logical OD Next task runs as several physical Runs, and the client
       * folds them into one turn when history is reloaded
       * (`foldStrategyTaskTurns`). That fold concatenates every Run's events
       * into a single stream but can only keep ONE message row, so the first
       * Run's `createdAt` and the last Run's `endedAt` survive and every
       * boundary in between is lost. The renderer then has one clock for N
       * Runs: a Run whose events carry no timestamps of their own (a
       * clarification Run typically has none, and the plain-stream agent
       * family never emits any) has no boundary left to fall back on and shows
       * no duration at all, while a thinking gap — inferred from "last stamped
       * event until the next one" — runs straight across the boundary and
       * charges earlier Runs' wall-clock time to the current one.
       *
       * `done_key` is already emitted once per Run and is already what the
       * renderer uses to detect a Run boundary, so the span belongs here: it
       * travels with the boundary it describes and needs no parallel channel.
       *
       * Optional because turns recorded before this existed carry none, and
       * because a Run that is still in flight has no end yet. An absent boundary
       * is unknown. Clients may still use timestamps belonging to the same Run,
       * but MUST NOT substitute a preceding Run's timestamps or the aggregate
       * folded turn's span for a missing successor-Run boundary. If no own timing
       * data is available, leave the duration unknown rather than inventing one.
       */
      runStartedAt?: number;
      runEndedAt?: number;
    }
  /**
   * This turn's follow-up suggestions — the three one-line actions the chat
   * offers under a delivered answer. Parsed by the daemon out of the agent's
   * `<pixo-next key="…">` marker and validated against the turn's nonce, so the
   * client stores conclusions, never raw protocol.
   *
   * Persisted with the turn's other events so a reloaded conversation shows
   * the same three rows it showed live. Turns recorded before this event
   * existed have none. Normally no next-step row is rendered; OPEND-2776
   * permits the UI's three image actions when a successful turn has its own
   * nonempty image deliverables. That fallback does not manufacture an event
   * or infer generated images from user attachments or project history.
   */
  | { kind: 'next_steps'; suggestions: string[] }
  /**
   * This turn's display intent — which file the preview opened and which
   * produced files earned a card. Parsed by the daemon out of the agent's
   * `<pixo-focus …/>` marker, key-checked against the turn nonce, and resolved to
   * project-relative paths inside the project root, so the client stores
   * conclusions and never raw protocol.
   *
   * Persisted with the turn's other events so a reloaded conversation shows the
   * same card set it showed live. Turns recorded before this event existed have
   * none, and MUST fall back to the host's own produced-file inference —
   * unlike `next_steps`, "no event" here has a well-defined legacy meaning and
   * rendering nothing would blank a panel that used to work.
   *
   * More than one may be persisted for a turn; fold last-wins per field with
   * `foldArtifactFocusSelections`.
   */
  | { kind: 'artifact_focus'; open?: string; show?: string[] }
  | { kind: 'conversation_title'; title: string }
  | { kind: 'thinking'; text: string }
  /**
   * Live-only reasoning progress: the cumulative token estimate for the
   * thinking block currently running. See the `thinking_tokens` SSE event for
   * where the number comes from, why it is cumulative rather than a delta, and
   * why it is an estimate rather than the bill.
   *
   * **Never persisted**, so this never appears in a stored transcript — the
   * union is shared with the live path, which is the only producer.
   *
   * `at` is the **client's** arrival time, not the daemon's. The only consumer
   * compares it against the chat panel's own `nowMs` to decide whether the
   * count is still moving, and those two clocks have to be the same clock —
   * same reason `BuildTurnInput.lastEventAtMs` is observed rather than
   * transported.
   */
  | { kind: 'thinking_tokens'; tokens: number; at?: number }
  | {
      kind: 'tool_use';
      id: string;
      name: string;
      input: unknown;
      /** Optional wall-clock ms when the tool first started. */
      startedAt?: number;
      /** See {@link AgentEventPayloadTruncation}. */
      truncated?: AgentEventPayloadTruncation;
    }
  | {
      kind: 'tool_result';
      toolUseId: string;
      content: string;
      isError: boolean;
      /** See {@link AgentEventPayloadTruncation}. */
      truncated?: AgentEventPayloadTruncation;
      /**
       * Wall-clock ms when the call finished. Pairs with `tool_use.startedAt` so the
       * UI can show a per-call duration. Optional on purpose: several adapters emit
       * `tool_use` only once the call has already completed (codex sends it at
       * `item.completed`), so a difference computed there would be ~0 — which means
       * "unknown", not "fast". Consumers must render nothing when either end is
       * missing rather than showing `0.0s`.
       */
      completedAt?: number;
      /**
       * The agent stopped this command itself (for example Ctrl+C to the dev
       * server it started for its own checks). Not a failure: `isError` is
       * false and the chat says "stopped" in a neutral style.
       */
      stoppedByAgent?: boolean;
    }
  | {
      kind: 'diagnostic';
      name: string;
      source?: string;
      elapsedMs?: number;
      reason?: string;
      suppressedChars?: number;
      suppressedChunks?: number;
      openedBlocks?: number;
      closedBlocks?: number;
      fileCount?: number;
      files?: string[];
      pendingCandidateChars?: number;
      suppressing?: boolean;
      shape?: Record<string, unknown>;
    }
  | {
      kind: 'plugin_candidate';
      candidateId: string;
      title: string;
      description?: string;
      confidence?: number;
      draftPath?: string | null;
    }
  | {
      kind: 'usage';
      inputTokens?: number;
      outputTokens?: number;
      costUsd?: number;
      durationMs?: number;
      /** Terminal turn stop reason (e.g. `max_tokens`). Persisted so the project
       *  projection can read a truncation as incomplete after reload (#1247). */
      stopReason?: string;
    }
  // How full the context is after the last model call; the latest one in a conversation is current.
  | ({ kind: 'context_usage'; usedTokens: number; limitTokens?: number; autoCompactAtTokens?: number } & ContextUsageParts)
  // The runtime summarized the conversation. Renders as one short line in the turn.
  | { kind: 'context_compacted'; trigger?: 'auto' | 'manual'; tokensBefore?: number }
  // The run stopped at a limit with work left; the turn's footer says which one and offers to continue.
  | { kind: 'turn_cut_short'; reason: TurnCutShortReason }
  // Skills the host put into the prompt in full. With the skills the agent read, they
  // make up the turn's "used these skills" line.
  | { kind: 'skills_loaded'; skillIds: string[] }
  // Running OpenPixo-credits totals for the run; the latest one is the run's total.
  | {
      kind: 'hosted_usage';
      requests: number;
      inputTokens: number;
      cachedInputTokens: number;
      outputTokens: number;
      costMicrocredits: number;
      creditsCharged: number;
    }
  // Per-request token usage for one model request (assistant `message`),
  // keyed by `requestId` (provider `msg_…` id). Persisted alongside the
  // run-level `usage` record so request-level cost/percentile analysis has a
  // durable source; the per-request token sum reconciles with `usage`.
  | {
      kind: 'request_usage';
      requestId: string;
      inputTokens?: number;
      outputTokens?: number;
      cacheCreationInputTokens?: number;
      cacheReadInputTokens?: number;
    }
  /**
   * A stdout line the agent's parser did not recognise. Nothing renders it; it
   * is kept as a bounded breadcrumb (`truncated` says when it was shortened).
   */
  | { kind: 'raw'; line: string; truncated?: AgentEventPayloadTruncation };

/**
 * What a chat card DRAWS.
 *
 * `latest_with_static_preview` — the cover is the turn's frozen first viewport
 * and does not follow later edits. This is the ruling for HTML / prototype /
 * slide / document artifacts: a conversation is a record of what happened, so
 * the turn that produced version 3 keeps showing version 3 even after version 7
 * lands.
 *
 * `immutable_snapshot` — cover and target are the same fixed thing (a shared or
 * published turn), so there is nothing to diverge.
 */
export const CHAT_ARTIFACT_DISPLAY_POLICIES = [
  'latest_with_static_preview',
  'immutable_snapshot',
] as const;

export type ChatArtifactDisplayPolicy = (typeof CHAT_ARTIFACT_DISPLAY_POLICIES)[number];

/*
 * There is deliberately NO open policy here.
 *
 * A click always opens the workspace's LATEST file — HTML and image alike
 * (user ruling 2026-09-02: "html 和图片都是,产物缩略是快照,但跳过去产物永远
 * 指向最新的"). The ref already names that target: `workspaceArtifactId`.
 *
 * An earlier draft carried `openPolicy: 'workspace_latest' | 'snapshot'`, and
 * the image branch announced `'snapshot'`. Nothing downstream honoured it — the
 * host's open handler takes one argument and dropped the second — so the
 * shipped behaviour was accidentally correct. That is exactly why the field is
 * gone rather than pinned to one value: a constant that reads as a switch
 * invites someone to "fix" the dropped argument, and fixing it would build the
 * behaviour the user rejected. Neither typecheck nor tests would have caught it.
 */

/**
 * Lifecycle of the turn's static cover.
 *
 * `legacy_unavailable` is NOT `failed`: a conversation that predates static
 * covers never had a capture attempted, so there is nothing to retry and
 * nothing to report. Both fall back to a live preview, but only one of them is
 * worth telling anyone about.
 */
export const CHAT_ARTIFACT_SNAPSHOT_STATES = [
  'pending',
  'ready',
  'failed',
  'legacy_unavailable',
] as const;

export type ChatArtifactSnapshotState = (typeof CHAT_ARTIFACT_SNAPSHOT_STATES)[number];

/** Validated geometry and authored frame time shared by a Motion source/MP4 pair. */
export interface MotionArtifactPreview {
  width: number;
  height: number;
  duration: number;
  posterTime: number;
  sourcePath: string;
  videoPath: string;
}

/**
 * One artifact as a chat turn refers to it.
 *
 * Additive alongside {@link ChatMessage.producedFiles}: `producedFiles` still
 * says which files a turn wrote, this says how the card should present them.
 */
export interface ChatArtifactRef {
  id: string;
  label: string;
  kind: ProjectFileKind;
  displayPolicy: ChatArtifactDisplayPolicy;
  /** Workspace document this card's click opens. Always the latest file. */
  workspaceArtifactId?: string;
  /**
   * Frozen evidence of this turn — what the CARD paints, never what the click
   * opens. Addressed by the two URLs below; the id itself is for diagnostics
   * and for the snapshot endpoints, not a navigation target.
   */
  snapshotId?: string;
  /** Static cover for a `latest_with_static_preview` card. */
  thumbnailUrl?: string;
  /** Frozen composition geometry and authored cover time for video Motion. */
  motionPreview?: MotionArtifactPreview;
  /** Static cover for an `immutable_snapshot` card. */
  snapshotUrl?: string;
  snapshotState: ChatArtifactSnapshotState;
}

/**
 * The image a card should paint, or `null` when it must fall back to a live
 * preview.
 *
 * Single source of truth on purpose. Every surface that draws a card has to
 * make this same decision, and re-deriving it per surface is how "some cards
 * show a blank box" happens: a ref can claim `ready` and still carry no URL,
 * and a URL can be present while the state says the capture failed.
 */
export function chatArtifactStaticCoverUrl(
  ref: ChatArtifactRef | null | undefined,
): string | null {
  if (!ref || ref.snapshotState !== 'ready') return null;
  const url = ref.displayPolicy === 'immutable_snapshot'
    ? ref.snapshotUrl ?? ref.thumbnailUrl
    : ref.thumbnailUrl ?? ref.snapshotUrl;
  return typeof url === 'string' && url.length > 0 ? url : null;
}

/** True when {@link chatArtifactStaticCoverUrl} has something to paint. */
export function isChatArtifactStaticCoverReady(
  ref: ChatArtifactRef | null | undefined,
): boolean {
  return chatArtifactStaticCoverUrl(ref) !== null;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  agentId?: string;
  agentName?: string;
  events?: PersistedAgentEvent[];
  createdAt?: number;
  runId?: string;
  runStatus?: ChatRunStatus;
  resultDeliveryState?: ResultDeliveryState;
  /** True when this message's failed run can be recovered by resuming the
   *  agent's CLI session (transient upstream drop / inactivity on a
   *  session-resuming runtime). Drives the chat's Continue affordance; mirrors
   *  ChatRunStatusResponse.resumable. */
  resumable?: boolean;
  lastRunEventId?: string;
  startedAt?: number;
  endedAt?: number;
  sessionMode?: ChatSessionMode;
  runContext?: RunContextSelection;
  /** Analytics-only task lineage persisted with the message so retries,
   *  resumes and clarification answers survive reloads without splitting one
   *  user intent into unrelated failures. */
  taskAnalytics?: ChatTaskExecutionAnalytics;
  /**
   * Stable daemon run-create identity for this user turn. A retry after an
   * ambiguous transport failure must reuse it so createOrReuse can return the
   * Run that may already have been accepted instead of starting a duplicate.
   */
  clientRequestId?: string;
  appliedPluginSnapshot?: AppliedPluginSnapshot;
  attachments?: ChatAttachment[];
  /**
   * 用户消息**没发出去**(网络或服务异常)。
   *
   * 设计稿第 49 / 50 格要的就是这一档:气泡下方一行红色说明 + 一枚常驻的「重试」。
   * 在这之前失败一律归到助手侧的报错卡,消息本身不带任何状态 —— 于是那两格根本画不出来。
   * 只对 `role === 'user'` 有意义;助手侧的失败仍然看 `runStatus`。
   */
  sendFailed?: boolean;
  /**
   * 这条消息之后**原地分叉**过一次(点了「新开会话」)。
   *
   * 设计稿第 38 格:分叉不是跳走 —— 上面是老会话说完的话,线以下是新会话,
   * 中间那行字是**承接过来的会话标题**。点完什么都不留的话,人只会以为按钮没反应。
   * 之前契约里没有这两样,所以那一格根本画不出来。
   */
  /**
   * This assistant reply is the summary a `/compact` turn wrote. Set by the
   * daemon; transcripts sent after it start from this summary.
   */
  compaction?: true;
  forkedInto?: {
    /** 新会话的标题(认领的就是老会话的题目) */
    title: string;
    /** 新会话 id —— 之后要跳过去看靠它 */
    conversationId?: string;
  };
  /**
   * 这一轮是**谁**取消的。枚举与 `ChatRun.cancelOrigin` 同源。
   *
   * 交付稿第 81 格那一行「已手动暂停任务」只有在 `user_stop` 时才成立。
   * 客户端此前只有 `runStatus: 'canceled'`,把「用户按停」和
   * 「daemon 关机 / 项目清理杀掉」混成一种 —— 照那个判据画,daemon 重启后
   * 那一行会谎报(盘点 R8)。所以来源要跟着**消息**存下来,而不是只活在
   * run 对象里:刷新之后那一行还得在,而且还得是同一个来源。
   *
   * 缺失(旧 daemon 不发)时不补默认值 —— 证不出是用户按的就不说是。
   */
  cancelOrigin?: RunCancelOrigin | null;
  producedFiles?: ProjectFile[];
  /**
   * How this turn's artifacts should be PRESENTED — cover image, and where a
   * click goes. Strictly additive: `producedFiles` remains the record of what
   * the turn wrote, and a daemon that has not learned artifact refs simply
   * omits this, which the card reads as "no static cover, show it live".
   */
  artifactRefs?: ChatArtifactRef[];
  traceObjectFiles?: ProjectFile[];
  // Diff baseline so reattach can rebuild producedFiles after reload.
  preTurnFileNames?: string[];
  feedback?: ChatMessageFeedback;
  /**
   * Request-only marker for the final assistant-message persistence pass.
   * The daemon does not store or return this field; it only uses it to
   * avoid telemetry reads before content and producedFiles are finalized.
   */
  telemetryFinalized?: boolean;
  /**
   * Request-only marker claiming this row exactly once.
   *
   * An inline question form's answer belongs to one occurrence (the assistant
   * message that asked plus the form id), and the client cannot make
   * "check whether it is already answered, then write" atomic against another
   * tab. With this set the daemon refuses to overwrite an existing row and
   * returns the stored one instead, so the first accepted answer stays
   * authoritative and a later submitter learns what actually ran.
   *
   * The daemon does not store or return this field.
   */
  createOnly?: boolean;
}

export interface ChatTaskExecutionAnalytics {
  taskExecutionId: string;
  initialRunId?: string;
  sourceRunId?: string;
  taskRunIndex: number;
  recoveryActionType?: TrackingRunRecoveryActionType;
  recoveryActionInstanceId?: string;
}
