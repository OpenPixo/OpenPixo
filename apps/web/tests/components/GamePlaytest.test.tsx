// @vitest-environment jsdom
// Playtest in the 游戏 view (specs/current/openpixo-game-panel.md §4): presets
// run straight from 试玩 ▾, the script editor is a sheet, the report lives in
// the 上次试玩 row.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GAME_PLAYTEST_PRESETS, gamePlaytestPreset, gameStarterPlaytest, parseGamePlaytestRequest } from '@openpixo/contracts';
import { callsTo, gameToolbar, renderGameView, routeFetch } from './game/game-view-harness';

vi.mock('../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

type Body = Record<string, unknown>;
const report = (extra: Record<string, unknown> = {}) => ({ completed: true, durationMs: 5000, inputSupported: true, frames: [], console: [], pageErrors: [], fps: null, ...extra });
function playtestFetch(reply: (body: Body) => Response) {
  return routeFetch((path, method, init) => path.endsWith('/game/playtest') && method === 'POST' ? reply(JSON.parse(String(init?.body))) : undefined);
}
const bodies = (mock: ReturnType<typeof routeFetch>) => callsTo(mock, '/game/playtest', 'POST').map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Body);
// Preset items also read their duration ("… 10 s"), so match on the name's start.
const menuItem = (name: string) => screen.getByRole('menuitem', { name: (accessible) => accessible.startsWith(name) });
function openMenu(name = 'Playtest') { fireEvent.click(gameToolbar().getByRole('button', { name })); }
function openEditor(open = 'Playtest', edit = 'Edit script…') {
  openMenu(open);
  fireEvent.click(screen.getByRole('menuitem', { name: edit }));
  return screen.getByTestId('panel-playtest-sheet');
}
async function start(name = 'Start playtest') {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}

it('explains the fixed movie clock even when Godot replayed inputs', async () => {
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({
    status: 'passed', steps: [{ name: 'run', argv: ['godot', '--write-movie', 'frame.png'] }], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ref: 'frame', width: 1280, height: 720, atMs: 100, label: 'jump' }] }),
  })));
  renderGameView({ projectId: 'my game' });
  openEditor();
  await start();
  expect(await screen.findByText(/Godot records at a fixed simulation rate/)).toBeInTheDocument();
  expect(screen.queryByText(/observation-only movie capture/)).not.toBeInTheDocument();
});

it('opens the script editor as a sheet, sends a bounded script, then reports frames, errors and fps inline', async () => {
  const request = playtestFetch(() => Response.json({ status: 'failed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ref: 'frame', width: 1280, height: 720, atMs: 100, label: 'jump' }],
      console: [{ level: 'error', text: 'fixture console error', atMs: 10 }], pageErrors: ['fixture page error'], fps: { min: 50, avg: 60, samples: 300 } }) }));
  vi.stubGlobal('fetch', request);
  renderGameView({ projectId: 'my game' });
  const sheet = openEditor();
  expect(sheet).toHaveAttribute('data-open');
  fireEvent.click(within(sheet).getByText('Advanced: edit input script'));
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), { target: { value: '[{"key":"Space","press":true},{"capture":"jump"}]' } });
  await start();
  // Sending closes the sheet; the report opens in the 上次试玩 row.
  expect(sheet).not.toHaveAttribute('data-open');
  const summary = await screen.findByTestId('game-playtest-summary');
  expect(within(summary).getByText('fixture page error')).toBeTruthy();
  expect(within(summary).getByText(/fixture console error/)).toBeTruthy();
  expect(within(summary).getByText(/60.0/)).toBeTruthy();
  expect(callsTo(request, '/game/playtest', 'POST')[0]).toEqual(['/api/projects/my%20game/game/playtest', expect.objectContaining({ method: 'POST',
    body: expect.stringContaining('"key":"Space"') })]);
  // The stage shows the last recorded frame.
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toBe('/api/projects/my%20game/game/verify/frame');
});

