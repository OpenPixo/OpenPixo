// @vitest-environment jsdom
// A maker played whole evenings of four minutes to see one repaired moment again, and the menu beside the game offered
// "Walk with WASD" in a game that has none (2026-12-31). The agent had long opened that moment with `?at=…`.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { callsTo, gameToolbar, renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const points = [{ name: 'The storm', opensAt: 'at=storm&seed=7', image: '1f0c' }, { name: 'Harbour', opensAt: 'at=harbour' }];
const frame = () => screen.getByTestId('panel-game-frame') as HTMLIFrameElement;

/** The view as `FileWorkspace` holds it: the start lives above, and every click is a new one. */
function show(status: 'idle' | 'running') {
  let run = status, starts = 0;
  const api = routeFetch((path, method) => {
    if (!path.endsWith('/game/run')) return undefined;
    if (method === 'POST') run = 'running';
    return Response.json(run === 'running' ? { status: 'running', url: 'http://127.0.0.1:5199/' } : { status: 'idle' });
  });
  vi.stubGlobal('fetch', api);
  const onStartAt = vi.fn((point: Parameters<NonNullable<GameViewProps['onStartAt']>>[0]) => { act(() => view.rerenderGame({ startAt: point && { ...point, start: ++starts } })); });
  const view = renderGameView({ startPoints: points, onStartAt });
  return { api, onStartAt };
}
const choose = (name: string) => {
  fireEvent.click(gameToolbar().getByRole('button', { name: 'Playtest' }));
  fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name }));
};

it('starts the running game at a moment, away from the saved game, and again on another click', async () => {
  const { onStartAt } = show('running');
  await waitFor(() => expect(frame().src).toBe('http://127.0.0.1:5199/'));
  choose('The storm');
  expect(onStartAt).toHaveBeenCalledWith(points[0]);
  expect(frame().src).toBe('http://start-1.localhost:5199/?at=storm&seed=7');
  expect(screen.getByTestId('panel-game-started-at')).toHaveTextContent('Started at: The storm. Your own saved game stays as it is.');
  choose('The storm');
  expect(frame().src).toBe('http://start-2.localhost:5199/?at=storm&seed=7');
  fireEvent.click(screen.getByRole('button', { name: 'From the beginning' }));
  expect(frame().src).toBe('http://127.0.0.1:5199/');
  expect(screen.queryByTestId('panel-game-started-at')).toBeNull();
});

it('runs a game that is not running, at that moment', async () => {
  const { api } = show('idle');
  await waitFor(() => expect(gameToolbar().getByRole('button', { name: 'Playtest' })).toBeEnabled());
  choose('Harbour');
  await waitFor(() => expect(frame().src).toBe('http://start-1.localhost:5199/?at=harbour'));
  expect(callsTo(api, '/game/run', 'POST')).toHaveLength(1);
});

it('says which entries the user plays and which the computer plays', async () => {
  show('idle');
  await waitFor(() => expect(gameToolbar().getByRole('button', { name: 'Playtest' })).toBeEnabled());
  fireEvent.click(gameToolbar().getByRole('button', { name: 'Playtest' }));
  const menu = screen.getByRole('menu').textContent!;
  const at = ['Start here', 'The storm', 'Harbour', 'Let the computer press the keys', 'Observe for 5 seconds'].map(text => menu.indexOf(text));
  // What it looks like there says more than the agent's word for it.
  expect([...screen.getByRole('menu').querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual([expect.stringMatching(/\/game\/verify\/1f0c$/)]);
  expect(at.every((place, i) => place >= 0 && (i === 0 || place > at[i - 1]!))).toBe(true);
});
