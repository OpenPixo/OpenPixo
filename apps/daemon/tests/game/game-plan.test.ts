import { pendingTurn, proposalContent } from './proposal-fixture.js';
import {
  GAME_PLAN_RECORD_MAX_CHARS,
  GAME_SAMPLE_TEMPLATE_ID,
  type ApiErrorResponse,
  type ApproveGamePlanResponse,
  type CreateGameFromTemplateResponse,
  type GamePlanResponse,
  type GameScaffoldResponse,
  type GameVerifyContext,
  type ImportFolderResponse,
  type EngineProfile,
  type EngineProfileResponse,
  type ProjectMetadata,
  type ProjectResponse,
  type StartNextStageConversationResponse,
  planEngineLines,
  type GamePlanState,
} from '@openpixo/contracts';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approvedPlanText, folderHoldsExistingWork, gameEngineOptions, gamePlanPromptInput } from '../../src/game/plan.js';
import { composeGameSystemPrompt, gamePromptProjectInputs } from '../../src/game/prompt.js';
import { listGameTemplates } from '../../src/game/templates.js';
import { runGamePlanCli } from '../../src/game/plan-cli.js';
import { recordConversationCompaction } from '../../src/conversation-compaction.js';
import { insertConversation, insertProject, openDatabase, upsertMessage } from '../../src/db.js';
import { registerGamePlanRoutes } from '../../src/routes/game-plan.js';
import { toolTokenRegistry, CHAT_TOOL_ENDPOINTS, CHAT_TOOL_OPERATIONS } from '../../src/tool-tokens.js';