// An agent's round on the fast clock used to read "Recorded 480000 ms" with a missing frame rate.
it.each([['en', 'Playtest', 'Edit script…', 'Start playtest', /Played 8:00 of game time on a sped-up clock/], ['zh-CN', '试玩', '编辑脚本…', '开始试玩', /用加速时钟玩了 8:00/]] as const)('shows a fast round in minutes of play (%s)', async (locale, open, edit, begin, text) => {
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ fast: true, player: 'checks/player.js', durationMs: 480_000, preset: 'random', seed: 7, states: [{ atMs: 480_000, state: { hp: 3 } }],
      frames: [{ ref: 'frame', width: 1280, height: 720, atMs: 80_000 }] }) })));
  renderGameView({ projectId: 'my game' }, locale);
  openEditor(open, edit);
  await start(begin);
  const summary = await screen.findByTestId('game-playtest-summary');
  expect(within(summary).getByText(text)).toBeInTheDocument();
  expect(within(summary).getByText('1:20')).toBeInTheDocument();
  expect(summary).not.toHaveTextContent(/480000|80000 ms|frame rate|帧率/);
  // The editor plays in real time, so its replay button would be another run.
  expect(within(summary).queryByRole('button', { name: /Replay|重放|回放|重新/ })).toBeNull();
});

it('uses localized unavailability guidance and keeps raw backend errors out of Chinese copy', async () => {
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'unavailable', steps: [{ message: 'raw backend error' }], screenshots: [], missingTools: [],
    playtest: report({ completed: false, durationMs: 0, reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE' }) })));
  renderGameView({}, 'zh-CN');
  openEditor('试玩', '编辑脚本…');
  await start('开始试玩');
  expect(await within(screen.getByTestId('game-playtest-notice')).findByText('请打开 OpenPixo 桌面应用，或安装 Chrome 或 Edge 后重试网页试玩。')).toBeTruthy();
  expect(screen.queryByText('raw backend error')).toBeNull();
});

it('localizes HTTP failures with the shared game error mapper and keeps unknown details collapsed', async () => {
  let calls = 0;
  vi.stubGlobal('fetch', playtestFetch(() => ++calls === 1
    ? Response.json({ error: { code: 'MISSING_TOOL', message: 'raw tool failure' } }, { status: 400 })
    : Response.json({ error: { code: 'FUTURE_REASON', message: 'raw future reason' } }, { status: 500 })));
  renderGameView({}, 'zh-CN');
  openMenu('试玩');
  fireEvent.click(menuItem('只观察 5 秒'));
  expect((await screen.findByRole('alert')).textContent).toContain('工具');
  expect(screen.queryByText('raw tool failure')).toBeNull();
  openMenu('试玩');
  fireEvent.click(menuItem('只观察 5 秒'));
  expect((await screen.findByText('raw future reason')).closest('details')?.open).toBe(false);
});

it.each([
  ['en', 'Playtest', 'Observe for 5 seconds', 'Run right and jump', 'Random keys for 10 seconds', 'Edit script…', 'Advanced: edit input script'],
  ['zh-CN', '试玩', '只观察 5 秒', '向右跑并跳跃', '随机按键 10 秒', '编辑脚本…', '高级设置：编辑输入脚本'],
] as const)('runs bounded presets straight from the menu without JSON (%s)', async (locale, open, observe, runJump, random, edit, advanced) => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView({}, locale);
  openMenu(open);
  expect(screen.getAllByRole('menuitem')).toHaveLength(GAME_PLAYTEST_PRESETS.length + 2);
  for (const [preset, durationMs] of [[random, 10000], [runJump, 5000], [observe, 5000]] as const) {
    if (!screen.queryByRole('menu')) openMenu(open);
    await act(async () => { fireEvent.click(menuItem(preset)); });
    const parsed = parseGamePlaytestRequest(bodies(request).at(-1));
    expect(parsed.durationMs).toBe(durationMs);
    if (preset === observe) expect(parsed).toMatchObject({ script: [], preset: 'observe' });
    else expect(parsed.script).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'Space' })]));
    if (preset === runJump) expect(parsed.script).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'ArrowRight', down: true })]));
    if (preset === random) expect(parsed).toMatchObject({ preset: 'random', seed: expect.any(Number) });
  }
  // The editor shows what ran last.
  const sheet = openEditor(open, edit);
  expect((within(sheet).getByRole('radio', { name: observe }) as HTMLInputElement).checked).toBe(true);
  expect(within(sheet).getByText(advanced).closest('details')?.open).toBe(false);
  fireEvent.click(within(sheet).getByText(advanced));
  expect(within(sheet).getByRole('textbox', { name: /JSON/ })).toBeTruthy();
});

