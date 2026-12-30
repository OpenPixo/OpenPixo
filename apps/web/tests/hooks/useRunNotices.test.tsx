// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { ChatRunStatusResponse } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useRunNotices } from '../../src/hooks/useRunNotices';
import { I18nProvider } from '../../src/i18n';
import { fetchChatRunStatus, listRunningRuns, RUNS_CHANGED_EVENT } from '../../src/providers/daemon';
import { navigate } from '../../src/router';
import { claimRunNotice, SHOW_WAITING_EVENT, showConversationOnScreen } from '../../src/runtime/run-notices';
import { playSound, showCompletionNotification } from '../../src/utils/notifications';
import type { NotificationsConfig, Project } from '../../src/types';

const attention = vi.hoisted(() => ({ setRunning: vi.fn(), request: vi.fn() }));
vi.mock('@openpixo/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openpixo/host')>()),
  getOpenPixoHost: () => ({ attention }),
}));
vi.mock('../../src/providers/daemon', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/daemon')>()),
  fetchChatRunStatus: vi.fn(), listRunningRuns: vi.fn(),
}));
vi.mock('../../src/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/router')>()),
  navigate: vi.fn(),
}));
vi.mock('../../src/utils/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/notifications')>()),
  playSound: vi.fn(), showCompletionNotification: vi.fn(),
}));

const run = (extra: Partial<ChatRunStatusResponse> = {}): ChatRunStatusResponse => ({
  id: 'run-1', projectId: 'game', conversationId: 'chat', assistantMessageId: 'reply', agentId: 'codex', status: 'running', createdAt: 1, updatedAt: 1, ...extra,
});
const notifications: NotificationsConfig = { soundEnabled: true, successSoundId: 'good', failureSoundId: 'bad', desktopEnabled: true };
const projects = [{ id: 'game', name: 'Neon Garden' }] as Project[];
const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initial="en">{children}</I18nProvider>;

const watch = async () => {
  const view = renderHook(() => useRunNotices({ enabled: true, notifications, projects }), { wrapper });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return view;
};
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.mocked(listRunningRuns).mockResolvedValue([run()]);
  vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ status: 'succeeded' }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('tells once about a run that ends in a game that is not open, and opens that game from the notice', async () => {
  await watch();
  expect(attention.setRunning).toHaveBeenLastCalledWith(true);
  expect(playSound).not.toHaveBeenCalled();

  vi.mocked(listRunningRuns).mockResolvedValue([]);
  await later(5_000);
  await later(60_000);

  expect(playSound).toHaveBeenCalledTimes(1);
  expect(playSound).toHaveBeenCalledWith('good');
  expect(attention.request).toHaveBeenCalledTimes(1);
  expect(attention.setRunning).toHaveBeenLastCalledWith(false);
  expect(showCompletionNotification).toHaveBeenCalledTimes(1);
  const notice = vi.mocked(showCompletionNotification).mock.calls[0]![0];
  expect(notice).toMatchObject({ status: 'succeeded', title: 'Task completed', body: 'Neon Garden · A turn has finished.' });
  expect(notice.url).toMatch(/\/projects\/game\/conversations\/chat$/);
  notice.onClick!();
  expect(navigate).toHaveBeenCalledWith({ kind: 'project', projectId: 'game', conversationId: 'chat', fileName: null });
});

it('says a failed run failed, and that a limit cut one short', async () => {
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ status: 'failed' }));
  await later(5_000);
  expect(playSound).toHaveBeenLastCalledWith('bad');
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0]).toMatchObject({ status: 'failed', title: 'Task failed' });

  vi.mocked(listRunningRuns).mockResolvedValue([run({ id: 'run-2', assistantMessageId: 'reply-2' })]);
  act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
  await later(0);
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ id: 'run-2', assistantMessageId: 'reply-2', status: 'succeeded', cutShort: 'step_limit' }));
  await later(5_000);
  expect(playSound).toHaveBeenLastCalledWith('bad');
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0].title).not.toBe('Task completed');
});

it.each([
  ['a run the user stopped', () => { vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ status: 'canceled' })); }],
  ['the conversation on screen, which its own page tells about', () => { showConversationOnScreen('chat'); }],
  ['a run its page already told about', () => { claimRunNotice('run-1'); }],
  ['a run the daemon no longer knows', () => { vi.mocked(fetchChatRunStatus).mockImplementation(async (_id, options) => { options?.onMissing?.(); return null; }); }],
])('stays quiet for %s', async (_what, set) => {
  await watch();
  set();
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  await later(60_000);
  expect(attention.setRunning).toHaveBeenLastCalledWith(false);
  expect(fetchChatRunStatus).toHaveBeenCalledTimes(1);
  expect(playSound).not.toHaveBeenCalled();
  expect(attention.request).not.toHaveBeenCalled();
  expect(showCompletionNotification).not.toHaveBeenCalled();
});

