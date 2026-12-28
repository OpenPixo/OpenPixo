// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ProjectCheckpoint } from '@openpixo/contracts';
import { I18nProvider } from '../../src/i18n';
import { ProjectCheckpointHistory } from '../../src/components/checkpoints/ProjectCheckpointHistory';
import { TuningPanel } from '../../src/components/tuning/TuningPanel';
import { RunCheckpointUndo } from '../../src/components/chat/RunCheckpointUndo';
import { useProjectChanges } from '../../src/components/changes/useProjectChanges';
import { useRunChanges } from '../../src/components/changes/useRunChanges';
import { checkpointsChanged } from '../../src/components/checkpoints/client';
import { UndoLastTurnDialog } from '../../src/components/chat/UndoLastTurnDialog';
import { useGamePlan } from '../../src/components/game-plan/useGamePlan';
import { planView } from '../helpers/game-plan';

const checkpoint: ProjectCheckpoint = { id: 'checkpoint-1', runId: 'run-1', conversationId: 'conversation-1', createdAt: '2026-10-30T12:00:00Z',
  kind: 'run', summary: 'Make jumping easier', changedFileCount: 1, runChanges: [{ path: 'game.ts', status: 'modified' }], completedAt: '2026-10-30T12:01:00Z' };
let projectId: string;
let sequence = 0;
beforeEach(() => { projectId = `t2-ui-${sequence++}`; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

function mockApi(initiallyAvailable = true) {
  let available = initiallyAvailable;
  let busy = false;
  const posts: string[] = [];
  const bodies: unknown[] = [];
  const reads: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push(url);
      bodies.push(JSON.parse(String(init.body)));
      expect(JSON.parse(String(init.body))).toMatchObject({ confirmed: true });
      if (url.endsWith('/enable')) available = true;
      return new Response(JSON.stringify(url.endsWith('/enable') ? { status: 'available', checkpoints: [], busy: false }
        : { checkpoint, backupCheckpoint: { ...checkpoint, id: 'backup', kind: 'before_restore' }, restoredFiles: [] }));
    }
    if (url.endsWith('/checkpoints')) return new Response(JSON.stringify(available
      ? { status: 'available', checkpoints: initiallyAvailable ? [checkpoint] : [], busy }
      : { status: 'unavailable', reason: 'not_git', checkpoints: [] }));
    reads.push(url);
    return new Response(JSON.stringify({ checkpoint, busy, currentChanges: [
      { path: 'game.ts', status: 'modified' }, { path: 'later edit.ts', status: 'added' },
    ] }));
  });
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, posts, bodies, reads, setBusy(value: boolean) { busy = value; } };
}

