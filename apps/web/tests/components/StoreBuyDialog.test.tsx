// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { OpenPixoAccountStatus, StoreCatalogItem, StoreItemDetail } from '@openpixo/contracts';
import { StoreView } from '../../src/components/store/StoreView';
import { resetOpenPixoAccountStoreForTests } from '../../src/hooks/useOpenPixoAccount';
import { forgetPaidRequestsForTests } from '../../src/hooks/usePaidRequest';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetOpenPixoAccountStoreForTests(); forgetPaidRequestsForTests(); });

const pack: StoreCatalogItem = {
  name: 'openpixo/forest-platformer-kit', title: 'Forest platformer kit', description: 'Tiles, props and a hero.', kind: 'asset-pack',
  version: '1.2.0', engines: ['godot', 'phaser'], pricing: { type: 'paid', credits: 600, sku: 'pack_forest' }, license: 'LicenseRef-OpenPixo-Asset',
  tags: ['platformer', 'pixel-art'], assetLicense: { commercialUse: true, attributionRequired: false } as StoreCatalogItem['assetLicense'],
};

const signedOut: OpenPixoAccountStatus = { availability: 'available', signedIn: false, user: null };
const signedIn: OpenPixoAccountStatus = {
  availability: 'available', signedIn: true,
  user: { id: 'u1', email: 'dev@example.com', provider: 'email', displayName: 'Dev', avatarUrl: null },
};

function mockApi({ account = signedIn, balance = 1240, purchase, detail, install }: {
  account?: OpenPixoAccountStatus;
  balance?: number | (() => number);
  purchase?: (body: unknown) => Response;
  detail?: Partial<StoreItemDetail>;
  install?: (body: unknown) => Response;
} = {}) {
  const request = vi.fn(async (url: string, _init?: RequestInit) => {
    const path = new URL(url, 'http://localhost').pathname;
    if (path === '/api/store/catalog') return Response.json({ items: [pack, { ...pack, name: 'openpixo/free-skill', title: 'Free skill', kind: 'skill', pricing: { type: 'free' } }] });
    if (path.startsWith('/api/store/items/')) return Response.json({ ...pack, previews: [], requires: {}, versions: ['1.2.0'], ...detail });
    if (path === '/api/openpixo/account') return Response.json(account);
    if (path === '/api/openpixo/credits') return Response.json({ available: typeof balance === 'function' ? balance() : balance, reserved: 0, subscription: null });
    if (path === '/api/store/install' && install) return install(JSON.parse(String(_init?.body)));
    if (path === '/api/store/purchase') return purchase ? purchase(JSON.parse(String(_init?.body))) : Response.json({ error: { code: 'STORE_PURCHASE_UNAVAILABLE', message: 'Purchases open soon' } }, { status: 503 });
    return Response.json({});
  });
  vi.stubGlobal('fetch', request);
  return request;
}

async function openBuyDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'See all Asset packs' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Buy Forest platformer kit' }));
  return within(await screen.findByTestId('workshop-buy-dialog'));
}

