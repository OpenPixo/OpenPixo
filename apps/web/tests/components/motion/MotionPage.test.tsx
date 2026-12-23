// @vitest-environment jsdom
// 动态角色 against /api/motion/*, stubbed at fetch. jsdom draws no WebGL, so the player is a stand-in here.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MotionCharacter, MotionCharactersResponse, MotionJob, MotionPortrait, MotionStatus } from '@openpixo/contracts';

import { MOTION_NEW, MOTION_NEW_CG, MotionPage } from '../../../src/components/motion/MotionPage';
import { handOffPicture, resetHandedPictureForTests } from '../../../src/components/tools/picture-handoff';
import { forgetPaidRequestsForTests } from '../../../src/hooks/usePaidRequest';
import { I18nProvider } from '../../../src/i18n';
import type { Locale } from '../../../src/i18n/types';
import { refreshMotionStatus } from '../../../src/providers/motion';
import { buildPath, parseRoute } from '../../../src/router';

const signedIn = (id: string) => ({ availability: 'available', signedIn: true, user: { id } });
let account: ReturnType<typeof signedIn>;
let available = 100;
const refreshCredits = vi.hoisted(() => vi.fn(async () => null));
vi.mock('../../../src/hooks/useOpenPixoAccount', () => ({
  refreshOpenPixoCredits: refreshCredits,
  useOpenPixoAccount: () => ({ status: account, loading: false, failed: false }),
  useOpenPixoCredits: () => ({ credits: { available, reserved: 0, subscription: null } }),
  isCloudAccountAvailable: () => true,
}));
const actor = {
  canvas: null as unknown as HTMLCanvasElement, kind: 'standing' as 'standing' | 'living-cg', moods: ['calm', 'happy'], params: { angleX: [-30, 30] as const, mouthOpen: [0, 1] as const },
  update: vi.fn(), mood: vi.fn((name: string) => name), talk: vi.fn(), blink: vi.fn(), setStatic: vi.fn(), lookAt: vi.fn(), lookAway: vi.fn(), fit: vi.fn(), frame: vi.fn(), set: vi.fn(), release: vi.fn(),
};
const player = { createPixoMotion: vi.fn(async () => actor) };
vi.mock('../../../src/components/motion/motion-player', () => ({ loadMotionPlayer: async () => player, canShowMotion: () => true }));

const PORTRAIT = '11111111-2222-4333-8444-555555555555', ID = '22222222-2222-4333-8444-555555555555', OTHER = '33333333-2222-4333-8444-555555555555', at = '2026-11-27T00:00:00.000Z';
const portrait = (change: Partial<MotionPortrait> = {}): MotionPortrait => ({ id: PORTRAIT, mode: 'bust', state: 'painting', text: 'a fox knight', fromPicture: false, used: false, errorCode: null, createdAt: at, expiresAt: at, ...change });
const job = (change: Partial<MotionJob> = {}): MotionJob => ({ id: 'job-00000001', characterId: ID, state: 'building', progress: 0.5, creditsReserved: 60, creditsCharged: null, errorCode: null, createdAt: at, updatedAt: at, ...change });
const fox = (change: Partial<MotionCharacter> = {}): MotionCharacter => ({ id: ID, name: 'Fox Knight', mode: 'bust', state: 'ready', portraitId: PORTRAIT, file: { bytes: 4, sha256: 'a'.repeat(64) }, job: null, createdAt: at, updatedAt: at, ...change });

let status: MotionStatus, answer: MotionCharactersResponse, painted: MotionPortrait, fetchMock: ReturnType<typeof vi.fn>;
let libraryResponse: (() => Promise<Response>) | undefined, engines: Record<string, string>;
const sent = (path: string, method: string): unknown[] => fetchMock.mock.calls.filter(([url, init]) => String(url) === path && (init?.method ?? 'GET') === method).map(([, init]) => init?.body ?? null);
const flush = async (): Promise<void> => { await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };

beforeEach(async () => {
  forgetPaidRequestsForTests();
  account = signedIn('one');
  available = 100;
  libraryResponse = undefined;
  engines = { game: 'phaser' };
  actor.canvas = document.createElement('canvas');
  actor.kind = 'standing';
  status = { available: true, signedIn: true, service: { paused: false, priceVersion: 4, price: 60, fullPrice: 320, livingCgPrice: 90, livingCgRemoveUiPrice: 15, outfitPrice: 30, portraitPrice: 4, portraitPicturePrice: 7, portraitsPerDay: 10, portraitsLeft: 7 } };
  answer = { characters: [fox()], suggestions: [] };
  painted = portrait({ state: 'ready' });
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input), method = init?.method ?? 'GET';
    if (path === '/api/motion/service') return Response.json(status);
    const game = /^\/api\/projects\/([^/]+)\/engine$/u.exec(path)?.[1];
    if (game) return engines[game] ? Response.json({ profile: { engine: engines[game] } }) : new Response('{}', { status: 400 });
    if (path === '/api/motion/characters') return libraryResponse ? libraryResponse() : Response.json(answer);
    if (path === `/api/motion/characters/${ID}` && method === 'DELETE') return Response.json({});
    if (path === '/api/motion/portraits' && method === 'POST') return Response.json(portrait());
    if (path === `/api/motion/portraits/${PORTRAIT}`) return Response.json(painted);
    if (path === '/api/motion/living-cg' && method === 'POST') return Response.json(job({ state: 'waiting', progress: 0, creditsReserved: 90 }));
    if (path === '/api/motion/jobs' && method === 'POST') return Response.json(job({ state: 'waiting', progress: 0 }));
    if (path === `/api/motion/characters/${ID}/file`) return new Response(new Uint8Array([1, 2, 3, 4]));
    if (path === `/api/motion/characters/${ID}/install`) return Response.json({ characterId: ID, slug: 'fox-knight', name: 'Fox Knight', file: 'public/assets/characters/fox-knight.pxmo', engine: 'phaser', player: [], playerState: 'written', usage: 'await addPixoMotion(this, x, y, \'fox-knight\')' });
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  await refreshMotionStatus();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks(); });

