// @vitest-environment jsdom
// Run in the 游戏 view (specs/current/openpixo-game-panel.md §4): same daemon
// calls as the former Run dialog, rendered inline.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameRunStatus } from '@openpixo/contracts';
import { GameFailure } from '../../../src/components/game/GameFailure';
import { callsTo, gameStatus, gameToolbar, renderGameView } from './game-view-harness';

const { openExternalUrl, notifyStarterFactsChanged } = vi.hoisted(() => ({
  openExternalUrl: vi.fn(async () => true), notifyStarterFactsChanged: vi.fn(),
}));
vi.mock('../../../src/providers/registry', () => ({ openExternalUrl }));
vi.mock('../../../src/components/project-start/events', () => ({ notifyStarterFactsChanged }));
vi.mock('../../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));
// The Share button's engine read is not a run call; these tests assert the exact fetch order.
vi.mock('../../../src/providers/publish', () => ({ fetchProjectEngine: vi.fn(async () => 'godot') }));

beforeEach(() => { vi.useFakeTimers(); openExternalUrl.mockClear(); notifyStarterFactsChanged.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const flush = async () => { await act(async () => {}); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const result = (value: GameRunStatus) => Response.json(value);
// Run-only: no Verify / Playtest, so the fetch order is exactly the run calls.
const runOnly = { controls: { verifyAvailable: false, startRequest: null } };
const withStart = (nonce: number, kind: 'run-game' | 'verify' = 'run-game') => ({ controls: { verifyAvailable: false, startRequest: { kind, nonce } } });
const runButton = (name: string) => gameToolbar().getByRole('button', { name });

it('shows the dependency install prompt inline, without a dialog, and localizes it in Chinese', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING',
    message: 'Project dependencies are missing. Install them before running the game.', installCommand: 'pnpm install' })));
  renderGameView(runOnly, 'zh-CN');
  await flush();
  expect(screen.getByText('游戏还缺少运行所需的软件包。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '安装并运行' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '仅安装' })).toBeTruthy();
  expect(runButton('运行')).toBeTruthy();
  expect(screen.queryByText('Project dependencies are missing. Install them before running the game.')).toBeNull();
  expect(gameStatus()).toBe('需要安装软件包');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([
  ['安装并运行', '安装完成后，游戏会自动启动。'],
  ['仅安装', '安装完成后，点击「运行」启动游戏。'],
] as const)('explains the next step for %s while polling, with the project command in the details', async (action, next) => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING',
    installCommand: 'pnpm install --ignore-workspace' }))
    .mockResolvedValueOnce(Response.json({ status: 'installing' }))
    .mockResolvedValueOnce(Response.json({ status: 'installing', logTail: 'Resolving packages' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly, 'zh-CN');
  await flush();
  fireEvent.click(screen.getByRole('button', { name: action }));
  await flush();
  expect(gameStatus()).toBe('正在安装游戏所需的软件包…');
  expect(screen.getByTestId('panel-game-stage').textContent).toContain(gameStatus());
  await act(async () => vi.advanceTimersByTimeAsync(750));
  const notice = screen.getByTestId('game-run-notice');
  expect(notice.textContent).toContain(next);
  if (action === '仅安装') expect(notice.textContent).not.toContain('自动启动');
  const command = screen.getByText('pnpm install --ignore-workspace').closest('details');
  expect(command?.open).toBe(false);
  fireEvent.click(screen.getByText('安装命令'));
  expect(command?.open).toBe(true);
  expect(command?.textContent).toContain('package.json');
  expect(screen.getByText('Resolving packages').closest('details')?.open).toBe(false);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(0);
});

it('shows walkthrough install progress and stops the accepted installation before starting a game', async () => {
  const polled = deferred<Response>();
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'npm install' }))
    .mockResolvedValueOnce(Response.json({ status: 'installing', installId: 'one', logTail: 'Resolving packages' }))
    .mockReturnValueOnce(polled.promise)
    .mockResolvedValueOnce(Response.json({ status: 'failed', reasonCode: 'INSTALL_CANCELLED' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({ controls: { ...runOnly.controls, guide: {
    render: () => null, onPlayed: vi.fn(), onTuned: vi.fn(), stageRing: null, tuning: null,
  } } });
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Install and run' }));
  await flush();
  expect(screen.getByText('Resolving packages')).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(750));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await flush();
  expect(fetchMock.mock.calls[3]).toEqual(['/api/projects/game/game/install-deps?installId=one', expect.objectContaining({ method: 'DELETE' })]);
  await act(async () => polled.resolve(Response.json({ status: 'installed' })));
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(0);
  expect(screen.getByText('Package installation stopped. You can try again.')).toBeTruthy();
});

