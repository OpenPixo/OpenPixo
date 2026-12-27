import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FOLLOW_UP_PASS_HEADER,
  FOLLOW_UP_PASS_INVALID,
  FOLLOW_UP_PASS_TTL_MS,
  parseNewGameFollowUps,
  type CreateGameFromTemplateResponse,
  type NewGameFollowUpPasses,
} from '@openpixo/contracts';
import { confirmationMessage } from '../../src/http/confirm-native-action.js';
import { forgetFollowUpPassesForTests, mintNewGameFollowUpPasses, spendFollowUpPass } from '../../src/http/follow-up-passes.js';
import { registerHostActionBoundary } from '../../src/http/host-action-boundary.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { forgetSpentUserApprovalsForTests } from '../../src/http/user-approval.js';
import { registerGameTemplateRoutes } from '../../src/routes/game-templates.js';
import type { FolderImporter } from '../../src/services/folder-import.js';

// Outside the desktop app the user confirms a new game once, in a system dialog
// that lists what follows. The daemon returns one pass per follow-up: one action
// on that game, once, for three minutes, never while a run is active.

const templatesRoot = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));

const declared = {
  references: 2,
  setup: true,
  pack: { name: 'openpixo/otome-city-night-ui' },
  characters: ['char_sora01'],
  firstMessage: true,
};

