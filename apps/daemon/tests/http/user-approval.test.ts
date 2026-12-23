/**
 * Who is the user. An agent's shell can reach the daemon without a token while a
 * run is active in ANY project, so a token-less request is the user only while no
 * agent run is active anywhere and the native confirmation succeeds. The desktop app signs the user's own clicks with
 * the secret only it and the daemon hold; a signed request is the user for the one
 * action and project it was signed for, once, whatever runs elsewhere.
 *
 * Real routes over a real SQLite file; the cloud is a stub and nothing is spent.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDesktopAuthForTests, setDesktopAuthSecret } from '../../src/desktop-auth.js';
import { closeDatabase, getProject, insertConversation, insertProject, openDatabase, upsertMessage } from '../../src/db.js';
import { ArtBudgetLedger } from '../../src/game/art-budget.js';
import * as visualInventory from '../../src/game/visual-inventory.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { createToolRequestAuth } from '../../src/http/tool-request-auth.js';
import { signUserApproval, verifyUserApproval } from '../../src/http/user-approval.js';
import { requestOpenPixoQuote } from '../../src/media/openpixo-hosted-cli.js';
import { isLocalSameOrigin } from '../../src/origin-validation.js';
import { resolveProjectDir } from '../../src/projects.js';
import { registerArtBudgetRoutes } from '../../src/routes/art-budget.js';
import { registerGamePlanRoutes } from '../../src/routes/game-plan.js';
import { registerMediaRoutes } from '../../src/routes/media.js';
import { registerOpenPixoAccountRoutes } from '../../src/routes/openpixo-account.js';
import { registerStoreRoutes } from '../../src/routes/store.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { seedPlanProposal } from '../game/proposal-fixture.js';

/** The wire format, pinned here on its own so the desktop and the daemon cannot drift together. */
const HEADER = 'x-pixo-user-approval';
function sign(secret: Buffer, action: string, projectId: string | null, options: { nonce?: string; expMs?: number } = {}): string {
  const nonce = options.nonce ?? randomBytes(16).toString('base64url');
  const exp = new Date(options.expMs ?? Date.now() + 60_000).toISOString();
  const text = ['openpixo-user-approval-v1', action, projectId ?? '', nonce, exp].join('\n');
  const approvalKey = createHmac('sha256', secret).update('openpixo-approval-key-v2').digest();
  return [nonce, exp, createHmac('sha256', approvalKey).update(text).digest('base64url')].join('~');
}

describe('the signature format', () => {
  /** The same vector the desktop main process's test signs. */
  const VECTOR = 'n1~2026-12-11T00:01:00.000Z~ktuFGtsCCYhxc7IhTazUFbF6sj_QfAVqAAfRrDMeQIY';
  const SHARED = Buffer.from('shared-test-secret');
  const NOW = Date.parse('2026-12-11T00:00:00.000Z');

  it('rejects folder keys and retired undifferentiated keys even with matching approval fields', () => {
    const exp = new Date(NOW + 60_000).toISOString();
    const approval = ['openpixo-user-approval-v1', 'game-plan-approve', 'p1', 'n1', exp].join('\n');
    const folderKey = createHmac('sha256', SHARED).update('openpixo-folder-import-v2').digest();
    for (const key of [folderKey, SHARED]) {
      const wrongPurpose = ['n1', exp, createHmac('sha256', key).update(approval).digest('base64url')].join('~');
      expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p1', wrongPurpose, NOW, new Map()).ok).toBe(false);
    }
  });

  it('is the one the desktop signs, for one action and project, once, until it expires', () => {
    expect(signUserApproval(SHARED, 'game-plan-approve', 'p1', { nonce: 'n1', exp: '2026-12-11T00:01:00.000Z' })).toBe(VECTOR);
    expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p1', VECTOR, NOW, new Map())).toMatchObject({ ok: true, nonce: 'n1' });
    expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p2', VECTOR, NOW, new Map()).ok).toBe(false);
    expect(verifyUserApproval(SHARED, 'art-approve', 'p1', VECTOR, NOW, new Map()).ok).toBe(false);
    expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p1', VECTOR, NOW, new Map([['n1', NOW + 60_000]])).ok).toBe(false);
    expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p1', VECTOR, NOW + 60_000, new Map()).ok).toBe(false);
    expect(verifyUserApproval(Buffer.from('other'), 'game-plan-approve', 'p1', VECTOR, NOW, new Map()).ok).toBe(false);
    for (const broken of ['', 'n1', 'n1~x~y', '~2026-12-11T00:01:00.000Z~sig', `${VECTOR}~extra`]) {
      expect(verifyUserApproval(SHARED, 'game-plan-approve', 'p1', broken, NOW, new Map()).ok, broken).toBe(false);
    }
  });
});

