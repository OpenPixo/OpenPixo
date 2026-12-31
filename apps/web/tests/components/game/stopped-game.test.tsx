// @vitest-environment jsdom
// 2026-12-31: a tower game died in its boss fight. No button worked any more, and the app said that the game runs and that its
// last check had passed. The player can't tell a game that is broken from one that waits, and has nothing to tell the AI.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameRunStatus } from '@openpixo/contracts';
import { renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', () => ({
  listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })),
  readTuningGameRun: vi.fn(async () => ({ status: 'idle' })), tuningPreviewUrl: () => null,
  TuningRequestError: class extends Error { code = 'x'; },
}));
vi.mock('../../../src/providers/publish', () => ({ fetchProjectEngine: vi.fn(async () => 'phaser') }));

const RUN: GameRunStatus = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' };
const ERROR = `TypeError: Cannot read properties of undefined (reading 'sys')
    at Image3.setTexture (http://127.0.0.1:5173/node_modules/.vite/openpixo/deps/phaser.js?v=d735ccc1:24761:47)
    at TimerEvent2.callback (http://127.0.0.1:5173/src/feedback.ts?t=1798678849624:50:42)`;
const frame = () => screen.getByTestId('panel-game-frame') as HTMLIFrameElement;
const note = () => screen.queryByTestId('panel-game-stopped');
const pageSays = (openpixo: string, error?: unknown, source: Window | null = frame().contentWindow) =>
  act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { openpixo, error }, source })); });
async function show(props: Partial<GameViewProps> = {}, locale: 'en' | 'zh-CN' = 'en') {
  const onShowAi = vi.fn();
  renderGameView({ controls: { verifyAvailable: false, startRequest: null }, onShowAi, ...props }, locale);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.load(frame());
  return onShowAi;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', routeFetch(path => path.endsWith('/game/run') ? Response.json(RUN) : undefined));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([
  ['en', 'The game hit an error and stopped.', 'Start again'],
  ['zh-CN', '游戏出错，停住了。', '重新开始'],
] as const)('says that the game stopped, and starts it again with one click (%s)', async (locale, text, button) => {
  await show({}, locale);
  expect(note()).toBeNull();
  await pageSays('stopped', ERROR);
  expect(note()!.textContent).toContain(text);
  // What the error is called means nothing to somebody who plays.
  expect(note()!.textContent).not.toContain('TypeError');
  const broken = frame();
  fireEvent.click(screen.getByRole('button', { name: button }));
  expect(frame()).not.toBe(broken);
  expect(note()).toBeNull();
});

it('hands the error to the AI with one click, in words it can work with', async () => {
  const onShowAi = await show();
  await pageSays('stopped', ERROR);
  fireEvent.click(screen.getByRole('button', { name: 'Let the AI fix it' }));
  expect(onShowAi).toHaveBeenCalledOnce();
  const [text, attachments] = onShowAi.mock.calls[0]!;
  expect(attachments).toEqual([]);
  expect(text).toContain("TypeError: Cannot read properties of undefined (reading 'sys')");
  expect(text).toContain('at TimerEvent2.callback (src/feedback.ts:50:42)');
  // Sent once. The game still stands there, and can be started again meanwhile.
  expect(screen.queryByRole('button', { name: 'Let the AI fix it' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Start again' })).toBeTruthy();
});

it.each<[string, Partial<GameViewProps>]>([['while it builds the game for the first time', { notYet: 'building' }], ['where nobody can write', { viewerOnly: true }]])('leaves the AI alone %s', async (_, props) => {
  await show(props);
  await pageSays('stopped', ERROR);
  expect(note()).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Let the AI fix it' })).toBeNull();
});

it('goes away when the game goes on, and believes only the page of the game', async () => {
  await show();
  await pageSays('stopped', ERROR, window);
  expect(note()).toBeNull();
  await pageSays('stopped', { not: 'a text' });
  expect(note()).toBeTruthy();
  await pageSays('goes-on');
  expect(note()).toBeNull();
});

// A first-time user of the same day took the page of code of a half-made change for something they had broken.
it('says that the AI is in the middle of a change, and of a game left like that that it stopped', async () => {
  await show({ agentRunning: true });
  await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { openpixo: 'stopped', error: ERROR, neverStarted: true }, source: frame().contentWindow })); });
  expect(screen.getByTestId('panel-game-mid-change').textContent).toBe('The AI is in the middle of a change. The game comes back by itself in a moment.');
  expect(note()).toBeNull();
  cleanup();
  await show({ agentRunning: false });
  await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { openpixo: 'stopped', error: ERROR, neverStarted: true }, source: frame().contentWindow })); });
  expect(note()!.textContent).toContain('The game hit an error and stopped.');
  expect(screen.queryByTestId('panel-game-mid-change')).toBeNull();
});
