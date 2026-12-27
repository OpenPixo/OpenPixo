// A turn that stops for the user's approval is still `running`, so without a word of its
// own every status surface shows it as working and the user is never called.
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConversationsResponse, ProjectsResponse } from '@openpixo/contracts';

import { closeDatabase, getProject, insertConversation, insertProject, listConversations, listLatestProjectRunStatuses, listProjects, listProjectsAwaitingInput, openDatabase } from '../src/db.js';
import { registerProjectConversationRoutes, type RegisterProjectConversationRoutesDeps } from '../src/routes/project/conversations.js';
import { registerProjectRoutes, type RegisterProjectRoutesDeps } from '../src/routes/project/index.js';
import { CLAUDE_APPROVAL_TIMEOUT_MS, ClaudeApprovalSession } from '../src/runtimes/claude-approvals.js';
import { codexRunApprovalSession, type RunApprovalSession } from '../src/runtimes/run-approvals.js';
import { createChatRunService } from '../src/runtimes/runs.js';
import { composeProjectDisplayStatus, normalizeProjectDisplayStatus } from '../src/server.js';

const makeRuns = () => createChatRunService({
  createSseResponse: () => ({ send: vi.fn(() => true), end: vi.fn(), cleanup: vi.fn() }),
  createSseErrorPayload: (code: string, message: string) => ({ error: { code, message } }),
  shutdownGraceMs: 10,
  ttlMs: 60_000,
});

/** A running turn whose Codex has asked at each of these times. */
function codexRun(runs: ReturnType<typeof makeRuns>, askedAt: number[], meta: Record<string, unknown> = {}) {
  const session = { listApprovals: () => askedAt.map((createdAt) => ({ requestId: `r${createdAt}`, method: 'item/commandExecution/requestApproval', params: {}, createdAt })), respondApproval: () => true };
  return Object.assign(runs.create({ projectId: 'game', conversationId: 'chat', agentId: 'codex', ...meta }), {
    status: 'running',
    approvalSession: codexRunApprovalSession(session as unknown as Parameters<typeof codexRunApprovalSession>[0]) as RunApprovalSession,
  });
}

afterEach(() => vi.useRealTimers());

describe('a run\'s status says that it waits for an approval', () => {
  it('gives when the oldest and the newest open request came in', () => {
    const runs = makeRuns();
    expect(runs.statusBody(codexRun(runs, [])).approvalWait).toBeUndefined();
    expect(runs.statusBody(codexRun(runs, [2_000, 1_000])).approvalWait).toEqual({ since: 1_000, latest: 2_000 });
  });

  it('counts a Claude request only until it is answered or times out', async () => {
    vi.useFakeTimers({ now: 5_000 });
    const runs = makeRuns();
    const session = new ClaudeApprovalSession();
    const run = Object.assign(runs.create({ projectId: 'game', conversationId: 'chat', agentId: 'claude' }), { status: 'running', approvalSession: session });
    void session.requestApproval({ tool_name: 'Bash', input: { command: 'npm install' } });
    expect(runs.statusBody(run).approvalWait).toEqual({ since: 5_000, latest: 5_000 });

    session.respondApproval(session.listApprovals()[0]!.id, 'accept');
    expect(runs.statusBody(run).approvalWait).toBeUndefined();

    void session.requestApproval({ tool_name: 'Bash', input: { command: 'npm test' } });
    await vi.advanceTimersByTimeAsync(CLAUDE_APPROVAL_TIMEOUT_MS);
    expect(session.listApprovals()).toHaveLength(1); // its card still says that the time ran out
    expect(runs.statusBody(run).approvalWait).toBeUndefined();
  });

  it('is over once the turn has ended or is being stopped', () => {
    const runs = makeRuns();
    expect(runs.statusBody(Object.assign(codexRun(runs, [1]), { status: 'succeeded' })).approvalWait).toBeUndefined();
    expect(runs.statusBody(Object.assign(codexRun(runs, [1]), { cancelRequested: true })).approvalWait).toBeUndefined();
  });
});

describe('a finished turn says what it asked the user', () => {
  const form = 'Which? <question-form>{"questions":[{"id":"dir","label":"Direction?"}]}</question-form>';
  it.each([
    ['a question', 'succeeded', form, 'question'],
    ['nothing', 'succeeded', 'Done.', null],
    ['a question in a turn that failed', 'failed', form, null],
  ] as const)('%s', (_what, status, askUserScanText, askedUser) => {
    const runs = makeRuns();
    const run = Object.assign(runs.create({ projectId: 'game', conversationId: 'chat' }), { status: 'running', askUserScanText });
    runs.finish(run, status, status === 'succeeded' ? 0 : 1);
    expect(runs.statusBody(run).askedUser).toBe(askedUser);
  });
});

describe('the project and conversation lists', () => {
  let dir: string;
  let server: Server | undefined;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pixo-approval-wait-'));
    db = openDatabase(dir, { dataDir: dir });
    insertProject(db, { id: 'game', name: 'Game', createdAt: 1, updatedAt: 1 });
    for (const id of ['chat', 'other']) insertConversation(db, { id, projectId: 'game', title: null, createdAt: 1, updatedAt: 1 });
  });
  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });

  async function mount(runs: ReturnType<typeof makeRuns>) {
    const app = express();
    const shared = { db, design: { runs }, http: { sendApiError: vi.fn(), createSseResponse: vi.fn() }, paths: { PROJECTS_DIR: dir, RUNTIME_DATA_DIR: dir, RUNTIME_DATA_DIR_CANONICAL: dir, SKILLS_DIR: dir }, ids: {}, agents: {}, appConfig: { readAppConfig: async () => ({}) }, projectStore: { getProject }, conversations: { listConversations } };
    registerProjectConversationRoutes(app, shared as unknown as RegisterProjectConversationRoutesDeps);
    registerProjectRoutes(app, {
      ...shared, projectFiles: {}, templates: {}, events: {}, telemetry: {}, validation: {},
      status: { listLatestProjectRunStatuses, listProjectsAwaitingInput, normalizeProjectDisplayStatus, composeProjectDisplayStatus, listProjects },
    } as unknown as RegisterProjectRoutesDeps);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return async <Body>(route: string) => await (await fetch(base + route)).json() as Body;
  }

  it('show the game and its chat as waiting for the user, even while another chat works on', async () => {
    const runs = makeRuns();
    codexRun(runs, [1]);
    Object.assign(runs.create({ projectId: 'game', conversationId: 'other' }), { status: 'running', updatedAt: Date.now() + 60_000 });
    const get = await mount(runs);

    expect((await get<ProjectsResponse>('/api/projects')).projects[0]!.status?.value).toBe('awaiting_input');
    const { conversations } = await get<ConversationsResponse>('/api/projects/game/conversations');
    expect(conversations.filter((conversation) => conversation.needsInput).map((conversation) => conversation.id)).toEqual(['chat']);
  });

  it('show a turn that works as running', async () => {
    const runs = makeRuns();
    codexRun(runs, []);
    const get = await mount(runs);
    expect((await get<ProjectsResponse>('/api/projects')).projects[0]!.status?.value).toBe('running');
  });
});