it('installs dependencies and starts only after installation succeeds', async () => {
  const installed = deferred<Response>();
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' }))
    .mockReturnValueOnce(installed.promise).mockResolvedValueOnce(result({ status: 'running', engine: 'phaser' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Install and run' }));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1]).toEqual(['/api/projects/game/game/install-deps', expect.objectContaining({ method: 'POST' })]);
  expect(gameStatus()).toBe('Installing packages for the game…');
  expect(screen.getByText(/The game will start automatically/)).toBeTruthy();
  await act(async () => installed.resolve(Response.json({ status: 'installed', packageManager: 'pnpm', logTail: 'done' })));
  expect(fetchMock.mock.calls[2]).toEqual(['/api/projects/game/game/run', expect.objectContaining({ method: 'POST' })]);
});

it.each(['toolbar', 'checklist'] as const)('auto-installs dependencies once and runs when a start finds them missing (%s)', async source => {
  const installed = deferred<Response>();
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' }))
    .mockResolvedValueOnce(result({ status: 'failed', engine: 'phaser', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' }))
    .mockResolvedValueOnce(Response.json({ status: 'installing', logTail: 'Resolving packages' }))
    .mockReturnValueOnce(installed.promise)
    .mockImplementation(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  if (source === 'toolbar') fireEvent.click(runButton('Run'));
  else view.rerenderGame(withStart(1));
  await flush();
  expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
    ['/api/projects/game/game/run', 'GET'], ['/api/projects/game/game/run', 'POST'], ['/api/projects/game/game/install-deps', 'POST'],
  ]);
  expect(gameStatus()).toBe('Installing packages for the game…');
  expect(screen.getByText(/The game will start automatically/)).toBeTruthy();
  expect(screen.queryByText('Some packages the game needs are missing.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Install and run' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Install only' })).toBeNull();
  expect(screen.getByText('pnpm install')).toBeTruthy();
  expect(screen.getByText('Resolving packages')).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(750));
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  await act(async () => installed.resolve(Response.json({ status: 'installed', logTail: 'done' })));
  expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
    ['/api/projects/game/game/run', 'GET'], ['/api/projects/game/game/run', 'POST'], ['/api/projects/game/game/install-deps', 'POST'],
    ['/api/projects/game/game/install-deps', 'GET'], ['/api/projects/game/game/run', 'POST'],
  ]);
  expect(gameStatus()).toBe('Running');
  expect(screen.queryByText(/The game will start automatically/)).toBeNull();
  expect(screen.getByTestId('panel-game-frame').getAttribute('src')).toBe('http://127.0.0.1:5173/');
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(1);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(2);
});

it('does not loop when the automatic install fails', async () => {
  const missing: GameRunStatus = { status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' };
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockResolvedValueOnce(result(missing))
    .mockResolvedValueOnce(Response.json({ status: 'failed', reasonCode: 'INSTALL_FAILED', logTail: 'registry unavailable' }))
    .mockImplementation(async () => result(missing));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(runButton('Run'));
  await flush();
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(1);
  await act(async () => vi.advanceTimersByTimeAsync(4_500));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(1);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Install and run' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByRole('button', { name: 'Install only' }).hasAttribute('disabled')).toBe(false);
  expect(gameStatus()).toBe('Installation failed');
  expect(screen.getByRole('alert').textContent).toContain('Could not install the game packages');
  expect(screen.queryByText(/The game will start automatically/)).toBeNull();
  expect(screen.getByText('registry unavailable').closest('details')?.open).toBe(true);
});

it('does not auto-install a DEPENDENCIES_MISSING run that was not started by this controller', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  await act(async () => vi.advanceTimersByTimeAsync(4_500));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(0);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Install and run' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Install only' })).toBeTruthy();
});

it('keeps the install log and manual retry when dependencies are still missing after the automatic install', async () => {
  const missing: GameRunStatus = { status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' };
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockResolvedValueOnce(result(missing))
    .mockResolvedValueOnce(Response.json({ status: 'installed', logTail: 'Already up to date' })).mockImplementation(async () => result(missing));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(runButton('Run'));
  await flush();
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(2);
  await act(async () => vi.advanceTimersByTimeAsync(4_500));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(1);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Install and run' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByRole('button', { name: 'Install only' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByText('Some packages the game needs are missing.')).toBeTruthy();
  expect(screen.getByText('Already up to date').closest('details')?.open).toBe(true);
});

it('does not auto-install after stopping a pending start', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockResolvedValueOnce(result({ status: 'starting' }))
    .mockResolvedValueOnce(result({ status: 'exited' })).mockImplementation(async () => result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(runButton('Run'));
  await flush();
  fireEvent.click(runButton('Stop'));
  await flush();
  // A stopped game is idle, so the next read is the idle one.
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(0);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Install and run' })).toBeTruthy();
});

it('does not carry an automatic install into another project', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockResolvedValueOnce(result({ status: 'starting' }))
    .mockImplementation(async () => result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  fireEvent.click(runButton('Run'));
  await flush();
  view.rerenderGame({ projectId: 'other' });
  await flush();
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(callsTo(fetchMock, '/game/install-deps', 'POST')).toHaveLength(0);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Install and run' })).toBeTruthy();
});

it('shows a localized Node installation guide with a download link and no suggested command', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'failed', reasonCode: 'NODE_MISSING', message: 'Node is missing' })));
  renderGameView(runOnly, 'zh-CN');
  await flush();
  expect(screen.getByRole('link', { name: '下载 Node.js' }).getAttribute('href')).toBe('https://nodejs.org/en/download');
  expect(screen.getByText(/请下载并安装 Node.js 长期支持版/)).toBeTruthy();
  expect(screen.queryByText('Node is missing')).toBeNull();
  expect(screen.queryByText('npm install')).toBeNull();
});