it('explains each preset in plain language and sends the matching keyboard or mouse script', async () => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  let sheet = openEditor();
  expect(within(sheet).getAllByRole('radio')).toHaveLength(GAME_PLAYTEST_PRESETS.length);
  for (const [name, id] of [['Walk with WASD', 'wasd'], ['Click a grid', 'clickGrid'], ['Drag and swap', 'drag']] as const) {
    if (!sheet.hasAttribute('data-open')) sheet = openEditor();
    const radio = within(sheet).getByRole('radio', { name });
    expect(document.getElementById(radio.getAttribute('aria-describedby')!)?.textContent).toMatch(/For .*games/);
    fireEvent.click(radio);
    await start();
    expect(bodies(request).at(-1)).toEqual(parseGamePlaytestRequest(gamePlaytestPreset(id)));
  }
  expect(bodies(request)[1]?.script).toEqual(expect.arrayContaining([{ click: [360, 160] }]));
  expect(bodies(request)[2]?.script).toEqual(expect.arrayContaining([expect.objectContaining({ drag: expect.any(Object) })]));
});

it('shows, edits and copies the seed of seeded presets, and the same seed sends the identical script', async () => {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report({ durationMs: 15000 }) }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  let sheet = openEditor();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Monkey test for 15 seconds' }));
  const seed = within(sheet).getByLabelText('Seed') as HTMLInputElement;
  expect(Number.isInteger(Number(seed.value))).toBe(true);
  fireEvent.change(seed, { target: { value: '31337' } });
  await start();
  sheet = openEditor();
  fireEvent.click(within(sheet).getByRole('button', { name: 'New seed' }));
  expect(seed.value).not.toBe('31337');
  fireEvent.change(seed, { target: { value: '31337' } });
  await start();
  const [first, second] = bodies(request);
  expect(first).toEqual(second);
  expect(first).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('monkey', { seed: 31337 })));
  sheet = openEditor();
  await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Copy seed' })); });
  expect(writeText).toHaveBeenCalledWith('31337');
  expect(within(sheet).getByText('Seed copied')).toBeTruthy();
  fireEvent.change(seed, { target: { value: '4294967296' } });
  expect(within(sheet).getByText('Enter a whole number from 0 to 4294967295.')).toBeTruthy();
  expect((within(sheet).getByRole('button', { name: 'Start playtest' }) as HTMLButtonElement).disabled).toBe(true);
});

it('replays a finished run with the seed recorded in its report', async () => {
  const request = playtestFetch(body => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ durationMs: 10000, preset: body.preset, seed: body.seed }) }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  let sheet = openEditor();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Random keys for 10 seconds' }));
  fireEvent.change(within(sheet).getByLabelText('Seed'), { target: { value: '77' } });
  await start();
  const summary = screen.getByTestId('game-playtest-summary');
  expect(await within(summary).findByText('Seed 77')).toBeTruthy();
  expect(within(summary).getByText('Preset: Random keys for 10 seconds')).toBeTruthy();
  // Switching the editor to another preset must not change what the replay sends.
  sheet = openEditor();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Click a grid' }));
  fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Close' }), { key: 'Escape' });
  await act(async () => { fireEvent.click(within(summary).getByRole('button', { name: 'Replay with this seed' })); });
  expect(bodies(request).at(-1)).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('random', { seed: 77 })));
  sheet = openEditor();
  expect((within(sheet).getByRole('radio', { name: 'Random keys for 10 seconds' }) as HTMLInputElement).checked).toBe(true);
});

