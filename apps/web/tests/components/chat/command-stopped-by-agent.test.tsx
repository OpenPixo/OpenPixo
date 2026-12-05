// @vitest-environment jsdom
/**
 * A background command the agent stopped itself reads "stopped", not "failed".
 *
 * 暗影锻炉 build (2026-12-05): codex started `pnpm.cmd dev` for its own checks
 * and stopped it with Ctrl+C at the end of the stage. The dev server exited
 * non-zero, so the chat showed 「pnpm.cmd dev 失败 9m 14s」 right above the
 * stage report, and the user reads that the game does not start. The daemon
 * now marks such a result `stoppedByAgent` (and not `isError`); the row says
 * 「已停止」 in the neutral style and carries no failure mark.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { PersistedAgentEvent } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import { ToolRow } from '../../../src/components/chat/primitives/ToolRow';
import { buildTurnBlocks } from '../../../src/runtime/chat/build-turn-blocks';
import type { ToolRow as ToolRowData, TurnBlock } from '../../../src/runtime/chat/contract';

afterEach(cleanup);

const COMMAND = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command \'pnpm.cmd dev\'';

const events = (result: Record<string, unknown>): PersistedAgentEvent[] => ([
  { kind: 'tool_use', id: 'exec-2088c929', name: 'Bash', input: { command: COMMAND }, startedAt: 1_000 },
  {
    kind: 'tool_result',
    toolUseId: 'exec-2088c929',
    content: '\n> shadow-forge@0.1.0 dev\n> vite --host 127.0.0.1\n\n  VITE v7.1.12  ready in 980 ms\n',
    completedAt: 1_000 + 554_000,
    ...result,
  },
] as unknown as PersistedAgentEvent[]);

function rowsOf(blocks: TurnBlock[]): ToolRowData[] {
  const out: ToolRowData[] = [];
  const walk = (items: readonly unknown[]): void => {
    for (const item of items) {
      const node = item as { kind?: string; items?: readonly unknown[]; segment?: { items?: readonly unknown[] } };
      if (node.kind === 'tool') out.push(item as ToolRowData);
      if (node.items) walk(node.items);
      if (node.segment?.items) walk(node.segment.items);
    }
  };
  walk(blocks as unknown as readonly unknown[]);
  return out;
}

function devServerRow(result: Record<string, unknown>): ToolRowData {
  const row = rowsOf(buildTurnBlocks({ events: events(result), runStatus: 'succeeded', nowMs: 600_000 }))
    .find((candidate) => candidate.id === 'exec-2088c929');
  if (!row) throw new Error('fixture: no command row');
  return row;
}

describe('a command the agent stopped itself', () => {
  it('is a stopped row, not a failed one', () => {
    const row = devServerRow({ isError: false, stoppedByAgent: true });
    expect(row.failed).toBe(false);
    expect(row.stopped).toBe(true);
  });

  it('reads 已停止 and never 失败', () => {
    render(<I18nProvider initial="zh-CN"><ToolRow row={devServerRow({ isError: false, stoppedByAgent: true })} /></I18nProvider>);
    expect(screen.getByText('已停止')).toBeTruthy();
    expect(screen.queryByText('失败')).toBeNull();
  });

  it('leaves a real failure a failure', () => {
    const row = devServerRow({ isError: true });
    expect(row.failed).toBe(true);
    expect(row.stopped).toBeFalsy();
  });
});