// 2026-12-23: a user who has Node.js was told to install it, because npm was not on PATH.
it.each([
  ['zh-CN', 'npm', 'NPM_MISSING', /没有找到 npm/, /已经找到 Node\.js/],
  ['zh-CN', 'pnpm', 'PACKAGE_MANAGER_MISSING', /这个游戏用 pnpm 安装软件包/, /npm/],
  ['en', 'npm', 'NPM_MISSING', /could not find npm/, /found Node\.js/],
  ['en', 'yarn', 'PACKAGE_MANAGER_MISSING', /installs its packages with yarn/, /npm/],
] as const)('says what is missing without sending the user to the Node download (%s, %s)', async (locale, requestedPackageManager, reasonCode, missing, context) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'failed', reasonCode, requestedPackageManager, message: 'Found Node.js at C:\\tools\\node.exe' })));
  renderGameView(runOnly, locale);
  await flush();
  const notice = screen.getByTestId('game-run-notice');
  expect(notice.textContent).toMatch(missing);
  expect(notice.textContent).toMatch(context);
  expect(notice.querySelector('a')).toBeNull();
  expect(notice.textContent).not.toContain('{');
  expect(screen.getByText('Found Node.js at C:\\tools\\node.exe').closest('details')?.open).toBe(false);
});