// 2026-12-02: a portrait game's agent wrote its own headless-Chrome harness for phone-sized playtests.
it('runs presets at the chosen screen size, scales their points, shows the size and replays at it', async () => {
  const viewport = { width: 540, height: 960 };
  const request = playtestFetch(body => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ durationMs: 10000, preset: body.preset, seed: body.seed, viewport: body.viewport }) }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  fireEvent.change(gameToolbar().getByRole('combobox', { name: 'Screen size' }), { target: { value: '540x960' } });
  openMenu();
  await act(async () => { fireEvent.click(menuItem('Click a grid')); });
  expect(bodies(request).at(-1)).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('clickGrid', { viewport })));
  expect(bodies(request).at(-1)?.script).toEqual(expect.arrayContaining([{ click: [152, 213] }]));
  // The editor shows the same size, and changing it there expands the preset again.
  let sheet = openEditor();
  const size = within(sheet).getByLabelText('Screen size') as HTMLSelectElement;
  expect(size.value).toBe('540x960');
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Random keys for 10 seconds' }));
  fireEvent.change(within(sheet).getByLabelText('Seed'), { target: { value: '77' } });
  await start();
  const summary = screen.getByTestId('game-playtest-summary');
  expect(await within(summary).findByText(/540x960/)).toBeTruthy();
  // A replay uses the size its report recorded, whatever the picker says now.
  fireEvent.change(gameToolbar().getByRole('combobox', { name: 'Screen size' }), { target: { value: '1280x720' } });
  await act(async () => { fireEvent.click(within(summary).getByRole('button', { name: 'Replay with this seed' })); });
  expect(bodies(request).at(-1)).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('random', { seed: 77, viewport })));
  // Back to the default size: the request carries no viewport, exactly as before sizes existed.
  sheet = openEditor();
  fireEvent.change(within(sheet).getByLabelText('Screen size'), { target: { value: '1280x720' } });
  await start();
  expect(bodies(request).at(-1)).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('random', { seed: 77 })));
});

it('refuses a hand-written point outside the chosen screen size', async () => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  const sheet = openEditor();
  fireEvent.change(within(sheet).getByLabelText('Screen size'), { target: { value: '390x844' } });
  fireEvent.click(within(sheet).getByText('Advanced: edit input script'));
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), { target: { value: '[{"click":[1000,100]}]' } });
  await start();
  expect(within(sheet).getByRole('alert')).toBeTruthy();
  expect(bodies(request)).toEqual([]);
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), { target: { value: '[{"click":[380,800]}]' } });
  await start();
  expect(bodies(request).at(-1)).toMatchObject({ script: [{ click: [380, 800] }], viewport: { width: 390, height: 844 } });
});

it('drops preset provenance once the script is edited by hand', async () => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  let sheet = openEditor();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Random keys for 10 seconds' }));
  fireEvent.click(within(sheet).getByText('Advanced: edit input script'));
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), { target: { value: '[{"move":[10,10]}]' } });
  await start();
  const body = bodies(request).at(-1)!;
  expect(body).not.toHaveProperty('preset'); expect(body).not.toHaveProperty('seed');
  expect(body.script).toEqual([{ move: [10, 10] }]);
  sheet = openEditor();
  expect(within(sheet).getAllByRole('radio').some(radio => (radio as HTMLInputElement).checked)).toBe(false);
});

it('keeps an invalid script in the open editor', async () => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  const sheet = openEditor();
  fireEvent.click(within(sheet).getByText('Advanced: edit input script'));
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), { target: { value: 'not json' } });
  await start();
  expect(sheet).toHaveAttribute('data-open');
  expect(within(sheet).getByRole('alert').textContent).toContain('Check the JSON steps');
  expect(bodies(request)).toHaveLength(0);
});

it('lets the user select filmstrip frames, shows the pick on the stage, and shows fps and a console summary', async () => {
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ref: 'first.png', width: 32, height: 32, atMs: 0 }, { ref: 'last.png', width: 32, height: 32, atMs: 5000 }],
      console: [{ level: 'warning', text: 'fixture warning', atMs: 10 }], fps: { avg: 60, min: 50, samples: 300 } }) })));
  renderGameView();
  openMenu();
  await act(async () => { fireEvent.click(menuItem('Observe for 5 seconds')); });
  const summary = screen.getByTestId('game-playtest-summary');
  expect(summary.textContent).toContain('2 frames');
  const strip = await within(summary).findByRole('group', { name: 'Recorded frames' });
  const buttons = strip.querySelectorAll('button');
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toContain('last.png');
  fireEvent.click(buttons[0]!);
  expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('panel-game-shot').getAttribute('src')).toContain('first.png');
  fireEvent.click(buttons[1]!);
  expect(screen.getAllByAltText('Playtest frame 2')[0]?.getAttribute('src')).toContain('last.png');
  expect(within(summary).getByText('Console: 0 errors, 1 warnings')).toBeTruthy();
  expect(within(summary).getByText(/60.0/)).toBeTruthy();
});