async function show(props: Partial<Parameters<typeof MotionPage>[0]> = {}, locale: Locale = 'en') {
  const onOpenAccount = vi.fn(), onOpenProject = vi.fn();
  const page = (more: Partial<Parameters<typeof MotionPage>[0]> = {}) => <I18nProvider initial={locale}><MotionPage characterId={undefined} games={[{ id: 'game', name: 'Foxhole' }]} onOpenAccount={onOpenAccount} onOpenProject={onOpenProject} {...props} {...more} /></I18nProvider>;
  const { rerender } = render(page());
  await flush();
  await flush();
  /** Goes to another address on the same page, as the router does. */
  const open = async (characterId: string): Promise<void> => { rerender(page({ characterId })); await flush(); await flush(); };
  return { onOpenAccount, onOpenProject, open };
}

describe('the page', () => {
  it('retries after a failed first read', async () => {
    libraryResponse = async () => new Response('{}', { status: 503 });
    await show();
    expect(screen.getByRole('alert')).toBeTruthy();
    libraryResponse = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Fox Knight')).toBeTruthy();
    expect(sent('/api/motion/characters', 'GET')).toHaveLength(2);
  });

  it('does not restore a deleted character from an older pending read or on return', async () => {
    answer.characters = [fox({ state: 'failed', file: null, job: job({ state: 'failed' }) })];
    await show();
    cleanup();
    let resolve!: (response: Response) => void;
    libraryResponse = () => new Promise<Response>(done => { resolve = done; });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await flush();
    expect(sent(`/api/motion/characters/${ID}`, 'DELETE')).toHaveLength(1);
    await act(async () => { resolve(Response.json(answer)); });
    expect(screen.queryByText('Fox Knight')).toBeNull();
    cleanup();
    await show();
    expect(screen.queryByText('Fox Knight')).toBeNull();
    await act(async () => { resolve(Response.json({ characters: [], suggestions: [] })); });
  });

  it('shows the last library immediately on return and refreshes it in the background', async () => {
    await show();
    cleanup();
    answer.characters = [fox({ name: 'Revised name' })];
    const reopening = show();
    expect(screen.getByTestId('motion-card').textContent).toContain('Fox Knight');
    await reopening;
    expect(screen.getByTestId('motion-card').textContent).toContain('Revised name');
  });

  it('drops the previous library when switching between signed-in accounts', async () => {
    const page = () => <I18nProvider initial="en"><MotionPage characterId={undefined} games={[]} onOpenAccount={vi.fn()} onOpenProject={vi.fn()} /></I18nProvider>;
    const view = render(page());
    expect(await screen.findByText('Fox Knight')).toBeTruthy();
    account = signedIn('two');
    answer.characters = [fox({ id: OTHER, name: 'Owl' })];
    view.rerender(page());
    expect(screen.queryByText('Fox Knight')).toBeNull();
    expect(await screen.findByText('Owl')).toBeTruthy();
  });

  it('never reuses another account’s remaining portraits when switching on the creation screen', async () => {
    const page = () => <I18nProvider initial="en"><MotionPage characterId={MOTION_NEW} games={[]} onOpenAccount={vi.fn()} onOpenProject={vi.fn()} /></I18nProvider>;
    const view = render(page());
    expect(await screen.findByText('A portrait to look at first. 7 left today.')).toBeTruthy();
    account = signedIn('two');
    status.service!.portraitsLeft = 1;
    view.rerender(page());
    expect(screen.queryByText('A portrait to look at first. 7 left today.')).toBeNull();
    expect(await screen.findByText('A portrait to look at first. 1 left today.')).toBeTruthy();
  });

  it('has an address of its own', () => {
    expect(parseRoute('/motion')).toEqual({ kind: 'home', view: 'motion' });
    expect(parseRoute(`/motion/${ID}`)).toEqual({ kind: 'home', view: 'motion', motionId: ID });
    expect(parseRoute(`/motion/${MOTION_NEW}`)).toEqual({ kind: 'home', view: 'motion', motionId: MOTION_NEW });
    expect(parseRoute(`/motion/${MOTION_NEW_CG}`)).toEqual({ kind: 'home', view: 'motion', motionId: MOTION_NEW_CG });
    expect(buildPath({ kind: 'home', view: 'motion', motionId: ID })).toBe(`/motion/${ID}`);
  });

  it('shows nothing of a build without the service, and asks to sign in', async () => {
    status = { available: false, signedIn: false, service: null };
    await refreshMotionStatus();
    await show({}, 'zh-CN');
    expect(screen.getByText('这个版本没有动态角色功能。')).toBeTruthy();
    expect(sent('/api/motion/characters', 'GET')).toEqual([]);
    cleanup();
    status = { available: true, signedIn: false, service: null };
    await refreshMotionStatus();
    const { onOpenAccount } = await show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onOpenAccount).toHaveBeenCalled();
  });

  it('starts with a card to make one, then what is being made, what is finished and what did not work out', async () => {
    answer.characters = [fox({ id: '44444444-2222-4333-8444-555555555555', name: 'Lost', state: 'failed', file: null, job: job({ state: 'failed', errorCode: 'MOTION_BUILD_FAILED' }) }), fox(), fox({ id: OTHER, name: 'Owl', state: 'making', file: null, job: job() })];
    await show();
    const start = screen.getByTestId('motion-new');
    expect(start.textContent).toContain('Generate standing rig');
    expect(start.textContent).toContain('Portrait from 4 · Bust 60 / Full 320 cr');
    expect(screen.getByTestId('motion-new-cg').textContent).toContain('90 credits');
    const cards = screen.getAllByTestId('motion-card');
    expect(cards.map(c => c.dataset.state)).toEqual(['making', 'ready', 'failed']);
    expect(cards[1]!.querySelector('img')!.getAttribute('src')).toBe(`/api/motion/characters/${ID}/poster`);
    expect(within(cards[0]!).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    expect(cards[0]!.textContent).toContain('Putting it together');
    fireEvent.click(start);
    expect(window.location.pathname).toBe(`/motion/${MOTION_NEW}`);
    expect(cards[2]!.textContent).toContain('could not be put together');
    expect(cards[2]!.textContent).toContain('Your credits were returned.');
  });
});