it.each([
  ['zh-CN', /启动在 5173 端口.*41234/],
  ['en', /started on port 5173.*41234/],
] as const)('says which port the game used and what to change (%s)', async (locale, text) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'failed', reasonCode: 'WRONG_PORT', actualPort: 5173, expectedPort: 41234, message: 'cli text' })));
  renderGameView(runOnly, locale);
  await flush();
  const notice = screen.getByTestId('game-run-notice');
  expect(notice.textContent).toMatch(text);
  expect(notice.textContent).toContain('process.env.PORT');
});

it('keeps unknown errors behind a technical-details disclosure', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'failed', reasonCode: 'FUTURE_REASON', message: 'opaque backend detail' })));
  renderGameView(runOnly);
  await flush();
  expect(screen.getByText('The operation could not finish. Open the technical details for more information.')).toBeTruthy();
  expect(screen.getByText('opaque backend detail').closest('details')?.open).toBe(false);
});

it.each(['verify', 'playtest'] as const)('says to press Run when %s could not install the packages', context => {
  render(<GameFailure failure={{ code: 'DEPENDENCIES_MISSING', detail: 'cli text' }} context={context} fallback="gameRun.requestFailed" />);
  expect(screen.getByText(/Press Run and wait until you can play it/)).toBeTruthy();
  expect(screen.queryByText('cli text')).toBeNull();
});

it('captures installation failure without starting a game', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' }))
    .mockResolvedValueOnce(Response.json({ status: 'failed', reasonCode: 'INSTALL_FAILED', logTail: 'registry unavailable' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Install and run' })); await flush();
  expect(screen.getByRole('alert').textContent).toContain('Could not install the game packages');
  expect(screen.getByText('registry unavailable').closest('details')?.open).toBe(true);
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(0);
});

it('localizes installation authorization errors and collapses backend details', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING' }))
    .mockResolvedValueOnce(Response.json({ error: { code: 'FORBIDDEN', message: 'local origin required' } }, { status: 403 }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly, 'zh-CN');
  await flush();
  fireEvent.click(screen.getByRole('button', { name: '仅安装' })); await flush();
  expect(screen.getByRole('alert').textContent).toContain('请在本机 OpenPixo 中操作，并确认有权修改这个项目。');
  expect(screen.getByText('local origin required').closest('details')?.open).toBe(false);
});

it('installs dependencies without running when the user chooses install only', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'npm install' }))
    .mockResolvedValueOnce(Response.json({ status: 'installed', packageManager: 'npm' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Install only' })); await flush();
  expect(gameStatus()).toBe('Packages installed. Select Run to start the game.');
  expect(screen.queryByRole('button', { name: 'Install and run' })).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('continues to show run errors after a successful dependency installation', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'npm install' }))
    .mockResolvedValueOnce(Response.json({ status: 'installed', packageManager: 'npm' }))
    .mockResolvedValueOnce(result({ status: 'failed', reasonCode: 'START_TIMEOUT' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Install and run' })); await flush();
  expect(screen.getByText(/its server never reported an address/)).toBeTruthy();
});

it.each([['en', 'Run', 'Starting…', 'Running in Godot', 'Stop', 'Game stopped', 'The game is running in its own window'],
  ['zh-CN', '运行', '正在启动…', '正在 Godot 中运行', '停止', '游戏已停止', '游戏正在独立窗口中运行']] as const)(
  'starts from the toolbar, shows the native-window stage for Godot, and stops through HTTP (%s)', async (locale, run, starting, running, stop, exited, native) => {
    const started = deferred<Response>();
    const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockReturnValueOnce(started.promise)
      .mockResolvedValueOnce(result({ status: 'exited', engine: 'godot' }));
    vi.stubGlobal('fetch', fetchMock);
    renderGameView({ ...runOnly, projectId: 'my game' }, locale);
    await flush();
    fireEvent.click(runButton(run));
    expect(gameStatus()).toBe(starting);
    await act(async () => started.resolve(result({ status: 'running', engine: 'godot' })));
    expect(gameStatus()).toBe(running);
    expect(screen.getByTestId('panel-game-stage').getAttribute('data-stage')).toBe('native');
    expect(screen.getByText(native)).toBeTruthy();
    expect(screen.queryByTestId('panel-game-frame')).toBeNull();
    expect(fetchMock.mock.calls[1]).toEqual(['/api/projects/my%20game/game/run', expect.objectContaining({ method: 'POST' })]);
    fireEvent.click(runButton(stop));
    await flush();
    expect(gameStatus()).toBe(exited);
    expect(runButton(run)).toBeTruthy();
    expect(fetchMock.mock.calls[2]).toEqual(['/api/projects/my%20game/game/run', expect.objectContaining({ method: 'DELETE' })]);
  });

it('plays a running web game inside the stage with the preview sandbox and keeps Open in browser', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' })));
  renderGameView(runOnly);
  await flush();
  const frame = screen.getByTitle('Game preview');
  expect(screen.getByTestId('panel-game-stage').contains(frame)).toBe(true);
  expect(frame.getAttribute('src')).toBe('http://127.0.0.1:5173/');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-pointer-lock');
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(openExternalUrl).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
  await flush();
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:5173/');
});

it('keeps the same live iframe while the view is hidden and shown again (no game reload)', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' })));
  const view = renderGameView(runOnly);
  await flush();
  const frame = screen.getByTestId('panel-game-frame');
  view.rerenderGame({ hidden: true });
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  view.rerenderGame({ hidden: false });
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(screen.getByTestId('panel-game-frame')).toBe(frame);
});

