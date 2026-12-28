/**
 * agent 派出去的子代理在聊天里长什么样。
 *
 * 子代理自己的命令不进这条事件流,所以它画的图没有「哪条命令做的」可认。以前那条规矩是
 * 「只有它在跑就归它」—— 主 agent 同时在跑构建,图就挂到构建那一行名下了。
 */
import { describe, expect, it } from 'vitest';
import type { PersistedAgentEvent, ProjectMediaTask } from '@openpixo/contracts';
import { buildTurnBlocks } from '../../../src/runtime/chat/build-turn-blocks';
import type { ExecutionShell, ImageRow, ShellItem, ToolRow } from '../../../src/runtime/chat/contract';
import { workerCallOf } from '../../../src/runtime/chat/host-calls';
import { deriveRunStatusLine } from '../../../src/runtime/chat/run-status';

const T = 1_798_400_000_000;
const use = (id: string, name: string, input: unknown, at = T): PersistedAgentEvent => ({ kind: 'tool_use', id, name, input, startedAt: at } as PersistedAgentEvent);
const done = (id: string, at: number, content = 'completed'): PersistedAgentEvent => ({ kind: 'tool_result', toolUseId: id, content, isError: false, completedAt: at } as PersistedAgentEvent);
const picture = (taskId: string, startedAt: number, over: Partial<ProjectMediaTask> = {}): ProjectMediaTask => ({
  runId: 'run', taskId, surface: 'image', status: 'running', startedAt, endedAt: null, elapsed: 0, progress: [], progressCount: 0, ...over,
});
const ART = { description: 'art', threadId: 'child', status: 'running' };
const CHECKER = { description: 'checker', threadId: 'child-2', status: 'running' };

/** 执行记录里的行,按出现顺序:工具行记 id,生图行记它的图 */
function rows(events: PersistedAgentEvent[], mediaTasks: ProjectMediaTask[] = []): string[] {
  const out: string[] = [];
  const visit = (items: readonly ShellItem[]): void => {
    for (const item of items) {
      if (item.kind === 'todo') visit(item.segment.items);
      else if (item.kind === 'image') out.push(`${(item as ImageRow).id}:${(item as ImageRow).total}`);
      else if (item.kind === 'tool') out.push((item as ToolRow).id);
    }
  };
  for (const block of buildTurnBlocks({ events, mediaTasks, runStatus: 'running', nowMs: T + 120_000 })) if (block.kind === 'shell') visit((block as ExecutionShell).items);
  return out;
}

describe('which worker a call starts', () => {
  it.each([
    ['Codex', 'Task', ART, 'art'],
    ['Antigravity', 'Task', { description: 'checker' }, 'checker'],
    ['the second one of a Codex conversation', 'Task', { description: 'checker_2' }, 'checker'],
    ['Claude Code', 'Agent', { description: 'Draw the fox', prompt: 'Run `pixo game worker art` and follow it. Then…' }, 'art'],
    ['OpenCode', 'task', { description: 'Play it', prompt: 'Run `"$PIXO_NODE_BIN" "$PIXO_BIN" game worker checker` and follow it.' }, 'checker'],
  ])('%s', (_agent, name, input, role) => {
    expect(workerCallOf(name, input)).toMatchObject({ kind: 'worker', role });
  });

  it('knows a sub-agent of the agent\'s own from the two jobs, and to-do tools from both', () => {
    expect(workerCallOf('Agent', { description: 'Look up the API', prompt: 'Search' })).toEqual({ kind: 'worker', role: null, label: 'Look up the API' });
    // OpenCode says what a call is for only once it is over.
    expect(workerCallOf('task', {})).toEqual({ kind: 'worker', role: null, label: '' });
    expect(workerCallOf('TaskCreate', { description: 'art' })).toBeNull();
    expect(workerCallOf('Bash', { command: 'pixo game worker art' })).toBeNull();
  });
});

describe('the pictures a worker draws', () => {
  const build = (at: number) => use('build', 'Bash', { command: 'npm run build' }, at);

  it('stand under the worker, not under a command the main agent runs meanwhile', () => {
    const events = [use('art', 'Task', ART), build(T + 1_000)];
    expect(rows(events, [picture('a', T + 2_000), picture('b', T + 2_500)])).toEqual(['art', 'art#media:2', 'build']);
  });

  it('stay there after the worker is done, and later ones go to the command that made them', () => {
    const events = [use('art', 'Task', ART), done('art', T + 10_000), build(T + 11_000)];
    expect(rows(events, [picture('a', T + 2_000, { status: 'done', endedAt: T + 9_000, file: { name: 'public/fox.png' } }), picture('b', T + 12_000)]))
      .toEqual(['art', 'art#media:1', 'build', 'build#media:1']);
  });

  it('never go to the checker, and are not guessed between two workers nobody has named yet', () => {
    expect(rows([use('art', 'Task', ART), use('play', 'Task', CHECKER)], [picture('a', T + 2_000)])).toEqual(['art', 'art#media:1', 'play']);
    expect(rows([use('play', 'Task', CHECKER), build(T + 1_000)], [picture('a', T + 2_000)])).toEqual(['play', 'build', 'build#media:1']);
    expect(rows([use('t1', 'task', {}), use('t2', 'task', {})], [picture('a', T + 2_000)])).toEqual(['t1', 't2', 'media-task:a:1']);
  });
});

describe('the status line while a worker runs', () => {
  const line = (events: PersistedAgentEvent[], mediaTasks: ProjectMediaTask[] = []) =>
    deriveRunStatusLine({ latest: { runStatus: 'running', events }, streaming: true, mediaTasks }).activity;

  it('says what the main agent does, and the worker\'s job when it does nothing itself', () => {
    const checker = use('play', 'Task', CHECKER);
    expect(line([checker, use('edit', 'Edit', { file_path: 'src/main.ts' })])).toBe('coding');
    expect(line([checker, { kind: 'text', text: 'The checker is playing.' } as PersistedAgentEvent])).toBe('testing');
    expect(line([use('art', 'Task', ART)], [picture('a', T)])).toBe('generating');
    expect(line([checker, done('play', T + 5_000), { kind: 'text', text: 'Two problems.' } as PersistedAgentEvent])).toBe('replying');
  });
});