describe('making one', () => {
  it('prices a portrait from a picture as an image edit, and offers a top-up when credits are short', async () => {
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-picture-input'), { target: { files: [new File(['png'], 'fox.png', { type: 'image/png' })] } });
    expect(screen.getByTestId('motion-paint').textContent).toContain('Paint portrait · 7 credits');
    cleanup();
    status = { ...status, service: { ...status.service!, portraitPrice: 500 } };
    await refreshMotionStatus();
    const { onOpenAccount } = await show({ characterId: MOTION_NEW });
    expect(screen.queryByTestId('motion-paint')).toBeNull();
    expect(screen.getByTestId('motion-paint-note').textContent).toBe('You have 100 credits: not enough for this.');
    fireEvent.click(screen.getByRole('button', { name: 'Top up' }));
    expect(onOpenAccount).toHaveBeenCalled();
  });

  it('paints a portrait, takes it, shows the price and orders with one request id', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await show({ characterId: MOTION_NEW });
    expect(screen.getByText('A portrait to look at first. 7 left today.')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current="step"]')!.textContent).toContain('Describe');
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    expect(screen.getByTestId('motion-paint').textContent).toContain('Paint portrait · 4 credits');
    await act(async () => { fireEvent.click(screen.getByTestId('motion-paint')); });
    await flush();
    const form = sent('/api/motion/portraits', 'POST')[0] as FormData;
    expect(form.get('text')).toBe('a fox knight');
    expect(String(form.get('requestId'))).toMatch(/\w{8}/u);
    expect(screen.getByTestId('motion-painting')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(2_000); });
    await flush();
    const shown = screen.getByTestId('motion-portrait');
    expect(screen.getByRole('img', { name: 'Portrait of your character' }).getAttribute('src')).toBe(`/api/motion/portraits/${PORTRAIT}/picture`);
    expect(within(shown).getByRole('button', { name: 'Portrait 1' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(shown).getByTestId('motion-again').textContent).toContain('7 left today');

    fireEvent.click(screen.getByTestId('motion-use'));
    expect(screen.getByTestId('motion-price').textContent).toBe('60');
    // before paying: a Godot game cannot play every kind
    expect(screen.getByTestId('motion-plays-in').textContent).toContain('Works in');
    expect(screen.getByText('You have 100 credits; 40 are left after this.')).toBeTruthy();
    const make = screen.getByTestId('motion-make') as HTMLButtonElement;
    expect(make.textContent).toBe('Make it (60 credits)');
    expect(make.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('motion-name'), { target: { value: ' Fox Knight ' } });
    await act(async () => { fireEvent.click(make); });
    await flush();
    const [order] = sent('/api/motion/jobs', 'POST').map(body => JSON.parse(String(body)) as { portraitId: string; name: string; requestId: string });
    expect(order).toMatchObject({ portraitId: PORTRAIT, name: 'Fox Knight', requestId: expect.stringMatching(/\w{8}/u) });
    expect(window.location.pathname).toBe(`/motion/${ID}`);
  });

  it('says why a portrait did not work out, and starts over', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    painted = portrait({ state: 'failed', errorCode: 'MOTION_CONTENT_BLOCKED' });
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await act(async () => { fireEvent.click(screen.getByTestId('motion-paint')); });
    await flush();
    await act(async () => { vi.advanceTimersByTime(2_000); });
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Try other words or another picture');
    expect(screen.getByTestId('motion-describe')).toBeTruthy();
  });
});

