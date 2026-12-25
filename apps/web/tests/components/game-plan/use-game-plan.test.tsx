// @vitest-environment jsdom

// The plan every surface of a project shares: when it is read, and that an old answer
// never replaces a newer one.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { GamePlanView } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointsChanged } from '../../../src/components/checkpoints/client';
import { refreshGamePlan, useGamePlan, useShownGamePlan } from '../../../src/components/game-plan/useGamePlan';
import { GamePlanRequestError } from '../../../src/state/game-plan';
import { planChange, planView } from '../../helpers/game-plan';

const named = (about: string): GamePlanView => planView({ about });

/** Answers in the order the test gives them, so a slow read can land late. */
let pending: Array<{ url: string; method: string; body: unknown; answer: (view: GamePlanView | null, status?: number, code?: string) => Promise<void> }> = [];
const fetchMock = vi.fn((url: string, init?: RequestInit) => new Promise<Response>((resolve) => {
  pending.push({
    url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined,
    answer: (view, status = 200, code) => act(async () => {
      resolve(new Response(JSON.stringify(code ? { error: { code, message: code } } : { plan: null, ...(view ? { view } : {}) }), { status }));
      await new Promise((done) => setTimeout(done, 0));
    }),
  });
}));
const take = async () => {
  await waitFor(() => expect(pending.length).toBeGreaterThan(0));
  return pending.shift()!;
};

const inOrder = fetchMock.getMockImplementation()!;

beforeEach(() => { pending = []; fetchMock.mockReset().mockImplementation(inOrder); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function mount(options: Partial<{ enabled: boolean; running: boolean }> = {}, projectId = 'p1') {
  return renderHook((props: { enabled: boolean; running: boolean }) => useGamePlan(projectId, props), { initialProps: { enabled: true, running: false, ...options } });
}
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });

