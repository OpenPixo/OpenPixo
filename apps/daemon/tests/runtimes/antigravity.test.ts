import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'vitest';
import assert from 'node:assert/strict';

import { agentCapabilities } from '../../src/runtimes/capabilities.js';
import {
  ANTIGRAVITY_READ_ONLY_SETTINGS,
  ANTIGRAVITY_SKIP_PERMISSIONS_FLAG,
  antigravityAgentDef,
  parseAntigravityModels,
} from '../../src/runtimes/defs/antigravity.js';
import { createJsonEventStreamHandler } from '../../src/runtimes/json-event-stream.js';
import { planToolNoteForRuntime } from '../../src/runtimes/plan-tool-note.js';
import { getAgentDef } from '../../src/runtimes/registry.js';
import { runtimeReadsPlainTextPromptFromStdin } from '../../src/runtimes/chat-run-lifecycle.js';

type Event = Record<string, unknown>;

const fixture = (name: string) => readFileSync(
  fileURLToPath(new URL(`../fixtures/antigravity-cli-recordings/${name}`, import.meta.url)),
  'utf8',
);

function replay(name: string): Event[] {
  const events: Event[] = [];
  const handler = createJsonEventStreamHandler('antigravity', (event) => events.push(event));
  handler.feed(fixture(name));
  handler.flush();
  return events;
}

const text = (events: Event[]) => events
  .filter((event) => event.type === 'text_delta')
  .map((event) => event.delta)
  .join('');

const ALL_CAPS = {
  skipPermissions: true, conversation: true, settings: true, effort: true, model: true, addDir: true,
};

afterEach(() => {
  agentCapabilities.delete('antigravity');
});

test('antigravity is a shipped runtime that takes a plain-text prompt on stdin', () => {
  assert.equal(getAgentDef('antigravity'), antigravityAgentDef);
  assert.equal(antigravityAgentDef.bin, 'agy');
  assert.equal(runtimeReadsPlainTextPromptFromStdin(antigravityAgentDef), true);
  assert.equal(antigravityAgentDef.capturesSessionIdFromStream, true);
  assert.equal(antigravityAgentDef.resumesSessionViaCli, true);
});

test('a normal turn skips permissions, picks the model and effort, and resumes the conversation', () => {
  agentCapabilities.set('antigravity', ALL_CAPS);
  const args = antigravityAgentDef.buildArgs(
    'ignored: the prompt goes on stdin',
    [],
    ['D:/assets'],
    { model: 'claude-sonnet-5-5', reasoning: 'high' },
    { cwd: 'C:/work/game', resumeSessionId: 'conv-1' },
  );
  assert.deepEqual(args, [
    '--output-format', 'stream-json',
    '--model', 'claude-sonnet-5-5',
    '--effort', 'high',
    '--add-dir', 'D:/assets',
    '--conversation', 'conv-1',
    ANTIGRAVITY_SKIP_PERMISSIONS_FLAG,
  ]);
  assert.equal(args.some((arg) => arg.includes('ignored')), false);
});

// agy refuses a run whose model name and --effort disagree.
test('a model whose name holds the effort gets no second one', () => {
  agentCapabilities.set('antigravity', ALL_CAPS);
  for (const model of ['gemini-4-neon-high', 'gemini-4-neon-low', 'claude-sonnet-5-5-medium', 'claude-opus-5-5-xhigh', 'claude-opus-5-5-max']) {
    const args = antigravityAgentDef.buildArgs('', [], [], { model, reasoning: 'low' }, {});
    assert.deepEqual(args.slice(2, 4), ['--model', model]);
    assert.equal(args.includes('--effort'), false, model);
  }
});

test('the default model and effort add no flags, and a first turn starts a new conversation', () => {
  agentCapabilities.set('antigravity', ALL_CAPS);
  const args = antigravityAgentDef.buildArgs('', [], [], { model: 'default', reasoning: 'default' }, {});
  assert.deepEqual(args, ['--output-format', 'stream-json', ANTIGRAVITY_SKIP_PERMISSIONS_FLAG]);
});

