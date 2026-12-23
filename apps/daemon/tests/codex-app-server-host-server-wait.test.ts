import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachCodexAppServerSession } from '../src/agent-protocol/codex-app-server/session.js';

/**
 * codex connects MCP servers in the background and begins a turn without the ones that are
 * still connecting. With 14 servers in the user's own Codex settings, OpenPixo's planning tool
 * came up after the model had already told the user it could not draw the style samples
 * (first-games run, 2026-12-23).
 */
const PLAN = 'openpixo_pixo_plan';

type Frame = Record<string, any>;

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  written = '';
  stdinEnded = 0;
  stdin = {
    write: (chunk: string, cb?: () => void) => { this.written += chunk; cb?.(); return true; },
    end: () => { this.stdinEnded += 1; },
    destroyed: false,
  };
  say(frame: Frame) { this.stdout.emit('data', `${JSON.stringify(frame)}\n`); }
  sent(method: string): Frame | undefined {
    return this.written.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Frame).find((frame) => frame.method === method);
  }
  server(name: string, status: string) {
    this.say({ method: 'mcpServer/startupStatus/updated', params: { threadId: 'th-1', name, status, error: null } });
  }
}

function openThread(overrides: Record<string, unknown> = {}) {
  const child = new FakeChild();
  const session = attachCodexAppServerSession({
    child: child as any, prompt: 'plan my game', cwd: '/workspace', sandboxMode: 'read-only',
    config: { mcp_servers: { [PLAN]: { enabled: true, command: 'node' } } },
    awaitMcpServer: PLAN, onAgentEvent: () => {}, ...overrides,
  });
  child.say({ id: child.sent('initialize')?.id, result: { userAgent: 'codex/0.160.0' } });
  child.say({ id: (child.sent('thread/start') ?? child.sent('thread/resume'))?.id, result: { thread: { id: 'th-1' } } });
  return { child, session };
}

describe('a codex turn that needs the host\'s own tool server', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts once that server is ready, whatever the user\'s own servers do', () => {
    const { child } = openThread();
    child.server('unity', 'starting');
    child.server(PLAN, 'starting');
    child.server('unity', 'ready');
    expect(child.sent('turn/start')).toBeUndefined();
    child.server(PLAN, 'ready');
    expect(child.sent('turn/start')?.params.input[0].text).toBe('plan my game');
  });

  it('starts at once when the server came up before the thread answered', () => {
    const child = new FakeChild();
    attachCodexAppServerSession({ child: child as any, prompt: 'plan my game', cwd: '/workspace', sandboxMode: 'read-only', awaitMcpServer: PLAN, onAgentEvent: () => {} });
    child.say({ id: child.sent('initialize')?.id, result: { userAgent: 'codex/0.160.0' } });
    child.server(PLAN, 'ready');
    child.say({ id: child.sent('thread/start')?.id, result: { thread: { id: 'th-1' } } });
    expect(child.sent('turn/start')).toBeDefined();
  });

  it.each(['failed', 'cancelled'])('starts without the tool when the server %s', (status) => {
    const { child } = openThread();
    child.server(PLAN, 'starting');
    child.server(PLAN, status);
    expect(child.sent('turn/start')).toBeDefined();
  });

  it('waits on a resumed thread too', () => {
    const { child } = openThread({ resumeSessionId: 'th-1' });
    child.server(PLAN, 'starting');
    expect(child.sent('turn/start')).toBeUndefined();
    child.server(PLAN, 'ready');
    expect(child.sent('turn/start')).toBeDefined();
  });

  it('gives up on a server that never settles', () => {
    const { child } = openThread();
    child.server(PLAN, 'starting');
    vi.advanceTimersByTime(29_000);
    expect(child.sent('turn/start')).toBeUndefined();
    vi.advanceTimersByTime(1_000);
    expect(child.sent('turn/start')).toBeDefined();
  });

  it('barely waits for a codex that reports no server status at all', () => {
    const { child } = openThread();
    vi.advanceTimersByTime(3_000);
    expect(child.sent('turn/start')).toBeDefined();
  });

  it('never starts a turn the user stopped while it waited', () => {
    const { child, session } = openThread();
    child.server(PLAN, 'starting');
    session.abort();
    child.server(PLAN, 'ready');
    vi.advanceTimersByTime(60_000);
    expect(child.sent('turn/start')).toBeUndefined();
    expect(child.stdinEnded).toBe(1);
  });

  it('does not wait on a turn without a host server', () => {
    const { child } = openThread({ awaitMcpServer: undefined });
    expect(child.sent('turn/start')).toBeDefined();
  });
});