it.each([['en', 'The game stood still 2 times, for up to 0.8 s: 0.8 s at 3:12, 0.3 s at 6:40.'], ['zh-CN', '游戏卡住了 2 次，最长 0.8 秒：3:12 卡了 0.8 秒、6:40 卡了 0.3 秒。']] as const)('says when the game stood still (%s)', async (locale, line) => {
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ref: 'a.png', width: 32, height: 32, atMs: 0 }], freezes: [{ atMs: 192_000, ms: 780 }, { atMs: 400_000, ms: 260 }] }) })));
  renderGameView({}, locale);
  openMenu(locale === 'en' ? 'Playtest' : '试玩');
  await act(async () => { fireEvent.click(menuItem(locale === 'en' ? 'Observe for 5 seconds' : '只观察 5 秒')); });
  expect(within(screen.getByTestId('game-playtest-summary')).getByText(line)).toBeTruthy();
});

it.each([['en', 'At 0:12 the game was closed and opened again as the same player. Still there: coins 12, volume 0.4.', 'At 0:30 the game was closed and opened again as the same player. Nothing that had changed was still there.'],
  ['zh-CN', '0:12 关掉游戏，再以同一个玩家重新打开。 还在的：coins 12、volume 0.4。', '0:30 关掉游戏，再以同一个玩家重新打开。 之前改变过的内容都没有留下。']] as const)('says what a player found again after the game was closed (%s)', async (locale, ...lines) => {
  const coins = { name: 'coins', opened: 0, before: 12, after: 12 }, score = { name: 'score', opened: 0, before: 40, after: 0 };
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ref: 'a.png', width: 32, height: 32, atMs: 0 }], reloads: [{ atMs: 12_400, tookMs: 900, still: 1, fields: [coins, { name: 'volume', opened: 1, before: 0.4, after: 0.4 }, score] }, { atMs: 30_000, tookMs: 900, still: 3, fields: [score] }] }) })));
  renderGameView({}, locale);
  openMenu(locale === 'en' ? 'Playtest' : '试玩');
  await act(async () => { fireEvent.click(menuItem(locale === 'en' ? 'Observe for 5 seconds' : '只观察 5 秒')); });
  for (const line of lines) expect(within(screen.getByTestId('game-playtest-summary')).getByText(line)).toBeTruthy();
});

