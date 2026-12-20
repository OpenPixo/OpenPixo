import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { startServer } from '../../src/server.js';
import {
  ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE,
  ANTIGRAVITY_STANDING_RULE_FILE,
  antigravityStandingRulesDir,
} from '../../src/runtimes/antigravity-standing-rules.js';
import {
  type StartedServer,
  TEST_BUDGET_MS,
  clearTelemetryEnv,
  createChatProject,
  putConfig,
  readAssistantMessage,
  restoreEnv,
  sendRunAndWait,
  snapshotEnv,
  writeFakeStreamingAgent,
} from '../first-visible-output-harness.js';

/*
 * The run path end to end: a real daemon starts a fake agy, which reports the
 * argv it got. The turn must hand agy its standing rules folder in daemon data
 * (docs/agent-adapters.md, "Instructions that survive compaction"), with the
 * rule and the complete instructions already written.
 */
describe('an Antigravity run gets its standing rules folder', () => {
  const originalEnv = snapshotEnv();
  let started: StartedServer | null = null;
  let binDir: string | null = null;

  afterEach(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) await new Promise<void>((resolve) => started?.server.close(() => resolve()));
    started = null;
    if (binDir) await rm(binDir, { force: true, recursive: true });
    binDir = null;
    restoreEnv(originalEnv);
  });

  it('passes the conversation\'s rules folder with --add-dir after writing both files', async () => {
    binDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-standing-run-'));
    const bin = await writeFakeStreamingAgent(binDir, 'agy-argv', `
  emitText(JSON.stringify(argv));
  finishTurn();`);
    clearTelemetryEnv();
    started = (await startServer({ port: 0, returnServer: true })) as StartedServer;
    await putConfig(started.url, { agentId: 'antigravity', agentCliEnv: { antigravity: { AGY_BIN: bin } } });
    const conversation = await createChatProject(started.url, 'standing-rules');
    const { created, run } = await sendRunAndWait(started.url, conversation, 'add a title screen');
    expect(run.status).toBe('succeeded');

    const argv = JSON.parse(await readAssistantMessage(started.url, conversation, created.assistantMessageId as string)) as string[];
    const expected = antigravityStandingRulesDir({
      dataDir: process.env.PIXO_DATA_DIR!, projectId: conversation.projectId, conversationId: conversation.conversationId,
    });
    expect(expected).not.toBeNull();
    const addDirs = argv.filter((_arg, i) => argv[i - 1] === '--add-dir');
    expect(addDirs).toContain(expected);

    const rule = await readFile(path.join(expected!, ANTIGRAVITY_STANDING_RULE_FILE), 'utf8');
    expect(rule.startsWith('---\ntrigger: always_on\n---\n')).toBe(true);
    expect(rule).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" <command>');
    const instructions = await readFile(path.join(expected!, ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE), 'utf8');
    expect(instructions).toContain('# OpenPixo game development workbench');
    expect(instructions).toContain('## Runtime tool environment');
  }, TEST_BUDGET_MS);
});
