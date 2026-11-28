import type { Server } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopConfirmSpendInput } from '@openpixo/sidecar-proto';
import { isSpendRequest, SPEND_WAIT_LINE, withSpendWaitNote } from '../../src/spending/spend-cli.js';
import { createSpendGate, type SpendDecision } from '../../src/spending/spend-confirmation.js';
import { registerSpendHolds } from '../../src/spending/spend-holds.js';

/**
 * Review 2.5.2: a spending request with no token is the user, unless an agent run is
 * active, when it may be the agent's own shell. Then it waits for a yes the agent cannot
 * give: a dialog of the desktop app.
 */
describe('spending while an agent is working', () => {
  let server: Server;
  let base = '';
  let running = false;
  let asked: DesktopConfirmSpendInput[] = [];
  let answer: (input: DesktopConfirmSpendInput) => Promise<SpendDecision> = async () => 'approved';
  let withApp = true;
  let spent: string[] = [];

  beforeEach(async () => {
    running = false; asked = []; spent = []; withApp = true;
    answer = async () => 'approved';
    const app = express();
    app.use(express.json());
    const gate = createSpendGate({
      agentRunActive: () => running,
      confirm: async (input) => {
        if (!withApp) return 'unavailable';
        asked.push(input);
        return answer(input);
      },
      operatorRequest: req => req.get('authorization') === 'Bearer operator-token',
      projectName: id => id === 'p1' ? 'Crowkeep' : null,
      timeoutMs: 1_000,
    });
    registerSpendHolds(app, { gate, storeCredits: name => name === 'Forest pack' ? 120 : null });
    const spend = (label: string) => (_req: express.Request, res: express.Response) => { spent.push(label); res.json({ ok: true }); };
    app.post('/api/store/purchase', spend('store'));
    app.post('/api/openpixo/credits/plan-change', spend('plan'));
    app.post('/api/characters/briefs', (_req, res) => res.json({ briefId: 'brief-1', credits: 80 }));
    app.post('/api/characters/orders', spend('character'));
    app.get('/api/motion/service', (_req, res) => res.json({ available: true, signedIn: true, service: { price: 45 } }));
    app.post('/api/motion/jobs', spend('motion'));
    app.post('/api/motion/portraits', spend('portrait'));
    app.post('/api/projects/:id/media/openpixo-quote', (_req, res) => res.json({ quoteId: 'q-media', credits: 6 }));
    app.post('/api/projects/:id/media/generate', spend('media'));
    app.post('/api/generate/quote', (_req, res) => res.json({ paid: true, quoteId: 'q-recipe', credits: 12 }));
    app.post('/api/generate/runs', spend('recipe'));
    app.post('/api/projects/:id/recipe-runs', spend('recipe'));
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  const post = (route: string, body: unknown = {}, headers: Record<string, string> = {}) => fetch(`${base}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const code = async (response: Response) => ((await response.json()) as { error?: { code?: string } }).error?.code;

  it('changes nothing while no agent is running: no dialog, no extra click', async () => {
    expect((await post('/api/store/purchase', { name: 'Forest pack' })).status).toBe(200);
    expect(asked).toEqual([]);
    expect(spent).toEqual(['store']);
  });

  it('asks the app during a run, with what is bought and its price, and spends on yes', async () => {
    running = true;
    expect((await post('/api/store/purchase', { name: 'Forest pack' }, { 'Accept-Language': 'zh-CN,zh;q=0.9' })).status).toBe(200);
    expect(asked).toEqual([expect.objectContaining({ kind: 'store-purchase', item: 'Forest pack', credits: 120, locale: 'zh-CN' })]);
    expect(spent).toEqual(['store']);
  });

  it('spends nothing when the user says no', async () => {
    running = true;
    answer = async () => 'refused';
    const response = await post('/api/store/purchase', { name: 'Forest pack' });
    expect(response.status).toBe(403);
    expect(await code(response)).toBe('SPEND_REFUSED');
    expect(spent).toEqual([]);
  });

  it('refuses during a run when no desktop app can ask, rather than letting it through', async () => {
    running = true;
    withApp = false;
    const response = await post('/api/openpixo/credits/plan-change', { sku: 'pro-monthly' });
    expect(response.status).toBe(409);
    expect(await code(response)).toBe('SPEND_NEEDS_APP');
    expect(spent).toEqual([]);
  });

  it('leaves an agent\'s own token to its art budget rules, and the operator\'s API token alone', async () => {
    running = true;
    expect((await post('/api/projects/p1/media/generate', { quoteId: 'q' }, { Authorization: 'Bearer pixott_abc' })).status).toBe(200);
    expect((await post('/api/store/purchase', { name: 'Forest pack' }, { Authorization: 'Bearer operator-token' })).status).toBe(200);
    expect(asked).toEqual([]);
  });

  it('holds only requests that spend: a run on the user\'s own tools has no quote', async () => {
    running = true;
    expect((await post('/api/projects/p1/recipe-runs', { recipeId: 'sprite' })).status).toBe(200);
    expect((await post('/api/projects/p1/media/generate', { surface: 'image', model: 'own-key' })).status).toBe(200);
    expect(asked).toEqual([]);
  });

  it('shows the price from the quote, brief or service the user was shown', async () => {
    await post('/api/characters/briefs', { text: 'a knight' });
    await fetch(`${base}/api/motion/service`);
    await post('/api/projects/p1/media/openpixo-quote', {});
    await post('/api/generate/quote', {});
    running = true;
    await post('/api/characters/orders', { briefId: 'brief-1', requestId: 'r1' });
    await post('/api/motion/jobs', { portraitId: 'm1', name: 'Hero', requestId: 'r2' });
    await post('/api/projects/p1/media/generate', { quoteId: 'q-media' });
    await post('/api/generate/runs', { recipeId: 'sprite', quoteId: 'q-recipe', projectId: 'p1' });
    await post('/api/motion/portraits', {});
    expect(asked.map(({ kind, credits, project }) => ({ kind, credits, project }))).toEqual([
      { kind: 'character-order', credits: 80, project: null },
      { kind: 'motion-job', credits: 45, project: null },
      { kind: 'media-generate', credits: 6, project: 'Crowkeep' },
      { kind: 'recipe-run', credits: 12, project: 'Crowkeep' },
      { kind: 'motion-portrait', credits: null, project: null },
    ]);
  });

  it('spends nothing when the caller has gone before the user answers', async () => {
    running = true;
    let release!: (decision: SpendDecision) => void;
    answer = () => new Promise(resolve => { release = resolve; });
    const controller = new AbortController();
    const left = fetch(`${base}/api/store/purchase`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Forest pack' }), signal: controller.signal,
    }).catch(() => null);
    await expect.poll(() => asked.length).toBe(1);
    controller.abort();
    await left;
    await new Promise(resolve => setTimeout(resolve, 50));
    release('approved');
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(spent).toEqual([]);
  });

  it('lets `pixo` say that the app will ask, only for a spend that waits during a run', { timeout: 20_000 }, async () => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; });
    // What the daemon would do: a held spend answers after the user does.
    const slow = () => new Promise<string>(resolve => setTimeout(() => resolve('answered'), 2_200));
    try {
      expect(await withSpendWaitNote(base, 'POST', '/api/store/purchase', { name: 'Forest pack' }, async () => 'quick')).toBe('quick');
      await withSpendWaitNote(base, 'POST', '/api/store/purchase', { name: 'Forest pack' }, slow);
      expect(lines).toEqual([]);
      running = true;
      await withSpendWaitNote(base, 'GET', '/api/store/catalog', undefined, slow);
      await withSpendWaitNote(base, 'POST', '/api/projects/p1/recipe-runs', { recipeId: 'sprite' }, slow);
      expect(lines).toEqual([]);
      expect(await withSpendWaitNote(base, 'POST', '/api/projects/p1/recipe-runs', { recipeId: 'sprite', quoteId: 'q' }, slow)).toBe('answered');
      expect(lines).toEqual([`${SPEND_WAIT_LINE}\n`]);
    } finally {
      write.mockRestore();
    }
    expect(isSpendRequest('POST', '/api/openpixo/credits/plan-change', { sku: 'x' })).toBe(true);
    expect(isSpendRequest('POST', '/api/openpixo/credits/plan-change/preview', { sku: 'x' })).toBe(false);
  });

  it('asks one dialog at a time, and refuses a flood at once', async () => {
    running = true;
    const releases: Array<(decision: SpendDecision) => void> = [];
    answer = () => new Promise(resolve => { releases.push(resolve); });
    const first = [1, 2, 3].map(() => post('/api/store/purchase', { name: 'Forest pack' }));
    await expect.poll(() => asked.length).toBe(1);
    const flood = await post('/api/store/purchase', { name: 'Forest pack' });
    expect(await code(flood)).toBe('SPEND_REFUSED');
    for (let i = 0; i < 3; i += 1) {
      await expect.poll(() => releases.length).toBe(i + 1);
      releases[i]!('approved');
    }
    expect((await Promise.all(first)).map(response => response.status)).toEqual([200, 200, 200]);
    expect(asked).toHaveLength(3);
  });
});