describe('useGamePlan', () => {
  it('reads once for every surface that shows the project', async () => {
    const first = mount();
    const second = mount();
    const read = await take();
    expect(read).toMatchObject({ url: '/api/projects/p1/game-plan', method: 'GET' });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ cache: 'no-store' });
    expect(first.result.current).toMatchObject({ view: null, settled: false });
    await read.answer(named('one'));
    expect(first.result.current.view?.about).toBe('one');
    expect(second.result.current.view).toBe(first.result.current.view);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks nothing until it is enabled, then reads: this is how a plan approved just now shows up', async () => {
    const { result, rerender } = mount({ enabled: false });
    refreshGamePlan('p1');
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ enabled: true, running: false });
    await (await take()).answer(named('approved'));
    expect(result.current.view?.about).toBe('approved');
  });

  it('is settled without a view for a game that has none', async () => {
    const { result } = mount();
    await (await take()).answer(null);
    expect(result.current).toMatchObject({ view: null, settled: true });
  });

  it('reads again when a turn starts and when it ends', async () => {
    const { result, rerender } = mount();
    await (await take()).answer(named('before'));
    rerender({ enabled: true, running: true });
    await (await take()).answer(named('started'));
    rerender({ enabled: true, running: false });
    await (await take()).answer(named('ended'));
    expect(result.current.view?.about).toBe('ended');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('is behind from the moment a turn starts or ends until the next answer', async () => {
    const { result, rerender } = mount();
    expect(result.current).toMatchObject({ settled: false, behind: false });
    await (await take()).answer(named('before'));
    expect(result.current.behind).toBe(false);
    rerender({ enabled: true, running: true });
    expect(result.current.behind).toBe(true);
    const started = await take();
    // The turn ends while that read is under way: its answer is from before the end.
    rerender({ enabled: true, running: false });
    await started.answer(named('started'));
    expect(result.current).toMatchObject({ behind: true, view: { about: 'started' } });
    await (await take()).answer(named('ended'));
    expect(result.current).toMatchObject({ behind: false, view: { about: 'ended' } });
  });

  it('shows what was read to a line that never asks itself', async () => {
    const line = renderHook(() => useShownGamePlan('p1'));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(line.result.current).toBeNull();
    mount();
    await (await take()).answer(named('read by the panel'));
    expect(line.result.current?.about).toBe('read by the panel');
  });

  it('reads again after this project went back to an earlier version, not another one', async () => {
    const { result } = mount();
    await (await take()).answer(named('before'));
    act(() => { checkpointsChanged('other', true); });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => { checkpointsChanged('p1', true); });
    await (await take()).answer(named('restored'));
    expect(result.current.view?.about).toBe('restored');
  });

  it('reads once more when something moved on during a read, whose answer may be old', async () => {
    const { result } = mount();
    const read = await take();
    act(() => { refreshGamePlan('p1'); refreshGamePlan('p1'); });
    expect(pending).toHaveLength(0);
    await read.answer(named('old'));
    await (await take()).answer(named('new'));
    expect(result.current.view?.about).toBe('new');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never lets a read that began before a decision replace the answer to it', async () => {
    const { result } = mount();
    const change = planChange('c1', { state: 'waiting' });
    await (await take()).answer({ ...named('before'), changes: [change] });
    act(() => { refreshGamePlan('p1'); });
    const read = await take();
    let decided!: Promise<GamePlanView>;
    act(() => { decided = result.current.decide('c1', 'approve'); });
    const write = await take();
    expect(write).toMatchObject({ url: '/api/projects/p1/game-plan/changes/c1', method: 'POST', body: { decision: 'approve', after: change.after } });
    await write.answer(named('decided'));
    await decided;
    await read.answer(named('before'));
    expect(result.current.view?.about).toBe('decided');
  });

  it('shows a decision made on one surface to the others', async () => {
    const panel = mount();
    const strip = mount();
    await (await take()).answer(named('before'));
    let marked!: Promise<GamePlanView>;
    act(() => { marked = strip.result.current.mark('s3', true); });
    const write = await take();
    expect(write).toMatchObject({ url: '/api/projects/p1/game-plan/stages/s3', body: { finished: true } });
    await write.answer(named('marked'));
    await marked;
    expect(panel.result.current.view?.about).toBe('marked');
  });

  it('keeps the plan and passes on the daemon’s refusal; one that moved on is read again', async () => {
    const { result } = mount();
    await (await take()).answer(named('before'));
    let refused!: Promise<unknown>;
    act(() => { refused = result.current.resolveFile('accept', 'h1').catch((error: unknown) => error); });
    const write = await take();
    expect(write).toMatchObject({ url: '/api/projects/p1/game-plan/file', body: { resolution: 'accept', hash: 'h1' } });
    await write.answer(null, 409, 'CONFLICT');
    const error = await refused;
    expect(error).toBeInstanceOf(GamePlanRequestError);
    expect(error).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(result.current.view?.about).toBe('before');
    await (await take()).answer(named('moved on'));
    expect(result.current.view?.about).toBe('moved on');
  });

  it('reads again for a surface that turns to another chat, and is behind until then', async () => {
    const { result, rerender } = renderHook((chat: string) => useGamePlan('p1', { enabled: true, running: false, chat }), { initialProps: 'c1' });
    await (await take()).answer(named('before'));
    act(() => { refreshGamePlan('p1'); });
    const early = await take();
    rerender('c2');
    expect(result.current.behind).toBe(true);
    await early.answer(named('on its way'));
    expect(result.current.behind).toBe(true);
    await (await take()).answer(named('after'));
    expect(result.current).toMatchObject({ behind: false, view: { about: 'after' } });
  });

  describe('when a read fails', () => {
    const ok = (about: string) => async () => Response.json({ plan: null, view: named(about) });
    const refused = async () => new Response('', { status: 503 });
    /** Takes the time limit of the request into account, as a real one does. */
    const silent = (_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(init.signal!.reason as Error); });
    });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => { vi.useRealTimers(); });

    it('tries again before it says that a turn left nothing new', async () => {
      fetchMock.mockImplementationOnce(ok('before')).mockImplementationOnce(refused).mockImplementationOnce(ok('ended'));
      const { result, rerender } = mount({ running: true });
      await pass(0);
      rerender({ enabled: true, running: false });
      await pass(0);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.current).toMatchObject({ behind: true, view: { about: 'before' } });
      await pass(5_000);
      expect(result.current).toMatchObject({ behind: false, view: { about: 'ended' } });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('tries again before it says that a game has no plan', async () => {
      fetchMock.mockImplementationOnce(refused).mockImplementationOnce(ok('there'));
      const { result } = mount();
      await pass(0);
      expect(result.current.settled).toBe(false);
      await pass(5_000);
      expect(result.current).toMatchObject({ settled: true, view: { about: 'there' } });
    });

    it.each([['is refused', refused, 10_000], ['never answers', silent, 60_000]])('is not behind for ever when every try %s, and keeps what was last known', async (_name, answer, wait) => {
      fetchMock.mockImplementationOnce(ok('before'));
      const { result, rerender } = mount({ running: true });
      await pass(0);
      fetchMock.mockImplementation(answer);
      rerender({ enabled: true, running: false });
      await pass(wait);
      expect(result.current).toMatchObject({ settled: true, behind: false, view: { about: 'before' } });
      const tries = fetchMock.mock.calls.length;
      await pass(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(tries);
    });

    it('does not take the failure of a read from before the turn ended for the answer after it', async () => {
      let fail!: () => void;
      fetchMock.mockImplementationOnce(ok('before'))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new TypeError('Failed to fetch')); }))
        .mockImplementationOnce(silent);
      const { result, rerender } = mount();
      await pass(0);
      rerender({ enabled: true, running: true });
      await pass(0);
      rerender({ enabled: true, running: false });
      fail();
      await pass(0);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(result.current).toMatchObject({ behind: true, view: { about: 'before' } });
    });
  });

  it('forgets a project nothing shows any more', async () => {
    const { unmount } = mount();
    await (await take()).answer(named('old'));
    unmount();
    const again = mount();
    expect(again.result.current).toMatchObject({ view: null, settled: false });
    await (await take()).answer(named('fresh'));
    expect(again.result.current.view?.about).toBe('fresh');
  });
});