test('a read-only turn denies every file write and never skips permissions', () => {
  agentCapabilities.set('antigravity', ALL_CAPS);
  const args = antigravityAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true, resumeSessionId: 'conv-1' });
  assert.equal(args.includes(ANTIGRAVITY_SKIP_PERMISSIONS_FLAG), false);
  assert.equal(args.includes('--mode'), false);
  const settings = args[args.indexOf('--settings') + 1];
  assert.equal(settings, ANTIGRAVITY_READ_ONLY_SETTINGS);
  assert.deepEqual(JSON.parse(settings!), { permissions: { deny: ['write_file(*)', 'run_command(*)', 'mcp(*)'] } });
});

/*
 * The standing rules folder (runtimes/antigravity-standing-rules.ts) is how
 * OpenPixo's instructions outlive agy's compaction. It sits in daemon data, not
 * in the game, so a read-only turn gets it too; the deny rules still stop writes.
 */
test('every turn, read-only included, adds the standing rules folder as a workspace', () => {
  agentCapabilities.set('antigravity', ALL_CAPS);
  const rulesDir = 'C:/data/agent-runtime/antigravity/standing-rules/p1/c1';
  const normal = antigravityAgentDef.buildArgs('', [], ['D:/assets'], {}, { standingRulesDir: rulesDir });
  assert.deepEqual(normal.slice(normal.indexOf('--add-dir')), [
    '--add-dir', 'D:/assets', '--add-dir', rulesDir, ANTIGRAVITY_SKIP_PERMISSIONS_FLAG,
  ]);
  const readOnly = antigravityAgentDef.buildArgs('', [], ['D:/assets'], {}, { readOnlyTurn: true, standingRulesDir: rulesDir });
  assert.deepEqual(readOnly.filter((_arg, i) => readOnly[i - 1] === '--add-dir'), [rulesDir]);
  assert.equal(readOnly.includes(ANTIGRAVITY_READ_ONLY_SETTINGS), true);
});

test('a CLI without --add-dir gets no standing rules folder', () => {
  agentCapabilities.set('antigravity', { ...ALL_CAPS, addDir: false });
  const args = antigravityAgentDef.buildArgs('', [], [], {}, { standingRulesDir: 'C:/rules' });
  assert.equal(args.includes('--add-dir'), false);
});

test('a read-only turn on a build without --settings is refused instead of run unguarded', () => {
  agentCapabilities.set('antigravity', { ...ALL_CAPS, settings: false });
  assert.throws(() => antigravityAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true }), /read-only/);
});

test('without a capability probe a normal turn does not skip permissions', () => {
  const args = antigravityAgentDef.buildArgs('', [], [], {}, {});
  assert.equal(args.includes(ANTIGRAVITY_SKIP_PERMISSIONS_FLAG), false);
});