// Builds of late December 2026 also stored what a walk of the hero found and more kinds of findings.
it('opens a saved result of a build that wrote more fields, without what is gone', async () => {
  const shot = (ref: string) => ({ ref, width: 32, height: 32 }), still = [{ burst: 'jump', pictures: 12, atMs: 300 }];
  const watch = { looks: 90, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] };
  const older = { status: 'passed', steps: [], screenshots: [shot('garden.png')], missingTools: [],
    open: [{ place: 'garden', file: 'maps/garden.json', again: 'look', faults: [{ kind: 'hero-through', count: 1, names: [], since: 1 }] }],
    playtest: report({ fast: true, states: [], frames: [{ ...shot('garden.png'), atMs: 0 }],
      walk: { way: 'all', ended: 'everywhere', hero: { name: 'fox', size: [40, 60] }, steps: 9, stops: 1, lost: 0, crossed: [{ name: 'bench', count: 1 }], stoppedBy: [], touched: [], lostApart: 0, unseen: 0, places: ['garden'], image: shot('walk.png'), hits: shot('hits.png') },
      watch: { ...watch, touches: [{ mover: 'ball', other: 'gate', times: 12, unanswered: 5, answers: [], bounces: 5, inside: 17, size: 40 }], clocked: [{ what: 'spark', times: 3, of: 4, ms: 900, x: 10, y: 10 }] },
      look: { still, seams: [{ name: 'hills', axis: 'x', at: 440, atMs: 900, seen: 3, of: 4 }], cuts: [{ name: 'wave', side: 'left', at: 206, atMs: 900, seen: 3, of: 4 }], wraps: [{ name: 'veil', side: 'right', at: 305, atMs: 900, seen: 1, of: 1, size: [256, 64] }],
        unplaced: [{ name: 'gate', picture: 'art/gate.png', file: 'src/assets.ts', line: 2 }] } }) };
  vi.stubGlobal('fetch', routeFetch(path => /\/game\/(?:verify\/latest|playtest)$/u.test(path) ? Response.json(older) : undefined));
  renderGameView();
  expect(await screen.findByTestId('game-verify-summary')).toBeTruthy();
  openMenu();
  await act(async () => { fireEvent.click(menuItem('Observe for 5 seconds')); });
  expect(screen.getByTestId('game-playtest-summary').textContent).toMatch(/Passed · Played 0:05 of game time.*Captured frames \(1\)/u);
  for (const gone of ['bench', 'spark', 'hills', 'wave', 'veil', 'gate.png']) expect(document.body.textContent).not.toContain(gone);
});

it('shows a named picture beside the picture its script compares it with', async () => {
  const shot = (ref: string) => ({ ref, width: 32, height: 32 });
  vi.stubGlobal('fetch', playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ frames: [{ ...shot('bag.png'), atMs: 0, label: 'bag' }],
      bursts: [{ name: 'swing', atMs: 4000, durationMs: 1200, pictures: 12, image: shot('film') }],
      comparisons: [{ step: 'bag', target: 'concept/screen-bag.png', image: shot('beside'), closeups: shot('close'),
        drawing: [{ kind: 'size', name: 'art/hero.png', shown: [100, 160], wanted: [150, 240] }, { kind: 'small-text', name: 'Boots', size: 9, least: 16 },
          ...[[300, 204], [885, 834]].map(shown => ({ kind: 'stretched' as const, name: 'art/panel.png', source: [493, 640], shown, scale: [0.6, 0.3] }))] }] }) })));
  renderGameView();
  openMenu();
  await act(async () => { fireEvent.click(menuItem('Observe for 5 seconds')); });
  const film = within(screen.getByTestId('game-playtest-summary')).getByTestId('game-playtest-burst');
  expect(film.textContent).toContain('swing: 1.2 s of play from 4.0 s, picture by picture.');
  expect(film.querySelector('img')?.getAttribute('src')).toMatch(/\/film$/);
  const row = within(screen.getByTestId('game-playtest-summary')).getByTestId('game-playtest-comparison');
  expect(row.textContent).toContain('bag: target concept/screen-bag.png on the left, the game on the right.');
  expect([...row.querySelectorAll('img')].map(image => image.getAttribute('src')?.split('/').at(-1))).toEqual(['beside', 'close']);
  expect([...row.querySelectorAll('li')].map(item => item.textContent)).toEqual(['art/hero.png is about 33% smaller than in the picture.',
    '“Boots” is too small to read on a phone (9 px, at least 16).', expect.stringContaining('art/panel.png')]);
});

