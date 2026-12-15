import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchChatRunStatus, reattachDaemonRun } from '../../src/providers/daemon';
import { waitForLocalService } from '../../src/runtime/startup-health';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('recovering the local service', () => {
  it('retries unavailable health reads with bounded backoff', async () => {
    vi.useFakeTimers();
    const read = vi.fn().mockResolvedValue(false);
    const alive = waitForLocalService(read, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(249);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await alive).toBe(false);
    expect(read).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops probing after recovery or unmount', async () => {
    vi.useFakeTimers();
    const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    const controller = new AbortController();
    const alive = waitForLocalService(read, controller.signal);
    await vi.advanceTimersByTimeAsync(250);
    expect(await alive).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValue(false);
    const retrying = waitForLocalService(read, controller.signal);
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    expect(await retrying).toBe(false);
    expect(read).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not invent a terminal failure on transport exhaustion', async () => {
    vi.useFakeTimers();
    const read = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', read);
    const onRunStatus = vi.fn();
    const onError = vi.fn();
    const onReconnect = vi.fn();
    const waiting = reattachDaemonRun({
      runId: 'r1', signal: new AbortController().signal, onRunStatus,
      handlers: { onDelta: vi.fn(), onAgentEvent: vi.fn(), onDone: vi.fn(), onError, onReconnect },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await waiting;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onReconnect).toHaveBeenCalledWith(expect.objectContaining({ phase: 'exhausted' }));
    expect(onRunStatus).not.toHaveBeenCalledWith('failed');
    expect(read.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('distinguishes an authoritative missing run from a proxy outage', async () => {
    const onMissing = vi.fn();
    const read = vi.fn()
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND' } }, { status: 502 }))
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 }));
    vi.stubGlobal('fetch', read);
    for (let i = 0; i < 3; i++) expect(await fetchChatRunStatus('r1', { onMissing })).toBeNull();
    expect(onMissing).not.toHaveBeenCalled();
    expect(await fetchChatRunStatus('r1', { onMissing })).toBeNull();
    expect(onMissing).toHaveBeenCalledTimes(1);
    expect(read.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });
});
