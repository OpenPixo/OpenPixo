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
    const popover = await screen.findByRole('dialog', { name: 'Undo the AI’s changes?' });
    expect(await within(popover).findByText('later edit.ts')).toBeTruthy();
    expect(within(popover).getByText('game.ts')).toBeTruthy();
    expect(popover).not.toHaveTextContent(/whole project/iu);
    expect(api.posts).toEqual([]);
    fireEvent.click(within(popover).getByRole('button', { name: 'Undo changes' }));
    await waitFor(() => expect(api.posts).toEqual([`/api/projects/${projectId}/checkpoints/checkpoint-1/restore`]));
    // The chat's undo is of one run: it previews and restores with the run scope.
    expect(api.reads).toEqual([`/api/projects/${projectId}/checkpoints/checkpoint-1?scope=run`]);
    expect(api.bodies).toEqual([{ confirmed: true, scope: 'run' }]);
    expect(await screen.findByRole('status')).toHaveTextContent('Undone. Files put back: 0.');
  });

  describe('when the user worked in the game too', () => {
    const mixed: ProjectCheckpoint = { ...checkpoint, unknownChanges: [{ path: 'art/cloud.png', status: 'deleted' }] };
    const cloud = { path: 'art/cloud.png', status: 'deleted', reason: 'unknown' };
    const notes = { path: 'notes.txt', status: 'modified', reason: 'user' };
    function mixedApi(preview: object) {
      const api = mockApi();
      api.fetcher.mockImplementation(async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { includeUnknown?: boolean };
          api.bodies.push(body);
          return Response.json({ checkpoint: mixed, backupCheckpoint: { ...mixed, id: 'backup', kind: 'before_restore' },
            restoredFiles: [checkpoint.runChanges![0], ...body.includeUnknown ? [cloud] : []], keptFiles: body.includeUnknown ? [notes] : [cloud, notes] });
        }
        if (url.endsWith('/checkpoints')) return Response.json({ status: 'available', checkpoints: [mixed], busy: false });
        return Response.json({ checkpoint: mixed, busy: false, scope: 'run', overlapFiles: [], editedFiles: [], laterRunCount: 0, ...preview });
      });
      return api;
    }
    async function openUndo() {
      fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
      const popover = await screen.findByRole('dialog');
      await within(popover).findByText('art/cloud.png');
      return popover;
    }

    it('names the files that stay and why, and says what became of them', async () => {
      const api = mixedApi({ currentChanges: checkpoint.runChanges, keptFiles: [cloud, notes], editedFiles: ['game.ts'], laterRunCount: 1 });
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      const popover = await openUndo();
      expect(within(popover).getByText('Files that go back: 1')).toBeTruthy();
      expect(within(within(popover).getByTestId('undo-edited')).getByText('game.ts')).toBeTruthy();
      expect(popover).toHaveTextContent('What the AI did after this is undone as well.');
      const unknown = within(popover).getByTestId('undo-unknown');
      expect(unknown).toHaveTextContent('None of the AI’s steps mentions these files. They may be your own changes, so they stay as they are.');
      expect(within(unknown).getByText('art/cloud.png')).toBeTruthy();
      expect(within(within(popover).getByTestId('undo-kept')).getByText('notes.txt')).toBeTruthy();
      fireEvent.click(within(popover).getByRole('button', { name: 'Undo changes' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Undone. Files put back: 1. Left as they are: 2.');
      expect(api.bodies).toEqual([{ confirmed: true, scope: 'run', includeUnknown: false }]);
    });

    it('tells what stays in a file that both changed from what is lost, and where that is', async () => {
      const api = mixedApi({ currentChanges: ['menu.gd', 'hud.gd', 'level.gd'].map(path => ({ path, status: 'modified' })), keptFiles: [cloud],
        mergedFiles: ['menu.gd'], editedFiles: ['hud.gd'], mixedFiles: ['level.gd'] });
      const answer = api.fetcher.getMockImplementation()!;
      api.fetcher.mockImplementation(async (input, init) => init?.method === 'POST' ? Response.json({ checkpoint: mixed, backupCheckpoint: mixed,
        restoredFiles: checkpoint.runChanges, keptFiles: [], mergedFiles: ['menu.gd'], lostFiles: ['hud.gd', 'level.gd'] }) : answer(input, init));
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      const popover = await openUndo();
      const stays = within(popover).getByTestId('undo-merged');
      expect(stays).toHaveTextContent('Only what the AI wrote goes back, your own changes stay:menu.gd');
      // No warning: nothing is lost there.
      expect(stays).not.toHaveAttribute('role', 'note');
      expect(within(popover).getByTestId('undo-edited')).toHaveTextContent('hud.gd');
      expect(within(popover).getByTestId('undo-mixed')).toHaveTextContent('If that was you, those changes go too:level.gd');
      fireEvent.click(within(popover).getByRole('button', { name: 'Undo changes' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Undone. Files put back: 1. Changes that may be your own could not be kept. Files: 2. You can get them back from the snapshot history');
    });

    it('puts back the files nobody can place only when the user asks for it', async () => {
      const api = mixedApi({ currentChanges: [], keptFiles: [cloud, notes] });
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      const popover = await openUndo();
      expect(popover).toHaveTextContent('There is nothing left to undo from the AI here.');
      expect(within(popover).getByRole('button', { name: 'Undo changes' })).toBeDisabled();
      fireEvent.click(within(popover).getByRole('switch', { name: 'Put these back too' }));
      expect(within(popover).getByText('Files that go back: 1')).toBeTruthy();
      fireEvent.click(within(popover).getByRole('button', { name: 'Undo changes' }));
      await waitFor(() => expect(api.bodies).toEqual([{ confirmed: true, scope: 'run', includeUnknown: true }]));
    });

    it('takes a game that OpenPixo began back as a whole, and can leave out what no step names', async () => {
      const hud = { path: 'src/hud.ts', status: 'modified' };
      const api = mixedApi({ currentChanges: [...checkpoint.runChanges!, hud], unknownFiles: [hud.path], keptFiles: [] });
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
      const popover = await screen.findByRole('dialog');
      expect(await within(popover).findByText('Files that go back: 2')).toBeTruthy();
      // Nobody is told that they did something, and there is nothing to decide.
      expect(popover).not.toHaveTextContent('your own changes');
      const unnamed = within(popover).getByTestId('undo-unnamed');
      expect(unnamed).not.toHaveAttribute('open');
      expect(unnamed).toHaveTextContent('Not mentioned in the AI’s steps: 1');
      const goesBack = within(popover).getByRole('switch', { name: 'Put these back too', hidden: true });
      expect(goesBack).toBeChecked();
      fireEvent.click(goesBack);
      expect(within(popover).getByText('Files that go back: 1')).toBeTruthy();
      fireEvent.click(within(popover).getByRole('button', { name: 'Undo changes' }));
      await waitFor(() => expect(api.bodies).toEqual([{ confirmed: true, scope: 'run', includeUnknown: false }]));
    });

    it('opens what no step names when the user works on the files too', async () => {
      mixedApi({ currentChanges: checkpoint.runChanges, unknownFiles: [checkpoint.runChanges![0]!.path], keptFiles: [notes] });
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
      expect(await within(await screen.findByRole('dialog')).findByTestId('undo-unnamed')).toHaveAttribute('open');
    });

    it('says so when it was not yet noted whose a change was', async () => {
      const api = mockApi();
      render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
      await screen.findByText('later edit.ts');
      expect(screen.getByRole('dialog')).toHaveTextContent('files you changed while the AI was working go back too');
      expect(api.posts).toEqual([]);
    });
  });

  it('says that the plan goes back too, only in a game that has one', async () => {
    const api = mockApi();
    render(<I18nProvider initial="zh-CN"><RunCheckpointUndo projectId={projectId} runId="run-1" /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '撤销这次运行的改动' }));
    await screen.findByText('later edit.ts');
    expect(screen.queryByText('计划也会一起退回。')).toBeNull();
    // The Plan view beside the chat has read it.
    function Panel() { useGamePlan(projectId, { enabled: true, running: false }); return null; }
    api.fetcher.mockImplementation(async () => Response.json({ plan: null, view: planView() }));
    render(<Panel />);
    expect(await screen.findByText('计划也会一起退回。')).toBeTruthy();
  });

  // An undo point was called "[form answers — stage2-art-approval] - Generate these 6 pictures?: Yes [value: approve]".
  it('names a turn by what the user answered', async () => {
    const answered: ProjectCheckpoint = { ...checkpoint, summary: '[form answers — stage2-art-approval] - Generate these 6 pictures?: Yes [value: approve]' };
    const api = mockApi();
    api.fetcher.mockImplementation(async (input) => (String(input).endsWith('/checkpoints')
      ? Response.json({ status: 'available', checkpoints: [answered], busy: false })
      : Response.json({ checkpoint: answered, busy: false, scope: 'run', currentChanges: checkpoint.runChanges })));
    render(<ProjectCheckpointHistory projectId={projectId} />);
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot history' }));
    expect(await screen.findByText('Generate these 6 pictures? Yes')).toBeTruthy();
    cleanup();
    render(<RunCheckpointUndo projectId={projectId} runId="run-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this run’s changes' }));
    expect(await within(await screen.findByRole('dialog')).findByText('Generate these 6 pictures? Yes')).toBeTruthy();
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
        keptFiles: [{ path: 'src/sound.ts', status: 'added', reason: 'other_run' }] });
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
  const confirm = await screen.findByRole(entry === 'undo' ? 'dialog' : 'alertdialog');
  await within(confirm).findByText('later edit.ts');
  fireEvent.click(within(confirm).getByRole('button', { name: entry === 'undo' ? 'Undo changes' : 'Restore snapshot' }));
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Move speed' })).toHaveValue('220'));
  expect(api.posts).toContain(`/api/projects/${projectId}/checkpoints/checkpoint-1/restore`);
});
