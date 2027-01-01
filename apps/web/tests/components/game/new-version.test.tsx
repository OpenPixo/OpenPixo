// @vitest-environment jsdom
// 2026-12-30: a first-time user pressed Run while the AI was still building. The game started again under their hands,
// without a word, with every file the AI saved. While somebody plays, a newer version waits until they ask for it.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameRunStatus, GameTuningParameter } from '@openpixo/contracts';
import { installMockOpenPixoHost } from '@openpixo/host/testing';
import { renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

const parameter = { id: 'jump', key: 'jump', label: 'jump', group: 'Player', owner: '', type: 'int', source: 'web-json', value: 460,
  defaultValue: 460, literal: '460', min: 100, max: 800, step: 10, filePath: 'src/tuning.json', line: 1, fileHash: 'h' } as unknown as GameTuningParameter;
vi.mock('../../../src/components/tuning/tuning-api', () => ({
  listGameTuning: vi.fn(async () => ({ parameters: [parameter], warnings: [] })),
  updateGameTuning: vi.fn(async () => ({ parameter: { ...parameter, value: 700, fileHash: 'h2' } })),
  readTuningGameRun: vi.fn(async () => ({ status: 'idle' })), tuningPreviewUrl: () => null,
  TuningRequestError: class extends Error { code = 'x'; },
}));
vi.mock('../../../src/providers/publish', () => ({ fetchProjectEngine: vi.fn(async () => 'phaser') }));
vi.mock('../../../src/components/game/game-mark', async (original) => ({
  ...(await original<object>()), takeGamePicture: async () => ({ src: 'data:image/png;base64,', width: 800, height: 600 }),
}));

let run: GameRunStatus;
const frame = () => screen.getByTestId('panel-game-frame') as HTMLIFrameElement;
const note = () => screen.queryByTestId('panel-game-new-version');
/** In small steps: React works off what a step changed only at its end. */
const wait = async (ms: number) => { for (let left = ms; left >= 0; left -= 250) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 250)); }); };
/** The daemon has taken an agent run in. The view reads it within 1.5 s. */
const runEnds = (filesChangedAt = Date.now()) => { run = { ...run, refreshedAt: Date.now(), filesChangedAt }; };
/** The page in the frame says something, as `live-page.ts` in the daemon makes it. */
const pageSays = (openpixo: string, source: Window | null = frame().contentWindow) =>
  act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { openpixo }, source })); });