// D4: after an agent run the daemon makes the preview serve the run's changes, then says so.
it('reloads the live game once when the daemon has refreshed it after an agent run', async () => {
  let refreshedAt: number | undefined;
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/', ...(refreshedAt ? { refreshedAt } : {}) })));
  renderGameView(runOnly);
  await flush();
  const first = screen.getByTestId('panel-game-frame');
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(screen.getByTestId('panel-game-frame')).toBe(first);
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  refreshedAt = Date.now();
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  // The page is asked first whether somebody plays. A page of another server does not answer.
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  const reloaded = screen.getByTestId('panel-game-frame');
  expect(reloaded).not.toBe(first);
  expect(reloaded.getAttribute('src')).toBe('http://127.0.0.1:5173/');
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(screen.getByTestId('panel-game-frame')).toBe(reloaded);
});

// A browser keeps saves by address: without a word, a game opened elsewhere looks as if it lost them.
it.each([
  ['en', 'Another program is using this game\'s usual address', 'They are not lost'],
  ['zh-CN', '这个游戏平时用的地址正被其他程序占用', '它们没有丢失'],
] as const)('says why earlier progress is missing while the game runs at another address (%s)', async (locale, reason, calm) => {
  let run: GameRunStatus = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/', usualAddressTaken: true };
  vi.stubGlobal('fetch', vi.fn(async () => result(run)));
  renderGameView(runOnly, locale);
  await flush();
  const text = screen.getByTestId('game-run-address-taken').textContent;
  expect(text).toContain(reason);
  expect(text).toContain(calm);
  // The game is fine, so nothing about this looks like a failure.
  expect(screen.getByTestId('game-run-notice').dataset.tone).toBeUndefined();
  expect(screen.getByTestId('panel-game-frame')).toBeTruthy();
  run = { ...run, status: 'exited' };
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(screen.queryByTestId('game-run-notice')).toBeNull();
});

it('says nothing about a healthy run at its usual address', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' })));
  renderGameView(runOnly);
  await flush();
  expect(screen.getByTestId('panel-game-frame')).toBeTruthy();
  expect(screen.queryByTestId('game-run-notice')).toBeNull();
});

it.each(['https://example.com/', 'http://localhost.example.com/', 'javascript:alert(1)', 'http://user@127.0.0.1/'])(
  'does not frame or offer unsafe preview URL %s', async url => {
    vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'running', engine: 'threejs', url })));
    renderGameView(runOnly);
    await flush();
    expect(screen.queryByTestId('panel-game-frame')).toBeNull();
    expect(screen.getByTestId('panel-game-stage').getAttribute('data-stage')).toBe('native');
    expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull();
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