describe('the game a character was suggested for', () => {
  it('is checked before anything is paid', async () => {
    engines = { game: 'godot' };
    answer = { characters: [], suggestions: [{ id: 's1', projectId: 'game', projectName: 'Foxhole', text: 'a fox knight', createdAt: at }] };
    const { open } = await show();
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    await open(MOTION_NEW);
    // a bust plays there
    expect(screen.queryByTestId('motion-plays-in')).toBeNull();
    fireEvent.click(screen.getByTestId('motion-rig-full'));
    expect(screen.getByTestId('motion-plays-in').textContent).toBe('Suggested for FoxholeGodot games cannot play full-body characters yet. Works in web and Phaser games.');
    await open(MOTION_NEW_CG);
    expect(screen.getByTestId('motion-plays-in').textContent).toContain('Godot games cannot play Living CGs yet.');
  });

  it('is not asked about when a character is started without one', async () => {
    engines = { game: 'godot' };
    const { open } = await show();
    fireEvent.click(screen.getByTestId('motion-new-cg'));
    await open(MOTION_NEW_CG);
    // only where it plays, and nothing about the Godot game
    expect(screen.getByTestId('motion-plays-in').textContent).toBe('Works in web and Phaser games.');
  });
});

describe('a paid order whose answer is lost', () => {
  /** The cloud keeps one portrait per order number, as the real one does; `lose` drops the answer after the order is placed. */
  function portraitOrders() {
    const orders = new Map<string, MotionPortrait>(), state = { lose: true };
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== '/api/motion/portraits' || init?.method !== 'POST') return base(input, init);
      const number = String((init.body as FormData).get('requestId'));
      if (!orders.has(number)) orders.set(number, portrait({ id: `portrait-${orders.size + 1}` }));
      if (state.lose) return Response.json({ error: { code: 'CLOUD_UNAVAILABLE', message: 'No answer in 30 seconds.' } }, { status: 503 });
      return Response.json(orders.get(number));
    });
    return { orders, state };
  }
  const paint = async (): Promise<void> => { await act(async () => { fireEvent.click(screen.getByTestId('motion-paint')); }); await flush(); };

  beforeEach(() => { localStorage.clear(); });

  it('paints a portrait once when the answer is lost and the button is pressed again', async () => {
    const { orders, state } = portraitOrders();
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    expect(screen.getByRole('alert').textContent).toContain('it is the same order, and you will not be charged twice');
    state.lose = false;
    await paint();
    expect(sent('/api/motion/portraits', 'POST')).toHaveLength(2);
    expect([...orders.keys()]).toHaveLength(1);
    expect(screen.getByTestId('motion-painting')).toBeTruthy();
  });

  it('reads the balance again after a portrait is paid for, answered or not', async () => {
    const { state } = portraitOrders();
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    expect(refreshCredits).toHaveBeenCalledTimes(1);
    state.lose = false;
    await paint();
    expect(refreshCredits).toHaveBeenCalledTimes(2);
  });

  it('orders another portrait when the words changed after a lost answer', async () => {
    const { orders } = portraitOrders();
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'an owl wizard' } });
    // The words now ask for something else, so pressing would be a second order: no such promise.
    expect(screen.getByRole('alert').textContent).not.toContain('charged twice');
    await paint();
    expect([...orders.keys()]).toHaveLength(2);
  });

  it('keeps the order when the page was left and opened again, and says so in Chinese', async () => {
    const { orders, state } = portraitOrders();
    await show({ characterId: MOTION_NEW }, 'zh-CN');
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    cleanup();
    await show({ characterId: MOTION_NEW }, 'zh-CN');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    expect(screen.getByRole('alert').textContent).toContain('不会重复扣积分');
    state.lose = false;
    await paint();
    expect([...orders.keys()]).toHaveLength(1);
  });

  it('keeps a portrait that was paid for while the user was on the list, and is not stuck', async () => {
    const page = (characterId: string | undefined) => <I18nProvider initial="en"><MotionPage characterId={characterId} games={[]} onOpenAccount={vi.fn()} onOpenProject={vi.fn()} /></I18nProvider>;
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    let answerPortrait!: (response: Response) => void;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => String(input) === '/api/motion/portraits'
      ? new Promise<Response>(resolve => { answerPortrait = resolve; }) : base(input, init));
    const view = render(page(MOTION_NEW));
    await flush();
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    view.rerender(page(undefined));
    await act(async () => { answerPortrait(Response.json(portrait({ state: 'ready' }))); });
    view.rerender(page(MOTION_NEW));
    await flush();
    expect(screen.getByTestId('motion-portrait')).toBeTruthy();
    expect((screen.getByTestId('motion-again') as HTMLButtonElement).disabled).toBe(false);
    expect(localStorage.getItem('openpixo.motion.portrait')).toBe(PORTRAIT);
  });

  it('can still be pressed when the balance is short because the lost order took the credits', async () => {
    const { orders, state } = portraitOrders();
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    // The order reserved its credits and the day's last portrait before the answer was lost.
    refreshCredits.mockImplementationOnce(async () => { available = 1; return null; });
    status = { ...status, service: { ...status.service!, portraitsLeft: 0 } };
    await paint();
    await act(async () => { await refreshMotionStatus(); });
    expect(screen.queryByRole('button', { name: 'Top up' })).toBeNull();
    expect((screen.getByTestId('motion-paint') as HTMLButtonElement).disabled).toBe(false);
    state.lose = false;
    await paint();
    expect([...orders.keys()]).toHaveLength(1);
    expect(screen.getByTestId('motion-painting')).toBeTruthy();
  });

  it('does not say it may have gone through when the user answered No to the system dialog', async () => {
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => String(input) === '/api/motion/portraits'
      ? Promise.resolve(Response.json({ error: { code: 'NOT_THE_USER', message: 'Not confirmed.' } }, { status: 403 })) : base(input, init));
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await paint();
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Try again.');
  });

  it('orders a character and a Living CG once each, also when only the name is changed before trying again', async () => {
    const lost = () => Promise.resolve(Response.json({ error: { code: 'CLOUD_UNAVAILABLE', message: '' } }, { status: 503 }));
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' && ['/api/motion/jobs', '/api/motion/living-cg'].includes(String(input)) ? lost() : base(input, init));
    localStorage.setItem('openpixo.motion.portrait', PORTRAIT);
    painted = portrait({ state: 'ready', expiresAt: '2999-01-01T00:00:00.000Z' });
    await show({ characterId: MOTION_NEW });
    fireEvent.click(screen.getByTestId('motion-use'));
    for (const name of ['Fox', 'Fox Knight']) {
      fireEvent.change(screen.getByTestId('motion-name'), { target: { value: name } });
      await act(async () => { fireEvent.click(screen.getByTestId('motion-make')); });
      expect(screen.getByRole('alert').textContent).toContain('charged twice');
    }
    const orders = sent('/api/motion/jobs', 'POST').map(body => JSON.parse(String(body)) as { name: string; requestId: string });
    expect(orders.map(order => order.name)).toEqual(['Fox', 'Fox Knight']);
    expect(new Set(orders.map(order => order.requestId)).size).toBe(1);

    cleanup();
    localStorage.clear();
    available = 200;
    await show({ characterId: MOTION_NEW_CG });
    const make = async () => { await act(async () => { fireEvent.click(screen.getByTestId('motion-cg-make')); }); };
    fireEvent.change(screen.getByTestId('motion-cg-input'), { target: { files: [new File(['png'], 'fox.png', { type: 'image/png' })] } });
    await make();
    fireEvent.change(screen.getByTestId('motion-cg-name'), { target: { value: 'Lu Cheng' } });
    await make();
    fireEvent.click(screen.getByTestId('motion-cg-remove-ui'));
    await make();
    const numbers = sent('/api/motion/living-cg', 'POST').map(body => (body as FormData).get('requestId'));
    expect(numbers[1]).toBe(numbers[0]);
    expect(numbers[2]).not.toBe(numbers[0]);
  });
});

