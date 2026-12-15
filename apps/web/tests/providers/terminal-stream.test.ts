import { afterEach, describe, expect, it, vi } from 'vitest';
import { TERMINAL_SESSION_HEADER } from '@openpixo/contracts';
import { forgetTerminal, rememberTerminal, terminalHeaders, TerminalStream } from '../../src/providers/terminal-stream';

describe('terminal stream capability', () => {
  afterEach(() => {
    forgetTerminal('project', 'session');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends the session secret only in a private header and resumes from the last received event', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', { CONNECTING: 0, OPEN: 1, CLOSED: 2 });
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('id: 8\nevent: data\ndata: {"data":"sentinel"}\n\n'))
      .mockResolvedValueOnce(new Response('id: 9\nevent: exit\ndata: {"code":0}\n\n'));
    vi.stubGlobal('fetch', fetch);
    rememberTerminal('project', 'session', new Response(null, { headers: { [TERMINAL_SESSION_HEADER]: 'private' } }));
    const stream = new TerminalStream('/stream', 'project', 'session');
    const data = vi.fn();
    stream.addEventListener('data', data);
    const retry = new Promise<void>(resolve => stream.addEventListener('error', () => resolve(), { once: true }));
    const done = new Promise<void>(resolve => stream.addEventListener('exit', () => { stream.close(); resolve(); }));
    await retry;
    expect(data).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2_000);
    await done;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toBe('/stream');
    expect(fetch.mock.calls[1]?.[1]?.headers).toMatchObject({ [TERMINAL_SESSION_HEADER]: 'private', 'Last-Event-ID': '8' });
    expect(stream.readyState).toBe(2);
  });

  it('coalesces the renewal for a reloaded tab and forgets denials', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { headers: { [TERMINAL_SESSION_HEADER]: 'renewed' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(terminalHeaders('project', 'session')).rejects.toThrow();
    const headers = await Promise.all([terminalHeaders('project', 'session'), terminalHeaders('project', 'session')]);
    expect(headers).toEqual(Array(2).fill({ [TERMINAL_SESSION_HEADER]: 'renewed' }));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