it('shows dependency fix and tool settings guidance inline', async () => {
  const configure = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'npm install',
    missingToolGuidance: [{ tool: 'godot', name: 'Godot', configuration: 'engine-settings', hint: 'CLI hint', installUrl: 'https://godotengine.org/download' }] })));
  renderGameView({ ...runOnly, onOpenEngineSettings: configure });
  await flush();
  expect(gameStatus()).toBe('Packages required');
  expect(screen.getByText('Some packages the game needs are missing.')).toBeTruthy();
  expect(screen.getByText('npm install')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Download Godot' }).getAttribute('href')).toBe('https://godotengine.org/download');
  fireEvent.click(screen.getByRole('button', { name: 'Open game engine settings' }));
  expect(configure).toHaveBeenCalledOnce();
});

it('checks a hidden running game at the idle cadence and reads immediately on return', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  const frame = screen.getByTestId('panel-game-frame');
  view.rerenderGame({ hidden: true });
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(2);
  view.rerenderGame({ hidden: false });
  await flush();
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(3);
  expect(screen.getByTestId('panel-game-frame')).toBe(frame);
});

it('polls a running game on the virtual clock and stops polling after unmount', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'running', engine: 'godot' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  expect(gameStatus()).toBe('Running in Godot');
  await act(async () => vi.advanceTimersByTimeAsync(1_499));
  expect(fetchMock).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  view.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

// 2026-11-18: every open project asked for its run status every 1.5 s, about 40
// requests a minute, while nothing was running. Idle now costs one read per 15 s.
it('reads an idle game at most once every 15 seconds', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'idle' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  // The first read on open, then one per 15 s.
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(5);
});

it('watches closely while an agent turn runs, so a game the agent starts shows at once', async () => {
  let status: GameRunStatus = { status: 'idle' };
  const fetchMock = vi.fn(async () => result(status));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  view.rerenderGame({ agentRunning: true });
  await flush();
  // The turn starting is itself a reason to look again.
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(2);
  status = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' };
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(screen.getByTestId('panel-game-stage').getAttribute('data-stage')).toBe('live');
});

it('looks again when the agent turn ends and when the window comes back', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'idle' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView({ ...runOnly, agentRunning: true });
  await flush();
  const before = callsTo(fetchMock, '/game/run').length;
  view.rerenderGame({ agentRunning: false });
  await flush();
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(before + 1);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await flush();
  expect(callsTo(fetchMock, '/game/run')).toHaveLength(before + 2);
});

it('holds the game controls in place without reads or actions before creation', async () => {
  const fetchMock = vi.fn(async () => result({ status: 'idle' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({ probeHeld: true, controls: { verifyAvailable: true, startRequest: { kind: 'run-game', nonce: 1 } } });
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(fetchMock).not.toHaveBeenCalled();
  const panel = screen.getByTestId('panel-game-view');
  expect(panel.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByTestId('game-run-start')).toBeTruthy();
  expect(screen.getByTestId('game-verify')).toBeTruthy();
  expect(screen.getByTestId('panel-game-tuning-toggle')).toBeTruthy();
  for (const button of panel.querySelectorAll('button')) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  await flush();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('ignores a stale GET after a newer start result', async () => {
  const initial = deferred<Response>();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(initial.promise).mockResolvedValueOnce(result({ status: 'running', engine: 'godot' })));
  renderGameView(runOnly);
  fireEvent.click(runButton('Run'));
  await flush();
  await act(async () => initial.resolve(result({ status: 'idle' })));
  expect(gameStatus()).toBe('Running in Godot');
});

it('ignores results from a previous project', async () => {
  const old = deferred<Response>();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(result({ status: 'idle' })));
  const view = renderGameView({ ...runOnly, projectId: 'old' });
  view.rerenderGame({ projectId: 'new' });
  await flush();
  await act(async () => old.resolve(result({ status: 'running', engine: 'godot' })));
  expect(runButton('Run')).toBeTruthy();
  expect(gameStatus()).toBe('');
});

it('shows a request failure and lets the user retry', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockRejectedValueOnce(new Error('offline')));
  renderGameView(runOnly);
  await flush();
  fireEvent.click(runButton('Run'));
  await flush();
  expect(screen.getByRole('alert').textContent).toContain("Couldn't reach OpenPixo's local service");
  expect(gameStatus()).toBe('Run failed');
  expect(runButton('Run')).toBeTruthy();
});

it('offers Run from the empty stage', async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => result(init?.method === 'POST' ? { status: 'starting' } : { status: 'idle' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  const stage = screen.getByTestId('panel-game-stage');
  expect(stage.getAttribute('data-stage')).toBe('empty');
  fireEvent.click(stage.querySelector('button')!);
  await flush();
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
});

it.each(['idle', 'exited', 'failed'] as const)('starts an inactive game once for a checklist request (%s)', async status => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => result(
    init?.method === 'POST' ? { status: 'running', engine: 'godot' } : { status },
  ));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  view.rerenderGame(withStart(1));
  await flush();
  expect(gameStatus()).toBe('Running in Godot');
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  view.rerenderGame(withStart(1));
  await flush();
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  // A verify request with a later nonce does not start the game.
  view.rerenderGame(withStart(2, 'verify'));
  await flush();
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
});