describe('user approvals', () => {
  let root = '';
  let db: ReturnType<typeof openDatabase>;
  let server: Server;
  let base = '';
  let busy: Set<string>;
  let secret: Buffer;
  let charged: string[];
  const proposals = new Map<string, { proposal: { messageId: string; content: string } }>();

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-user-approval-'));
    db = openDatabase(root, { dataDir: path.join(root, 'data') });
    busy = new Set();
    proposals.clear();
    charged = [];
    secret = randomBytes(32);
    setDesktopAuthSecret(secret);
    const ledger = new ArtBudgetLedger(db);
    const portRef = { current: 0 };
    const http = {
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
      requireLocalDaemonRequest, isLocalSameOrigin, resolvedPortRef: portRef,
      anyAgentRunActive: () => busy.size > 0,
    };
    const paths = { PROJECT_ROOT: root, PROJECTS_DIR: path.join(root, 'projects'), RUNTIME_DATA_DIR: path.join(root, 'data') };
    const account = {
      hasSession: async () => true,
      balance: async () => ({ available: 10_000, reserved: 0, subscription: null }),
      generationServices: async () => ({ generationPaused: false, services: [] }),
    };
    const artBudget = { ledger, account, isProjectBusy: (id: string) => busy.has(id) };
    const app = express();
    app.use(express.json());
    registerGamePlanRoutes(app, { db, http, paths, artBudget, templatesRoot: '', isProjectBusy: (id: string) => busy.has(id),
      authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true } as never);
    registerArtBudgetRoutes(app, { db, http, ...artBudget, readImageTools: async () => [], readAgentImageModel: async () => undefined, authorizeProjectRequest: async () => true } as never);
    const hosted = {
      quote: async (service: string) => ({ quoteId: randomUUID(), service, credits: 4, priceVersion: 1, paramsDigest: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 60_000).toISOString(), available: 1000, breakdown: { base: 4, longPrompt: 0, extraReferences: 0 } }),
    };
    const design = {
      runs: {
        list: ({ projectId, status }: { projectId?: string; status?: string }) =>
          status === 'active' ? (projectId ? (busy.has(projectId) ? [{}] : []) : [...busy].map(() => ({}))) : [],
        get: (id: string) => ({ id }), noteMediaTaskFailure: () => {},
      },
      readAnalyticsContext: () => null, analytics: { capture: () => {} }, getAppVersion: () => 'test' };
    registerMediaRoutes(app, {
      db, design, http, paths, ids: { randomUUID }, auth: createToolRequestAuth(toolTokenRegistry),
      media: { IMAGE_MODELS: [], VIDEO_MODELS: [], AUDIO_MODELS_BY_KIND: {}, MEDIA_PROVIDERS: [], listMediaTasksByProject: () => [], openpixoHosted: hosted, artBudget: ledger },
      appConfig: { readAppConfig: async () => ({}), writeAppConfig: async () => ({}) }, nativeDialogs: {},
      projectStore: { getProject }, projectFiles: { resolveProjectDir, listFiles: async () => [], resolveProjectFilePath: async () => { throw new Error('none'); } },
      conversations: {}, research: {},
      authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    } as never);
    registerStoreRoutes(app, { db, http, paths, authorizeProjectRequest: async () => true } as never);
    registerOpenPixoAccountRoutes(app, {
      account: {
        assertConfigured: () => {},
        planChangeApply: async (sku: string) => { charged.push(`plan ${sku}`); return { ok: true }; },
        planChangeCancel: async () => { charged.push('cancel'); return { ok: true }; },
        redeemCode: async (code: string) => { charged.push(`redeem ${code}`); return { ok: true }; },
      } as never,
      http,
    } as never);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', () => resolve()));
    portRef.current = (server.address() as { port: number }).port;
    base = `http://127.0.0.1:${portRef.current}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    closeDatabase();
    resetDesktopAuthForTests();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function project(status: 'planning' | 'approved' = 'planning') {
    const id = `p_${randomUUID()}`;
    insertProject(db, { id, name: 'Game', metadata: { kind: 'other', gamePlan: { status, startedAt: 1, ...(status === 'approved' ? { approvedAt: 2 } : {}) } }, createdAt: 1, updatedAt: 1 } as never);
    if (status === 'planning') proposals.set(id, seedPlanProposal(db, id));
    return id;
  }
  const post = (route: string, body: unknown = {}, headers: Record<string, string> = {}) => fetch(`${base}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body),
  });
  const errorCode = async (response: Response) => (await response.json() as { error?: { code?: string } }).error?.code;
  const planOf = (id: string) => getProject(db, id)?.metadata?.gamePlan?.status;
  const approvePlan = (id: string, headers: Record<string, string> = {}) => post(`/api/projects/${id}/game-plan/approve`, proposals.get(id), headers);
  const setBudget = (id: string, credits: number, headers: Record<string, string> = {}) => post(`/api/projects/${id}/art-budget`, { credits, mode: 'auto' }, headers);
  const quote = (id: string, headers: Record<string, string> = {}) => post(`/api/projects/${id}/media/openpixo-quote`, { service: 'openpixo-image', prompt: 'a slime' }, headers);
  const signed = (action: string, projectId: string | null, options?: Parameters<typeof sign>[3]) => ({ [HEADER]: sign(secret, action, projectId, options) });

  it('rejects an edited proposal after asynchronous visual setup without approving its replacement', async () => {
    const id = 'reef';
    insertProject(db, { id, name: 'Reef', metadata: { kind: 'other', templateId: 'phaser3-vite',
      gamePlan: { status: 'planning', startedAt: 1 } }, createdAt: 1, updatedAt: 1 });
    insertConversation(db, { id: 'c1', projectId: id, createdAt: 1, updatedAt: 1 });
    const content = 'Step 4 of 5: Plan\nGameplay target: concepts/reef.png\nStage 1: Jump\nStage 2: Fight\nStage 3: Win\nReady for approval.';
    const turn = { id: 'm1', role: 'assistant', content, runStatus: 'succeeded', createdAt: 2 };
    upsertMessage(db, 'c1', turn);
    proposals.set(id, { proposal: { messageId: 'm1', content } });
    const seed = vi.spyOn(visualInventory, 'seedVisualInventory').mockImplementationOnce(async () => {
      upsertMessage(db, 'c1', { ...turn, content: content.replace('Jump', 'Dive') });
    });
    try {
      const response = await approvePlan(id);
      expect(seed).toHaveBeenCalledOnce();
      expect(response.status).toBe(409);
      expect(planOf(id)).toBe('planning');
    } finally {
      seed.mockRestore();
    }
  });

  it.each([
    { desktop: true, sameProject: true, status: 409 },
    { desktop: false, sameProject: false, status: 409 },
    { desktop: true, sameProject: false, status: 200 },
  ])('rechecks plan approval when a run starts during visual setup (desktop=$desktop, same project=$sameProject)', async ({ desktop, sameProject, status }) => {
    const id = 'reef';
    insertProject(db, { id, name: 'Reef', metadata: { kind: 'other', templateId: 'phaser3-vite',
      gamePlan: { status: 'planning', startedAt: 1 } }, createdAt: 1, updatedAt: 1 });
    insertConversation(db, { id: 'c1', projectId: id, createdAt: 1, updatedAt: 1 });
    const content = 'Step 4 of 5: Plan\nGameplay target: concepts/reef.png\nStage 1: Jump\nStage 2: Fight\nStage 3: Win\nReady for approval.';
    upsertMessage(db, 'c1', { id: 'm1', role: 'assistant', content, runStatus: 'succeeded', createdAt: 2 });
    proposals.set(id, { proposal: { messageId: 'm1', content } });
    const seed = vi.spyOn(visualInventory, 'seedVisualInventory').mockImplementationOnce(async () => {
      busy.add(sameProject ? id : 'other');
    });
    try {
      const response = await approvePlan(id, desktop ? signed('game-plan-approve', id) : {});
      expect(seed).toHaveBeenCalledOnce();
      expect(response.status).toBe(status);
      if (status === 409) expect(await errorCode(response)).toBe('RUN_ACTIVE');
      expect(planOf(id)).toBe(status === 409 ? 'planning' : 'approved');
    } finally {
      seed.mockRestore();
    }
  });

  describe('a token-less request while an agent runs in another project', () => {
    it('cannot approve that other project\'s plan', async () => {
      const a = project(), b = project();
      busy.add(a);
      const response = await approvePlan(b);
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('RUN_ACTIVE');
      expect(planOf(b)).toBe('planning');
    });

    it('cannot set that other project\'s art budget, mode or art approval', async () => {
      const a = project(), b = project('approved');
      busy.add(a);
      const budget = await setBudget(b, 40);
      expect(budget.status).toBe(409);
      expect(await errorCode(budget)).toBe('RUN_ACTIVE');
      const approve = await post(`/api/projects/${b}/art-budget/approve`, { credits: 4 });
      expect(approve.status).toBe(409);
    });

    it('cannot get a hosted quote or confirm hosted media for that other project', async () => {
      const a = project(), b = project('approved');
      busy.add(a);
      const response = await quote(b);
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('RUN_ACTIVE');
      const generate = await post(`/api/projects/${b}/media/generate`, { surface: 'image', model: 'openpixo-image', prompt: 'a slime',
        output: 'slime.png', quoteId: randomUUID(), cloudRequestId: `cli-${randomUUID()}` });
      expect(generate.status).toBe(409);
      expect(await errorCode(generate)).toBe('RUN_ACTIVE');
    });

    it('cannot change plan, redeem a code or buy from the store', async () => {
      busy.add(project());
      expect((await post('/api/openpixo/credits/plan-change', { sku: 'plan_pro_monthly', expectedChargeMinor: 1410 })).status).toBe(409);
      expect((await post('/api/openpixo/credits/plan-change/cancel', {})).status).toBe(409);
      expect((await post('/api/openpixo/credits/redeem', { code: 'GIFT' })).status).toBe(409);
      const purchase = await post('/api/store/purchase', { name: 'any-pack' });
      expect(purchase.status).toBe(409);
      expect(charged).toEqual([]);
    });

    it('tells the user why and that the desktop app works at any time', async () => {
      busy.add(project());
      const response = await approvePlan(project());
      const { error } = await response.json() as { error: { message: string } };
      expect(error.message).toMatch(/agent/iu);
      expect(error.message).toMatch(/desktop app/iu);
    });
  });

  describe('a request the desktop app signed for the user', () => {
    it('approves another project\'s plan while an agent runs elsewhere', async () => {
      const a = project(), b = project();
      busy.add(a);
      const response = await approvePlan(b, signed('game-plan-approve', b));
      expect(response.status, await response.clone().text()).toBe(200);
      expect(planOf(b)).toBe('approved');
    });

    it('sets another project\'s budget and gets its quote while an agent runs elsewhere', async () => {
      const a = project(), b = project('approved');
      busy.add(a);
      const budget = await setBudget(b, 40, signed('art-budget-change', b));
      expect(budget.status, await budget.clone().text()).toBe(200);
      const quoted = await quote(b, signed('media-quote', b));
      expect(quoted.status, await quoted.clone().text()).toBe(200);
    });

    it('changes plan and redeems while an agent runs', async () => {
      busy.add(project());
      expect((await post('/api/openpixo/credits/plan-change', { sku: 'plan_pro_monthly', expectedChargeMinor: 1410 }, signed('account-plan-change', null))).status).toBe(200);
      expect((await post('/api/openpixo/credits/redeem', { code: 'GIFT' }, signed('account-redeem', null))).status).toBe(200);
      expect(charged).toEqual(['plan plan_pro_monthly', 'redeem GIFT']);
      const purchase = await post('/api/store/purchase', { name: 'any-pack' }, signed('store-purchase', null));
      expect(purchase.status).toBe(404);
    });

    it('still waits for a run in the same project where the route waits for its own reasons', async () => {
      const b = project();
      busy.add(b);
      const response = await approvePlan(b, signed('game-plan-approve', b));
      expect(response.status).toBe(409);
      expect(planOf(b)).toBe('planning');
    });

    it('is refused for another project, another action, a second use or after it expired', async () => {
      const a = project(), b = project(), c = project();
      busy.add(a);
      const forB = signed('game-plan-approve', b);
      const replayed = await approvePlan(c, forB);
      expect(replayed.status).toBe(403);
      expect(await errorCode(replayed)).toBe('USER_APPROVAL_INVALID');
      expect(planOf(c)).toBe('planning');

      const otherAction = await approvePlan(b, signed('art-budget-change', b));
      expect(otherAction.status).toBe(403);
      expect(planOf(b)).toBe('planning');

      const once = signed('game-plan-approve', c);
      expect((await approvePlan(c, once)).status).toBe(200);
      const again = await setBudget(c, 10, once);
      expect(again.status).toBe(403);
      const d = project();
      const nonceOnce = signed('game-plan-approve', d, { nonce: 'reused-nonce' });
      expect((await approvePlan(d, nonceOnce)).status).toBe(200);
      const e = project();
      expect((await approvePlan(e, signed('game-plan-approve', e, { nonce: 'reused-nonce' }))).status).toBe(403);

      const expired = await approvePlan(e, signed('game-plan-approve', e, { expMs: Date.now() - 1000 }));
      expect(expired.status).toBe(403);
      const tooLong = await approvePlan(e, signed('game-plan-approve', e, { expMs: Date.now() + 10 * 60_000 }));
      expect(tooLong.status).toBe(403);
      const forged = await approvePlan(e, { [HEADER]: sign(randomBytes(32), 'game-plan-approve', e) });
      expect(forged.status).toBe(403);
      expect(planOf(e)).toBe('planning');
    });

    it('never lets an agent token through, signed or not', async () => {
      const b = project();
      const agent = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: b }).token;
      const response = await approvePlan(b, { Authorization: `Bearer ${agent}`, ...signed('game-plan-approve', b) });
      expect(response.status).toBe(403);
      expect(planOf(b)).toBe('planning');
    });
  });

  describe('`pixo media quote --project` under an agent\'s token', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it('sends the token, so the agent hears that its requests are priced by the daemon', async () => {
      const b = project('approved');
      vi.stubEnv('PIXO_TOOL_TOKEN', toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: b }).token);
      vi.stubEnv('PIXO_API_TOKEN', '');
      await expect(requestOpenPixoQuote(base, { model: 'openpixo-image', prompt: 'a slime', project: b }))
        .rejects.toMatchObject({ code: 'GENERATION_CONFIRMATION_REQUIRED' });
    });
  });

  describe('the user\'s own CLI with no run anywhere', () => {
    it('approves, sets a budget, quotes and changes plan with native confirmation', async () => {
      const b = project();
      expect((await approvePlan(b)).status).toBe(200);
      expect((await setBudget(b, 40)).status).toBe(200);
      expect((await quote(b)).status).toBe(200);
      expect((await post('/api/openpixo/credits/plan-change', { sku: 'plan_pro_monthly', expectedChargeMinor: 1410 })).status).toBe(200);
    });

    it('works the same way when the desktop app has connected', async () => {
      // The gate stays armed: an unsigned request is held to the strict rule, not refused outright.
      const b = project();
      expect((await approvePlan(b)).status).toBe(200);
    });
  });
});