/** What the page in the frame is told. It answers with `answer`, when it is one of ours. */
function listen(answer?: string): string[] {
  const told: string[] = [], page = frame().contentWindow!;
  vi.spyOn(page, 'postMessage').mockImplementation(((message: { openpixo: string }) => {
    told.push(message.openpixo);
    if (answer) window.dispatchEvent(new MessageEvent('message', { data: { openpixo: answer }, source: page }));
  }) as typeof page.postMessage);
  return told;
}
async function show(props: Partial<GameViewProps> = {}, locale: 'en' | 'zh-CN' = 'en') {
  const view = renderGameView({ controls: { verifyAvailable: false, startRequest: null }, ...props }, locale);
  await wait(0);
  fireEvent.load(frame());
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  run = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' };
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/run') ? Response.json(run) : undefined));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a newer version of the game', () => {
  it.each([
    ['en', 'You are still playing the old version.', 'Start the new one'],
    ['zh-CN', 'AI 改了游戏，你玩的还是刚才那一版。', '换成新的'],
  ] as const)('waits for somebody who plays, and comes with one click (%s)', async (locale, text, button) => {
    await show({}, locale);
    await wait(5_000);
    const played = frame();
    played.focus();
    runEnds();
    await wait(5_000);
    expect(frame()).toBe(played);
    expect(note()!.textContent).toContain(text);
    // Over an upright game it lay on the score and the pause button for whole evenings (2026-12-31).
    expect(screen.getByTestId('panel-game-stage').contains(note())).toBe(false);
    expect(screen.getByRole('toolbar').contains(screen.getByRole('button', { name: button }))).toBe(true);
    const take = screen.getByRole('button', { name: button });
    take.focus();
    fireEvent.click(take);
    await wait(5_000);
    const fresh = frame();
    expect(fresh).not.toBe(played);
    expect(note()).toBeNull();
    // The game goes on with the keys, and it was loaded once.
    fireEvent.load(fresh);
    expect(document.activeElement).toBe(fresh);
    await wait(5_000);
    expect(frame()).toBe(fresh);
  });

  // What they asked for comes as soon as it is there. A change nobody asked for waits (`live-page.ts` decides by this).
  it('tells the page how long ago the user wrote to the AI', async () => {
    await show({ askedAt: Date.now() - 40_000 });
    const sent: object[] = [];
    vi.spyOn(frame().contentWindow!, 'postMessage').mockImplementation(((message: object) => { sent.push(message); }) as Window['postMessage']);
    await wait(5_000); runEnds(); await wait(1_500);
    expect(sent).toEqual([{ openpixo: 'changed', asked: expect.any(Number) }]);
    expect((sent[0] as { asked: number }).asked).toBeGreaterThanOrEqual(45_000);
  });

  it('comes by itself when nobody plays, and once they stop', async () => {
    await show();
    await wait(5_000);
    const first = frame();
    runEnds();
    await wait(3_000);
    const second = frame();
    expect(second).not.toBe(first);
    expect(note()).toBeNull();
    fireEvent.load(second);
    await wait(5_000);
    second.focus();
    runEnds();
    await wait(4_000);
    expect(frame()).toBe(second);
    expect(note()).toBeTruthy();
    act(() => second.blur());
    await wait(1_000);
    expect(frame()).not.toBe(second);
    expect(note()).toBeNull();
  });

  // Somebody with a controller never needs to click into the frame.
  it('waits for a controller in use', async () => {
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ buttons: [{ pressed: true }], axes: [0] }], configurable: true });
    try {
      await show();
      await wait(5_000);
      const played = frame();
      runEnds();
      await wait(4_000);
      expect(frame()).toBe(played);
      expect(note()).toBeTruthy();
    } finally { Reflect.deleteProperty(navigator, 'getGamepads'); }
  });

  // They circle something in it, so nobody touches the game itself.
  it('waits for somebody who shows the AI a picture of it', async () => {
    const restore = installMockOpenPixoHost();
    try {
      await show({ onShowAi: vi.fn() });
      await wait(5_000);
      const played = frame(), told = listen();
      fireEvent.click(screen.getByTestId('game-mark'), { detail: 1 });
      await wait(0);
      runEnds();
      await wait(5_000);
      expect(frame()).toBe(played);
      expect(note()).toBeTruthy();
      fireEvent.keyDown(screen.getByTestId('game-mark-words'), { key: 'Escape' });
      await wait(5_000);
      // They are back in it, with the keys.
      expect(frame()).toBe(played);
      expect(note()).toBeTruthy();
      expect(told).toEqual(['hold', 'changed', 'free']);
    } finally { restore(); }
  });

  // 2027-01-01: what they took was half made. It ran without its pictures, and the good version was gone.
  it('is not offered while the AI is in the middle of the next change', async () => {
    await show({ agentRunning: true });
    await pageSays('waiting');
    expect(note()).toBeTruthy();
    run = { ...run, midChange: true };
    await wait(1_500);
    expect(note()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start the new one' })).toBeNull();
    // The page on screen is the good one: nothing to say about it.
    expect(screen.queryByTestId('panel-game-loaded-mid-change')).toBeNull();
    const { midChange: _, ...whole } = run;
    run = whole;
    await wait(1_500);
    expect(note()).toBeTruthy();
  });

  it.each([['en', 'The AI is in the middle of a change.'], ['zh-CN', 'AI 正改到一半']] as const)('is what somebody waits for who started the game in the middle of a change (%s)', async (locale, text) => {
    run = { ...run, midChange: true };
    await show({ agentRunning: true }, locale);
    const line = screen.getByTestId('panel-game-loaded-mid-change');
    expect(line.textContent).toContain(text);
    expect(screen.getByTestId('panel-game-stage').contains(line)).toBe(false);
    const { midChange: _, ...whole } = run;
    run = whole;
    await wait(1_500);
    expect(screen.queryByTestId('panel-game-loaded-mid-change')).toBeNull();
  });

  it('is left to a page that knows by itself whether it is played', async () => {
    await show();
    await wait(5_000);
    const page = frame(), told = listen('taking');
    runEnds();
    await wait(5_000);
    expect(told).toEqual(['changed']);
    // It loads itself again, so the view does not do it a second time.
    expect(frame()).toBe(page);
    expect(note()).toBeNull();
  });

  it('shows while the page says that it waits, until the page was loaded again', async () => {
    await show();
    await pageSays('waiting', window);
    expect(note()).toBeNull();
    await pageSays('waiting');
    expect(note()).toBeTruthy();
    await pageSays('something else');
    expect(note()).toBeTruthy();
    const page = frame();
    fireEvent.load(page);
    expect(frame()).toBe(page);
    expect(note()).toBeNull();
  });

  it('is not loaded twice in a page that its own dev server has just loaded again', async () => {
    await show();
    await wait(5_000);
    const page = frame();
    page.focus();
    fireEvent.load(page);
    runEnds();
    await wait(5_000);
    expect(frame()).toBe(page);
    expect(note()).toBeNull();
  });

  // The AI wrote its last file, then checked the game for minutes while somebody already played that version.
  it('is no news to somebody who already plays what the run made', async () => {
    const wrote = Date.now();
    await wait(2_000);
    await show();
    const page = frame(), told = listen();
    page.focus();
    await wait(60_000);
    runEnds(wrote);
    await wait(5_000);
    act(() => page.blur());
    await wait(5_000);
    expect([frame(), note(), told]).toEqual([page, null, []]);
  });

  it('is no news in a game that is opened after the run', async () => {
    runEnds();
    await show();
    const page = frame(), told = listen();
    await wait(5_000);
    expect([frame(), told]).toEqual([page, []]);
  });
});

// Vite ends when it looks at a file that is just being written, and the daemon starts it again at the same address.
it('leaves the game on screen while its server is started again', async () => {
  await show();
  const page = frame();
  run = { ...run, status: 'starting' };
  await wait(2_000);
  expect(frame()).toBe(page);
  run = { ...run, status: 'running' };
  await wait(2_000);
  expect(frame()).toBe(page);
  run = { ...run, status: 'failed', reasonCode: 'PROCESS_EXITED' };
  await wait(2_000);
  expect(screen.queryByTestId('panel-game-frame')).toBeNull();
});

it('tells the page to take a value the user has just saved, whoever played a moment ago', async () => {
  await show();
  const told = listen();
  fireEvent.click(screen.getByTestId('panel-game-tuning-toggle'));
  await wait(0);
  fireEvent.change(screen.getAllByRole('slider')[0]!, { target: { value: '700' } });
  await wait(2_000);
  expect(told).toEqual(['take']);
});
