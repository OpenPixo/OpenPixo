import { afterEach, describe, expect, it, vi } from 'vitest';
import { approveReviewedPlan } from '../lib/batch/driver.ts';

describe('batch plan review', () => {
  const base = 'http://127.0.0.1:48123';
  const proposal = { messageId: 'proposal-1', revision: 'a'.repeat(64), content: 'The reviewed plan' };
  const current = { plan: { status: 'planning' }, proposal };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('stops before approval if the reviewed revision changed', async () => {
    const request = vi.fn(async () => Response.json(current));
    vi.stubGlobal('fetch', request);
    await expect(approveReviewedPlan(base, 'p1', 'b'.repeat(64))).rejects.toThrow(/review/i);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('sends the exact proposal after an explicit review', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(current))
      .mockResolvedValueOnce(Response.json({ plan: { status: 'approved' } }));
    vi.stubGlobal('fetch', request);
    await expect(approveReviewedPlan(base, 'p1', proposal.revision)).resolves.toMatchObject({ status: 'approved' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({
      proposal: { messageId: proposal.messageId, content: proposal.content },
    });
  });
});
