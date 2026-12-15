import type { Express, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { registerOpenPixoAccountRoutes } from '../../src/routes/openpixo-account.js';

describe('pending invoices', () => {
  it('keeps invoice links out of balance polling and checks the action, plan and amount before returning the URL', async () => {
    type Handler = (req: Request, res: Response) => Promise<unknown>;
    const routes = new Map<string, Handler>();
    const register = (name: string, handler: Handler) => routes.set(name, handler);
    const paymentUrl = 'https://billing.invalid/invoice-unique';
    const offer = { sku: 'pro', chargeMinor: 30, currency: 'usd', paymentUrl };
    const balance = { available: 4, subscription: { pendingUpgrade: offer } };
    const broker = vi.fn(async () => false);
    registerOpenPixoAccountRoutes({ get: register, post: register, use: () => {} } as unknown as Express, {
      account: { balance: async () => balance } as never,
      http: { isLocalSameOrigin: () => true, anyAgentRunActive: () => false, resolvedPortRef: { current: 1 }, confirmUserAction: broker },
    });
    const read = async (path: string, body: unknown = {}, token = '') => {
      const req = { method: path.endsWith('payment') ? 'POST' : 'GET', body, get: (name: string) => name === 'authorization' ? token : undefined } as unknown as Request;
      const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn() };
      await routes.get('/api/openpixo/credits' + path)!(req, res as unknown as Response);
      return res.json.mock.calls[0]?.[0];
    };
    const target = { sku: 'pro', expectedChargeMinor: 30, currency: 'usd' };
    const path = '/plan-change/payment';
    expect(JSON.stringify(await read(''))).not.toContain(paymentUrl);
    expect(JSON.stringify(await read('', {}, 'Bearer pixott_stale'))).not.toContain(paymentUrl);
    expect(await read(path, target)).toHaveProperty('error');
    broker.mockResolvedValue(true);
    expect(await read(path, target, 'Bearer pixott_stale')).toHaveProperty('error');
    expect(await read(path, { ...target, expectedChargeMinor: 2 })).toHaveProperty('error');
    expect(await read(path, { ...target, sku: 'other' })).toHaveProperty('error');
    expect(await read(path, target)).toEqual({ url: paymentUrl });
  });
});