describe('a price that changed', () => {
  /** The service, whose price is `now`: another agreed one is refused, as the cloud does. */
  function priced(path: string, now: number, change: Partial<MotionStatus['service'] & object>) {
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    const agreed: number[] = [], numbers: string[] = [];
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== path || init?.method !== 'POST') return base(input, init);
      const body = init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(String(init.body)) as Record<string, unknown>;
      agreed.push(Number(body.expectedCredits)); numbers.push(String(body.requestId));
      if (Number(body.expectedCredits) === now) return base(input, init);
      status = { ...status, service: { ...status.service!, ...change } };
      return Promise.resolve(Response.json({ error: { code: 'MOTION_PRICE_CHANGED', message: '' } }, { status: 409 }));
    });
    return { agreed, numbers };
  }
  const press = async (button: string): Promise<void> => { await act(async () => { fireEvent.click(screen.getByTestId(button)); }); await flush(); };
  beforeEach(() => { localStorage.clear(); available = 1000; });

  it.each([
    ['portrait', '/api/motion/portraits', 'motion-paint', 4, 5, { portraitPrice: 5 }, async () => {
      await show({ characterId: MOTION_NEW });
      fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    }],
    ['character', '/api/motion/jobs', 'motion-make', 60, 75, { price: 75 }, async () => {
      localStorage.setItem('openpixo.motion.portrait', PORTRAIT);
      painted = portrait({ state: 'ready', expiresAt: '2999-01-01T00:00:00.000Z' });
      await show({ characterId: MOTION_NEW });
      fireEvent.click(screen.getByTestId('motion-use'));
      fireEvent.change(screen.getByTestId('motion-name'), { target: { value: 'Fox' } });
    }],
    ['Living CG', '/api/motion/living-cg', 'motion-cg-make', 90, 110, { livingCgPrice: 110 }, async () => {
      await show({ characterId: MOTION_NEW_CG });
      fireEvent.change(screen.getByTestId('motion-cg-input'), { target: { files: [new File(['png'], 'lu.png', { type: 'image/png' })] } });
    }],
  ] as const)('of a %s is shown and asked about again, never paid by itself', async (_what, path, button, old, now, change, open) => {
    const { agreed, numbers } = priced(path, now, change);
    await open();
    expect(screen.getByTestId(button).textContent).toContain(String(old));
    await press(button);
    expect(agreed).toEqual([old]);
    expect(screen.getByRole('alert').textContent).toBe('The price has changed. Nothing was charged. Look at the new price before you pay.');
    expect(screen.getByTestId(button).textContent).toContain(String(now));
    await press(button);
    expect(agreed).toEqual([old, now]);
    expect(numbers[1]).not.toBe(numbers[0]);
  });

  it('answers a lost order with what became of it, and only then with the new price', async () => {
    const { agreed, numbers } = priced('/api/motion/portraits', 5, { portraitPrice: 5 });
    const refusing = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    let lose = true;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = await refusing(input, init);
      return lose && String(input) === '/api/motion/portraits' ? Response.json({ error: { code: 'CLOUD_UNAVAILABLE', message: '' } }, { status: 503 }) : answer;
    });
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await press('motion-paint');
    expect(screen.getByRole('alert').textContent).toContain('charged twice');
    lose = false;
    // the same order at the price it was placed at
    await press('motion-paint');
    expect(agreed).toEqual([4, 4]);
    expect(numbers[1]).toBe(numbers[0]);
    // it was never placed, so nothing may have gone through any more
    expect(screen.getByRole('alert').textContent).toBe('The price has changed. Nothing was charged. Look at the new price before you pay.');
  });
});