describe('project snapshot UI', () => {
  it('lists current affected files and requires confirmation before undoing a run', async () => {
    const api = mockApi();
    render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
    const popover = await screen.findByRole('dialog', { name: 'Restore this snapshot?' });
    expect(await within(popover).findByText('later edit.ts')).toBeTruthy();
    expect(within(popover).getByText('game.ts')).toBeTruthy();
    expect(api.posts).toEqual([]);
    fireEvent.click(within(popover).getByRole('button', { name: 'Restore snapshot' }));
    await waitFor(() => expect(api.posts).toEqual([`/api/projects/${projectId}/checkpoints/checkpoint-1/restore`]));
    // The chat's undo is of one run: it previews and restores with the run scope.
    expect(api.reads).toEqual([`/api/projects/${projectId}/checkpoints/checkpoint-1?scope=run`]);
    expect(api.bodies).toEqual([{ confirmed: true, scope: 'run' }]);
    expect(await screen.findByRole('status')).toHaveTextContent('Snapshot restored');
  });

  it('says that the plan goes back too, only in a game that has one', async () => {
    const api = mockApi();
    render(<I18nProvider initial="zh-CN"><RunCheckpointUndo projectId={projectId} runId="run-1" />
      <UndoLastTurnDialog projectId={projectId} checkpoint={checkpoint} onClose={vi.fn()} onRestored={vi.fn()} /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '撤销这次运行的改动', hidden: true }));
    await screen.findByText('later edit.ts');
    expect(screen.queryByText('计划也会一起退回。')).toBeNull();
    // The Plan view beside the chat has read it.
    function Panel() { useGamePlan(projectId, { enabled: true, running: false }); return null; }
    api.fetcher.mockImplementation(async () => Response.json({ plan: null, view: planView() }));
    render(<Panel />);
    expect(await screen.findAllByText('计划也会一起退回。')).toHaveLength(2);
  });

  it('names the files an undo shares with runs that went at the same time, and what it keeps', async () => {
    const overlapped: ProjectCheckpoint = { ...checkpoint, summary: 'Add attack effects',
      runChanges: [{ path: 'src/attackFx.ts', status: 'added' }, { path: 'src/clash.ts', status: 'modified' }],
      overlap: {
        runs: [{ runId: 'run-sound', conversationId: 'conversation-2', summary: 'Add sound to the clash' }],
        shared: [{ path: 'src/clash.ts', runIds: ['run-sound'] }],
        unattributed: [{ path: 'src/shapes.json', status: 'added', runIds: ['run-sound'] }],
      } };
    const api = mockApi();
    api.fetcher.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') { api.posts.push(url); api.bodies.push(JSON.parse(String(init.body))); return Response.json({}); }
      if (url.endsWith('/checkpoints')) return Response.json({ status: 'available', checkpoints: [overlapped], busy: false });
      return Response.json({ checkpoint: overlapped, busy: false, scope: 'run',
        currentChanges: [{ path: 'src/attackFx.ts', status: 'added' }, { path: 'src/clash.ts', status: 'modified' }, { path: 'src/shapes.json', status: 'added' }],
        overlapFiles: [{ path: 'src/clash.ts', runIds: ['run-sound'], kind: 'shared' }, { path: 'src/shapes.json', runIds: ['run-sound'], kind: 'unattributed' }],
        keptFiles: [{ path: 'src/sound.ts', status: 'added' }] });
    });
    render(<I18nProvider initial="zh-CN"><RunCheckpointUndo projectId={projectId} runId="run-1" /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '撤销这次运行的改动' }));
    const popover = await screen.findByRole('dialog');
    const notes = await within(popover).findByTestId('checkpoint-overlap');
    expect(notes).toHaveTextContent('「Add sound to the clash」也改过这些文件');
    expect(within(notes).getByText('src/clash.ts')).toBeTruthy();
    expect(notes).toHaveTextContent('这些文件是在「Add sound to the clash」同时运行时改的');
    expect(within(notes).getByText('src/shapes.json')).toBeTruthy();
    expect(notes).toHaveTextContent('保持不变（1 个）');
    expect(within(notes).getByText('src/sound.ts')).toBeTruthy();
    // Cancelling changes nothing.
    fireEvent.click(within(popover).getByRole('button', { name: '取消' }));
    expect(api.posts).toEqual([]);
  });

  it('shows unavailable non-git protection and initializes only after explicit confirmation', async () => {
    const api = mockApi(false);
    render(<ProjectCheckpointHistory projectId={projectId} />);
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Enable version protection' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Enable version protection?' });
    expect(api.posts).toEqual([]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Enable version protection' }));
    await screen.findByText('Snapshots will appear here after the next agent run.');
    expect(api.posts).toEqual([`/api/projects/${projectId}/checkpoints/enable`]);
  });

  it('opens any historical snapshot for review before restoring it', async () => {
    const api = mockApi();
    render(<ProjectCheckpointHistory projectId={projectId} />);
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot history' }));
    expect(await screen.findByText('Make jumping easier')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore snapshot' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Restore this snapshot?' });
    expect(await within(confirm).findByText('later edit.ts')).toBeTruthy();
    expect(api.posts).toEqual([]);
  });

  it('keeps backend English errors out of the Chinese UI', async () => {
    const api = mockApi();
    api.fetcher.mockImplementation(async input => String(input).endsWith('/checkpoints')
      ? new Response(JSON.stringify({ status: 'available', checkpoints: [checkpoint], busy: false }))
      : new Response(JSON.stringify({ error: { code: 'CHECKPOINT_FAILED', message: 'Permission denied by raw backend' } }), { status: 500 }));
    render(<I18nProvider initial="zh-CN"><RunCheckpointUndo projectId={projectId} runId="run-1" /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '撤销这次运行的改动' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('快照操作未能完成，请重试。');
    expect(screen.queryByText(/Permission denied/)).toBeNull();
  });

  it('offers no undo for a reply that changed nothing, such as a planning step', async () => {
    const api = mockApi();
    api.fetcher.mockImplementation(async () =>
      new Response(JSON.stringify({ status: 'available', checkpoints: [{ ...checkpoint, runChanges: [] }], busy: false })));
    render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
    await waitFor(() => expect(api.fetcher).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks again when the daemon says so, not every second of a run', async () => {
    vi.useFakeTimers();
    const api = mockApi();
    api.setBusy(true);
    const running: ChatMessage = { id: 'm-2', role: 'assistant', content: '', runId: 'run-2', runStatus: 'running', events: [] };
    // An older finished reply with its undo button, the running one, and the Changes view beside the chat.
    function Project() {
      useRunChanges({ projectId, runId: 'run-2', live: true, refreshKey: 'running' });
      useProjectChanges({ projectId, conversationId: 'conversation-1', messages: [running], runInFlight: true, open: false });
      return <RunCheckpointUndo projectId={projectId} runId="run-1" />;
    }
    await act(async () => { render(<Project />); });
    expect(screen.getByRole('button', { name: 'Undo this run’s changes' })).toBeDisabled();
    api.fetcher.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    // Two slow looks a minute, shared by all three, in case an event was lost.
    expect(api.fetcher.mock.calls.length).toBeLessThanOrEqual(2);

    api.fetcher.mockClear();
    api.setBusy(false);
    await act(async () => { checkpointsChanged(projectId); await vi.advanceTimersByTimeAsync(0); });
    expect(api.fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Undo this run’s changes' })).toBeEnabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(api.fetcher).toHaveBeenCalledTimes(1);
  });

  it('frees the undo button by itself when the event that says so was lost', async () => {
    vi.useFakeTimers();
    const api = mockApi();
    api.setBusy(true);
    await act(async () => { render(<RunCheckpointUndo projectId={projectId} runId="run-1" />); });
    api.setBusy(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(29_000); });
    expect(screen.getByRole('button', { name: 'Undo this run’s changes' })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByRole('button', { name: 'Undo this run’s changes' })).toBeEnabled();
  });
});

