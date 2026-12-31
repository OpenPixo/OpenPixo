// @vitest-environment jsdom
// Verify in the 游戏 view (specs/current/openpixo-game-panel.md §4): the same
// `POST /game/verify` the dialog made, guidance inline under the toolbar,
// and a 上次验证 row that expands to step logs and screenshots.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gameDrawingFaultText, type GameDrawingFault, type GameVerifyResult } from '@openpixo/contracts';
import { takeProjectComposerPrefill } from '../../src/state/composer-prefill';
import { callsTo, gameStatus, gameToolbar, renderGameView, routeFetch } from './game/game-view-harness';

const { notifyStarterFactsChanged } = vi.hoisted(() => ({ notifyStarterFactsChanged: vi.fn() }));
vi.mock('../../src/components/project-start/events', () => ({ notifyStarterFactsChanged }));
vi.mock('../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));

beforeEach(() => notifyStarterFactsChanged.mockClear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const flush = async () => { await act(async () => {}); };
const verifyButton = (name = 'Verify') => gameToolbar().getByRole('button', { name });
const verifyWith = (...responses: Array<() => Response>) => {
  let index = 0;
  return routeFetch((path, method) => {
    if (path.endsWith('/game/verify') && method === 'POST') return responses[Math.min(index++, responses.length - 1)]!();
    return undefined;
  });
};
const passed: GameVerifyResult = { status: 'passed', missingTools: [], screenshots: [], steps: [] };

it('refreshes a playable preview during a build, showing its issues without starting a process', async () => {
  vi.useFakeTimers();
  try {
    let captures = 0;
    const api = routeFetch(path => {
      if (path.endsWith('/game/verify/latest') && ++captures > 1) return Response.json({
        ...passed, status: 'failed', screenshots: [{ ref: 'battle', width: 1280, height: 720 }],
        visual: { screen: 'fight', issues: ['card: text overflow'] },
      });
      return undefined;
    });
    vi.stubGlobal('fetch', api);
    const view = renderGameView({ agentRunning: true });
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toContain('/battle');
    // Once the AI is done, its own check says so in its line, and tells the rest when it is opened.
    view.rerenderGame({ agentRunning: false });
    await flush();
    fireEvent.click(within(screen.getByTestId('game-verify-summary')).getAllByRole('button', { expanded: false })[0]!);
    expect(screen.getByText('card: text overflow')).toBeTruthy();
    expect(callsTo(api, '/game/run', 'POST')).toHaveLength(0);
    fireEvent.click(within(screen.getByTestId('panel-game-stage')).getByRole('button', { name: 'Run' }));
    await flush();
    expect(callsTo(api, '/game/run', 'POST')).toHaveLength(1);
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it('replaces a stored failure with a later result that has no screenshot', async () => {
  // Stage 1 of Ricochet Dungeon (2026-12-16): `game verify` failed three times, then
  // `--steps check,build` passed, yet 上次验证 kept showing the first failure.
  vi.useFakeTimers();
  try {
    const step = (name: 'check' | 'build', status: 'passed' | 'failed', logRef: string) =>
      ({ name, status, argv: [], exitCode: status === 'passed' ? 0 : 1, durationMs: 1, logRef, timedOut: false });
    let polls = 0;
    vi.stubGlobal('fetch', routeFetch(path => {
      if (!path.endsWith('/game/verify/latest')) return undefined;
      return Response.json(++polls === 1
        ? { ...passed, status: 'failed', steps: [step('check', 'failed', 'check-1')] }
        : { ...passed, steps: [step('check', 'passed', 'check-4'), step('build', 'passed', 'build-4')] });
    }));
    const view = renderGameView();
    await flush();
    const summary = () => within(screen.getByTestId('game-verify-summary'));
    expect(summary().getByTitle('Check: Failed')).toBeTruthy();
    view.rerenderGame({ agentRunning: true });
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(summary().getByTitle('Check: Passed')).toBeTruthy();
    expect(summary().getByTitle('Build: Passed')).toBeTruthy();
    expect(summary().queryByTitle('Check: Failed')).toBeNull();
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it('says that a game runs when only its picture still differs, and calls broken what is broken', async () => {
  // Two of three people read a red "Failed" beside a reply that said the stage was done (2026-12-31).
  const differs: GameDrawingFault = { kind: 'missing-part', name: 'lamp', share: 0.5 };
  const result = (drawing: GameDrawingFault[], extra: Partial<GameVerifyResult['steps'][number]> = {}): GameVerifyResult => ({
    ...passed, status: 'failed', drawing,
    steps: [{ name: 'run', status: 'failed', message: drawing.map(gameDrawingFaultText).join('\n'), argv: [], exitCode: 0, durationMs: 1, logRef: 'run', timedOut: false, ...extra }],
  });
  const shown = async (latest: GameVerifyResult) => {
    vi.stubGlobal('fetch', routeFetch(path => (path.endsWith('/game/verify/latest') ? Response.json(latest) : undefined)));
    const view = renderGameView();
    const summary = await screen.findByTestId('game-verify-summary');
    const seen = { status: summary.getAttribute('data-status'), text: summary.textContent };
    view.unmount();
    return seen;
  };
  const runs = await shown(result([differs]));
  expect(runs.status).toBe('passed');
  expect(runs.text).toContain('The game runs');
  expect(runs.text).toContain('Still differs from its picture');
  expect(runs.text).not.toContain('Failed');
  // It crashed, waited too long, reported something itself, or shows the engine's placeholder.
  // The store keeps the beginning of a long message, and a castle differed in too many parts for it (2026-12-31).
  const many = Array.from({ length: 20 }, (_, i): GameDrawingFault => ({ ...differs, name: `lamp${i}` })), told = many.map(gameDrawingFaultText).join('\n');
  expect(told.length).toBeGreaterThan(2000);
  expect((await shown(result(many, { message: told.slice(0, 2000) }))).status).toBe('passed');
  expect((await shown(result([differs], { message: '' }))).status).toBe('failed');
  expect((await shown(result([differs], { exitCode: 1 }))).status).toBe('failed');
  expect((await shown(result([differs], { timedOut: true }))).status).toBe('failed');
  expect((await shown(result([differs], { message: 'The page threw an error.' }))).status).toBe('failed');
  expect((await shown(result([{ kind: 'missing-picture' } as GameDrawingFault]))).status).toBe('failed');
});

it('keeps a result verified here, with its time, while the stored copy of it is polled', async () => {
  vi.useFakeTimers();
  try {
    const result = { ...passed, steps: [{ name: 'check', status: 'passed', argv: [], exitCode: 0, durationMs: 1, logRef: 'local-check', timedOut: false }] };
    let stored: unknown = null;
    vi.stubGlobal('fetch', routeFetch((path, method) => {
      if (path.endsWith('/game/verify') && method === 'POST') { stored = result; return Response.json(result); }
      if (path.endsWith('/game/verify/latest')) return Response.json(stored);
      return undefined;
    }));
    const view = renderGameView({ agentRunning: true });
    await flush();
    fireEvent.click(verifyButton());
    await flush();
    expect(screen.getByTestId('game-verify-summary').querySelector('time')).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(4500));
    expect(screen.getByTestId('game-verify-summary').querySelector('time')).not.toBeNull();
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it.each([
  ['en', 'Verify', 'Open the OpenPixo desktop app or install Chrome or Edge for local game capture.', 'The build was verified successfully.'],
  ['zh-CN', '验证', '请打开 OpenPixo 桌面应用，或安装 Chrome 或 Edge 后重试游戏截图。', '构建已验证通过。'],
] as const)('explains unavailable screenshots inline without losing the successful build (%s)', async (locale, verify, hint, build) => {
  vi.stubGlobal('fetch', verifyWith(() => Response.json({ status: 'unavailable', missingTools: [], screenshots: [], steps: [
    { name: 'build', status: 'passed', argv: [], exitCode: 0, durationMs: 1, logRef: 'build', timedOut: false },
    { name: 'run', status: 'unavailable', reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', message: 'raw host message', argv: [], exitCode: null, durationMs: 0, logRef: 'run', timedOut: false },
  ] })));
  renderGameView({}, locale);
  fireEvent.click(verifyButton(verify));
  const notice = await screen.findByTestId('game-verify-notice');
  expect(within(notice).getByText(hint)).toBeTruthy();
  expect(within(notice).getByText(build)).toBeTruthy();
  expect(screen.queryByText('raw host message')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([
  ['en', 'godot', 'Godot', 'https://godotengine.org/download', 'engine-settings', 'Download Godot', 'Set the executable path in game engine settings, then verify again.'],
  ['zh-CN', 'godot', 'Godot', 'https://godotengine.org/download', 'engine-settings', '下载 Godot', '安装后，可在游戏引擎设置中填写可执行文件路径，然后重新验证。'],
  ['zh-CN', 'npm', 'Node.js (npm)', 'https://nodejs.org', 'path', '下载 Node.js (npm)', '安装后，请确认该工具已加入 PATH，并重启 OpenPixo 后重新验证。'],
] as const)('shows actionable localized installation guidance inline (%s, %s)', async (locale, tool, name, installUrl, configuration, download, hint) => {
  vi.stubGlobal('fetch', verifyWith(() => Response.json({ status: 'unavailable', missingTools: [tool], steps: [], screenshots: [],
    missingToolGuidance: [{ tool, name, installUrl, configuration, hint: 'CLI guidance' }] })));
  renderGameView({}, locale);
  fireEvent.click(verifyButton(locale === 'en' ? 'Verify' : '验证'));
  expect((await screen.findByRole('link', { name: download })).getAttribute('href')).toBe(installUrl);
  expect(screen.getByText(hint)).toBeTruthy();
  expect(screen.queryByText('CLI guidance')).toBeNull();
});

it('verifies through HTTP, fetches a step log on demand, and links missing tools to settings', async () => {
  const request = routeFetch((path, method) => {
    if (path.endsWith('/game/verify') && method === 'POST') return Response.json({ status: 'unavailable', missingTools: ['godot'], screenshots: [],
      steps: [{ name: 'check', status: 'unavailable', argv: ['godot'], logRef: 'log', timedOut: false, durationMs: 0, exitCode: null }] });
    if (path.endsWith('/game/verify/log')) return new Response('Godot is not installed');
    return undefined;
  });
  vi.stubGlobal('fetch', request);
  const settings = vi.fn();
  renderGameView({ onOpenEngineSettings: settings });
  fireEvent.click(verifyButton());
  expect(await screen.findByText('Missing tools: godot')).toBeTruthy();
  expect(callsTo(request, '/game/verify', 'POST')[0]).toEqual(['/api/projects/game/game/verify', expect.objectContaining({ method: 'POST', body: '{}' })]);
  // An incomplete check run here opens its row on the step details.
  const summary = screen.getByTestId('game-verify-summary');
  expect(within(summary).getByRole('button', { expanded: true })).toBeTruthy();
  const details = within(summary).getAllByText('Check').map(node => node.closest('details')).find(Boolean)!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await screen.findByText('Godot is not installed')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open game engine settings' }));
  expect(settings).toHaveBeenCalledOnce();
});

it('runs inline once per checklist request and verifies again for a new one', async () => {
  const fetchMock = verifyWith(() => Response.json(passed));
  vi.stubGlobal('fetch', fetchMock);
  const start = (nonce: number) => ({ controls: { verifyAvailable: true, startRequest: { kind: 'verify' as const, nonce } } });
  const view = renderGameView({ ...start(1), projectId: 'my game' });
  await flush();
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toEqual([['/api/projects/my%20game/game/verify', expect.objectContaining({ method: 'POST', body: '{}' })]]);
  expect(notifyStarterFactsChanged).toHaveBeenCalledExactlyOnceWith('my game');
  expect(screen.getByTestId('game-verify-summary')).toBeTruthy();
  view.rerenderGame(start(1));
  await flush();
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toHaveLength(1);
  view.rerenderGame(start(2));
  await flush();
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toHaveLength(2);
  expect(notifyStarterFactsChanged).toHaveBeenCalledTimes(2);
  // A run-game request does not verify.
  view.rerenderGame({ controls: { verifyAvailable: true, startRequest: { kind: 'run-game', nonce: 3 } } });
  await flush();
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toHaveLength(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('refreshes checklist facts for an unsuccessful verification result but not an HTTP failure', async () => {
  const fetchMock = verifyWith(() => Response.json({ ...passed, status: 'failed' }), () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  const start = (nonce: number) => ({ controls: { verifyAvailable: true, startRequest: { kind: 'verify' as const, nonce } } });
  const view = renderGameView(start(1));
  await flush();
  expect(notifyStarterFactsChanged).toHaveBeenCalledExactlyOnceWith('game');
  view.rerenderGame(start(2));
  await flush();
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toHaveLength(2);
  expect(notifyStarterFactsChanged).toHaveBeenCalledOnce();
});

it('says a Godot export was not tried for want of templates, and does not blame the game', async () => {
  const step = (name: 'check' | 'build', rest: object) => ({ name, argv: [], exitCode: 0, durationMs: 1, logRef: `${name}-1`, timedOut: false, ...rest });
  vi.stubGlobal('fetch', verifyWith(() => Response.json({ ...passed, steps: [step('check', { status: 'passed' }),
    step('build', { status: 'skipped', exitCode: 1, reasonCode: 'EXPORT_TEMPLATES_MISSING', message: 'Not exported: for the agent' })] })));
  renderGameView();
  await flush();
  fireEvent.click(verifyButton());
  await flush();
  const summary = within(screen.getByTestId('game-verify-summary'));
  expect(summary.getByTitle('Build: Skipped')).toBeTruthy();
  fireEvent.click(summary.getAllByRole('button')[0]!);
  expect(summary.getByText(/Your game is not at fault/)).toBeTruthy();
  expect(summary.queryByText(/for the agent/)).toBeNull();
});

// 2026-12-31: an experienced developer saw "Last verification: Failed · Build" for an hour. Opened, the row said "Build Failed" again.
it('says why a step failed as soon as the row is open', async () => {
  const step = (name: 'check' | 'build', rest: object) => ({ name, argv: [], exitCode: 0, durationMs: 1, logRef: `${name}-1`, timedOut: false, ...rest });
  vi.stubGlobal('fetch', verifyWith(() => Response.json({ ...passed, status: 'failed', steps: [step('check', { status: 'passed', message: 'a note for the agent' }),
    step('build', { status: 'failed', exitCode: 1, message: 'Two files name a path outside the game:\n- art/list.json:4' })] })));
  renderGameView();
  await flush();
  fireEvent.click(verifyButton());
  await flush();
  const reason = screen.getByText(/art\/list\.json:4/);
  expect(reason.closest('details')!.open).toBe(true);
  expect(screen.queryByText(/a note for the agent/)).toBeNull();
  expect(screen.queryByText(/Check the log for details/)).toBeNull();
});

it('localizes coded request errors and collapses unknown diagnostics', async () => {
  vi.stubGlobal('fetch', verifyWith(
    () => Response.json({ error: { code: 'MISSING_TOOL', message: 'raw engine lookup failure' } }, { status: 400 }),
    () => Response.json({ error: { code: 'FUTURE_REASON', message: 'opaque failure' } }, { status: 500 }),
  ));
  renderGameView({}, 'zh-CN');
  fireEvent.click(verifyButton('验证'));
  await flush();
  expect(screen.getByRole('alert').textContent).toContain('工具');
  expect(screen.queryByText('raw engine lookup failure')).toBeNull();
  fireEvent.click(verifyButton('验证'));
  await flush();
  expect(screen.getByText('opaque failure').closest('details')?.open).toBe(false);
  expect(screen.getByRole('alert').textContent).not.toContain('opaque failure');
});

it('reports a malformed successful HTTP response instead of silently discarding verification', async () => {
  vi.stubGlobal('fetch', verifyWith(() => new Response('not JSON', { status: 200 })));
  renderGameView();
  fireEvent.click(verifyButton());
  await flush();
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(notifyStarterFactsChanged).not.toHaveBeenCalled();
});

it('shows the stored latest result and its screenshot on the stage without verifying', async () => {
  const fetchMock = routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json({
    status: 'passed', missingTools: [], screenshots: [{ ref: 'shot-1', width: 640, height: 360 }],
    steps: [
      { name: 'check', status: 'passed', argv: [], exitCode: 0, durationMs: 1, logRef: 'check', timedOut: false },
      { name: 'run', status: 'failed', argv: [], exitCode: 1, durationMs: 1, logRef: 'run', timedOut: false },
    ],
  }) : undefined);
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({}, 'zh-CN');
  const summary = await screen.findByTestId('game-verify-summary');
  expect(summary.textContent).toContain('上次验证');
  expect(within(summary).getByTitle('检查：通过')).toBeTruthy();
  expect(within(summary).getByTitle('运行：失败')).toBeTruthy();
  // A stored result carries no time; a stored result stays collapsed.
  expect(summary.querySelector('time')).toBeNull();
  expect(within(summary).getByRole('button', { expanded: false })).toBeTruthy();
  const stage = screen.getByTestId('panel-game-stage');
  expect(stage.getAttribute('data-stage')).toBe('shot');
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toBe('/api/projects/game/game/verify/shot-1');
  expect(callsTo(fetchMock, '/game/verify', 'POST')).toHaveLength(0);
});

it('shows the picture of an agent replay while it builds, and keeps it after a check without one', async () => {
  vi.useFakeTimers();
  try {
    const answers = [passed, { ...passed, picture: { ref: 'fight', width: 1280, height: 720 } },
      { ...passed, steps: [{ name: 'check' as const, status: 'passed' as const, argv: [], exitCode: 0, durationMs: 1, logRef: 'later', timedOut: false }],
        picture: { ref: 'fight', width: 1280, height: 720 } }];
    let polls = 0;
    vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json(answers[Math.min(polls++, 2)]) : undefined));
    renderGameView({ agentRunning: true });
    await flush();
    expect(screen.queryByTestId('panel-game-shot')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toContain('/fight');
    // The replay is no verification: 上次验证 gets no new time from it.
    expect(screen.getByTestId('game-verify-summary').querySelector('time')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toContain('/fight');
    expect(screen.getByTestId('game-verify-summary').querySelector('time')).not.toBeNull();
  } finally { vi.useRealTimers(); }
});

it('shows the last screenshot under the native-window note while Godot runs', async () => {
  vi.stubGlobal('fetch', routeFetch((path, method) => {
    if (path.endsWith('/game/run') && method === 'GET') return Response.json({ status: 'running', engine: 'godot' });
    if (path.endsWith('/game/verify/latest')) return Response.json({ ...passed, screenshots: [{ ref: 'shot-2', width: 1, height: 1 }] });
    return undefined;
  }));
  renderGameView();
  await flush(); await flush();
  expect(screen.getByTestId('panel-game-stage').getAttribute('data-stage')).toBe('native');
  expect(screen.getByText('The game is running in its own window')).toBeTruthy();
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toBe('/api/projects/game/game/verify/shot-2');
});

it('shows the picture of a game that was replayed but never verified, without a result to report', async () => {
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest')
    ? Response.json({ status: 'unavailable', steps: [], screenshots: [], missingTools: [], picture: { ref: 'replayed', width: 1, height: 1 } }) : undefined));
  renderGameView();
  await flush(); await flush();
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toBe('/api/projects/game/game/verify/replayed');
  expect(screen.queryByTestId('game-verify-summary')).toBeNull();
});

it('captures a screenshot from the playtest menu and times the result', async () => {
  const fetchMock = verifyWith(() => Response.json(passed));
  vi.stubGlobal('fetch', fetchMock);
  renderGameView();
  fireEvent.click(screen.getByTestId('game-playtest-menu'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Run + screenshot' }));
  await flush();
  const [, init] = callsTo(fetchMock, '/game/verify', 'POST')[0] as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ steps: ['check', 'build', 'run'], screenshot: true });
  expect(screen.getByTestId('game-verify-summary').querySelector('time')?.textContent).toBe('just now');
  expect(gameStatus()).toBe('');
});

// 2026-12-02: a portrait game's agent wrote its own headless-Chrome harness for phone-sized shots.
it.each([['en', 'Screen size', '540×960 phone, portrait'], ['zh-CN', '画面尺寸', '540×960 手机竖屏']] as const)(
  'takes Run + screenshot at the screen size chosen in the toolbar (%s)', async (locale, label, phone) => {
    const fetchMock = verifyWith(() => Response.json(passed));
    vi.stubGlobal('fetch', fetchMock);
    renderGameView({}, locale);
    const select = gameToolbar().getByRole('combobox', { name: label }) as HTMLSelectElement;
    expect(within(select).getByRole('option', { name: phone })).toBeTruthy();
    fireEvent.change(select, { target: { value: '540x960' } });
    fireEvent.click(screen.getByTestId('game-playtest-menu'));
    fireEvent.click(screen.getByRole('menuitem', { name: locale === 'en' ? 'Run + screenshot' : '运行并截图' }));
    await flush();
    const [, init] = callsTo(fetchMock, '/game/verify', 'POST')[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ steps: ['check', 'build', 'run'], screenshot: true, viewport: { width: 540, height: 960 } });
  });

it('shows Verify and Playtest only for a folder-backed project', async () => {
  vi.stubGlobal('fetch', routeFetch());
  renderGameView({ controls: { verifyAvailable: false, startRequest: null } });
  await flush();
  expect(gameToolbar().queryByRole('button', { name: 'Verify' })).toBeNull();
  expect(gameToolbar().queryByRole('button', { name: 'Playtest' })).toBeNull();
  expect(gameToolbar().getByRole('button', { name: 'Run' })).toBeTruthy();
});

// 暗影锻炉 run, 2026-12-06: `game verify --screenshot --compare <layout image>` puts the screen's
// target picture beside the capture; the user sees it here and the next capture compares again.
it('shows a stored comparison with its target and keeps comparing on Run + screenshot', async () => {
  const comparison = { target: 'concept/screen-bag.png', image: { ref: 'cmp-1', width: 1092, height: 990 } };
  const fetchMock = routeFetch((path, method) => {
    if (path.endsWith('/game/verify/latest')) return Response.json({ ...passed, screenshots: [{ ref: 'shot-3', width: 540, height: 960 }], comparison });
    if (path.endsWith('/game/verify') && method === 'POST') return Response.json(passed);
    if (path.endsWith('/game/verify/cmp-1') || path.endsWith('/game/verify/shot-3')) return new Response(new Blob(['x'], { type: 'image/jpeg' }));
    return undefined;
  });
  vi.stubGlobal('fetch', fetchMock);
  renderGameView();
  const summary = await screen.findByTestId('game-verify-summary');
  fireEvent.click(within(summary).getByRole('button', { expanded: false }));
  const shown = await within(summary).findByTestId('game-verify-comparison');
  expect(shown.textContent).toContain('Target concept/screen-bag.png on the left');
  await flush();
  // The comparison image is fetched from the verification artifacts like any screenshot.
  expect(callsTo(fetchMock, '/game/verify/cmp-1', 'GET')).toHaveLength(1);
  fireEvent.click(screen.getByTestId('game-playtest-menu'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Run + screenshot' }));
  await flush();
  const [, init] = callsTo(fetchMock, '/game/verify', 'POST')[0] as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ steps: ['check', 'build', 'run'], screenshot: true, compare: 'concept/screen-bag.png' });
});

// 弹弓小巫师 run, 2026-12-26: whole screens side by side looked close, and the blurred frames did not show.
it.each([
  ['en', ['panel-gold is shown 4.6 times its size, so it looks blurred.', 'preview is squeezed out of proportion.', '“需 18 星” is too small to read on a phone (14 px, at least 18).', '“Start” uses the font Marker, which the game does not load.', 'A picture is missing.',
    'castle is sharp where the picture is blurred, so the screen loses its depth.', 'tile is about 9% smaller than in the picture.', 'button has another colour than in the picture (#63249c, there #48b406).'], 'The same spots close up'],
  ['zh-CN', ['panel-gold 被放大到原来的 4.6 倍，看起来会糊。', 'preview 被拉变形了。', '“需 18 星”在手机上太小，看不清（14 像素，至少要 18）。', '“Start”用的字体 Marker 没有随游戏加载。', '有一张图片缺失。',
    '原图里虚化的地方，castle 是清晰的，画面没有了景深。', 'tile 比原图里小了约 9%。', 'button 的颜色和原图不一样（现在 #63249c，原图 #48b406）。'], '同一位置的放大图'],
] as const)('shows what was measured on the screenshot, and the close-ups beside the target (%s)', async (locale, lines, closeups) => {
  const size = { source: [260, 181] as [number, number], shown: [567, 840] as [number, number] };
  const latest: GameVerifyResult = { ...passed, status: 'failed', screenshots: [{ ref: 'shot-6', width: 540, height: 960 }],
    drawing: [{ kind: 'enlarged', name: 'panel-gold', ...size, scale: [2.18, 4.64] }, { kind: 'stretched', name: 'preview', ...size, scale: [0.3, 0.2] }, { kind: 'small-text', name: '需 18 星', size: 14, least: 18 },
      { kind: 'font', name: 'Start', font: 'Marker' }, { kind: 'missing-picture', name: '__MISSING' },
      { kind: 'too-sharp', name: 'castle', share: 0.7 }, { kind: 'size', name: 'tile', shown: [200, 200], wanted: [220, 220] }, { kind: 'colour', name: 'button', shown: '#63249c', wanted: '#48b406' }],
    comparison: { target: 'concept/map.png', image: { ref: 'cmp-6', width: 1092, height: 990 }, closeups: { ref: 'close-6', width: 1552, height: 814 } } };
  const fetchMock = routeFetch((path) => {
    if (path.endsWith('/game/verify/latest')) return Response.json(latest);
    if (/\/game\/verify\/(cmp|close|shot)-6$/.test(path)) return new Response(new Blob(['x'], { type: 'image/jpeg' }));
    return undefined;
  });
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary');
  fireEvent.click(within(summary).getAllByRole('button', { expanded: false })[0]!);
  expect(within(await within(summary).findByTestId('game-verify-drawing')).getAllByRole('listitem').map(item => item.textContent)).toEqual(lines);
  expect(within(summary).getByTestId('game-verify-comparison').textContent).toContain(closeups);
  await flush();
  expect(callsTo(fetchMock, '/game/verify/close-6', 'GET')).toHaveLength(1);
});

// 合兵守堤 run, 2026-12-21: the agent's proof waited for the first screen after a 2 s intro. The
// user sees how it was taken and why it went stale, and Run + screenshot takes it the same way.
it.each([
  ['en', 'Run + screenshot', 'Screen prepare: its entry in src/visuals.json, its images changed after the comparison.',
    'Screenshot taken with: wait until openpixoState() phaseName = "prepare", 0.5 s delay, URL parameters ?layout=example. Run + screenshot uses the same.'],
  ['zh-CN', '运行并截图', '画面 prepare：对比之后，它在 src/visuals.json 里的条目、它用到的图片有改动。',
    '截图方式：等到 openpixoState() phaseName = "prepare"、延迟 0.5 秒、网址参数 ?layout=example。运行并截图会沿用。'],
] as const)('shows how a screenshot was taken and why the first screen went stale, and captures the same way again (%s)', async (locale, capture, stale, settings) => {
  const taken = { waitMs: 500, waitFor: { path: 'phaseName', equals: 'prepare' }, query: 'layout=example' };
  const latest: GameVerifyResult = { ...passed, screenshots: [{ ref: 'shot-5', width: 540, height: 960 }], capture: taken, visualReview: 'stale',
    firstScreen: { status: 'stale', screen: 'prepare', changed: ['inventory', 'images'] } };
  const fetchMock = routeFetch((path, method) => {
    if (path.endsWith('/game/verify/latest')) return Response.json(latest);
    if (path.endsWith('/game/verify') && method === 'POST') return Response.json(latest);
    if (/\/game\/verify\/shot-\d$/.test(path)) return new Response(new Blob(['x'], { type: 'image/jpeg' }));
    return undefined;
  });
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary');
  fireEvent.click(within(summary).getAllByRole('button', { expanded: false })[0]!);
  expect((await within(summary).findByTestId('game-verify-first-screen-stale')).textContent).toBe(stale);
  expect(within(summary).getByTestId('game-verify-capture').textContent).toBe(settings);
  fireEvent.click(within(summary).getByRole('button', { name: capture }));
  await flush();
  const [, init] = callsTo(fetchMock, '/game/verify', 'POST')[0] as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ steps: ['check', 'build', 'run'], screenshot: true, ...taken });
});

// A renamed or deleted layout image used to block every later Run + screenshot from this view.
it.each([
  ['en', 'Run + screenshot', 'No comparison: concept/screen-bag.png is no longer in the project. Run + screenshot takes plain screenshots now.'],
  ['zh-CN', '运行并截图', '没有对照：项目里已找不到 concept/screen-bag.png。之后运行并截图只截图，不再对照。'],
] as const)('says a comparison was skipped because its image is gone, and stops sending that target (%s)', async (locale, capture, note) => {
  const comparison = { target: 'concept/screen-bag.png', image: { ref: 'cmp-1', width: 1092, height: 990 } };
  const skipped: GameVerifyResult = { ...passed, screenshots: [{ ref: 'shot-4', width: 540, height: 960 }],
    comparisonSkipped: { target: 'concept/screen-bag.png', reason: 'missing' } };
  const fetchMock = routeFetch((path, method) => {
    if (path.endsWith('/game/verify/latest')) return Response.json({ ...passed, screenshots: [{ ref: 'shot-3', width: 540, height: 960 }], comparison });
    if (path.endsWith('/game/verify') && method === 'POST') return Response.json(skipped);
    if (/\/game\/verify\/(cmp-1|shot-\d)$/.test(path)) return new Response(new Blob(['x'], { type: 'image/jpeg' }));
    return undefined;
  });
  vi.stubGlobal('fetch', fetchMock);
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary');
  fireEvent.click(within(summary).getByRole('button', { expanded: false }));
  await within(summary).findByTestId('game-verify-comparison');
  fireEvent.click(within(summary).getByRole('button', { name: capture }));
  expect(await within(summary).findByText(note)).toBeTruthy();
  expect(within(summary).queryByTestId('game-verify-comparison')).toBeNull();
  fireEvent.click(within(summary).getByRole('button', { name: capture }));
  await flush();
  const bodies = callsTo(fetchMock, '/game/verify', 'POST').map(call => JSON.parse(String((call as [string, RequestInit])[1].body)));
  expect(bodies).toEqual([
    { steps: ['check', 'build', 'run'], screenshot: true, compare: 'concept/screen-bag.png' },
    { steps: ['check', 'build', 'run'], screenshot: true },
  ]);
});

it.each([
  ['en', 'pending', 'Visual checks pending'],
  ['zh-CN', 'needs-replay', '已完成截图对照'],
  ['en', 'stale', 'The visual evidence is out of date'],
  ['zh-CN', 'reviewed', '首屏已完成对照'],
] as const)('explains visual review separately from a successful build in %s (%s)', async (locale, visualReview, text) => {
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json({ ...passed, visualReview }) : undefined));
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary');
  // The AI's own check never opens by itself: it pushed the game into a strip and asked a beginner to replay an input (2026-12-30).
  const row = within(summary).getAllByRole('button', { expanded: false })[0]!;
  expect(row.textContent).toContain(locale === 'en' ? 'Passed' : '通过');
  expect(/画面还没对照完|Picture not compared yet/.test(row.textContent!)).toBe(visualReview !== 'reviewed');
  fireEvent.click(row);
  expect(within(summary).getByText(new RegExp(text))).toBeTruthy();
});

// 堕天, 2026-12-29: every check passed, and the owner's own screen showed the game with black borders.
it.each([
  ['en', ['On a 1366×768 screen 49% of the game is cut off.', 'On a 2560×1440 screen the game fills only 56% of the space it could.',
    '403 uncut picture sheets (803 MB) ship with the game beside the pictures cut from them.', 'The game loads files from working folders in 7 places, for example references/town.png. Tidying up there would break it.']],
  ['zh-CN', ['在 1366×768 的屏幕上，画面有 49% 被切掉。', '在 2560×1440 的屏幕上，画面只占可用空间的 56%。',
    '有 403 张没拆开的大图（803 MB）和拆好的小图一起放进了游戏，会让下载变大。', '游戏有 7 处在读取工作文件夹里的文件，例如 references/town.png。清理那里会让游戏缺图。']],
] as const)('shows what players would notice in the finished game (%s)', async (locale, lines) => {
  const latest: GameVerifyResult = { ...passed, shipping: [
    { kind: 'window', setting: 'integer', cutOff: { screen: [1366, 768], percent: 49 }, small: { screen: [2560, 1440], percent: 56 } },
    { kind: 'uncut-sheets', count: 403, megabytes: 803, example: 'art/a.png', pieces: 16 },
    { kind: 'working-files', count: 7, examples: [{ file: 'game/town.gd', line: 12, path: 'references/town.png' }] }] };
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json(latest) : undefined));
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary');
  // The row says 通过, so nobody would open it to look for them.
  const row = within(summary).getAllByRole('button', { expanded: false })[0]!;
  expect(row.textContent).toContain(locale === 'en' ? '4 things to improve' : '4 处可以改进');
  fireEvent.click(row);
  const notes = within(await within(summary).findByTestId('game-verify-shipping'));
  expect(notes.getAllByRole('listitem').map(item => item.textContent)).toEqual(lines);
  // The user knows what is wrong now, and has the words for it in the message box.
  fireEvent.click(notes.getByRole('button', { name: locale === 'en' ? 'Have the AI fix this' : '让 AI 改好' }));
  const asked = takeProjectComposerPrefill('game')!.text;
  for (const line of lines) expect(asked).toContain(`- ${line}`);
});

it('says one thing, not "1 things"', async () => {
  const latest: GameVerifyResult = { ...passed, shipping: [{ kind: 'working-files', count: 7, examples: [{ file: 'game/town.gd', line: 12, path: 'references/town.png' }] }] };
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json(latest) : undefined));
  renderGameView({}, 'en');
  expect((await screen.findByTestId('game-verify-summary')).textContent).toContain('1 thing to improve');
});

// First-time user, 2026-12-30: jam and honey were gone after the preview was enlarged, and the last check said it had passed.
it.each([
  ['en', ['Gone when the game is enlarged while it runs, until it is started again: jam-jar, honey, flame (3) and 1 more.', 'In the wrong place or size when the game is enlarged while it runs: "Score", sky.'], '2 things to improve', 'Have the AI fix this'],
  ['zh-CN', ['游戏运行时放大窗口，这些会消失，重新运行才会回来：jam-jar、honey、flame (3)，另有 1 样。', '游戏运行时放大窗口，这些的位置或大小会不对："Score"、sky。'], '2 处可以改进', '让 AI 改好'],
] as const)('says what is lost when the running game is enlarged, and shows it (%s)', async (locale, lines, pill, ask) => {
  const latest: GameVerifyResult = { ...passed, enlarged: { from: [520, 820], to: [1280, 720], image: { ref: 'enlarged-ref', width: 1932, height: 570 }, screens: [
    { where: 'opening', things: [{ kind: 'gone', name: 'jam-jar', count: 1 }, { kind: 'gone', name: 'honey', count: 1 }, { kind: 'elsewhere', name: 'Score', count: 1, words: true }] },
    { where: 'inside', things: [{ kind: 'gone', name: 'flame', count: 3 }, { kind: 'gone', name: 'seed', count: 1 }, { kind: 'size', name: 'sky', count: 1 }] }] } };
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest') ? Response.json(latest) : undefined));
  renderGameView({}, locale);
  const summary = await screen.findByTestId('game-verify-summary'), row = within(summary).getAllByRole('button', { expanded: false })[0]!;
  expect(row.textContent).toContain(pill);
  fireEvent.click(row);
  const notes = within(await within(summary).findByTestId('game-verify-shipping'));
  expect(notes.getAllByRole('listitem').map(item => item.textContent)).toEqual(lines);
  expect(within(summary).getByTestId('game-verify-enlarged')).toBeTruthy();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/game/verify/enlarged-ref'))).toBe(true));
  fireEvent.click(notes.getByRole('button', { name: ask }));
  expect(takeProjectComposerPrefill('game')!.text).toContain(`- ${lines[0]}`);
});

// First-time user, 2026-12-30: "上次验证 失败" stood in red under a game the AI was still building. A day later it stood there
// while the AI changed a finished game, and opened on eighteen lines of its own notes. Minutes later all of it was repaired.
it.each([['while a new game is built for the first time', 'building'], ['while it changes a finished game', undefined]] as const)('holds back the agent’s own failed check %s', async (_, notYet) => {
  const failed: GameVerifyResult = { ...passed, status: 'failed', steps: [{ name: 'run', status: 'failed', argv: [], exitCode: 1, durationMs: 1, logRef: 'run', timedOut: false }] };
  vi.stubGlobal('fetch', routeFetch((path) => path.endsWith('/game/verify/latest') ? Response.json(failed) : undefined));
  const view = renderGameView({ agentRunning: true, notYet });
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/game/verify/latest'))).toBe(true));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  expect(screen.queryByTestId('game-verify-summary')).toBeNull();
  view.rerenderGame({ agentRunning: false, notYet: undefined });
  expect(await screen.findByTestId('game-verify-summary')).toBeTruthy();
});

it('stops calling a game passed or failed once its files changed after the check', async () => {
  // An undo left a game that could not start, over a green "Passed" from before it (undo1, 2026-12-31).
  for (const status of ['passed', 'failed'] as const) {
    let changed = false;
    const steps: GameVerifyResult['steps'] = [{ name: 'run', status, argv: [], exitCode: status === 'passed' ? 0 : 1, durationMs: 1, logRef: 'a-log', timedOut: false }];
    vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/verify/latest')
      ? Response.json({ ...passed, status, steps, ...(changed ? { gameChangedSince: true } : {}) }) : undefined));
    const view = renderGameView({ refreshKey: 1 });
    await flush();
    const row = () => screen.getByTestId('game-verify-summary');
    const verdict = status === 'passed' ? 'Passed' : 'Failed';
    expect(row().textContent).toContain(verdict);

    changed = true;
    view.rerenderGame({ refreshKey: 2 });
    await waitFor(() => expect(row().textContent).toContain('The game has changed since'));
    expect(row().textContent).not.toContain(verdict);
    expect(row().dataset.status).toBe('skipped');
    // Opened, it still tells what it found then.
    fireEvent.click(within(row()).getAllByRole('button', { expanded: false })[0]!);
    expect(screen.getByTestId('game-verify-older').textContent).toContain(verdict);

    // Checked again: the line speaks for the game as it is.
    changed = false;
    view.rerenderGame({ refreshKey: 3 });
    await waitFor(() => expect(row().dataset.status).toBe(status));
    view.unmount();
  }
});
