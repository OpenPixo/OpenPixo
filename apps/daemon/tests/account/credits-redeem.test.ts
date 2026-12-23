import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCreditsCli } from '../../src/account/credits-cli.js';
import { BALANCE, accountHarness } from './fixtures.js';

const cleanup: Array<() => void | Promise<void>> = [];
async function signedIn() {
  vi.stubEnv('PIXO_API_TOKEN', 'local-test-api-token');
  const h = await accountHarness();
  cleanup.push(h.close);
  await h.signIn();
  let changed = 0;
  cleanup.push(h.account.onCreditsChanged(() => { changed++; }));
  return { ...h, changed: () => changed, balanceReads: () => h.cloud.requests.filter((request) => request.url.pathname === '/functions/v1/credits').length };
}
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  process.exitCode = 0;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// What an older cloud answers: it says the new balance, but not as the account this app reads.
const WITHOUT_CREDITS = { creditsGranted: 200, balance: 1100, campaign: 'course' };
const ACCOUNT = { available: 1100, reserved: 100, subscription: null };

// The code is used up and the credits are added by the time the cloud answers, so nothing about the
// answer's other fields may show the user an error: trying again would only say the code was already used.
describe('redeeming a code', () => {
  it('uses the account the cloud sends with the answer', async () => {
    const h = await signedIn();
    h.cloud.handlers.set('POST /functions/v1/redeem-code', () => ({ body: { ...WITHOUT_CREDITS, credits: ACCOUNT } }));
    expect(await h.json('/credits/redeem', 'POST', { code: 'PIXO-2026' })).toEqual({ status: 200, body: { creditsGranted: 200, credits: ACCOUNT } });
    expect(h.balanceReads()).toBe(0);
    expect(h.changed()).toBe(1);
  });

  it.each([
    ['does not send the account', WITHOUT_CREDITS],
    ['sends an account this app cannot read', { ...WITHOUT_CREDITS, credits: { available: 1100, reserved: 100, subscription: { status: 'a newer state' } } }],
  ])('reads the balance again when the cloud %s', async (_when, body) => {
    const h = await signedIn();
    h.cloud.handlers.set('POST /functions/v1/redeem-code', () => ({ body }));
    expect(await h.json('/credits/redeem', 'POST', { code: 'PIXO-2026' })).toEqual({ status: 200, body: { creditsGranted: 200, credits: BALANCE } });
    expect(h.balanceReads()).toBe(1);
    expect(h.changed()).toBe(1);
  });

  it('still reports the added credits when the balance cannot be read either', async () => {
    const h = await signedIn();
    h.cloud.handlers.set('POST /functions/v1/redeem-code', () => ({ body: WITHOUT_CREDITS }));
    h.cloud.handlers.set('GET /functions/v1/credits', () => ({ status: 503, body: { error: { code: 'CLOUD_UNAVAILABLE', message: 'x' } } }));
    expect(await h.json('/credits/redeem', 'POST', { code: 'PIXO-2026' })).toEqual({ status: 200, body: { creditsGranted: 200, credits: null } });
    expect(h.changed()).toBe(1);

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runCreditsCli(['redeem', 'PIXO-2026', '--daemon-url', h.url]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(String(log.mock.calls.at(-1)?.[0])).toContain('Added +200 credits');
  });

  it('keeps the payment page of a waiting upgrade out of the answer, as the balance does', async () => {
    const h = await signedIn();
    const upgrade = { sku: 'plan_pro_monthly', chargeMinor: 1410, currency: 'usd', credits: 1900 };
    const subscription = { sku: 'plan_starter_monthly_v3', status: 'active', monthlyCredits: 600, amountMinor: 490, currency: 'usd',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: false, pendingDowngrade: null };
    h.cloud.handlers.set('POST /functions/v1/redeem-code', () => ({ body: { ...WITHOUT_CREDITS, credits: { ...ACCOUNT,
      subscription: { ...subscription, pendingUpgrade: { ...upgrade, paymentUrl: 'https://invoice.stripe.com/i/private' } } } } }));
    const result = await h.json('/credits/redeem', 'POST', { code: 'PIXO-2026' });
    expect(result.body.credits.subscription).toEqual({ ...subscription, pendingUpgrade: upgrade });
  });

  it('still refuses an answer that does not say how many credits were added', async () => {
    const h = await signedIn();
    h.cloud.handlers.set('POST /functions/v1/redeem-code', () => ({ body: { balance: 1100 } }));
    expect((await h.json('/credits/redeem', 'POST', { code: 'PIXO-2026' })).body.error.code).toBe('CLOUD_UNAVAILABLE');
  });
});
