// Golden daemon-event snapshots — addresses the regression-signal point
// from review on #3241: smoke-testing that mocks RUN catches only crashes
// or protocol-level garbage; it does NOT catch a parser change that
// semantically reshapes the events the daemon emits to the UI.
//
// This test replays representative recordings through the actual daemon
// stream handlers and asserts the emitted event sequence matches a
// committed `mocks/golden/<trace>.events.json`. A parser tweak that
// drops a tool_result, changes a usage shape, or renames an event type
// fails this test loudly.
//
// Update flow when a parser change is INTENTIONAL:
//   MOCKS_GOLDEN_UPDATE=1 pnpm --filter @openpixo/daemon test mocks-golden
// then `git diff mocks/golden/` and commit the new shapes.
//
// The four checked-in runtime replays are mandatory on both CI platforms.
// Large external traces are supplemental. Local users can require all of
// them with PIXO_REQUIRE_EXTERNAL_GOLDENS=1 after fetching the recordings.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createClaudeStreamHandler } from '../src/runtimes/claude-stream.js';
import { createJsonEventStreamHandler } from '../src/runtimes/json-event-stream.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../../..');
const MOCK_AGENT = join(REPO, 'mocks/mock-agent.mjs');
const GOLDEN_DIR = join(REPO, 'mocks/golden');
const RECORDINGS_DIR = join(REPO, 'mocks/recordings');

// Median-tool-count successful traces per agent (selected from manifest
// 2026-05-29). Each one's `.jsonl` lives in `mocks/recordings/` after
// `bash mocks/scripts/fetch-recordings.sh`.
const CASES: Array<{ agent: 'claude' | 'codex' | 'opencode'; trace: string }> = [
  { agent: 'claude',   trace: '314d6833-0377-4ac4-ba11-2b8d7eca5511' },
  { agent: 'codex',    trace: 'dcdff3b3-cd39-4dcd-be83-372830a29639' },
  { agent: 'opencode', trace: '9a9522ec-575f-432f-aeed-efc491e900aa' },
];

// Replace per-spawn-volatile fields with stable sentinels so the
// snapshot stays diffable across runs. Currently only `sessionId` —
// claude's mock emits a fresh UUID every spawn. Opencode/codex carry
// the recording's own session/thread id so they're already stable.
function normalizeVolatile(events: unknown[]): unknown[] {
  return events.map(e => {
    if (!e || typeof e !== 'object') return e;
    const rec = e as Record<string, unknown>;
    const out: Record<string, unknown> = { ...rec };
    if ('sessionId' in out) out.sessionId = '<normalized>';
    return out;
  });
}

function runMockAndCollectEvents(agent: string, trace: string): unknown[] {
  // Force no-delay so the spawn returns quickly + deterministically.
  const proc = spawnSync(
    process.execPath,
    [MOCK_AGENT, '--as', agent, '--no-delay'],
    {
      env: {
        ...process.env,
        PIXO_MOCKS_RECORDINGS_DIR: RECORDINGS_DIR,
        PIXO_MOCKS_TRACE: trace,
        PIXO_MOCKS_NO_DELAY: '1',
      },
      input: 'golden-test-prompt',
      encoding: 'utf-8',
      timeout: 30_000,
      maxBuffer: 50 * 1024 * 1024,
    },
  );
  if (proc.status !== 0) {
    throw new Error(
      `mock-agent --as ${agent} exit ${proc.status}: ${proc.stderr.slice(0, 500)}`,
    );
  }

  const events: unknown[] = [];
  const sink = (e: unknown) => events.push(e);
  const handler =
    agent === 'claude'
      ? createClaudeStreamHandler(sink)
      : createJsonEventStreamHandler(agent, sink);
  handler.feed(proc.stdout);
  handler.flush();
  return normalizeVolatile(events);
}

const manifest = JSON.parse(readFileSync(join(REPO, 'mocks/manifest.json'), 'utf8')) as {
  entries: Array<{ agent: string; trace_id: string; bytes: number; sha256: string }>;
};