test('agy models output becomes the account model list after the default', () => {
  const models = parseAntigravityModels([
    'Fetching available models...',
    'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
    'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
    'claude-sonnet-5-5\tClaude Sonnet 5.5',
    'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
    '',
  ].join('\r\n'));
  assert.deepEqual(models?.map((model) => [model.id, model.label]), [
    ['default', models?.[0]?.label],
    ['gemini-3.8-flash-low', 'Gemini 3.8 Flash (Low)'],
    ['claude-sonnet-5-5-high', 'Claude Sonnet 5.5 (High)'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
  ]);
  // An empty list hides the Thinking picker; no list falls back to the agent's.
  assert.deepEqual(models?.map((model) => model.reasoningOptions), [undefined, [], [], undefined]);
  assert.equal(parseAntigravityModels('Fetching available models...\n'), null);
});

test('recorded reply: session id, text once, usage at the end', () => {
  const events = replay('reply-only.stdout.ndjson');
  assert.deepEqual(events[0], { type: 'status', label: 'initializing', sessionId: 'f0b89387-90dd-4607-80cd-53fe1ce79c40' });
  assert.equal(text(events), 'OK\n');
  assert.deepEqual(events.at(-1), {
    type: 'usage',
    usage: { input_tokens: 14900, output_tokens: 1, thought_tokens: 0, cached_read_tokens: 0 },
  });
  assert.equal(events.some((event) => event.type === 'raw' || event.type === 'error'), false);
});

test('recorded tools: a write becomes a Write card and a refused command a failed Bash card', () => {
  const events = replay('write-and-denied-command.stdout.ndjson');
  const uses = events.filter((event) => event.type === 'tool_use');
  assert.deepEqual(uses.map((event) => event.name), ['Write', 'Bash']);
  assert.equal((uses[0]!.input as Event).file_path, 'C:\\work\\game\\hello.txt');
  assert.deepEqual(uses[1]!.input, { command: 'dir' });
  const results = events.filter((event) => event.type === 'tool_result');
  assert.deepEqual(results.map((event) => [event.toolUseId, event.isError]), [
    [uses[0]!.id, false],
    [uses[1]!.id, true],
  ]);
  assert.match(String(results[1]!.content), /denied permission to run command/);
});

// The frames agy 1.6.4 wrote on 2026-12-27 with a scripted model server. It reports a worker's
// start twice and its end never; the turn itself ends only after its workers have.
test('a worker is one row that runs until the turn it belongs to is over', () => {
  const step = (state: string, workers = ['checker']) => ({ event: 'step_update', step_update: {
    conversation_id: 'c', step_index: 4, state, step_type: 'subagent',
    subagent_info: { subagents: workers.map((role) => ({ role, type_name: 'self' })) },
  } });
  const run = (...frames: object[]) => {
    const events: Event[] = [];
    const handler = createJsonEventStreamHandler('antigravity', (event) => events.push(event));
    handler.feed(frames.map((frame) => `${JSON.stringify(frame)}\n`).join(''));
    handler.flush();
    return events.filter((event) => String(event.type).startsWith('tool_'));
  };
  const started = { type: 'tool_in_flight', id: 'c:4:0', name: 'Task', input: { description: 'checker' } };
  const running = run(step('ACTIVE'), step('DONE'));
  assert.equal(running.length, 1);
  assert.deepEqual({ ...running[0], startedAt: undefined }, { ...started, startedAt: undefined });

  const over = run(step('ACTIVE'), step('DONE'), { event: 'result', result: { status: 'SUCCESS', response: 'ok', usage: {} } });
  assert.deepEqual(over.slice(1), [
    { type: 'tool_use', id: 'c:4:0', name: 'Task', input: { description: 'checker' } },
    { type: 'tool_result', toolUseId: 'c:4:0', content: 'completed', isError: false },
  ]);
  assert.deepEqual(run(step('ACTIVE'), step('ERROR')).at(-1), { type: 'tool_result', toolUseId: 'c:4:0', content: 'failed', isError: true });
  assert.deepEqual(run(step('ACTIVE', ['art', 'checker'])).map((event) => event.id), ['c:4:0', 'c:4:1']);
});

test('recorded plan step list becomes a Todos card', () => {
  const events: Event[] = [];
  const handler = createJsonEventStreamHandler('antigravity', (event) => events.push(event));
  handler.feed(`${JSON.stringify({
    event: 'step_update',
    step_update: {
      conversation_id: 'c', step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'update_steps',
      tool_info: { name: 'update_steps', parameters: { steps: [
        { status: 'done', title: 'Create implementation plan' },
        { status: 'in_progress', title: 'Wait for user approval' },
        { status: 'pending', title: 'Create plan-leak.txt' },
      ] }, output: 'OK' },
    },
  })}\n`);
  assert.deepEqual(events[0], {
    type: 'tool_use',
    id: 'c:2',
    name: 'TodoWrite',
    input: { todos: [
      { content: 'Create implementation plan', status: 'completed' },
      { content: 'Wait for user approval', status: 'in_progress' },
      { content: 'Create plan-leak.txt', status: 'pending' },
    ] },
  });
});

test('recorded deny rule: write and edit attempts end as failed cards and the project is untouched', () => {
  for (const name of ['write-denied-by-rule.stdout.ndjson', 'edit-denied-by-rule.stdout.ndjson']) {
    const events = replay(name);
    const failed = events.filter((event) => event.type === 'tool_result' && event.isError === true);
    assert.equal(failed.length, 1, name);
    assert.match(String(failed[0]!.content), /Permission denied for write_file/, name);
  }
  const edit = replay('edit-denied-by-rule.stdout.ndjson');
  assert.deepEqual(edit.filter((event) => event.type === 'tool_use').map((event) => event.name), ['Read', 'Edit']);
});

test('recorded resume keeps the same conversation id', () => {
  const events = replay('resumed-conversation.stdout.ndjson');
  assert.equal(events[0]!.sessionId, '6bc88e68-f649-4758-bd64-b97cae6db76d');
  assert.equal(text(events), 'hello.txt\n');
});

// The connection to the model broke inside a reply. agy closes that reply as an error, asks the
// model again and gets the whole reply a second time (bench round r1: five planning replies).
for (const [name, failedAttempts] of [
  ['v1.6.5-connection-lost-mid-card', 1],
  ['v1.6.5-connection-lost-after-card', 1],
  ['v1.6.5-connection-lost-and-refused', 3],
] as const) {
  test(`recorded lost connection (${name}): the reply it broke is taken back once the next one begins`, () => {
    const events = replay(`${name}.stdout.ndjson`);
    const restart = events.findIndex((event) => event.type === 'reply_restarted');
    const lost = text(events.slice(0, restart));
    assert.match(lost, /First try/);
    assert.deepEqual(events[restart], { type: 'reply_restarted', chars: lost.length });
    assert.equal(events.filter((event) => event.type === 'reply_restarted').length, 1);
    const result = fixture(`${name}.stdout.ndjson`).trim().split('\n').map((line) => JSON.parse(line)).at(-1).result;
    assert.equal(text(events.slice(restart)), result.response);
    // While it waits, the chat says that the agent is reconnecting, as for Codex.
    assert.deepEqual(
      events.slice(0, restart).filter((event) => event.label === 'agent_reconnecting').map((event) => event.detail),
      Array.from({ length: failedAttempts }, (_, index) => `${index + 1}/8`),
    );
  });
}

test('a connection that never comes back keeps what was written and ends in an error', () => {
  const events = replay('v1.6.5-connection-never-back.stdout.ndjson');
  assert.match(text(events), /^Step 1 of 5: Gameplay\n\nFirst try/);
  assert.equal(events.some((event) => event.type === 'reply_restarted'), false);
  assert.equal(events.filter((event) => event.label === 'agent_reconnecting').at(-1)!.detail, '8/8');
  assert.match(String(events.find((event) => event.type === 'error')!.message), /network issue/);
});

test('recorded failures (agy 1.3.1) surface their error text', () => {
  const quota = replay('v1.3.1-quota-exhausted.stdout.ndjson').filter((event) => event.type === 'error');
  assert.equal(quota.length, 1);
  assert.match(String(quota[0]!.message), /Individual quota reached/);
  const signedOut = replay('v1.3.1-signed-out.stdout.ndjson').filter((event) => event.type === 'error');
  assert.deepEqual(signedOut.map((event) => event.message), ['authentication failed or timed out']);
});

test('the prompt names update_steps as the plan tool', () => {
  assert.match(planToolNoteForRuntime('antigravity', 'json-event-stream') ?? '', /`update_steps`/);
});
