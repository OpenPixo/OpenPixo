// @vitest-environment jsdom
// Who gets the keys: the first-time user of 2026-12-30 pressed the app's own buttons, and then the game heard no key.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStage } from '../../../src/components/game/GameStage';
import { PanelHeader } from '../../../src/components/panel/PanelHeader';
import { I18nProvider } from '../../../src/i18n';
import { gameViewElement, renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));
vi.mock('../../../src/providers/publish', () => ({ fetchProjectEngine: vi.fn(async () => 'phaser') }));

const RUNNING = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/', logTail: 'vite ready in 300 ms' };
let running = false;
const flush = async () => { await act(async () => {}); };
const frame = () => screen.getByTestId('panel-game-frame');
/** A click with the mouse. Enter or Space on a button makes one too, without a `detail`. */
const click = (id: string) => { const button = screen.getByTestId(id); button.focus(); fireEvent.click(button, { detail: 1 }); };
const show = async (props: Partial<GameViewProps> = {}) => { const view = renderGameView({ controls: { verifyAvailable: false, startRequest: null }, ...props }); await flush(); return view; };

beforeEach(() => {
  running = false;
  vi.stubGlobal('fetch', routeFetch((path, method) => {
    if (!path.endsWith('/game/run')) return undefined;
    if (method === 'POST') running = true;
    return Response.json(running ? RUNNING : { status: 'idle' });
  }));
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe('the keys', () => {
  // The button that was Run is Stop by then: Space stopped the game instead of jumping.
  it('go to the game once it is there after Run', async () => {
    await show();
    click('game-run-start');
    await flush();
    expect(document.activeElement).toBe(screen.getByTestId('game-run-stop'));
    fireEvent.load(frame());
    expect(document.activeElement).toBe(frame());
  });

  it('stay with somebody who writes meanwhile, and with a game the AI started', async () => {
    const box = document.body.appendChild(document.createElement('textarea'));
    const view = await show();
    click('game-run-start');
    await flush();
    box.focus();
    fireEvent.load(frame());
    expect(document.activeElement).toBe(box);
    view.unmount();
    box.blur();
    await show();
    fireEvent.load(frame());
    expect(document.activeElement).toBe(document.body);
  });

  it('go back to the game after a fold beside it is opened with the mouse, not with the keyboard', async () => {
    running = true;
    await show();
    click('panel-game-logs-toggle');
    expect(document.activeElement).toBe(frame());
    const fold = screen.getByTestId('panel-game-logs-toggle');
    fold.focus();
    fireEvent.click(fold, { detail: 0 });
    expect(document.activeElement).toBe(fold);
  });

  // Enter made the window small again, because the button still had the focus.
  it('go to the game after the panel is enlarged', async () => {
    running = true;
    const view = await show();
    view.rerender(<>{gameViewElement({ controls: { verifyAvailable: false, startRequest: null } })}
      <I18nProvider initial="en"><PanelHeader view="game" onViewChange={() => {}} menuItems={[]} onFocusModeChange={() => {}} focusMode={false} ready /></I18nProvider></>);
    await flush();
    click('workspace-maximize-toggle');
    expect(document.activeElement).toBe(frame());
  });

  it('stay with the game when it is loaded again while it is played', () => {
    const stage = (reloadKey: number) => <I18nProvider initial="en">
      <GameStage content={{ kind: 'live', url: RUNNING.url, fixedPage: true }} reloadKey={reloadKey} />
    </I18nProvider>;
    const view = render(stage(1)), before = frame();
    before.focus();
    view.rerender(stage(2));
    expect(frame()).not.toBe(before);
    fireEvent.load(frame());
    expect(document.activeElement).toBe(frame());
  });

  it('go to a running game that the user asks for in the chat', async () => {
    running = true;
    const view = await show();
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();
    view.rerenderGame({ controls: { verifyAvailable: false, startRequest: { kind: 'run-game', nonce: 1 } } });
    await flush();
    expect(document.activeElement).toBe(frame());
  });
});