it.each(['undo', 'history'] as const)('refreshes the tuning panel after a real %s confirmation completes', async entry => {
  const api = mockApi();
  const checkpointRequest = api.fetcher.getMockImplementation()!;
  let value = 260;
  api.fetcher.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/game/run')) return Response.json({ status: 'idle' });
    if (url.endsWith('/game/tuning')) return Response.json({ warnings: [], parameters: [{
      id: 'speed', key: 'speed', label: 'Move speed', group: 'Player', owner: 'Player', type: 'int', source: 'web-json',
      value, defaultValue: 220, literal: String(value), min: 0, max: 600, step: 10, filePath: 'src/tuning.json', line: 1, fileHash: 'a'.repeat(64),
    }] });
    const result = await checkpointRequest(input, init);
    if (url.endsWith('/restore') && init?.method === 'POST') value = 220;
    return result;
  });
  render(<I18nProvider initial="en"><TuningPanel projectId={projectId} onOpenFile={vi.fn()} />
    {entry === 'undo' ? <RunCheckpointUndo projectId={projectId} runId="run-1" /> : <ProjectCheckpointHistory projectId={projectId} />}
  </I18nProvider>);
  const slider = await screen.findByRole('slider', { name: 'Move speed' });
  expect(slider).toHaveValue('260');
  if (entry === 'undo') fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
  else {
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore snapshot' }));
  }
  const confirm = await screen.findByRole(entry === 'undo' ? 'dialog' : 'alertdialog', { name: 'Restore this snapshot?' });
  await within(confirm).findByText('later edit.ts');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Restore snapshot' }));
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Move speed' })).toHaveValue('220'));
  expect(api.posts).toContain(`/api/projects/${projectId}/checkpoints/checkpoint-1/restore`);
});
