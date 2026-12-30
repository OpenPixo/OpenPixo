import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../../src/server.js';
import {
  type StartedServer,
  TEST_BUDGET_MS,
  clearTelemetryEnv,
  createChatProject,
  putConfig,
  restoreEnv,
  sendRunAndWait,
  snapshotEnv,
  writeFakeStreamingAgent,
} from '../first-visible-output-harness.js';

/*
 * The connection to the model breaks inside a reply, agy asks again and the model writes the whole
 * reply a second time (bench round r1, 2026-12-29: the planning step stood in the chat twice, once
 * cut off in the middle of its card). A real daemon plays agy's recorded output and must keep the
 * step once, in the saved message and in what it sends to the window.
 */
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'antigravity-cli-recordings');

type Sent = { type?: string; delta?: string; chars?: number; title?: string };
type Saved = { content: string; events: Array<{ kind: string; text?: string }> };

const step = (index: number, state: string, text_delta?: string, step_type = 'agent_response') => ({
  event: 'step_update',
  step_update: { conversation_id: 'c', step_index: index, state, step_type, ...(text_delta === undefined ? {} : { text_delta }) },
});
const jsonl = (frames: object[]) => frames.map((frame) => `${JSON.stringify(frame)}\n`).join('');

describe('a reply the agent lost and wrote again', () => {
  const originalEnv = snapshotEnv();
  let started: StartedServer;
  let binDir: string;

  beforeAll(async () => {
    binDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-lost-connection-'));
    clearTelemetryEnv();
    started = (await startServer({ port: 0, returnServer: true })) as StartedServer;
  }, TEST_BUDGET_MS);

  afterAll(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) await new Promise<void>((resolve) => started.server.close(() => resolve()));
    await rm(binDir, { force: true, recursive: true });
  });

  afterEach(() => restoreEnv(originalEnv));

  /** One turn of an agent that prints `output`: what was saved, and what the window was sent. */
  async function turn(name: string, output: string): Promise<{ saved: Saved; sent: Sent[] }> {
    const bin = await writeFakeStreamingAgent(binDir, name, `
  process.stdout.write(${JSON.stringify(output)});
  finishTurn();`);
    await putConfig(started.url, { agentId: 'antigravity', agentCliEnv: { antigravity: { AGY_BIN: bin } } });
    const conversation = await createChatProject(started.url, name);
    const { created, run } = await sendRunAndWait(started.url, conversation, 'Make me a cozy fishing game.');
    expect(run.status).toBe('succeeded');
    const messages = await (await fetch(
      `${started.url}/api/projects/${conversation.projectId}/conversations/${conversation.conversationId}/messages`,
    )).json() as { messages: Array<Saved & { id: string }> };
    const stream = await (await fetch(`${started.url}/api/runs/${run.id}/events`)).text();
    const sent = stream.split('\n\n')
      .filter((frame) => /^event: agent$/mu.test(frame))
      .map((frame) => JSON.parse(/^data: (.*)$/mu.exec(frame)![1]!) as Sent);
    return { saved: messages.messages.find((message) => message.id === created.assistantMessageId)!, sent };
  }

  const savedText = (saved: Saved) => saved.events.filter((event) => event.kind === 'text').map((event) => event.text).join('');
  const shownText = (sent: Sent[]) => sent.reduce((text, event) => (
    event.type === 'text_delta' ? text + event.delta
      : event.type === 'reply_restarted' ? text.slice(0, text.length - event.chars!)
        : text
  ), '');

  it.each([
    'v1.6.5-connection-lost-mid-card',
    'v1.6.5-connection-lost-after-card',
    'v1.6.5-connection-lost-and-refused',
  ])('%s: the step is kept once', async (name) => {
    const recording = await readFile(path.join(FIXTURES, `${name}.stdout.ndjson`), 'utf8');
    const reply = (JSON.parse(recording.trim().split('\n').at(-1)!) as { result: { response: string } }).result.response;
    const { saved, sent } = await turn(name, recording);
    // Blank lines at the end of a card are no part of the step.
    expect(saved.content.trimEnd()).toBe(reply.trimEnd());
    expect(savedText(saved).trimEnd()).toBe(reply.trimEnd());
    expect(shownText(sent).trimEnd()).toBe(reply.trimEnd());
  }, TEST_BUDGET_MS);

  it('keeps what the agent said before the lost reply, and lets no half marker through', async () => {
    const { saved, sent } = await turn('before-and-after', jsonl([
      step(1, 'ACTIVE', 'I read your four pictures.\n\n'),
      step(1, 'DONE'),
      // Broken off inside a marker the daemon holds back until it is complete.
      step(2, 'ACTIVE', '<pixo-title>Night shop</pixo-title>Step 1 of 5: Gamep'),
      step(2, 'ACTIVE', 'lay\n\n<pixo-next key="x" val'),
      step(2, 'ERROR'),
      step(3, 'DONE', undefined, 'error_message'),
      step(4, 'ACTIVE', '<pixo-title>Night shop</pixo-title>Step 1 of 5: Gameplay\n\n'),
      step(4, 'DONE', 'You run a shop at night.'),
    ]));
    const reply = 'I read your four pictures.\n\nStep 1 of 5: Gameplay\n\nYou run a shop at night.';
    expect(saved.content).toBe(reply);
    expect(savedText(saved)).toBe(reply);
    expect(shownText(sent)).toBe(reply);
  }, TEST_BUDGET_MS);
});
