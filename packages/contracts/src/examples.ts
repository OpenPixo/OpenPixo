import type { ChatRequest, ChatRunStatusResponse } from './api/chat';
import {
  PROJECT_EXPORT_MANIFEST_SCHEMA,
  buildProjectRawFileUrl,
  type ProjectExportManifestResponse,
  type ProjectFile,
} from './api/files';
import { DEFAULT_MEDIA_EXECUTION_POLICY } from './api/media';
import type { HealthResponse } from './api/registry';
import type { ApiErrorResponse, ApiValidationErrorDetails } from './errors';
import type { ChatSseEvent, DaemonAgentPayload } from './sse/chat';

export const exampleChatRequest: ChatRequest = {
  agentId: 'claude',
  message: '## user\nCreate a design',
  currentPrompt: 'Create a design',
  systemPrompt: 'Design carefully.',
  projectId: 'project_1',
  attachments: ['brief.pdf'],
  model: 'default',
  reasoning: null,
};

export const exampleProjectFile: ProjectFile = {
  name: 'index.html',
  path: 'index.html',
  type: 'file',
  size: 1024,
  mtime: 1_713_000_000,
  kind: 'html',
  mime: 'text/html',
};

export const exampleChatSseEvents: ChatSseEvent[] = [
  { event: 'start', data: { bin: 'claude', cwd: '/legacy/internal/path' } },
  { event: 'agent', data: { type: 'text_delta', delta: 'Hello' } },
  { event: 'stdout', data: { chunk: 'plain output' } },
  { event: 'end', data: { code: 0 } },
];

/** One agent event of every type, with every field a chat keeps. Replayed by the tests of both apps. */
export const exampleAgentPayloads = {
  status: { type: 'status', label: 'initializing', model: 'claude-opus' },
  thinking_start: { type: 'thinking_start' },
  thinking_tokens: { type: 'thinking_tokens', tokens: 1_200 },
  tool_use: { type: 'tool_use', id: 'tool_1', name: 'Write', input: { filePath: 'game.js', content: 'start();' }, startedAt: 1_713_000_000_000 },
  tool_input_delta: { type: 'tool_input_delta', id: 'tool_1', name: 'Write', delta: '{"file_pa' },
  tool_input_target: { type: 'tool_input_target', id: 'tool_1', name: 'Write', path: 'game.js', startedAt: 1_713_000_000_000 },
  tool_input_progress: { type: 'tool_input_progress', id: 'tool_1', name: 'Write', path: 'game.js', lines: 42, startedAt: 1_713_000_000_000 },
  tool_in_flight: { type: 'tool_in_flight', id: 'tool_2', name: 'Bash', input: { command: 'npm test' }, startedAt: 1_713_000_000_000, output: 'ok 1' },
  tool_result: { type: 'tool_result', toolUseId: 'tool_1', content: 'written', isError: false, completedAt: 1_713_000_001_000, stoppedByAgent: true },
  fabricated_role_marker: { type: 'fabricated_role_marker', marker: '## user' },
  tool_loop: { type: 'tool_loop', reason: 'repeated-failure', action: 'halt', toolName: 'Edit', signature: 'Edit game.js', count: 6 },
  text_delta: { type: 'text_delta', delta: 'Hello' },
  reply_restarted: { type: 'reply_restarted', chars: 5 },
  thinking_delta: { type: 'thinking_delta', delta: 'Consider the jump arc.' },
  done_key: { type: 'done_key', key: 'a7f3c91ed2b40561' },
  next_steps: { type: 'next_steps', suggestions: ['Add a second level', 'Tune the jump', 'Add a pause menu'] },
  artifact_focus: { type: 'artifact_focus', open: 'index.html', show: ['index.html', 'game.js'] },
  conversation_title: { type: 'conversation_title', title: 'Tiny platformer' },
  usage: { type: 'usage', usage: { input_tokens: 1_200, output_tokens: 340 }, costUsd: 0.02, durationMs: 8_000, stopReason: 'end_turn' },
  context_usage: { type: 'context_usage', usedTokens: 42_000, limitTokens: 200_000, autoCompactAtTokens: 160_000, cachedInputTokens: 30_000 },
  context_compacted: { type: 'context_compacted', trigger: 'auto', tokensBefore: 160_000 },
  turn_cut_short: { type: 'turn_cut_short', reason: 'step_limit' },
  skills_loaded: { type: 'skills_loaded', skillIds: ['game-ui'] },
  hosted_usage: { type: 'hosted_usage', requests: 2, inputTokens: 900, cachedInputTokens: 600, outputTokens: 120, costMicrocredits: 45_000, creditsCharged: 1 },
  request_usage: {
    type: 'request_usage',
    requestId: 'msg_1',
    usage: { input_tokens: 600, output_tokens: 170, cache_creation_input_tokens: 40, cache_read_input_tokens: 500 },
  },
  diagnostic: { type: 'diagnostic', name: 'filesystem_empty_answer_autofilled', source: 'daemon-run-finalize', fileCount: 1, files: ['game.js'], suppressing: false, shape: { blocks: 1 } },
  raw: { type: 'raw', line: 'unrecognised output', truncated: { originalBytes: 90_000 } },
  turn_end: { type: 'turn_end', stopReason: 'tool_use' },
  approval_request: { type: 'approval_request', requestId: 'request_1' },
  approval_resolved: { type: 'approval_resolved', requestId: 'request_1', decision: 'accept' },
} satisfies { [T in DaemonAgentPayload['type']]: Extract<DaemonAgentPayload, { type: T }> };

export const exampleApiErrorResponse: ApiErrorResponse = {
  error: {
    code: 'BAD_REQUEST',
    message: 'Missing message',
    retryable: false,
  },
};

export const exampleMediaExecutionDisabledErrorResponse: ApiErrorResponse = {
  error: {
    code: 'MEDIA_EXECUTION_DISABLED',
    message: 'media generation is disabled for this run',
    retryable: false,
  },
};

export const exampleChatRunStatusResponse: ChatRunStatusResponse = {
  id: 'run_1',
  projectId: 'project_1',
  conversationId: 'conversation_1',
  assistantMessageId: 'assistant_1',
  agentId: 'codex',
  status: 'succeeded',
  createdAt: 1_717_200_000_000,
  updatedAt: 1_717_200_030_000,
  exitCode: 0,
  signal: null,
  error: null,
  errorCode: null,
  eventsLogPath: null,
  mediaExecution: DEFAULT_MEDIA_EXECUTION_POLICY,
  toolBundle: { mcpServers: [] },
  promptCache: {
    stablePromptHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    hit: false,
    missReason: 'new-session',
  },
};

export const exampleProjectExportManifestResponse: ProjectExportManifestResponse = {
  schema: PROJECT_EXPORT_MANIFEST_SCHEMA,
  projectId: 'project_1',
  projectName: 'Launch prototype',
  generatedAt: '2026-06-01T00:00:00.000Z',
  entryFile: 'index.html',
  files: [
    {
      ...exampleProjectFile,
      included: true,
      role: 'entry',
      reasons: ['project-entry-file'],
    },
  ],
  artifacts: [],
};

export const exampleProjectRawPreviewUrl = buildProjectRawFileUrl(
  'http://127.0.0.1:17456',
  'project_1',
  'screens/main page.html',
) ?? '';

export const exampleHealthResponse: HealthResponse = { ok: true, service: 'daemon' };
