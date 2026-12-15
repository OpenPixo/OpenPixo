import { afterEach, expect, it, vi } from 'vitest';
import { runCreditsCli } from '../../src/account/credits-cli.js';

const api = vi.hoisted(() => ({ call: vi.fn(), open: vi.fn() }));
vi.mock('../../src/account/cli-common.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/account/cli-common.js')>(),
  accountCliApi: async () => api.call,
  openAccountBrowser: api.open,
}));
afterEach(() => vi.restoreAllMocks());

it('resumes the displayed invoice through a fresh approval and respects --no-browser', async () => {
  const result = { url: 'https://billing.invalid/pending' };
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  api.call.mockResolvedValueOnce({ subscription: { pendingUpgrade: { sku: 'pro', chargeMinor: 99, currency: 'usd' } } })
    .mockResolvedValueOnce(result);
  await runCreditsCli(['payment', '--json', '--no-browser']);
  expect(api.call).toHaveBeenNthCalledWith(1, '/credits');
  expect(api.call).toHaveBeenNthCalledWith(2, '/credits/plan-change/payment', 'POST', {
    sku: 'pro', expectedChargeMinor: 99, currency: 'usd',
  });
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual(result);
  expect(api.open).toHaveBeenCalledWith(result.url, true);
});
