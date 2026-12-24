/**
 * The planning tool is one MCP tool with an `action` field. On 2026-12-23 the first thing a new user
 * could open in the chat was therefore a list of rows named `mcp__openpixo_pixo_plan__plan`, one a
 * second while a style picture was drawn, and a refused read of a file said "Wrote CLAUDE.md".
 * The calls and answers below are from that turn (`gecko-heist`, Codex app-server 0.177.4).
 */
import { describe, expect, it } from 'vitest';
import type { PersistedAgentEvent, ProjectMediaTask } from '@openpixo/contracts';
import { buildTurnBlocks } from '../../../src/runtime/chat/build-turn-blocks';
import type { ExecutionShell, ShellItem } from '../../../src/runtime/chat/contract';
import { deriveRunStatusLine } from '../../../src/runtime/chat/run-status';
import { turnSkillIds } from '../../../src/runtime/chat/turn-skills';

const CODEX = 'mcp__openpixo_pixo_plan__plan';
let at = 0;
const call = (input: Record<string, string>, content: string, options: { name?: string; isError?: boolean } = {}): PersistedAgentEvent[] => {
  const id = `exec-${at += 1}`;
  return [
    { kind: 'tool_use', id, name: options.name ?? CODEX, input, startedAt: at * 1000 },
    { kind: 'tool_result', toolUseId: id, content, isError: options.isError ?? false, completedAt: at * 1000 + 300 },
  ];
};
const TASKS = ['e5ff7bef-a977-443e-9403-d79d27481421', 'cf16a3c4-9cdc-40ca-baa6-af6bacac0f7e'] as const;
const running = (id: string) => JSON.stringify({ taskId: id, status: 'running', startedAt: 1798024758095 });
const task = (id: string, n: number): ProjectMediaTask => ({
  taskId: id, runId: 'run', surface: 'image', status: 'done', startedAt: 3000 + n, endedAt: 9000, elapsed: 60_000, progress: [], progressCount: 1,
  file: { name: `concept/style-${n}.png` },
} as unknown as ProjectMediaTask);
const samples = TASKS.flatMap((id, index) => call({ action: 'concept', model: 'codex-image', path: `concept/style-${index + 1}.png`, prompt: 'gecko' }, running(id)));

const items = (events: PersistedAgentEvent[], mediaTasks?: ProjectMediaTask[]): ShellItem[] =>
  buildTurnBlocks({ events, runStatus: 'succeeded', ...(mediaTasks ? { mediaTasks } : {}) })
    .filter((block): block is ExecutionShell => block.kind === 'shell')
    .flatMap((shell) => [...shell.items, ...shell.segments.flatMap((segment) => segment.items)]);

describe('calls of the planning tool in the execution record', () => {
  it.each([['Codex', CODEX], ['Claude Code', 'mcp__pixo_plan__plan'], ['OpenCode', 'pixo_plan_plan']])('says a file was read, for %s', (_agent, name) => {
    const [row] = items(call({ action: 'read', path: 'src/openpixo-view.json' }, '{ "perspective": null }', { name }));
    expect(row).toMatchObject({ kind: 'tool', tool: 'read', failed: false, file: { label: 'openpixo-view.json' } });
  });

  it('does not say a refused read wrote the file', () => {
    const [row] = items(call({ action: 'read', path: '~/.claude/CLAUDE.md' }, 'Use a path relative to the game folder.', { isError: true }));
    expect(row).toMatchObject({ kind: 'tool', tool: 'read', failed: true, file: { label: 'CLAUDE.md' } });
  });

  it('names the skill an agent opened, in the record and under the reply', () => {
    const events = call({ action: 'read', path: '.pixo-skills/game-design-doc-fa506bfd80/references/first-minute.md' }, '# First minute');
    expect(items(events)[0]).toMatchObject({ kind: 'tool', action: { kind: 'skill', names: ['game-design-doc/first-minute'] } });
    expect(turnSkillIds(events)).toEqual(['game-design-doc/first-minute']);
  });

  it('shows style samples as pictures, without a row for each time the agent waited', () => {
    const waits = Array.from({ length: 30 }, (_, index) => call({ action: 'wait', id: TASKS[index % 2]! }, running(TASKS[index % 2]!))).flat();
    const rows = items([...samples, ...waits], TASKS.map((id, index) => task(id, index + 1)));
    expect(rows.map((row) => row.kind)).toEqual(['image']);
    expect(rows[0]).toMatchObject({ total: 2, done: 2, failed: 0 });
  });

  // A refused file name was shown as one failed picture without a word about why.
  it('shows why a sample was refused instead of a failed picture', () => {
    const why = 'Save the sample as concept/name.png. The name takes lowercase letters, numbers, - and _.';
    const asked = { action: 'concept', model: 'codex-image', path: 'concept/Style 1.png', prompt: 'gecko' };
    for (const content of [`tool call error: tool call failed for \`pixo_plan/plan\`\n\nCaused by:\n    Mcp error: -32000: ${why}`, `MCP error -32000: ${why}`]) {
      const [row] = items(call(asked, content, { isError: true }));
      expect(row).toMatchObject({ kind: 'tool', failed: true });
      expect(JSON.stringify(row)).toContain(why);
    }
    // The daemon's own answer and a slow request are about a picture that may exist.
    expect(items(call(asked, '{"error":{"code":"CODEX_IMAGE_NO_OUTPUT","message":"No image."}}', { isError: true }))[0]).toMatchObject({ kind: 'image', failed: 1 });
    expect(items(call(asked, 'MCP error -32000: That took too long. If a picture was being made, check it with wait.', { isError: true }))[0]).toMatchObject({ kind: 'image' });
  });

  it('never shows the name of the tool itself', () => {
    const rows = items([
      ...call({ action: 'styleGet' }, '{"styleId":"toon-3d"}'), ...call({ action: 'styleSet', id: 'toon-3d' }, '{"styleId":"toon-3d"}'),
      ...call({ action: 'list', path: 'concept' }, 'style-1.png'), ...call({ action: 'look', path: 'concept/style-1.png', question: 'Readable?' }, '[image]'),
      ...call({ action: 'planEdit', find: 'Three waves.', replace: 'Five waves.' }, '{"file":{"status":"changed"}}'),
      ...call({ action: 'someLaterAction' }, 'ok'),
    ]);
    expect(rows).toHaveLength(6);
    expect(rows[4]).toMatchObject({ kind: 'tool', failed: false, command: 'pixo game plan edit' });
    expect(JSON.stringify(rows)).not.toContain('pixo_plan');
  });

  it('says a picture is being made while the agent waits for one', () => {
    const [waiting] = call({ action: 'wait', id: TASKS[0] }, '');
    expect(deriveRunStatusLine({ latest: { runStatus: 'running', events: [...samples, waiting!] }, streaming: true }).activity).toBe('generating');
  });
});
