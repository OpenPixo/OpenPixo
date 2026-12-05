import { describe, expect, it } from 'vitest';
import { createCodexAppServerNormalizer } from '../src/agent-protocol/codex-app-server/normalize.js';
import { daemonAgentPayloadToPersistedAgentEvent } from '../src/runtimes/chat-run-messages.js';

/**
 * A background command the agent stops itself is not a failed command.
 *
 * 暗影锻炉 build, 2026-12-05 (codex app-server, Windows): stage 3 started
 * `pnpm.cmd dev` as a unified-exec session (process 80655), used it for its own
 * browser checks, and at the end of the stage stopped it with
 * `write_stdin({ session_id: 80655, chars: "\u0003" })`. Codex then completed
 * the command item with `status: "failed"`, `exitCode: 1` - Ctrl+C makes the
 * dev server exit non-zero - and the chat showed 「pnpm.cmd dev 失败 9m 14s」
 * right under "all checks passed".
 *
 * The app-server reports every stdin write to a running command as
 * `item/commandExecution/terminalInteraction` (`itemId`, `processId`, `stdin`).
 * A command that received Ctrl+C from the agent and then ended non-zero ended
 * because the agent stopped it: its result is not an error and carries
 * `stoppedByAgent`, so the chat can say "stopped" in a neutral style. A command
 * that fails on its own, or after other input, still fails.
 */

type Ev = Record<string, unknown>;

const THREAD = { threadId: 't1', turnId: 'turn1' };
const CMD_ID = 'exec-2088c929-4e95-4059-9fbe-221ee2c26147';
const PROCESS_ID = '80655';
const COMMAND = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command \'pnpm.cmd dev\'';

function drive(frames: Array<{ method: string; params?: unknown }>) {
  const events: Ev[] = [];
  let clock = 1_796_437_718_580;
  const normalizer = createCodexAppServerNormalizer((ev) => events.push(ev), () => clock);
  for (const frame of frames) {
    normalizer.handleNotification(frame.method, frame.params ?? {});
    clock += 1_000;
  }
  return events;
}

const started = {
  method: 'item/started',
  params: {
    ...THREAD,
    item: {
      type: 'commandExecution', id: CMD_ID, command: COMMAND, cwd: 'C:\\game', processId: PROCESS_ID,
      commandActions: [], status: 'inProgress', aggregatedOutput: null, exitCode: null,
    },
  },
};

const stdin = (chars: string, itemId = CMD_ID) => ({
  method: 'item/commandExecution/terminalInteraction',
  params: { ...THREAD, itemId, processId: PROCESS_ID, stdin: chars },
});

const completed = (status: string, exitCode: number | null) => ({
  method: 'item/completed',
  params: {
    ...THREAD,
    item: {
      type: 'commandExecution', id: CMD_ID, command: COMMAND, cwd: 'C:\\game', processId: PROCESS_ID,
      commandActions: [], status, exitCode, durationMs: 553_452,
      aggregatedOutput: '\n> shadow-forge@0.1.0 dev\n> vite --host 127.0.0.1\n\n  VITE v7.1.12  ready in 980 ms\n',
    },
  },
});

const resultOf = (events: Ev[]) => events.find((ev) => ev.type === 'tool_result' && ev.toolUseId === CMD_ID);

describe('codex app-server: a command the agent stopped with Ctrl+C', () => {
  it('is reported as stopped by the agent, not as an error', () => {
    const result = resultOf(drive([started, stdin('\u0003'), completed('failed', 1)]));
    expect(result).toMatchObject({ isError: false, stoppedByAgent: true });
  });

  it('keeps the mark in the saved conversation', () => {
    const result = resultOf(drive([started, stdin('\u0003'), completed('failed', 1)]));
    expect(daemonAgentPayloadToPersistedAgentEvent(result)).toMatchObject({
      kind: 'tool_result', toolUseId: CMD_ID, isError: false, stoppedByAgent: true,
    });
  });

  it('is matched by process id when the interaction names another item', () => {
    const result = resultOf(drive([started, stdin('\u0003', 'call_4c23aecbeec54a58acb33aead2d19167'), completed('failed', 1)]));
    expect(result).toMatchObject({ isError: false, stoppedByAgent: true });
  });

  it('still fails when it fails on its own', () => {
    const result = resultOf(drive([started, completed('failed', 1)]));
    expect(result).toMatchObject({ isError: true });
    expect(result).not.toHaveProperty('stoppedByAgent');
  });

  it('still fails after input that is not an interrupt', () => {
    const result = resultOf(drive([started, stdin('q\n'), completed('failed', 1)]));
    expect(result).toMatchObject({ isError: true });
    expect(result).not.toHaveProperty('stoppedByAgent');
  });

  it('stays a plain success when it exits cleanly after Ctrl+C', () => {
    const result = resultOf(drive([started, stdin('\u0003'), completed('completed', 0)]));
    expect(result).toMatchObject({ isError: false });
    expect(result).not.toHaveProperty('stoppedByAgent');
  });
});