describe('the plan state at the daemon HTTP boundary', () => {
  let server: Server | undefined;
  let base = '';
  let root = '';
  const json = { 'Content-Type': 'application/json' };

  beforeAll(async () => {
    const { startServer } = await import('../../src/server.js');
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server };
    server = started.server;
    base = started.url;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpixo-game-plan-')));
  }, 60_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    if (root) await rm(root, { recursive: true, force: true });
  });

  const post = (route: string, body: unknown = {}, headers: Record<string, string> = {}) => fetch(`${base}${route}`, {
    method: 'POST', headers: { ...json, Origin: base, ...headers }, body: JSON.stringify(body),
  });
  const project = async (id: string) => (await (await fetch(`${base}/api/projects/${id}`)).json() as ProjectResponse).project;
  const firstConversation = new Map<string, string>();
  async function create(body: Record<string, unknown> = {}) {
    const id = `plan_${randomUUID()}`;
    const response = await post('/api/projects', { id, name: 'Rage game', metadata: { kind: 'other' }, ...body });
    expect(response.status, await response.clone().text()).toBe(200);
    firstConversation.set(id, (await response.json() as { conversationId: string }).conversationId);
    return id;
  }
  async function seedInitialPlan(id: string): Promise<string> {
    const messageId = randomUUID();
    const conversationId = firstConversation.get(id)!;
    const turn = await fetch(`${base}/api/projects/${id}/conversations/${conversationId}/messages/${messageId}`, {
      method: 'PUT', headers: { ...json, Origin: base },
      body: JSON.stringify({ ...pendingTurn, id: messageId }),
    });
    expect(turn.status, await turn.clone().text()).toBe(200);
    return messageId;
  }
  async function approveInitialPlan(id: string) {
    const messageId = await seedInitialPlan(id);
    return post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId, content: proposalContent } });
  }
  async function folder(name: string, files: Record<string, string> = {}) {
    const dir = path.join(root, name);
    await mkdir(dir, { recursive: true });
    for (const [file, content] of Object.entries(files)) await writeFile(path.join(dir, file), content);
    return dir;
  }
  const phaserPackage = JSON.stringify({ name: 'g', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { phaser: '3.80.1' } });

  describe('every new project starts in planning', () => {
    it('stamps a project created from the Home composer', async () => {
      const id = await create();
      expect((await project(id)).metadata?.gamePlan).toMatchObject({ status: 'planning' });
      const state = await (await fetch(`${base}/api/projects/${id}/game-plan`)).json() as GamePlanResponse;
      expect(state.plan?.status).toBe('planning');
    });

    it('leaves out projects that are not games or that opted out', async () => {
      const opted = await create({ skipDiscoveryBrief: true });
      expect((await project(opted)).metadata?.gamePlan).toBeUndefined();
      const video = await create({ metadata: { kind: 'video' } });
      expect((await project(video)).metadata?.gamePlan).toBeUndefined();
      const state = await (await fetch(`${base}/api/projects/${opted}/game-plan`)).json() as GamePlanResponse;
      expect(state.plan).toBeNull();
    });

    it('keeps the state daemon-owned on create and on update', async () => {
      const refused = await post('/api/projects', { id: `plan_${randomUUID()}`, name: 'Nope', metadata: { kind: 'other', gamePlan: { status: 'approved', startedAt: 1 } } });
      expect(refused.status).toBe(400);
      const id = await create();
      const patch = (metadata: unknown) => fetch(`${base}/api/projects/${id}`, { method: 'PATCH', headers: { ...json, Origin: base }, body: JSON.stringify({ metadata }) });
      expect((await patch({ kind: 'other', gamePlan: { status: 'approved', startedAt: 1 } })).status).toBe(400);
      // Web clients round-trip the metadata they were given, or leave the key out.
      const current = (await project(id)).metadata;
      expect((await patch({ ...current, linkedDirs: [] })).status).toBe(200);
      // An undo goes by who copied which starter in.
      expect((await patch({ ...current, gamePlan: { ...current!.gamePlan, starters: [{ at: 1, templateId: 'godot4-2d', runId: 'mine' }] } })).status).toBe(400);
      expect((await patch({ kind: 'other', starterChecklistDismissed: true })).status).toBe(200);
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
    });

    it('plans a template project from the wizard, but not the finished sample', async () => {
      const parent = await folder('template-parent');
      const setup = {
        genre: 'action RPG', perspective: 'isometric-2d',
        architecture: { world: 'rooms', combat: 'active', progression: 'loot' },
      };
      const templateId = 'phaser3-vite';
      const response = await post('/api/projects/game-from-template', { templateId, parentDir: parent, name: 'new-one', setup });
      expect(response.status, await response.clone().text()).toBe(200);
      const created = await response.json() as CreateGameFromTemplateResponse;
      expect(created.project.metadata?.gamePlan?.status).toBe('planning');
      expect((await project(created.project.id)).metadata).toMatchObject({
        templateId, gamePlan: { status: 'planning' }, gameSetup: setup,
      });
      const sample = await (await post('/api/projects/game-from-template', { templateId: GAME_SAMPLE_TEMPLATE_ID, parentDir: parent, name: 'sample-one' })).json() as CreateGameFromTemplateResponse;
      expect(sample.project.metadata?.gamePlan).toBeUndefined();
    });

    it('does not interview an imported folder that already holds a game', async () => {
      const game = await folder('imported-game', { 'package.json': phaserPackage });
      const imported = await (await post('/api/import/folder', { baseDir: game })).json() as ImportFolderResponse;
      expect(imported.project.metadata?.gamePlan).toBeUndefined();
      const empty = await folder('imported-empty');
      const fresh = await (await post('/api/import/folder', { baseDir: empty })).json() as ImportFolderResponse;
      expect(fresh.project.metadata?.gamePlan?.status).toBe('planning');
    });
  });

  describe('the chosen folder is the working directory', () => {
    it('keeps planning when the composer folder is empty', async () => {
      const dir = await folder('RageGame');
      const id = await create();
      const moved = await post(`/api/projects/${id}/working-dir`, { baseDir: dir });
      expect(moved.status, await moved.clone().text()).toBe(200);
      const metadata = (await project(id)).metadata;
      expect(metadata?.baseDir).toBe(dir);
      expect(metadata?.gamePlan?.status).toBe('planning');
    });

    it('does not plan again where a folder brings its plan file', async () => {
      const text = '## Stage 1: Tide\n\nOne tide.\n';
      const dir = await folder('BringsPlan', { 'openpixo-plan.md': text });
      const imported = await (await post('/api/import/folder', { baseDir: dir })).json() as ImportFolderResponse;
      expect(imported.project.metadata?.gamePlan).toBeUndefined();
      const id = await create(), other = await folder('BringsPlanToo', { 'openpixo-plan.md': text });
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: other })).status).toBe(200);
      expect((await project(id)).metadata?.gamePlan).toBeUndefined();
      await expect(readFile(path.join(other, 'openpixo-plan.md'), 'utf8')).resolves.toBe(text);
    });

    it('drops planning when the composer folder already holds a game', async () => {
      const dir = await folder('ExistingGame', { 'package.json': phaserPackage });
      const id = await create();
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);
      expect((await project(id)).metadata?.gamePlan).toBeUndefined();
    });
  });

  describe('approval is the user\'s', () => {
    it('moves the project out of planning once and reports the stamp', async () => {
      const id = await create();
      const approved = await approveInitialPlan(id);
      expect(approved.status).toBe(200);
      const body = await approved.json() as ApproveGamePlanResponse;
      expect(body.plan.status).toBe('approved');
      expect(body.plan.approvedAt).toBeTypeOf('number');
      expect(body.project.metadata?.gamePlan?.status).toBe('approved');
      expect(body.plan.approvedRevision).toMatch(/^[a-f0-9]{64}$/);
    });

    it('refuses an agent\'s tool token and a foreign origin', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      const byAgent = await post(`/api/projects/${id}/game-plan/approve`, {}, { Authorization: `Bearer ${grant.token}` });
      expect(byAgent.status).toBe(403);
      const foreign = await post(`/api/projects/${id}/game-plan/approve`, {}, { Origin: 'http://evil.example' });
      expect(foreign.status).toBe(403);
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
    });

    it('records the agent message the user approved, so every build turn reads the plan', async () => {
      const id = `plan_${randomUUID()}`;
      const created = await post('/api/projects', { id, name: 'Rage game', metadata: { kind: 'other' } });
      const { conversationId } = await created.json() as { conversationId: string };
      const put = (mid: string, body: Record<string, unknown>) => fetch(`${base}/api/projects/${id}/conversations/${conversationId}/messages/${mid}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ id: mid, ...body }),
      });
      expect((await put('m1', { role: 'user', content: '做一个跳跃游戏' })).status).toBe(200);
      expect((await put('m2', { role: 'assistant', content: '第 3 步 / 共 5 步：引擎与技术' })).status).toBe(200);
      expect((await put('m3', { role: 'user', content: '好' })).status).toBe(200);
      const plan = '第 4 步 / 共 5 步：计划\n\n阶段 1：能跳的小人\n阶段 2：敌人\n阶段 3：结局\n等待批准。';
      const content = `${plan}\n<pixo-next key="k" value="v"/>`;
      expect((await put('m4', { role: 'assistant', runStatus: 'succeeded', content })).status).toBe(200);
      const request = { proposal: { messageId: 'm4', content } };
      const url = `/api/projects/${id}/game-plan/approve`;
      expect((await post(url, { proposal: { messageId: 'm3', content } })).status).toBe(409);
      expect((await post(url, { proposal: { messageId: 'm4', content: plan } })).status).toBe(409);
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
      const body = await (await post(url, request)).json() as ApproveGamePlanResponse;
      expect((await (await post(url, request)).json() as ApproveGamePlanResponse).plan.approvedAt).toBe(body.plan.approvedAt);
      expect(body.plan.approvedPlan).toBe(plan);
      expect((await project(id)).metadata?.gamePlan?.approvedPlan).toBe(plan);
    });

    it('opens the next stage in a new conversation that names it, for the user only', async () => {
      const id = `plan_${randomUUID()}`;
      const created = await post('/api/projects', { id, name: 'Wanjian', metadata: { kind: 'other' } });
      const { conversationId } = await created.json() as { conversationId: string };
      const put = (mid: string, body: Record<string, unknown>) => fetch(`${base}/api/projects/${id}/conversations/${conversationId}/messages/${mid}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ id: mid, ...body }),
      });
      const next = () => post(`/api/projects/${id}/game-plan/next-stage-conversation`, { fromConversationId: conversationId, locale: 'zh-CN' });
      // Planning is not built in stages yet.
      expect((await next()).status).toBe(409);
      // The approved plan lists its stages; that is not stage 1 built.
      const content = '第 4 步 / 共 5 步：计划\n\n阶段 1 / 共 4：剑修\n阶段 2 / 共 4：敌潮\n阶段 3 / 共 4：升级\n阶段 4 / 共 4：决战\n等待批准。';
      expect((await put('ns0', { role: 'assistant', runStatus: 'succeeded', content })).status).toBe(200);
      await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId: 'ns0', content } });
      // Approved, nothing built: stage 1, in the UI's language.
      const first = await (await next()).json() as StartNextStageConversationResponse;
      expect(first).toMatchObject({ stage: 1, total: 4, firstMessage: '在这个新对话里继续：计划已经批准。请按已批准的计划制作阶段 1 / 共 4。' });
      expect(first.conversation.projectId).toBe(id);
      expect(first.conversation.id).not.toBe(conversationId);

      // What a chat claims is not a stage built: only a turn of the app moves the plan on.
      // The checks before each next stage are in game-plan-routes.test.ts, with turns that ran.
      expect((await put('ns1', { role: 'assistant', runId: 'no-such-run', runStatus: 'succeeded', content: 'Hello!\nStage 2 of 4: Fight\nStage complete.' })).status).toBe(200);
      const review = await (await fetch(`${base}/api/projects/${id}/game-plan?fromConversationId=${conversationId}`)).json() as GamePlanResponse;
      expect(review.view?.stages.map(stage => stage.state)).toEqual(['todo', 'todo', 'todo', 'todo']);
      expect(review.stageReview).toBeUndefined();
      expect(await (await next()).json()).toMatchObject({ stage: 1, total: 4 });

      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      expect((await post(`/api/projects/${id}/game-plan/next-stage-conversation`, { fromConversationId: conversationId }, { Authorization: `Bearer ${grant.token}` })).status).toBe(403);
      expect((await post(`/api/projects/${id}/game-plan/next-stage-conversation`, { fromConversationId: 'elsewhere' })).status).toBe(404);
    });

    it('approves and records a plan of 8,700 characters whole', async () => {
      // Gemini 4 Neon's Ricochet Dungeon plan, refused by the old 8,000 limit (2026-12-16).
      const id = await create();
      const messageId = randomUUID();
      const content = proposalContent.replace('Jump', 'x'.repeat(8700 - proposalContent.length + 4));
      expect(content).toHaveLength(8700);
      const put = await fetch(`${base}/api/projects/${id}/conversations/${firstConversation.get(id)}/messages/${messageId}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ ...pendingTurn, id: messageId, content }),
      });
      expect(put.status, await put.clone().text()).toBe(200);
      const state = await (await fetch(`${base}/api/projects/${id}/game-plan`)).json() as GamePlanResponse;
      expect(state.proposal?.messageId).toBe(messageId);
      expect(state.proposalProblems).toBeUndefined();
      const approved = await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId, content } });
      expect(approved.status, await approved.clone().text()).toBe(200);
      expect((await approved.json() as ApproveGamePlanResponse).plan.approvedPlan).toBe(content);
    });

    it('says why the latest reply cannot be approved, and accepts the user\'s own reference as the target (H8)', async () => {
      const id = await create();
      const conversationId = firstConversation.get(id)!;
      const put = (mid: string, content: string) => fetch(`${base}/api/projects/${id}/conversations/${conversationId}/messages/${mid}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ id: mid, role: 'assistant', runStatus: 'succeeded', content }),
      });
      const plan = (extra: string, target = 'references/ui/combat-hud.png') =>
        `第 4 步 / 共 5 步：计划\n画面目标：${target}\n阶段 1：棋盘\n阶段 2：经济\n阶段 3：潮汐\n${extra}\n等待批准。`;
      const read = async () => await (await fetch(`${base}/api/projects/${id}/game-plan`)).json() as GamePlanResponse;
      const long = plan('说明'.repeat(GAME_PLAN_RECORD_MAX_CHARS / 2), 'references/ui/combat-hud.png（战斗）');
      expect((await put('long', long)).ok).toBe(true);
      expect(await read()).toMatchObject({ plan: { status: 'planning' }, proposalProblems: [
        { code: 'too-long', length: long.length, max: GAME_PLAN_RECORD_MAX_CHARS },
        { code: 'visual-target', reason: 'path', target: 'references/ui/combat-hud.png（战斗）' }] });
      expect((await read()).proposal).toBeUndefined();
      const refused = await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId: 'long', content: long } });
      expect(refused.status).toBe(409);
      const lines: string[] = [];
      const log = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { lines.push(String(chunk)); return true; });
      try { await runGamePlanCli(['plan', '--project', id, '--daemon-url', base]); } finally { log.mockRestore(); }
      expect(lines.join('\n')).toContain('The latest reply reads as a plan but cannot be approved. Ask the agent to fix it:\n'
        + `- The reply is ${long.length} characters; a plan can have at most ${GAME_PLAN_RECORD_MAX_CHARS}.`);
      const fixed = plan('说明');
      expect((await put('fixed', fixed)).ok).toBe(true);
      const ready = await read();
      expect(ready.proposalProblems).toBeUndefined();
      expect(ready.proposal).toMatchObject({ messageId: 'fixed', visualTarget: 'references/ui/combat-hud.png', stageCount: 3 });
      const approved = await (await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId: 'fixed', content: fixed } })).json() as ApproveGamePlanResponse;
      expect(approved.plan).toMatchObject({ status: 'approved', visualTarget: 'references/ui/combat-hud.png' });
    });

    it('offers and approves the two-stage plan a user asked for, and names a stage line it cannot read', async () => {
      const id = await create();
      const put = (mid: string, content: string) => fetch(`${base}/api/projects/${id}/conversations/${firstConversation.get(id)!}/messages/${mid}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ id: mid, role: 'assistant', runStatus: 'succeeded', content }),
      });
      const read = async () => await (await fetch(`${base}/api/projects/${id}/game-plan`)).json() as GamePlanResponse;
      const plan = (second: string) => `Step 4 of 5: Plan\nStage 1: The first night\n${second}\nReady for approval.`;
      expect((await put('dash', plan('Stage 2 – The second night'))).ok).toBe(true);
      expect(await read()).toMatchObject({ plan: { status: 'planning' }, proposalProblems: [{ code: 'stage-line', line: 'Stage 2 – The second night' }] });
      const lines: string[] = [];
      const log = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { lines.push(String(chunk)); return true; });
      try { await runGamePlanCli(['plan', '--project', id, '--daemon-url', base]); } finally { log.mockRestore(); }
      expect(lines.join('\n')).toContain('- "Stage 2 – The second night" is not written as "Stage 2: …" (阶段 2：…), so it would be left out.');
      const content = plan('Stage 2: The second night');
      expect((await put('two', content)).ok).toBe(true);
      const ready = await read();
      expect(ready.proposalProblems).toBeUndefined();
      expect(ready.proposal).toMatchObject({ messageId: 'two', stageCount: 2 });
      const approved = await (await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId: 'two', content } })).json() as ApproveGamePlanResponse;
      expect(approved.plan).toMatchObject({ status: 'approved', stageCount: 2 });
    });

    it('keeps the plan pending when no proposal has been delivered', async () => {
      const id = await create();
      const response = await post(`/api/projects/${id}/game-plan/approve`);
      expect(response.status).toBe(409);
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
    });

    it('caps a recorded plan and strips host markup', () => {
      expect(approvedPlanText(undefined)).toBeUndefined();
      expect(approvedPlanText('<question-form id="a" title="b">{}</question-form>')).toBeUndefined();
      expect(approvedPlanText('<pixo-title>T</pixo-title>Plan\n\n\n\nStage 1')).toBe('Plan\n\nStage 1');
      const long = approvedPlanText('x'.repeat(GAME_PLAN_RECORD_MAX_CHARS + 50))!;
      expect(long.length).toBeLessThanOrEqual(GAME_PLAN_RECORD_MAX_CHARS + 4);
      expect(long.endsWith('[…]')).toBe(true);
    });

    it('answers 400 for a project that has no plan', async () => {
      const id = await create({ skipDiscoveryBrief: true });
      expect((await post(`/api/projects/${id}/game-plan/approve`)).status).toBe(400);
    });
  });

  describe('agent spending waits for approval', () => {
    const generate = (token: string) => post('/api/tools/media/generate', { surface: 'image', model: 'no-such-model', prompt: 'concept' }, { Authorization: `Bearer ${token}` });
    const held = async (response: Response) => {
      expect(response.status).toBe(409);
      const body = await response.json() as { code?: string; error?: unknown };
      expect(JSON.stringify(body)).toContain('GAME_PLAN_NOT_APPROVED');
    };

    // Owner decision 2026-11-20: no count of planning images. The 鸦堡 run used five free Codex
    // samples in two rejected rounds and had one left for the third. Paid samples stay bounded
    // by the art budget only the user sets.
    it('allows as many concept images as the user asks for', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      for (let attempt = 0; attempt < 12; attempt += 1) {
        expect((await generate(grant.token)).status).not.toBe(409);
      }
    });

    it('blocks composition scaffolding while planning through both entry points', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      const body = { compositionDir: 'motion-source/plan-test' };
      await held(await post(`/api/projects/${id}/media/hyperframes/scaffold`, body));
      await held(await post('/api/tools/media/hyperframes/scaffold', body, { Authorization: `Bearer ${grant.token}` }));
    });

    it('refuses non-image media and asset recipes while planning', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      await held(await post('/api/tools/media/generate', { surface: 'video', model: 'x', prompt: 'y' }, { Authorization: `Bearer ${grant.token}` }));
      await held(await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'openpixo/none', inputs: {} }, { Authorization: `Bearer ${grant.token}` }));
    });

    // `pixo recipe run` posts to the 生成 page's route, not the per-game one.
    it('refuses an agent\'s recipe run through /api/generate/runs while planning', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      await held(await post('/api/generate/runs', { projectId: id, recipeId: 'openpixo/none', inputs: {} }, { Authorization: `Bearer ${grant.token}` }));
    });

    it('stops holding after approval and never holds the user', async () => {
      const id = await create();
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      const user = await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'openpixo/none', inputs: {} });
      expect(user.status).not.toBe(409);
      expect((await approveInitialPlan(id)).status).toBe(200);
      expect((await post('/api/tools/media/generate', { surface: 'video', model: 'x', prompt: 'y' }, { Authorization: `Bearer ${grant.token}` })).status).not.toBe(409);
    });
  });

  describe('the same capability from the CLI', () => {
    async function cli(args: string[], env: Record<string, string> = {}) {
      const previous = { token: process.env.PIXO_TOOL_TOKEN, exit: process.exitCode };
      Object.assign(process.env, env);
      if (!env.PIXO_TOOL_TOKEN) delete process.env.PIXO_TOOL_TOKEN;
      const chunks: string[] = [];
      const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => { chunks.push(String(chunk)); return true; });
      process.exitCode = 0;
      try {
        await runGamePlanCli([...args, '--daemon-url', base, '--json']);
        return { body: JSON.parse(chunks.join('')) as Record<string, any>, exitCode: process.exitCode };
      } finally {
        spy.mockRestore();
        process.exitCode = previous.exit;
        if (previous.token === undefined) delete process.env.PIXO_TOOL_TOKEN;
        else process.env.PIXO_TOOL_TOKEN = previous.token;
      }
    }

    async function reviewProposal(id: string): Promise<string> {
      const mid = await seedInitialPlan(id);
      const { body } = await cli(['plan', '--project', id]);
      expect(body.proposal).toMatchObject({ messageId: mid, content: proposalContent });
      return body.proposal.revision;
    }

    it('shows the state, approves as the user, and scaffolds', async () => {
      const id = await create();
      expect((await cli(['plan', '--project', id])).body.plan.status).toBe('planning');
      expect((await cli(['scaffold', '--project', id, '--template', 'threejs-vite'])).exitCode).toBe(1);
      const revision = await reviewProposal(id);
      expect((await cli(['plan', 'approve', '--project', id, '--revision', revision])).body.plan.status).toBe('approved');
      expect((await cli(['scaffold', '--project', id, '--template', 'threejs-vite'])).body.engine).toBe('threejs');
    });

    it('opens the next stage from the CLI, as the user only', async () => {
      const id = await create();
      const revision = await reviewProposal(id);
      await cli(['plan', 'approve', '--project', id, '--revision', revision]);
      const conversations = await (await fetch(`${base}/api/projects/${id}/conversations`)).json() as { conversations: Array<{ id: string }> };
      const from = conversations.conversations[0]!.id;
      const started = await cli(['plan', 'next-stage', '--project', id, '--from', from, '--locale', 'en']);
      expect(started.body).toMatchObject({ stage: 1, firstMessage: 'Continuing in this new conversation: The plan is approved. Build stage 1 of 3 of the approved plan.' });
      const refused = await cli(['plan', 'next-stage', '--project', id, '--from', from], { PIXO_TOOL_TOKEN: 'pixott_x' });
      expect(refused.exitCode).toBe(1);
      expect(refused.body.error.code).toBe('FORBIDDEN');
    });

    it('will not approve from inside an agent run', async () => {
      const id = await create();
      const result = await cli(['plan', 'approve', '--project', id], { PIXO_TOOL_TOKEN: 'pixott_x' });
      expect(result.exitCode).toBe(1);
      expect(result.body.error.code).toBe('FORBIDDEN');
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
    });
  });

  describe('the host can run a brand-new game', () => {
    it('gives a managed project verification and engine detection', async () => {
      const id = await create();
      const context = await fetch(`${base}/api/projects/${id}/game/verify/context`, { headers: { Origin: base } });
      expect(context.status, await context.clone().text()).toBe(200);
      const body = await context.json() as GameVerifyContext;
      expect(body.profile.engine).toBe('unknown');
      expect(path.isAbsolute(body.projectDir)).toBe(true);
      const engine = await fetch(`${base}/api/projects/${id}/engine`);
      expect(engine.status).toBe(200);
      expect((await engine.json() as EngineProfileResponse).profile.engine).toBe('unknown');
    });

    it('scaffolds the chosen engine into the chosen folder only after approval', async () => {
      const dir = await folder('Scaffolded');
      const id = await create();
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);

      const early = await post(`/api/projects/${id}/game/scaffold`, { templateId: 'phaser3-vite' });
      expect(early.status).toBe(409);
      expect((await early.json() as ApiErrorResponse).error.code).toBe('GAME_PLAN_NOT_APPROVED');
      await expect(readFile(path.join(dir, 'package.json'))).rejects.toThrow();

      expect((await approveInitialPlan(id)).status).toBe(200);
      const done = await post(`/api/projects/${id}/game/scaffold`, { templateId: 'phaser3-vite' });
      expect(done.status, await done.clone().text()).toBe(200);
      const scaffold = await done.json() as GameScaffoldResponse;
      expect(scaffold).toMatchObject({ templateId: 'phaser3-vite', engine: 'phaser', projectDir: dir });
      expect(scaffold.files).toContain('index.html');
      await expect(readFile(path.join(dir, 'package.json'), 'utf8')).resolves.toContain('phaser');
      expect((await project(id)).metadata?.engineProfile?.engine).toBe('phaser');

      const context = await (await fetch(`${base}/api/projects/${id}/game/verify/context`, { headers: { Origin: base } })).json() as GameVerifyContext;
      expect(context).toMatchObject({ projectDir: dir, profile: { engine: 'phaser' } });
    });

    it('checks the approved setup before scaffolding and records the compatible plain starter', async () => {
      const dir = await folder('IsoScaffold');
      const id = await create();
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);
      const setup = { perspective: 'isometric-2d', architecture: { world: 'rooms', combat: 'active', progression: 'loot' } };
      const saved = await fetch(`${base}/api/projects/${id}/game-setup`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ setup }),
      });
      expect(saved.status).toBe(200);
      expect((await approveInitialPlan(id)).status).toBe(200);
      const scaffold = (templateId: string) => post(`/api/projects/${id}/game/scaffold`, { templateId });
      const mismatch = await scaffold('phaser3-survivors');
      expect(mismatch.status).toBe(400);
      expect((await mismatch.json() as ApiErrorResponse).error.code).toBe('INVALID_REQUEST');
      // All it holds is the plan the user just approved.
      expect(await folderHoldsExistingWork(dir, { ownPlan: true })).toBe(false);
      const done = await scaffold('phaser3-vite');
      expect(done.status, await done.clone().text()).toBe(200);
      expect((await project(id)).metadata).toMatchObject({ templateId: 'phaser3-vite', gameSetup: setup });
      expect(JSON.parse(await readFile(path.join(dir, 'src/openpixo-view.json'), 'utf8')))
        .toEqual({ perspective: 'isometric-2d', modules: ['map', 'combat', 'equipment'] });
    });

    it('never scaffolds over existing work and rejects an unknown starter', async () => {
      const dir = await folder('Occupied');
      const id = await create();
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);
      expect((await approveInitialPlan(id)).status).toBe(200);
      expect((await post(`/api/projects/${id}/game/scaffold`, { templateId: 'no-such-starter' })).status).toBe(404);
      await writeFile(path.join(dir, 'game.js'), 'mine');
      const occupied = await post(`/api/projects/${id}/game/scaffold`, { templateId: 'phaser3-vite' });
      expect(occupied.status).toBe(409);
      await expect(readFile(path.join(dir, 'game.js'), 'utf8')).resolves.toBe('mine');
    });

    // What then holds the next stage is in game-plan-routes.test.ts, with turns that ran.
    it('seeds the first screen from the chosen concept', async () => {
      const id = 'plan_' + randomUUID();
      const created = await post('/api/projects', { id, name: 'Reef', metadata: { kind: 'other' } });
      const { conversationId } = await created.json() as { conversationId: string };
      const dir = await folder('ReefReview');
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);
      const put = (mid: string, content: string) => fetch(`${base}/api/projects/${id}/conversations/${conversationId}/messages/${mid}`, {
        method: 'PUT', headers: { ...json, Origin: base }, body: JSON.stringify({ id: mid, role: 'assistant', runStatus: 'succeeded', content }),
      });
      const content = 'Step 4 of 5: Plan\nGameplay target: concepts/glass-reef.png\nStage 1: Combat\nStage 2: Map\nStage 3: Win\nReady for approval.';
      expect((await put('plan', content)).ok).toBe(true);
      const approved = await (await post(`/api/projects/${id}/game-plan/approve`, { proposal: { messageId: 'plan', content } })).json() as ApproveGamePlanResponse;
      expect(approved.plan.visualTarget).toBe('concepts/glass-reef.png');
      expect((await post(`/api/projects/${id}/game/scaffold`, { templateId: 'phaser3-vite' })).status).toBe(200);
      expect(JSON.parse(await readFile(path.join(dir, 'src/visuals.json'), 'utf8')).screens[0]).toMatchObject({
        target: 'concepts/glass-reef.png', components: expect.arrayContaining([expect.objectContaining({ id: 'background' })]),
      });
    });

    it('still scaffolds when planning left concept art in the folder', async () => {
      const dir = await folder('WithConcepts', { 'hero-concept.png': 'png' });
      const id = await create();
      expect((await post(`/api/projects/${id}/working-dir`, { baseDir: dir })).status).toBe(200);
      expect((await project(id)).metadata?.gamePlan?.status).toBe('planning');
      expect((await approveInitialPlan(id)).status).toBe(200);
      expect((await post(`/api/projects/${id}/game/scaffold`, { templateId: 'phaser3-vite' })).status).toBe(200);
      await expect(readFile(path.join(dir, 'hero-concept.png'), 'utf8')).resolves.toBe('png');
    });

    it('lets the running agent scaffold with its own token', async () => {
      expect(CHAT_TOOL_OPERATIONS).toContain('game:scaffold');
      expect(CHAT_TOOL_ENDPOINTS).toContain('/api/projects/:id/game/scaffold');
      const id = await create();
      expect((await approveInitialPlan(id)).status).toBe(200);
      const grant = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: id });
      const response = await post(`/api/projects/${id}/game/scaffold`, { templateId: 'threejs-vite' }, { Authorization: `Bearer ${grant.token}` });
      expect(response.status, await response.clone().text()).toBe(200);
      expect((await response.json() as GameScaffoldResponse).engine).toBe('threejs');
    });
  });
});

describe('approval during a run', () => {
  it('waits for the run to end, so an agent shell can never approve its own plan', async () => {
    const store = new Map<string, { id: string; metadata: unknown }>();
    let busy = true;
    const app = express();
    app.use(express.json());
    const db = {} as never;
    registerGamePlanRoutes(app, {
      db,
      http: {
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
        requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
        isLocalSameOrigin: () => true,
        resolvedPortRef: { current: 0 },
        anyAgentRunActive: () => false,
      } as never,
      paths: { PROJECTS_DIR: '', RUNTIME_DATA_DIR: '' } as never,
      authorizeProjectRequest: (async () => true) as never,
      authorizeProjectToolRequest: (async () => true) as never,
      templatesRoot: '',
      isProjectBusy: () => busy,
      store: {
        get: (id) => store.get(id) as never,
        update: (id, patch) => { store.set(id, { id, metadata: patch.metadata }); return store.get(id) as never; },
        forgetAgentSessions: () => {},
        latestTurns: () => [pendingTurn],
        ownsConversation: () => false,
        createConversation: () => { throw new Error('not used here'); },
      },
    });
    store.set('p1', { id: 'p1', metadata: { kind: 'other', gamePlan: { status: 'planning', startedAt: 1 } } });
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const approve = () => fetch(`http://127.0.0.1:${port}/api/projects/p1/game-plan/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposal: { messageId: 'm1', content: proposalContent } }) });
      const during = await approve();
      expect(during.status).toBe(409);
      expect((await during.json() as ApiErrorResponse).error.code).toBe('RUN_ACTIVE');
      busy = false;
      expect((await approve()).status).toBe(200);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe('approval and other metadata writes', () => {
  it('keeps a metadata change made while the approval was being checked', async () => {
    const store = new Map<string, { id: string; metadata: Record<string, unknown> }>();
    const app = express();
    app.use(express.json());
    registerGamePlanRoutes(app, {
      db: {} as never,
      http: {
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
        requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
        isLocalSameOrigin: () => true,
        resolvedPortRef: { current: 0 },
        anyAgentRunActive: () => false,
      } as never,
      paths: { PROJECTS_DIR: '', RUNTIME_DATA_DIR: '' } as never,
      // Another write lands while the route awaits: the engine was detected meanwhile.
      authorizeProjectRequest: (async () => {
        const current = store.get('p1')!;
        store.set('p1', { ...current, metadata: { ...current.metadata, engineProfile: { engine: 'godot' } } });
        return true;
      }) as never,
      authorizeProjectToolRequest: (async () => true) as never,
      templatesRoot: '',
      isProjectBusy: () => false,
      store: {
        get: (id) => store.get(id) as never,
        update: (id, patch) => { store.set(id, { id, metadata: patch.metadata as unknown as Record<string, unknown> }); return store.get(id) as never; },
        forgetAgentSessions: () => {},
        latestTurns: () => [pendingTurn],
        ownsConversation: () => false,
        createConversation: () => { throw new Error('not used here'); },
      },
    });
    store.set('p1', { id: 'p1', metadata: { kind: 'other', gamePlan: { status: 'planning', startedAt: 1 } } });
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/api/projects/p1/game-plan/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposal: { messageId: 'm1', content: proposalContent } }) });
      expect(response.status, await response.clone().text()).toBe(200);
      const metadata = store.get('p1')!.metadata;
      expect((metadata.gamePlan as { status: string }).status).toBe('approved');
      expect(metadata.engineProfile).toEqual({ engine: 'godot' });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe('approval after /compact', () => {
  it('records the plan, not a later conversation summary', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'openpixo-plan-compact-'));
    const db = openDatabase(dataDir, { dataDir });
    const app = express();
    app.use(express.json());
    registerGamePlanRoutes(app, {
      db,
      http: {
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
        requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
        isLocalSameOrigin: () => true,
        resolvedPortRef: { current: 0 },
        anyAgentRunActive: () => false,
      } as never,
      paths: { PROJECTS_DIR: '', RUNTIME_DATA_DIR: dataDir } as never,
      authorizeProjectRequest: (async () => true) as never,
      authorizeProjectToolRequest: (async () => true) as never,
      templatesRoot: '',
      isProjectBusy: () => false,
    });
    insertProject(db, { id: 'p1', name: 'Jump', metadata: { kind: 'other', gamePlan: { status: 'planning', startedAt: 1 } }, createdAt: 1, updatedAt: 1 });
    insertConversation(db, { id: 'c1', projectId: 'p1', createdAt: 1, updatedAt: 1 });
    const plan = proposalContent;
    upsertMessage(db, 'c1', { id: 'm1', role: 'assistant', content: plan, runStatus: 'succeeded', createdAt: 2 });
    upsertMessage(db, 'c1', { id: 'm2', role: 'assistant', content: 'Summary of the conversation so far', createdAt: 3 });
    expect(recordConversationCompaction(db, { conversationId: 'c1', assistantMessageId: 'm2', status: 'succeeded' })).toBe(true);
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/api/projects/p1/game-plan/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposal: { messageId: 'm1', content: proposalContent } }) });
      expect(response.status, await response.clone().text()).toBe(200);
      expect((await response.json() as ApproveGamePlanResponse).plan.approvedPlan).toBe(plan);
    } finally {
      await new Promise(resolve => server.close(resolve));
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('what counts as an empty folder', () => {
  it('ignores editor and host files, not game files', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-empty-'));
    try {
      await mkdir(path.join(dir, '.git'));
      await mkdir(path.join(dir, '.pixo-skills'));
      await writeFile(path.join(dir, 'README.md'), '# idea');
      await expect(folderHoldsExistingWork(dir)).resolves.toBe(false);
      // Concept samples from planning sit in the project before any code does.
      await mkdir(path.join(dir, 'concept'));
      await writeFile(path.join(dir, 'concept', 'hero.png'), 'png');
      await writeFile(path.join(dir, 'sample.webp'), 'webp');
      // Studio character cards and Workshop asset packs installed before scaffolding do not block a starter.
      await mkdir(path.join(dir, '.openpixo', 'characters'), { recursive: true });
      await writeFile(path.join(dir, '.openpixo', 'characters', 'hero.json'), '{"slug":"hero"}');
      await mkdir(path.join(dir, 'assets', 'packs', 'magic-vfx'), { recursive: true });
      await writeFile(path.join(dir, 'assets', 'packs', 'magic-vfx', 'pack.json'), '{"schema":1}');
      await expect(folderHoldsExistingWork(dir)).resolves.toBe(false);
      await mkdir(path.join(dir, 'scripts'));
      await writeFile(path.join(dir, 'scripts', 'main.gd'), 'extends Node');
      await expect(folderHoldsExistingWork(dir)).resolves.toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

// 弹弓小巫师 run, 2026-12-26: the design someone dropped on Home was a page with pictures, and no starter could be copied beside it.
describe('a design someone gives a new game', () => {
  it.each(['弹弓小巫师.html', 'design.htm', 'gdd.pdf', 'levels.docx', 'levels.xlsx', 'balance.csv', 'notes.rtf',
    'notes.markdown', 'references/design.html', 'references/mahjong/index.html'])('is not a game yet: %s', async (name) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-design-'));
    try {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), 'design');
      await expect(folderHoldsExistingWork(dir, { ownPlan: true, texts: true })).resolves.toBe(false);
      // Opening a folder still asks what is in it.
      await expect(folderHoldsExistingWork(dir)).resolves.toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it.each(['index.html', 'web/Index.HTML', 'web/play.html', 'game.js', 'data/levels.json', 'web/references/index.html', 'references/game.js'])('leaves %s as the user\'s own work', async (name) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-design-'));
    try {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), 'work');
      await expect(folderHoldsExistingWork(dir, { ownPlan: true, texts: true })).resolves.toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('a folder that brings a plan of its own', () => {
  it.each(['openpixo-plan.md', 'openpixo-plan.old.md', 'openpixo-plan.old-2.md'])('counts %s as existing work, unless the plan is this game\'s', async (name) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-planned-'));
    try {
      await writeFile(path.join(dir, name), '## Stage 1: Tide');
      await expect(folderHoldsExistingWork(dir)).resolves.toBe(true);
      await expect(folderHoldsExistingWork(dir, { ownPlan: true })).resolves.toBe(false);
      // One further down belongs to some other game in there.
      await mkdir(path.join(dir, 'older'));
      await writeFile(path.join(dir, 'older', name), '## Stage 1: Tide');
      await expect(folderHoldsExistingWork(dir, { ownPlan: true })).resolves.toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('engine options offered while planning', () => {
  it('reports what this machine has for each starter engine', async () => {
    const root = path.resolve(__dirname, '../../../../game-templates');
    const resolveTool = vi.fn((id: string) => id === 'npm' ? 'C:\\tools\\npm.cmd' : null);
    const options = gameEngineOptions(await listGameTemplates(root), resolveTool);
    const probes = resolveTool.mock.calls.map(([tool]) => tool);
    expect(probes).toEqual([...new Set(probes)]);
    const byEngine = new Map(options.map(option => [option.engine, option]));
    expect(byEngine.get('phaser')).toMatchObject({ available: true, missingTools: [] });
    expect(byEngine.get('phaser')?.templates).toMatchObject([
      { id: 'phaser3-story', genres: ['visual-novel'] },
      { id: 'phaser3-survivors', genres: ['survivors'], perspectives: ['top-down-2d'],
        architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' } },
      { id: 'phaser3-vite', perspectives: expect.arrayContaining(['isometric-2d']) },
    ]);
    expect(byEngine.get('threejs')?.available).toBe(true);
    expect(byEngine.get('godot')).toMatchObject({ available: false, missingTools: ['godot'] });
    expect(byEngine.has('unity')).toBe(false);
  });

  it('adds an engine without a starter only when its tool is on this machine', async () => {
    const root = path.resolve(__dirname, '../../../../game-templates');
    const templates = await listGameTemplates(root);
    const options = gameEngineOptions(templates, id => ['unity', 'npm'].includes(id) ? `/x/${id}` : null);
    expect(options.find(option => option.engine === 'unity')).toMatchObject({ available: true, templates: [] });
    const none = gameEngineOptions(templates, () => null);
    expect(none.find(option => option.engine === 'phaser')).toMatchObject({ available: false, missingTools: ['npm'] });
  });

  // They were sent only while no engine was known, so a Godot project on a computer without Godot
  // was told to "switch to an engine that runs here" and named none.
  it('reach the prompt of a project that already has an engine', async () => {
    const root = path.resolve(__dirname, '../../../../game-templates');
    const engineProfile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: ['project.godot'], languages: ['GDScript'],
      assetRoots: ['assets'], importMetadata: 'godot-import', commands: {}, tools: [{ id: 'godot', resolved: false }], detectedAt: 0 };
    const metadata: ProjectMetadata = { kind: 'other', templateId: 'godot4-2d', engineProfile, gamePlan: { status: 'planning', startedAt: 1 } };
    const gamePlan = await gamePlanPromptInput(metadata, { artStyles: () => [],
      engineOptions: async () => gameEngineOptions(await listGameTemplates(root), id => id === 'npm' ? 'npm' : null) });
    const prompt = composeGameSystemPrompt({ baseDir: '/game', ...gamePromptProjectInputs(metadata), gamePlan });
    expect(prompt).toMatch(/switch to an engine that runs here \((?:Phaser, Three\.js|Three\.js, Phaser)\)/);
    expect(prompt).toContain('`threejs-vite`');
  });

  it('offer the swap to the planned starter only until it is in place', async () => {
    const templates = await listGameTemplates(path.resolve(__dirname, '../../../../game-templates'));
    const approvedPlan = 'A kart racer.\n\nEngine: from Phaser (`phaser3-vite`) to Three.js (`threejs-vite`)\n\nStage 1: Drive', planned = planEngineLines(approvedPlan);
    const prompt = async (engine: 'phaser' | 'threejs', project: Pick<ProjectMetadata, 'templateId'>, starters?: GamePlanState['starters']) => {
      const engineProfile: EngineProfile = { detectorVersion: 1, engine, confidence: 'certain', evidence: ['package.json'], languages: ['TypeScript'],
        assetRoots: ['public'], importMetadata: 'none', commands: {}, tools: [{ id: 'npm', resolved: true }], detectedAt: 0 };
      const metadata: ProjectMetadata = { kind: 'other', ...project, engineProfile, gamePlan: { status: 'approved', startedAt: 1, ...(starters ? { starters } : {}), approvedPlan } };
      const gamePlan = await gamePlanPromptInput(metadata, { artStyles: () => [], engineOptions: async () => gameEngineOptions(templates, id => id === 'npm' ? 'npm' : null) });
      return composeGameSystemPrompt({ baseDir: '/game', ...gamePromptProjectInputs(metadata), gamePlan });
    };
    expect(await prompt('phaser', { templateId: 'phaser3-vite' })).toMatch(/also names the starter below[^]*Starters:\n- Three\.js: `threejs-vite`/);
    expect(await prompt('threejs', { templateId: 'threejs-vite' }, [{ at: 0, templateId: 'phaser3-vite' }, { at: 2, templateId: 'threejs-vite', planned }])).not.toContain('game scaffold');
  });
});

describe('starter pages are games, not webpages', () => {
  it('leaves the whole window to the canvas', async () => {
    const root = path.resolve(__dirname, '../../../../game-templates');
    for (const id of ['phaser3-vite', 'phaser3-story', 'phaser3-survivors', 'threejs-vite', GAME_SAMPLE_TEMPLATE_ID]) {
      const html = await readFile(path.join(root, id, 'files', 'index.html'), 'utf8');
      expect(html, id).toMatch(/margin:\s*0/);
      expect(html, id).toMatch(/overflow:\s*hidden/);
      expect(html, id).not.toMatch(/<(header|footer|nav|main|section|h1)\b/i);
    }
  });
});