/** The boundary and the create route as the daemon wires them, with stand-ins for the follow-up routes. */
async function daemon(options: { runActive?: () => boolean; answer?: boolean } = {}) {
  const confirm = vi.fn(async () => options.answer ?? true);
  const http = {
    isLocalSameOrigin: () => true, resolvedPortRef: { current: 1 },
    anyAgentRunActive: options.runActive ?? (() => false), confirmUserAction: confirm,
  };
  const app = express();
  app.use(express.json());
  registerHostActionBoundary(app, http, () => false);
  let made = 0;
  const folderImporter = {
    authorize: async () => ({ trustedPickerImport: false }),
    rootRejectionReason: async () => null,
    importFolder: async (_req: express.Request, res: express.Response) => {
      made += 1;
      res.json({ project: { id: `game-${made}`, name: 'game', skillId: null, createdAt: 1, updatedAt: 1 }, conversationId: 'c1', entryFile: null });
    },
  } as unknown as FolderImporter;
  registerGameTemplateRoutes(app, { http: { sendApiError } as never, folderImporter, templatesRoot });
  // Each follow-up route answers once the boundary let the request through.
  app.use((_req, res) => { res.json({ ok: true }); });
  const server: Server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing test port');
  const base = `http://127.0.0.1:${address.port}`;
  const send = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { confirm, send, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

let parentDir: string;
beforeEach(async () => {
  parentDir = await mkdtemp(path.join(tmpdir(), 'openpixo-follow-up-'));
  forgetFollowUpPassesForTests();
  forgetSpentUserApprovalsForTests();
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(parentDir, { recursive: true, force: true });
});

const create = (name: string, followUps: unknown = declared) =>
  ({ templateId: 'phaser3-vite', parentDir, name, followUps });

function passFor(grant: NewGameFollowUpPasses, action: string, item?: string): Record<string, string> {
  const pass = grant.passes.find(entry => entry.action === action && entry.item === item);
  if (!pass) throw new Error(`no ${action} pass`);
  grant.passes = grant.passes.filter(entry => entry !== pass);
  return { [FOLLOW_UP_PASS_HEADER]: pass.token };
}

describe('a new game outside the desktop app', () => {
  it('asks once for the game and every follow-up it declared', async () => {
    const d = await daemon();
    try {
      const response = await d.send('POST', '/api/projects/game-from-template', create('reef'));
      expect(response.status).toBe(200);
      const body = await response.json() as CreateGameFromTemplateResponse;
      const grant = body.followUpPasses!;
      expect(grant.projectId).toBe(body.project.id);
      expect(grant.passes.map(pass => [pass.action, pass.item])).toEqual([
        ['project-write', undefined], ['project-write', undefined], ['game-setup', undefined],
        ['store-install', 'openpixo/otome-city-night-ui'], ['motion-install', 'char_sora01'], ['agent-start', undefined],
      ]);
      const id = body.project.id;
      const followUps = [
        await d.send('POST', `/api/projects/${id}/files`, {}, passFor(grant, 'project-write')),
        await d.send('POST', `/api/projects/${id}/files`, {}, passFor(grant, 'project-write')),
        await d.send('PUT', `/api/projects/${id}/game-setup`, { setup: {} }, passFor(grant, 'game-setup')),
        await d.send('POST', '/api/store/install', { name: 'OpenPixo/Otome-City-Night-UI', projectId: id }, passFor(grant, 'store-install', 'openpixo/otome-city-night-ui')),
        await d.send('POST', '/api/motion/characters/char_sora01/install', { projectId: id }, passFor(grant, 'motion-install', 'char_sora01')),
        await d.send('POST', '/api/runs', { projectId: id }, passFor(grant, 'agent-start')),
      ];
      expect(followUps.map(r => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
      expect(d.confirm).toHaveBeenCalledOnce();
    } finally { await d.close(); }
  });

  it('names every follow-up in the system dialog, and says the first message spends credits', () => {
    const text = confirmationMessage({ action: 'project-create', projectId: null }, 'POST', { followUps: declared });
    expect(text).toContain('Then, for 3 minutes, without asking again:');
    expect(text).toContain('Reference images / 参考图   2');
    expect(text).not.toContain('Design documents');
    expect(confirmationMessage({ action: 'project-create', projectId: null }, 'POST', { followUps: { documents: 1 } })).toContain('Design documents / 设计文档   1');
    expect(text).toContain('Save the game setup / 保存游戏设定');
    expect(text).toContain('Install pack / 安装素材包   openpixo/otome-city-night-ui');
    expect(text).toContain('Install moving character / 安装动态角色   char_sora01');
    expect(text).toContain('Start the agent with your first message. The OpenPixo agent spends credits.');
    expect(text).toContain('OpenPixo 智能体会消耗积分');
    expect(confirmationMessage({ action: 'project-create', projectId: null }, 'POST', {})).not.toContain('without asking again');
    expect(confirmationMessage({ action: 'project-create', projectId: null }, 'POST', { followUps: { artApprove: true } })).not.toContain('without asking again');
  });

  it('makes no passes when the user said No, when nothing was declared, or for a malformed declaration', async () => {
    const refused = await daemon({ answer: false });
    try {
      const response = await refused.send('POST', '/api/projects/game-from-template', create('no'));
      expect(response.status).toBe(403);
    } finally { await refused.close(); }
    const d = await daemon();
    try {
      const plain = await d.send('POST', '/api/projects/game-from-template', { templateId: 'phaser3-vite', parentDir, name: 'plain' });
      expect((await plain.json() as CreateGameFromTemplateResponse).followUpPasses).toBeUndefined();
      const malformed = await d.send('POST', '/api/projects/game-from-template', create('bad', { ...declared, references: 41 }));
      expect(malformed.status).toBe(400);
      const spending = await d.send('POST', '/api/projects/game-from-template', create('spend', { artApprove: true }));
      expect(spending.status).toBe(400);
    } finally { await d.close(); }
  });

  it('spends a pass once and only on the request it was made for', async () => {
    const d = await daemon();
    try {
      const body = await (await d.send('POST', '/api/projects/game-from-template', create('reef'))).json() as CreateGameFromTemplateResponse;
      const id = body.project.id;
      const upload = body.followUpPasses!.passes.find(pass => pass.action === 'project-write')!;
      const pack = body.followUpPasses!.passes.find(pass => pass.action === 'store-install')!;
      const header = (token: string) => ({ [FOLLOW_UP_PASS_HEADER]: token });
      const refusals = [
        await d.send('POST', '/api/projects/other/files', {}, header(upload.token)),
        await d.send('DELETE', `/api/projects/${id}/files/src`, undefined, header(upload.token)),
        await d.send('PUT', `/api/projects/${id}/raw/src/main.ts`, {}, header(upload.token)),
        await d.send('PUT', `/api/projects/${id}/game-setup`, { setup: {} }, header(upload.token)),
        await d.send('POST', '/api/store/install', { name: 'openpixo/forest', projectId: id }, header(pack.token)),
        await d.send('PUT', '/api/app-config', { agentId: 'codex' }, header(upload.token)),
      ];
      for (const refusal of refusals) {
        expect(refusal.status).toBe(403);
        expect((await refusal.json() as { error: { code: string } }).error.code).toBe(FOLLOW_UP_PASS_INVALID);
      }
      // Refused for the wrong request, it was not spent: the right one still passes, once.
      expect((await d.send('POST', `/api/projects/${id}/files`, {}, header(upload.token))).status).toBe(200);
      const again = await d.send('POST', `/api/projects/${id}/files`, {}, header(upload.token));
      expect(again.status).toBe(403);
      expect(d.confirm).toHaveBeenCalledOnce();
    } finally { await d.close(); }
  });

  it('refuses an agent token whatever pass it carries', async () => {
    const d = await daemon();
    try {
      const body = await (await d.send('POST', '/api/projects/game-from-template', create('reef'))).json() as CreateGameFromTemplateResponse;
      const run = body.followUpPasses!.passes.find(pass => pass.action === 'agent-start')!;
      const response = await d.send('POST', '/api/runs', { projectId: body.project.id }, {
        [FOLLOW_UP_PASS_HEADER]: run.token, Authorization: 'Bearer pixott_agent',
      });
      expect(response.status).toBe(403);
      expect((await response.json() as { error: { code: string } }).error.code).toBe('FORBIDDEN');
      expect(spendFollowUpPass(run.token, { action: 'agent-start', projectId: body.project.id }).ok).toBe(true);
    } finally { await d.close(); }
  });

  it('waits while any run is active, without spending the pass', async () => {
    let active = false;
    const d = await daemon({ runActive: () => active });
    try {
      const body = await (await d.send('POST', '/api/projects/game-from-template', create('reef'))).json() as CreateGameFromTemplateResponse;
      const setup = body.followUpPasses!.passes.find(pass => pass.action === 'game-setup')!;
      active = true;
      const busy = await d.send('PUT', `/api/projects/${body.project.id}/game-setup`, { setup: {} }, { [FOLLOW_UP_PASS_HEADER]: setup.token });
      expect(busy.status).toBe(409);
      active = false;
      expect((await d.send('PUT', `/api/projects/${body.project.id}/game-setup`, { setup: {} }, { [FOLLOW_UP_PASS_HEADER]: setup.token })).status).toBe(200);
    } finally { await d.close(); }
  });

  it('expires three minutes after the game was made', () => {
    const now = Date.parse('2026-12-21T10:00:00Z');
    const grant = mintNewGameFollowUpPasses('reef', { setup: true, references: 1 }, now);
    expect(grant.expiresAt).toBe(new Date(now + FOLLOW_UP_PASS_TTL_MS).toISOString());
    const [upload, setup] = grant.passes;
    expect(spendFollowUpPass(upload!.token, { action: 'project-write', projectId: 'reef' }, now + FOLLOW_UP_PASS_TTL_MS - 1).ok).toBe(true);
    expect(spendFollowUpPass(setup!.token, { action: 'game-setup', projectId: 'reef' }, now + FOLLOW_UP_PASS_TTL_MS).ok).toBe(false);
  });

  it('ends the game’s other passes once its first message starts the agent', () => {
    const grant = mintNewGameFollowUpPasses('reef', { setup: true, firstMessage: true });
    const other = mintNewGameFollowUpPasses('kelp', { setup: true });
    const setup = grant.passes.find(pass => pass.action === 'game-setup')!;
    const run = grant.passes.find(pass => pass.action === 'agent-start')!;
    expect(spendFollowUpPass(run.token, { action: 'agent-start', projectId: 'reef' }).ok).toBe(true);
    expect(spendFollowUpPass(setup.token, { action: 'game-setup', projectId: 'reef' }).ok).toBe(false);
    expect(spendFollowUpPass(other.passes[0]!.token, { action: 'game-setup', projectId: 'kelp' }).ok).toBe(true);
  });

  it('lets a declaration name only the follow-ups, never spending, art or account actions', () => {
    expect(parseNewGameFollowUps(declared)).toEqual({ ok: true, followUps: declared });
    for (const bad of [
      { artApprove: true }, { storePurchase: { name: 'x' } }, { references: 41 }, { documents: 11 }, { references: 1.5 },
      { pack: { name: 'has space' } }, { characters: ['short'] }, { characters: Array.from({ length: 9 }, (_, i) => `char_${i}abcdef`) },
      { setup: 'yes' }, [], null,
    ]) expect(parseNewGameFollowUps(bad).ok).toBe(false);
  });
});
