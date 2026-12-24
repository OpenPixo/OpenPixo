import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMockOpenPixoHost } from '@openpixo/host/testing';
import { orderCharacter, priceCharacter } from '../../src/providers/characters';
import { orderMotion } from '../../src/providers/motion';
import { applyOpenPixoPlanChange, redeemOpenPixoCode } from '../../src/providers/openpixo-account';
import { generateCloudMedia, quoteCloudMedia } from '../../src/providers/openpixo-cloud-media';
import { quoteStudioRun, startStudioRun } from '../../src/providers/studio';
import { setProjectStyleReference } from '../../src/providers/styles';
import { approveArt, setArtBudget } from '../../src/state/art-budget';
import { approveGamePlan, decideGamePlanChange, GamePlanRequestError, markGameStage, resolveGamePlanFile } from '../../src/state/game-plan';
import { purchaseStoreItem } from '../../src/state/store';

/**
 * In the desktop app every money or account action carries the main process's
 * signature for that action and project, so the daemon takes it for the user's
 * own click even while an agent works in another game. In a browser there is no
 * signature and the request goes as before.
 */
describe('user approvals on the web side', () => {
  let restoreHost: (() => void) | null = null;
  const sign = vi.fn(async ({ action, projectId }: { action: string; projectId: string | null }) =>
    ({ ok: true as const, token: `signed:${action}:${projectId ?? '-'}` }));
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ project: {}, plan: {}, view: {}, budget: null, runActive: false, ok: true, quoteId: 'q1', paid: false }), { status: 200 }));

  beforeEach(() => {
    sign.mockClear();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    restoreHost?.();
    restoreHost = null;
    vi.unstubAllGlobals();
  });

  const sentHeader = (call = 0): string | null => {
    const init = (fetchMock.mock.calls[call] as unknown as [string, RequestInit | undefined])[1];
    return new Headers(init?.headers).get('x-pixo-user-approval');
  };

  it('sends the same paid resolution and aspect for quote and generation', async () => {
    const params = { prompt: 'a slime', resolution: '2k', aspect: '3:2' } as const;
    await quoteCloudMedia('p1', 'openpixo-image', params);
    await generateCloudMedia('p1', { service: 'openpixo-image', params, output: 'a.png', quoteId: 'q', cloudRequestId: 'cli-12345678' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      const init = (call as unknown as [string, RequestInit])[1];
      expect(JSON.parse(String(init.body))).toMatchObject(params);
    }
  });

  it('signs each action for its own project in the desktop app', async () => {
    vi.stubGlobal('window', new EventTarget());
    restoreHost = installMockOpenPixoHost({ host: { approval: { sign } } });
    const cases: Array<[() => Promise<unknown>, string]> = [
      [() => approveGamePlan('p1', { messageId: 'm', content: 'reviewed' }), 'signed:game-plan-approve:p1'],
      [() => decideGamePlanChange('p1', 'c1', { decision: 'approve', after: null }), 'signed:game-plan-change:p1'],
      [() => decideGamePlanChange('p1', 'c1', { decision: 'take-back' }), 'signed:game-plan-change:p1'],
      [() => markGameStage('p1', 's2', true), 'signed:game-plan-change:p1'],
      [() => resolveGamePlanFile('p1', 'restore'), 'signed:game-plan-change:p1'],
      [() => setArtBudget('p1', 40), 'signed:art-budget-change:p1'],
      [() => approveArt('p1', 4), 'signed:art-approve:p1'],
      [() => quoteCloudMedia('p1', 'openpixo-image', { prompt: 'a slime' }), 'signed:media-quote:p1'],
      [() => generateCloudMedia('p1', { service: 'openpixo-image', params: { prompt: 'a slime' }, output: 'a.png', quoteId: 'q', cloudRequestId: 'cli-12345678' }), 'signed:media-generate:p1'],
      [() => quoteStudioRun('p1', { recipeId: 'r' } as never), 'signed:recipe-quote:p1'],
      [() => setProjectStyleReference('p1', 'art/style.png', true), 'signed:style-reference:p1'],
      [() => setProjectStyleReference('p1', null, false), 'signed:style-reference:p1'],
      [() => startStudioRun(null, { recipeId: 'r', quoteId: 'q' } as never), 'signed:recipe-run:-'],
      [() => priceCharacter({ kind: 'character', text: 'a cook' } as never), 'signed:character-brief:-'],
      [() => orderCharacter('b', 'request-1'), 'signed:character-order:-'],
      [() => orderMotion('p', 'Fox', 'request-1', 60), 'signed:motion-order:-'],
      [() => applyOpenPixoPlanChange('plan_pro_monthly', 1410), 'signed:account-plan-change:-'],
      [() => redeemOpenPixoCode('GIFT'), 'signed:account-redeem:-'],
      [() => purchaseStoreItem({ name: 'pack' }), 'signed:store-purchase:-'],
    ];
    for (const [call, expected] of cases) {
      fetchMock.mockClear();
      await call();
      expect(sentHeader(), expected).toBe(expected);
    }
  });

  it('signs a desktop recipe without a quote and leaves browser confirmation to the daemon', async () => {
    restoreHost = installMockOpenPixoHost({ host: { approval: { sign } } });
    await startStudioRun('p1', { recipeId: 'r' } as never);
    expect(sentHeader()).toBe('signed:recipe-run:p1');
    restoreHost();
    restoreHost = null;
    sign.mockClear();
    fetchMock.mockClear();
    await approveGamePlan('p1', { messageId: 'm', content: 'reviewed' });
    expect(sentHeader()).toBeNull();
    expect(sign).not.toHaveBeenCalled();
  });

  it('sends each decision about the plan to its own route, and keeps the status and code of a refusal', async () => {
    await decideGamePlanChange('p 1', 'c/1', { decision: 'take-back' });
    await markGameStage('p 1', 's2', false);
    await resolveGamePlanFile('p 1', 'accept', 'h1');
    await resolveGamePlanFile('p 1', 'restore');
    expect(fetchMock.mock.calls.map((call) => {
      const [url, init] = call as unknown as [string, RequestInit];
      return [init.method, url, JSON.parse(String(init.body))];
    })).toEqual([
      ['POST', '/api/projects/p%201/game-plan/changes/c%2F1', { decision: 'take-back' }],
      ['POST', '/api/projects/p%201/game-plan/stages/s2', { finished: false }],
      ['POST', '/api/projects/p%201/game-plan/file', { resolution: 'accept', hash: 'h1' }],
      ['POST', '/api/projects/p%201/game-plan/file', { resolution: 'restore' }],
    ]);
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: 'RUN_ACTIVE', message: 'wait' } }, { status: 409 }));
    const refused = await markGameStage('p1', 's2', true).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(GamePlanRequestError);
    expect(refused).toMatchObject({ status: 409, code: 'RUN_ACTIVE', message: 'wait' });
  });

  it('still sends the request when the host could not sign', async () => {
    restoreHost = installMockOpenPixoHost({ host: { approval: { sign: async () => ({ ok: false as const, reason: 'handshake failed' }) } } });
    await approveGamePlan('p1', { messageId: 'm', content: 'reviewed' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sentHeader()).toBeNull();
  });
});