it.each([
  ['life-sim', ['plant', 'sleep', 'harvest', 'sell', 'save', 'reset', 'reload']],
  ['deckbuilder', ['draw', 'play', 'discard', 'purchase', 'next-round']],
  ['tower-defense', ['build', 'target', 'clear']],
  ['turn-based-rpg', ['encounter', 'ability', 'victory']],
  ['action-rpg', ['move', 'cast', 'collect', 'equip', 'exit']],
  ['roguelike', ['move', 'cast', 'collect', 'equip', 'exit', 'upgrade']],
  ['tactics', ['start', 'move', 'enemy-turn', 'resolve']],
  ['management', ['produce', 'sell', 'reinvest']],
] as const)('prefills the %s starter interactions in order and clears checks on a quick playtest', async (genre, labels) => {
  const request = playtestFetch(body => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report(body.assertGenre ? { assertions: { ok: true, checks: [{ step: labels[0], path: 'value', ok: true, message: '' }] } } : {}) }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  const sheet = openEditor();
  fireEvent.change(within(sheet).getByLabelText('Gameplay checks'), { target: { value: genre } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Use starter inputs' }));
  await start();
  const body = bodies(request)[0]!;
  expect(body).toEqual(parseGamePlaytestRequest({ ...gameStarterPlaytest(genre), assertGenre: genre }));
  expect(body).not.toHaveProperty('assertions');
  expect(body).not.toHaveProperty('preset');
  const script = body.script as Body[];
  expect(script.filter(step => step.capture).map(step => step.capture)).toEqual(labels);
  expect(script.filter(step => step.press).map(step => step.key)).toEqual(
    genre === 'life-sim' ? ['Enter', 'Enter', 'Enter', 'Enter', 's', 'r', 'l'] : labels.map(() => 'Enter'));
  expect(await screen.findByText('Gameplay checks passed')).toBeTruthy();
  openMenu();
  await act(async () => { fireEvent.click(menuItem('Observe for 5 seconds')); });
  expect(bodies(request)[1]).not.toHaveProperty('assertGenre');
});

it('keeps invalid custom checks in the editor and shows the missing capture for a valid request', async () => {
  const request = playtestFetch(() => Response.json({ status: 'failed', steps: [], screenshots: [], missingTools: [],
    playtest: report({ snapshots: [], assertions: { ok: false,
      checks: [{ step: 'finish', path: 'gold', ok: false, message: 'Missing snapshot.' }] } }) }));
  vi.stubGlobal('fetch', request);
  renderGameView({}, 'zh-CN');
  const sheet = openEditor('试玩', '编辑脚本…');
  fireEvent.change(within(sheet).getByLabelText('玩法检查'), { target: { value: 'custom' } });
  const rules = within(sheet).getByLabelText('检查规则（JSON）');
  fireEvent.change(rules, { target: { value: '[{}]' } });
  await start('开始试玩');
  expect(within(sheet).getByRole('alert')).toHaveTextContent('检查规则');
  expect(bodies(request)).toEqual([]);
  const assertions = [{ step: 'finish', path: 'gold', op: 'gt', value: 0 }];
  fireEvent.change(rules, { target: { value: JSON.stringify(assertions) } });
  fireEvent.change(within(sheet).getByLabelText('输入脚本（JSON）'), { target: { value: '[{"capture":"finish"}]' } });
  await start('开始试玩');
  expect(bodies(request)[0]).toMatchObject({ assertions });
  expect(bodies(request)[0]).not.toHaveProperty('assertGenre');
  const summary = await screen.findByTestId('game-playtest-summary');
  expect(within(summary).getByText('玩法检查未通过')).toBeTruthy();
  expect(summary).toHaveTextContent('finish');
  expect(summary).toHaveTextContent('gold');
  expect(summary).toHaveTextContent('缺少状态数据');
});

it('requires a matching script and flags an omitted report instead of claiming success', async () => {
  const request = playtestFetch(() => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: report() }));
  vi.stubGlobal('fetch', request);
  renderGameView();
  const sheet = openEditor();
  fireEvent.change(within(sheet).getByLabelText('Gameplay checks'), { target: { value: 'exploration' } });
  expect(sheet).toHaveTextContent('move → interact');
  expect(within(sheet).queryByRole('button', { name: 'Use starter inputs' })).toBeNull();
  await start();
  expect(bodies(request)).toEqual([]);
  expect(within(sheet).getByRole('alert')).toHaveTextContent('capture labels');
  fireEvent.change(within(sheet).getByLabelText('Input script (JSON)'), {
    target: { value: JSON.stringify([{ capture: 'move' }, { capture: 'interact' }]) },
  });
  await start();
  expect(bodies(request)[0]?.assertGenre).toBe('exploration');
  const summary = await screen.findByTestId('game-playtest-summary');
  expect(summary).toHaveTextContent('The runner returned no gameplay checks.');
  expect(within(summary).getByRole('status')).toHaveTextContent('Failed');
});