describe('waiting for a portrait', () => {
  beforeEach(() => { localStorage.clear(); });
  const polls = (): number => fetchMock.mock.calls.filter(([url]) => String(url) === `/api/motion/portraits/${PORTRAIT}`).length;

  it('can be left, keeping the words, and stops looking', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    painted = portrait();
    await show({ characterId: MOTION_NEW });
    fireEvent.change(screen.getByTestId('motion-text'), { target: { value: 'a fox knight' } });
    await act(async () => { fireEvent.click(screen.getByTestId('motion-paint')); });
    await flush();
    const painting = screen.getByTestId('motion-painting');
    expect(painting.textContent).toContain('already paid for');
    fireEvent.click(within(painting).getByRole('button', { name: 'Back' }));
    expect((screen.getByTestId('motion-text') as HTMLTextAreaElement).value).toBe('a fox knight');
    const before = polls();
    await act(async () => { vi.advanceTimersByTime(6_000); });
    await flush();
    expect(polls()).toBe(before);
    expect(localStorage.getItem('openpixo.motion.portrait')).toBeNull();
  });

  it('can be left after the page was reloaded, with the words it was painted from', async () => {
    localStorage.setItem('openpixo.motion.portrait', PORTRAIT);
    painted = portrait({ text: 'a fox knight' });
    await show({ characterId: MOTION_NEW });
    fireEvent.click(within(screen.getByTestId('motion-painting')).getByRole('button', { name: 'Back' }));
    expect((screen.getByTestId('motion-text') as HTMLTextAreaElement).value).toBe('a fox knight');
  });

  it('is never painted again without the picture it was painted from', async () => {
    localStorage.setItem('openpixo.motion.portrait', PORTRAIT);
    painted = portrait({ state: 'ready', text: '', fromPicture: true, expiresAt: '2999-01-01T00:00:00.000Z' });
    await show({ characterId: MOTION_NEW });
    await act(async () => { fireEvent.click(screen.getByTestId('motion-again')); });
    await flush();
    expect(sent('/api/motion/portraits', 'POST')).toEqual([]);
    expect(screen.getByTestId('motion-describe').textContent).toContain('Add your picture again');
  });
});

describe('the stage', () => {
  it('gives the drawing back when it is closed while the character is still loading', async () => {
    const loseContext = vi.fn(), canvas = document.createElement('canvas');
    canvas.getContext = vi.fn(() => ({ getExtension: () => ({ loseContext }) })) as never;
    let made!: (value: typeof actor) => void;
    player.createPixoMotion.mockImplementationOnce(() => new Promise(resolve => { made = resolve; }));
    await show({ characterId: ID });
    expect(player.createPixoMotion).toHaveBeenCalled();
    cleanup();
    await act(async () => { made({ ...actor, canvas }); });
    await flush();
    expect(loseContext).toHaveBeenCalledTimes(1);
  });
});