describe('Workshop buy dialog', () => {
  it('asks a signed-out visitor to sign in without blocking browsing', async () => {
    mockApi({ account: signedOut });
    render(<StoreView />);
    expect(await screen.findByRole('button', { name: 'Sign in to buy' })).toBeTruthy();
    const dialog = await openBuyDialog();
    expect(dialog.getByRole('heading', { name: 'Forest platformer kit' })).toBeTruthy();
    expect(dialog.getByRole('heading', { name: 'Sign in to buy' })).toBeTruthy();
    expect(dialog.getByRole('textbox', { name: 'Email address' })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /Buy for/ })).toBeNull();
  });

  it('shows the shortfall and sends a short balance to Get credits', async () => {
    mockApi({ balance: 100 });
    const onOpenAccount = vi.fn();
    render(<StoreView onOpenAccount={onOpenAccount} />);
    const dialog = await openBuyDialog();
    expect(await dialog.findByText('500 short')).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /Buy for/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Get credits' }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
  });

  it('turns an unavailable purchase into a reassuring opens-soon state', async () => {
    const request = mockApi();
    render(<StoreView />);
    expect(await screen.findByLabelText('Your balance: 1,240 credits')).toBeTruthy();
    const dialog = await openBuyDialog();
    expect(dialog.getByRole('img', { name: '640 credits' })).toBeTruthy();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect(await dialog.findByRole('heading', { name: 'Purchases open soon' })).toBeTruthy();
    expect(dialog.getByText(/nothing was charged/)).toBeTruthy();
    const purchase = request.mock.calls.find(([url]) => url === '/api/store/purchase');
    expect(JSON.parse(String(purchase?.[1]?.body))).toEqual({ name: 'openpixo/forest-platformer-kit', version: '1.2.0', expectedCredits: 600 });
    expect(screen.getByRole('button', { name: 'Buy Forest platformer kit' })).toBeTruthy();
  });

  it('keeps the dialog open with an inline error for other failures', async () => {
    mockApi({ purchase: () => Response.json({ error: { code: 'NOT_FOUND', message: 'Store item not found' } }, { status: 404 }) });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect((await dialog.findByRole('alert')).textContent).toBe('The purchase didn’t go through. Check your connection and try again.');
    expect(dialog.getByRole('button', { name: 'Buy for 600 credits' })).toBeTruthy();
  });

  it('shows the new price when it changed, and buys at it only when the user presses again', async () => {
    const sent: unknown[] = [];
    const request = mockApi({ purchase: body => {
      sent.push(body);
      return (body as { expectedCredits?: number }).expectedCredits === 750
        ? Response.json({ name: pack.name, version: '1.2.0', creditsSpent: 750, balance: 490, entitlementId: 'ent_1' })
        : Response.json({ error: { code: 'STORE_PRICE_CHANGED', message: 'x', details: { credits: 750 } } }, { status: 409 });
    } });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect((await dialog.findByRole('alert')).textContent).toBe('The price is now 750 credits. Nothing was charged. Buy it at the new price, or cancel.');
    expect(dialog.queryByText('600')).toBeNull();
    expect(dialog.getByRole('img', { name: '490 credits' })).toBeTruthy();
    expect(sent).toEqual([{ name: pack.name, version: '1.2.0', expectedCredits: 600 }]);
    // the shelf behind it shows the new price too, and closing the dialog does not bring the old one back
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('img', { name: '600 credits' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Buy Forest platformer kit' }));
    const again = within(await screen.findByTestId('workshop-buy-dialog'));
    expect(again.queryByRole('alert')).toBeNull();
    fireEvent.click(await again.findByRole('button', { name: 'Buy for 750 credits' }));
    expect(await again.findByRole('heading', { name: 'It’s yours' })).toBeTruthy();
    expect(sent).toHaveLength(2);
    expect(request.mock.calls.filter(([url]) => url.startsWith('/api/store/catalog'))).toHaveLength(1);
  });

  it('sends a new price the balance does not cover to Get credits', async () => {
    mockApi({ balance: 700, purchase: () => Response.json({ error: { code: 'STORE_PRICE_CHANGED', message: 'x', details: { credits: 750 } } }, { status: 409 }) });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect(await dialog.findByText('50 short')).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /Buy for/ })).toBeNull();
    expect(dialog.getByRole('button', { name: 'Get credits' })).toBeTruthy();
  });

  it.each([
    ['the cloud gave no answer', () => Response.json({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Cloud offline' } }, { status: 503 })],
    ['the answer was lost', () => { throw new TypeError('Failed to fetch'); }],
  ])('says an order may be paid when %s, and sends the same one again even when the balance fell below the price', async (_what, fail) => {
    const sent: unknown[] = [];
    let balance = 700, lost = true;
    mockApi({ balance: () => balance, purchase: body => {
      sent.push(body);
      if (!lost) return Response.json({ name: pack.name, version: '1.2.0', creditsSpent: 600, balance, entitlementId: 'ent_1' });
      // it went through, and only the answer was lost
      balance = 100;
      return fail();
    } });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect((await dialog.findByRole('alert')).textContent).toMatch(/may have gone through already.*you will not be charged twice/);
    expect(await dialog.findByRole('img', { name: '100 credits' })).toBeTruthy();
    expect(dialog.queryByText('500 short')).toBeNull();
    lost = false;
    fireEvent.click(dialog.getByRole('button', { name: 'Buy for 600 credits' }));
    // while it is asked again, the credits that may have paid for it are not asked for
    expect(dialog.getByRole('button', { name: 'Buying…' })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Get credits' })).toBeNull();
    expect(await dialog.findByRole('heading', { name: 'It’s yours' })).toBeTruthy();
    expect(sent).toEqual([1, 2].map(() => ({ name: pack.name, version: '1.2.0', expectedCredits: 600 })));
  });

  it.each(['ACCOUNT_LOGIN_EXPIRED', 'ACCOUNT_SIGNED_OUT'])('asks for a new sign-in, not a connection check, on %s', async (code) => {
    mockApi({ purchase: () => Response.json({ error: { code, message: 'Sign in again' } }, { status: 401 }) });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect((await dialog.findByRole('alert')).textContent).toBe('Your sign-in has expired. Sign in again, then retry.');
  });

  it('marks the pack owned and refreshes the balance after a purchase', async () => {
    const request = mockApi({ purchase: () => Response.json({ name: pack.name, version: '1.2.0', creditsSpent: 600, balance: 640, entitlementId: 'ent_1' }) });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect(await dialog.findByRole('heading', { name: 'It’s yours' })).toBeTruthy();
    expect(dialog.getByText('Forest platformer kit is now yours. 600 credits spent, 640 left.')).toBeTruthy();
    await waitFor(() => expect(request.mock.calls.filter(([url]) => url === '/api/openpixo/credits').length).toBeGreaterThan(1));
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText('Owned').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Buy Forest platformer kit' })).toBeNull();
    // An owned pack is added to a game from its page, which asks which game.
    expect(screen.queryByRole('button', { name: 'Install Forest platformer kit' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Add to game' }).length).toBeGreaterThan(0);
  });

  it('only buys: the success state offers to choose a game, never to install', async () => {
    const request = mockApi({ purchase: () => Response.json({ name: pack.name, version: '1.2.0', creditsSpent: 600, balance: 640, entitlementId: 'ent_1' }) });
    render(<StoreView />);
    const dialog = await openBuyDialog();
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect(await dialog.findByText(/Nothing has been added yet/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Install now' })).toBeNull();
    expect(dialog.getByRole('button', { name: 'Choose a game' })).toBeTruthy();
    expect(request.mock.calls.some(([url]) => url === '/api/store/install')).toBe(false);
  });
});

describe('Buying a pack on its own page', () => {
  it('adds nothing until the user picks a game and chooses Add to game', async () => {
    const install = vi.fn((_body: unknown) => Response.json({ name: pack.name, pluginId: pack.name, version: '1.2.0', projectId: 'old-game',
      folder: 'assets/packs/forest-platformer-kit', files: 40, warnings: [] }));
    mockApi({ install, purchase: () => Response.json({ name: pack.name, version: '1.2.0', creditsSpent: 600, balance: 640, entitlementId: 'ent_1' }) });
    render(<StoreView itemName={pack.name} projects={[{ id: 'old-game', name: 'Old game', updatedAt: 1 }, { id: 'new-game', name: 'Slime quest', updatedAt: 5 }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Buy' }));
    const dialog = within(await screen.findByTestId('workshop-buy-dialog'));
    fireEvent.click(await dialog.findByRole('button', { name: 'Buy for 600 credits' }));
    expect(await dialog.findByRole('heading', { name: 'It’s yours' })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Choose a game' })).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Install now' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const game = screen.getByTestId('store-pack-game') as HTMLSelectElement;
    fireEvent.change(game, { target: { value: 'old-game' } });
    expect(install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add to game' }));
    await waitFor(() => expect(install).toHaveBeenCalledWith({ name: pack.name, version: '1.2.0', projectId: 'old-game' }));
  });
});

describe('Workshop item page for a paid pack', () => {
  it('shows price, license, a preview lightbox and opens the buy dialog', async () => {
    mockApi({ detail: { previews: ['/api/store/items/openpixo%2Fforest-platformer-kit/previews/0', '/api/store/items/openpixo%2Fforest-platformer-kit/previews/1'] } });
    render(<StoreView itemName={pack.name} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Forest platformer kit' })).toBeTruthy();
    expect(screen.getByText('Allowed in commercial games')).toBeTruthy();
    expect(screen.getByText('No credit needed')).toBeTruthy();
    expect(screen.getByText('#pixel art')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open preview 2 of 2' }));
    const lightbox = within(await screen.findByTestId('workshop-lightbox'));
    expect(lightbox.getByRole('img', { name: 'Preview 2 of 2' })).toBeTruthy();
    fireEvent.click(lightbox.getByRole('button', { name: 'Next image' }));
    expect(lightbox.getByRole('img', { name: 'Preview 1 of 2' })).toBeTruthy();
    fireEvent.click(lightbox.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    const dialog = within(await screen.findByTestId('workshop-buy-dialog'));
    expect(await dialog.findByRole('button', { name: 'Buy for 600 credits' })).toBeTruthy();
  });
});

describe('Workshop item page for an owned pack', () => {
  const games = [{ id: 'old-game', name: 'Old game', updatedAt: 1 }, { id: 'new-game', name: 'Slime quest', updatedAt: 5 }];

  it('adds the pack to the game chosen, starting on the most recent game, and says where it went', async () => {
    const install = vi.fn((_body: unknown) => Response.json({ name: pack.name, pluginId: pack.name, version: '1.2.0', projectId: 'new-game',
      folder: 'assets/packs/forest-platformer-kit', files: 40, warnings: [] }));
    mockApi({ detail: { owned: true }, install });
    render(<StoreView itemName={pack.name} projects={games} />);
    const add = await screen.findByRole('button', { name: 'Add to game' });
    expect((screen.getByTestId('store-pack-game') as HTMLSelectElement).value).toBe('new-game');
    expect(screen.queryByRole('option', { name: 'This device' })).toBeNull();
    fireEvent.click(add);
    expect(await screen.findByText('Added to Slime quest in assets/packs/forest-platformer-kit. PACK.md there tells your agent what each image is for.')).toBeTruthy();
    expect(install).toHaveBeenCalledWith({ name: pack.name, version: '1.2.0', projectId: 'new-game' });
  });

  it('says why adding failed instead of only asking to retry', async () => {
    mockApi({ detail: { owned: true }, install: () => Response.json({ error: { code: 'UPSTREAM_UNAVAILABLE',
      message: 'The pack could not be downloaded. Check your connection and try again.' } }, { status: 502 }) });
    render(<StoreView itemName={pack.name} projects={games} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add to game' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The pack could not be added. Try again.');
    expect(alert.textContent).toContain('Reason: The pack could not be downloaded. Check your connection and try again.');
  });

  it('tells a user signed in with another account that this one has not bought the pack', async () => {
    mockApi({ detail: { owned: true }, install: () => Response.json({ error: { code: 'STORE_PURCHASE_REQUIRED', message: 'Buy this pack first.' } }, { status: 402 }) });
    render(<StoreView itemName={pack.name} projects={games} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add to game' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The account you are signed in with has not bought this pack. Sign in with the account that bought it.');
  });

  it('asks for a game first when there is none', async () => {
    mockApi({ detail: { owned: true } });
    render(<StoreView itemName={pack.name} projects={[]} />);
    expect(await screen.findByText('Create a game first, then add this pack to it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to game' })).toBeNull();
  });

  it('offers one-click new game launch even with zero projects and pairs story packs with Pixo Motion', async () => {
    const onStartGameWithPack = vi.fn();
    mockApi({ detail: { owned: true, tags: ['otome', 'visual-novel'] } });
    render(<StoreView itemName={pack.name} projects={[]} onStartGameWithPack={onStartGameWithPack} />);
    const startBtn = await screen.findByTestId('store-pack-start-new-game');
    fireEvent.click(startBtn);
    expect(onStartGameWithPack).toHaveBeenCalledWith(expect.objectContaining({ name: pack.name }));
    expect(screen.getByTestId('store-motion-pair')).toBeTruthy();
    expect(screen.queryByText('Create a game first, then add this pack to it.')).toBeNull();
  });
});

it('asks the user to sign in again when the daemon says the login is over', async () => {
  mockApi({ purchase: () => Response.json({ error: { code: 'UNAUTHORIZED', message: 'Sign in to continue.' } }, { status: 401 }) });
  render(<StoreView />);
  const dialog = await openBuyDialog();
  fireEvent.click(await dialog.findByRole('button', { name: /Buy for/ }));
  expect(await dialog.findByText('Your sign-in has expired. Sign in again, then retry.')).toBeTruthy();
});