describe('supplemental external recording goldens', () => {
  for (const { agent, trace } of CASES) {
    it(`keeps the pinned ${agent} golden and recording manifest aligned`, () => {
      const entry = manifest.entries.find(item => item.trace_id === trace);
      expect(entry).toMatchObject({ agent, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(entry?.bytes).toBeGreaterThan(0);
      const golden = JSON.parse(readFileSync(join(GOLDEN_DIR, `${trace}.events.json`), 'utf8'));
      expect(golden).toMatchObject({ agent, trace });
      expect(golden.events.length).toBeGreaterThan(0);
    });
    const file = join(RECORDINGS_DIR, `${trace}.jsonl`);
    const optional = process.env.PIXO_REQUIRE_EXTERNAL_GOLDENS !== '1';
    it.skipIf(optional && !existsSync(file))(`${agent} ${trace.slice(0, 8)}`, () => {
      const entry = manifest.entries.find(item => item.trace_id === trace && item.agent === agent);
      const recording = readFileSync(file);
      expect(entry?.bytes).toBe(recording.byteLength);
      expect(entry?.sha256).toBe(createHash('sha256').update(recording).digest('hex'));
      const events = runMockAndCollectEvents(agent, trace);
      const goldenPath = join(GOLDEN_DIR, `${trace}.events.json`);

      if (process.env.MOCKS_GOLDEN_UPDATE === '1') {
        mkdirSync(GOLDEN_DIR, { recursive: true });
        writeFileSync(
          goldenPath,
          JSON.stringify({ agent, trace, events }, null, 2) + '\n',
        );
        return;
      }

      const golden = JSON.parse(readFileSync(goldenPath, 'utf-8'));
      expect({ agent, trace, events }).toEqual(golden);
    });
  }
});

// Pin the ordered public event sequence, including buffered events on flush.
// No downloads or external agent invocations are needed for this corpus.
const requiredReplays = [
  ['claude', 'claude-cli-recordings/claude-2.1.259-partial-single-turn.jsonl',
    [
      'status status thinking_start thinking_tokens thinking_delta thinking_delta thinking_tokens',
      'request_usage context_usage tool_input_delta tool_input_delta tool_input_delta tool_input_delta tool_input_delta',
      'tool_input_delta tool_input_target tool_input_delta tool_input_delta tool_input_progress request_usage context_usage',
      'tool_use turn_end tool_result status thinking_start thinking_tokens thinking_delta',
      'thinking_tokens thinking_delta thinking_tokens thinking_delta thinking_tokens thinking_delta thinking_delta',
      'thinking_tokens request_usage context_usage text_delta request_usage context_usage turn_end',
      'context_usage usage',
    ].join(' ')],
  ['codex', 'codex-app-server/turn-exec-json.jsonl',
    'status status status thinking_delta text_delta tool_use tool_result text_delta tool_use tool_result text_delta usage'],
  ['opencode', 'opencode-cli-recordings/opencode-1.18.35-auto-compaction.jsonl',
    'status tool_use tool_result usage context_usage status usage context_usage context_compacted status usage context_usage text_delta'],
  ['antigravity', 'antigravity-cli-recordings/reply-only.stdout.ndjson',
    'status text_delta text_delta usage'],
] as const;

describe('required offline runtime recordings', () => {
  it.each(requiredReplays)('%s event shape', (agent, file, expected) => {
    const source = readFileSync(join(HERE, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n');
    const events: unknown[] = [];
    const sink = (event: unknown) => events.push(event);
    const handler = agent === 'claude'
      ? createClaudeStreamHandler(sink)
      : createJsonEventStreamHandler(agent, sink);
    handler.feed(source);
    handler.flush();
    const sequence = events.map(event => (event as { type: string }).type).join(' ');
    expect(sequence).toEqual(expected);
  });
});