it('does not call a run completed that left work open', async () => {
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ status: 'succeeded', endedWithUnfinishedWork: true }));
  await later(5_000);
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0].title).toBe('Task not finished yet');
});

it('does not take an unanswered request for the end of a run', async () => {
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue(null);
  await later(10_000);
  expect(fetchChatRunStatus).not.toHaveBeenCalled();
  expect(attention.setRunning).toHaveBeenLastCalledWith(true);

  vi.mocked(listRunningRuns).mockResolvedValue([]);
  vi.mocked(fetchChatRunStatus).mockResolvedValueOnce(null);
  await later(5_000);
  expect(playSound).not.toHaveBeenCalled();
  await later(5_000);
  expect(playSound).toHaveBeenCalledTimes(1);
});

it('says nothing about runs that had ended before the app opened', async () => {
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  await watch();
  await later(60_000);
  expect(fetchChatRunStatus).not.toHaveBeenCalled();
  expect(playSound).not.toHaveBeenCalled();
});

// 2026-12-27, a 27-hour build: it stopped twice for an approval, once for 1 h 36 min, and nothing told the user.
const asking = (latest: number, extra: Partial<ChatRunStatusResponse> = {}) => run({ approvalWait: { since: 1_000, latest }, ...extra });

it('tells once that a run waits for an approval, says for which game, and opens it from the notice', async () => {
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue([asking(1_000)]);
  await later(5_000);
  await later(60_000);

  expect(playSound).toHaveBeenCalledTimes(1);
  expect(playSound).toHaveBeenCalledWith('good');
  expect(attention.request).toHaveBeenCalledTimes(1);
  expect(showCompletionNotification).toHaveBeenCalledTimes(1);
  const notice = vi.mocked(showCompletionNotification).mock.calls[0]![0];
  expect(notice).toMatchObject({ title: 'OpenPixo is waiting for your OK', body: 'Neon Garden · It has paused until you allow or refuse a step. After 10 minutes it goes on without that step.' });
  expect(notice.url).toMatch(/\/projects\/game\/conversations\/chat$/);
  notice.onClick!();
  expect(navigate).toHaveBeenCalledWith({ kind: 'project', projectId: 'game', conversationId: 'chat', fileName: null });

  // The next request of the same run is a new wait.
  vi.mocked(listRunningRuns).mockResolvedValue([run()]);
  await later(5_000);
  vi.mocked(listRunningRuns).mockResolvedValue([asking(90_000)]);
  await later(5_000);
  expect(showCompletionNotification).toHaveBeenCalledTimes(2);

  // Its end is still told.
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  await later(5_000);
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0].title).toBe('Task completed');
});

it('shows no progress on the taskbar while every run waits for the user', async () => {
  vi.mocked(listRunningRuns).mockResolvedValue([run(), asking(1_000, { id: 'run-2' })]);
  await watch();
  expect(attention.setRunning).toHaveBeenLastCalledWith(true);
  vi.mocked(listRunningRuns).mockResolvedValue([asking(1_000, { id: 'run-2' })]);
  await later(5_000);
  expect(attention.setRunning).toHaveBeenLastCalledWith(false);
});

it('tells about the conversation on screen too, and a click there goes to the card instead of reloading the page', async () => {
  showConversationOnScreen('chat');
  const shown = vi.fn();
  window.addEventListener(SHOW_WAITING_EVENT, shown);
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue([asking(1_000)]);
  await later(5_000);
  vi.mocked(showCompletionNotification).mock.calls[0]![0].onClick!();
  window.removeEventListener(SHOW_WAITING_EVENT, shown);
  expect(navigate).not.toHaveBeenCalled();
  expect((shown.mock.calls[0]![0] as CustomEvent).detail).toEqual({ conversationId: 'chat' });
});

it('rings but shows no system notice when the window is in front', async () => {
  vi.mocked(document.hasFocus).mockReturnValue(true);
  vi.mocked(listRunningRuns).mockResolvedValue([asking(1_000)]);
  await watch();
  expect(playSound).toHaveBeenCalledTimes(1);
  expect(showCompletionNotification).not.toHaveBeenCalled();
});

it.each([
  ['question', 'OpenPixo has a question for you', 'Neon Garden · It goes on once you answer.'],
  ['art_approval', 'OpenPixo is waiting for your OK', 'Neon Garden · It wants to spend credits on art.'],
] as const)('says at the end of a run that the user is asked: %s', async (askedUser, title, body) => {
  await watch();
  vi.mocked(listRunningRuns).mockResolvedValue([]);
  vi.mocked(fetchChatRunStatus).mockResolvedValue(run({ status: 'succeeded', askedUser }));
  await later(5_000);
  expect(playSound).toHaveBeenLastCalledWith('good');
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0]).toMatchObject({ title, body });
});