it('consumes an initial checklist request once while its start response is pending', async () => {
  const started = deferred<Response>();
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'idle' })).mockReturnValueOnce(started.promise);
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(withStart(1));
  await flush();
  expect(gameStatus()).toBe('Starting…');
  view.rerenderGame(withStart(1));
  expect(callsTo(fetchMock, '/game/run', 'POST')).toHaveLength(1);
  await act(async () => started.resolve(result({ status: 'running', engine: 'godot' })));
  expect(notifyStarterFactsChanged).toHaveBeenCalledExactlyOnceWith('game');
});

it.each(['starting', 'running'] as const)('does not start an active game again for a checklist request (%s)', async status => {
  const fetchMock = vi.fn(async () => result({ status, engine: 'godot' }));
  vi.stubGlobal('fetch', fetchMock);
  const view = renderGameView(runOnly);
  await flush();
  view.rerenderGame(withStart(1));
  await flush();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('refreshes checklist facts for run transitions without repeating unchanged polls', async () => {
  // Starting, so the run is read on the fast cadence.
  const fetchMock = vi.fn().mockResolvedValueOnce(result({ status: 'starting' }))
    .mockResolvedValueOnce(result({ status: 'running', engine: 'godot' }))
    .mockResolvedValueOnce(result({ status: 'running', engine: 'godot' }))
    .mockResolvedValueOnce(result({ status: 'exited', engine: 'godot' }))
    .mockResolvedValueOnce(result({ status: 'exited', engine: 'godot' }));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView(runOnly);
  await flush();
  expect(notifyStarterFactsChanged).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1_499));
  expect(fetchMock).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(notifyStarterFactsChanged).toHaveBeenCalledExactlyOnceWith('game');
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(notifyStarterFactsChanged).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(notifyStarterFactsChanged).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(1_500));
  expect(notifyStarterFactsChanged).toHaveBeenCalledTimes(2);
});

it.each(['starting', 'running', 'exited'] as const)('hides the install command for a game whose dependencies are ready (%s)', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status, installCommand: 'pnpm install --ignore-workspace' })));
  renderGameView(runOnly);
  await flush();
  expect(screen.queryByText('pnpm install --ignore-workspace')).toBeNull();
});

it('puts the recent run output in the 日志 disclosure', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => result({ status: 'exited', engine: 'phaser', logTail: 'vite ready in 300 ms' })));
  renderGameView(runOnly, 'zh-CN');
  await flush();
  const toggle = screen.getByTestId('panel-game-logs-toggle');
  expect(toggle.textContent).toBe('日志');
  expect(screen.queryByText('vite ready in 300 ms')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByText('vite ready in 300 ms')).toBeTruthy();
});