describe('one moving character', () => {
  it('moves, tries moods and talking, downloads and goes into a game', async () => {
    const { onOpenProject } = await show({ characterId: ID });
    await flush();
    const stage = screen.getByTestId('motion-stage');
    expect(stage.dataset.state).toBe('shown');
    expect(player.createPixoMotion).toHaveBeenCalledWith(expect.any(ArrayBuffer), { width: 512, height: 640 });
    expect(stage.contains(actor.canvas)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
    expect(actor.mood).toHaveBeenCalledWith('happy');
    fireEvent.click(screen.getByTestId('motion-talk'));
    expect(actor.talk).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Use' }));
    expect(screen.getByTestId('motion-download').getAttribute('href')).toBe(`/api/motion/characters/${ID}/file?download=1`);
    await act(async () => { fireEvent.click(screen.getByTestId('motion-install')); });
    await flush();
    expect(sent(`/api/motion/characters/${ID}/install`, 'POST').map(body => JSON.parse(String(body)) as unknown)).toEqual([{ projectId: 'game' }]);
    expect(screen.getByText(/await addPixoMotion/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open game' }));
    expect(onOpenProject).toHaveBeenCalledWith('game');
  });

  it.each([['full', 'full-body characters'], ['living-cg', 'Living CGs']] as const)('will not put a %s character into a Godot game, and says which games can play it', async (mode, words) => {
    actor.kind = mode === 'living-cg' ? 'living-cg' : 'standing';
    answer = { characters: [fox({ mode })], suggestions: [] };
    engines = { game: 'godot', web: 'web-generic' };
    await show({ characterId: ID, games: [{ id: 'game', name: 'Foxhole', updatedAt: 2 }, { id: 'web', name: 'Webby', updatedAt: 1 }] });
    await flush();
    fireEvent.click(screen.getByRole('tab', { name: 'Use' }));
    expect(screen.getByTestId('motion-plays-in').textContent).toBe(`Godot games cannot play ${words} yet. Works in web and Phaser games.`);
    expect((screen.getByTestId('motion-install') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('motion-game'), { target: { value: 'web' } });
    await flush();
    expect(screen.getByTestId('motion-plays-in').textContent).toBe('Works in web and Phaser games.');
    expect((screen.getByTestId('motion-install') as HTMLButtonElement).disabled).toBe(false);
  });

  it('puts a bust into a Godot game, and says in Chinese where it works when there is no game yet', async () => {
    engines = { game: 'godot' };
    await show({ characterId: ID });
    await flush();
    fireEvent.click(screen.getByRole('tab', { name: 'Use' }));
    expect((screen.getByTestId('motion-install') as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    answer = { characters: [fox({ mode: 'full' })], suggestions: [] };
    await show({ characterId: ID, games: [] }, 'zh-CN');
    await flush();
    fireEvent.click(screen.getByRole('tab', { name: '使用' }));
    expect(screen.getByTestId('motion-plays-in').textContent).toMatch(/网页.*Phaser/u);
    expect(screen.queryByText(/Godot/u)).toBeNull();
  });

  it('shows the steps while it is made', async () => {
    answer.characters = [fox({ state: 'making', file: null, job: job({ state: 'checking', progress: 0.3 }) })];
    await show({ characterId: ID });
    const progress = screen.getByTestId('motion-progress');
    expect([...progress.querySelectorAll('li')].map(li => li.textContent)).toEqual(['Portrait', 'Painting', 'Checking', 'Putting it together', 'Finishing']);
    expect(within(progress).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('30');
    expect(player.createPixoMotion).not.toHaveBeenCalled();
  });
});

describe('looking at one closely', () => {
  it('frames, zooms, pauses, changes the backdrop and where it looks', async () => {
    await show({ characterId: ID });
    await flush();
    fireEvent.click(screen.getByTestId('motion-frame-face'));
    expect(actor.frame).toHaveBeenLastCalledWith(expect.any(Number), 410, 513);
    expect(screen.getByTestId('motion-frame-face').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByTestId('motion-frame-face').getAttribute('aria-pressed')).toBe('false');
    fireEvent.doubleClick(screen.getByTestId('motion-stage'));
    expect(screen.getByTestId('motion-zoom').textContent).toBe('100%');
    fireEvent.click(screen.getByTestId('motion-pause'));
    expect(screen.getByTestId('motion-pause').textContent).toContain('Play');
    // the page is light, so the stage starts light; dark is one click away and is kept
    expect(screen.getByTestId('motion-stage').parentElement!.dataset.backdrop).toBe('light');
    fireEvent.click(screen.getByTestId('motion-bg-dark'));
    expect(screen.getByTestId('motion-stage').parentElement!.dataset.backdrop).toBe('dark');
    expect(JSON.parse(localStorage.getItem('openpixo.motion.backdrop.v2')!)).toMatchObject({ kind: 'dark' });
    fireEvent.click(screen.getByTestId('motion-gaze-camera'));
    expect(actor.lookAt).toHaveBeenLastCalledWith(0, 0);
  });

  it('holds a pose the user sets and lets it go again', async () => {
    await show({ characterId: ID });
    await flush();
    fireEvent.click(screen.getByRole('tab', { name: 'Pose' }));
    expect(screen.queryByLabelText('Blush')).toBeNull();
    fireEvent.change(screen.getByLabelText('Turn head'), { target: { value: '12' } });
    expect(actor.set).toHaveBeenLastCalledWith({ angleX: 12 });
    fireEvent.click(screen.getByRole('button', { name: 'Let it move on its own' }));
    expect(actor.release).toHaveBeenCalledWith();
  });

  it('sits under 工具: the way back goes to the Tools page, and each kind of making has its own address', async () => {
    await show({ characterId: MOTION_NEW });
    const crumbs = within(screen.getByTestId('tools-crumbs'));
    expect(crumbs.getByText('Generate standing rig').getAttribute('aria-current')).toBe('page');
    fireEvent.click(crumbs.getByRole('button', { name: 'Tools' }));
    expect(window.location.pathname).toBe('/tools');
    cleanup();
    await show();
    fireEvent.click(screen.getByTestId('motion-new-cg'));
    expect(window.location.pathname).toBe(`/motion/${MOTION_NEW_CG}`);
  });

  it('starts from a picture dropped on the Tools page, priced as a portrait from a picture', async () => {
    resetHandedPictureForTests();
    handOffPicture(new File(['png'], 'fox.png', { type: 'image/png' }), 'motion');
    await show({ characterId: MOTION_NEW });
    expect(screen.getByTestId('motion-paint').textContent).toContain('Paint portrait · 7 credits');
    cleanup();
    // used once: the page opened again starts empty
    await show({ characterId: MOTION_NEW });
    expect(screen.getByTestId('motion-paint').textContent).toContain('Paint portrait · 4 credits');
  });

  it.each(['does not list it yet', 'cannot be read'])('waits for a character just paid for when the list %s, instead of calling it gone', async (why) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    answer = { characters: [fox({ id: OTHER, name: 'Owl' })], suggestions: [] };
    let down = false;
    const base = fetchMock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      down && String(input) === '/api/motion/characters' ? Promise.resolve(new Response('{}', { status: 503 })) : base(input, init));
    const page = (characterId: string) => <I18nProvider initial="en"><MotionPage characterId={characterId} games={[]} onOpenAccount={vi.fn()} onOpenProject={vi.fn()} /></I18nProvider>;
    const view = render(page(MOTION_NEW_CG));
    await flush();
    await flush();
    down = why === 'cannot be read';
    fireEvent.change(screen.getByTestId('motion-cg-input'), { target: { files: [new File(['png'], 'fox.png', { type: 'image/png' })] } });
    await act(async () => { fireEvent.click(screen.getByTestId('motion-cg-make')); });
    await flush();
    expect(window.location.pathname).toBe(`/motion/${ID}`);
    view.rerender(page(ID));
    await flush();
    expect(screen.queryByText('This moving character is not there any more.')).toBeNull();
    expect(screen.getByText('Loading the character…')).toBeTruthy();
    // The cloud lists it a moment later; the page keeps looking and opens it.
    down = false;
    answer.characters = [fox({ mode: 'living-cg', state: 'making', file: null, job: job({ state: 'waiting', progress: 0 }) }), ...answer.characters];
    await act(async () => { vi.advanceTimersByTime(3_000); });
    await flush();
    expect(screen.getByTestId('motion-detail')).toBeTruthy();
    expect(screen.queryByText('This moving character is not there any more.')).toBeNull();
  });

  it('orders a Living CG directly and renders its 2-tab preview viewer', async () => {
    await show({ characterId: MOTION_NEW_CG });
    expect(screen.queryByTestId('motion-describe')).toBeNull();
    expect(screen.getByTestId('motion-cg-price').textContent).toBe('90');
    fireEvent.click(screen.getByTestId('motion-cg-remove-ui'));
    expect(screen.getByTestId('motion-cg-price').textContent).toBe('105');
    expect(screen.getByTestId('motion-plays-in').textContent).toBe('Works in web and Phaser games.');
    fireEvent.click(screen.getByTestId('motion-cg-remove-ui'));
    expect(screen.getByTestId('motion-cg-price').textContent).toBe('90');
    fireEvent.change(screen.getByTestId('motion-cg-input'), { target: { files: [new File(['png'], 'lu_cheng.png', { type: 'image/png' })] } });
    // auto-fills name from uploaded filename so user can submit immediately
    expect((screen.getByTestId('motion-cg-name') as HTMLInputElement).value).toBe('lu cheng');
    await act(async () => { fireEvent.click(screen.getByTestId('motion-cg-make')); });
    await flush();
    expect(sent('/api/motion/living-cg', 'POST')).toHaveLength(1);
    cleanup();

    actor.kind = 'living-cg';
    answer.characters = [fox({ mode: 'living-cg', name: 'Lu Cheng' })];
    await show({ characterId: ID });
    await flush();
    expect(screen.getByTestId('motion-cg-controls')).toBeTruthy();
    expect(screen.queryByTestId('motion-bg-check')).toBeNull();
    fireEvent.click(screen.getByTestId('motion-blink'));
    expect(actor.blink).toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByTestId('motion-compare'));
    expect(actor.setStatic).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(screen.getByTestId('motion-compare'));
    expect(actor.setStatic).toHaveBeenLastCalledWith(false);
  });
});
