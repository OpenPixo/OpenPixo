import express, { type Response } from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { createGameWorkerGuides, gameWorkersForRun, reviewSkillPath, type GameWorkerFacts, type GameWorkerGuides } from '../../src/game/worker-guides.js';
import { runGameWorkerCli } from '../../src/game/worker-cli.js';
import { registerGameWorkerRoutes, type RegisterGameWorkerRoutesDeps } from '../../src/routes/game-workers.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

const engine = (id: string) => ({ engine: id, commands: {}, languages: [], assetRoots: ['public/assets'], evidence: [], confidence: 'verified', importMetadata: 'none' }) as unknown as EngineProfile;
const facts = (over: Partial<GameWorkerFacts> = {}): GameWorkerFacts => ({ agentId: 'codex', engineProfile: engine('phaser'), baseDir: 'C:/games/fox', ...over });

it('offers the checker only where the game can be copied, and the art worker only where art can be made', () => {
  expect(gameWorkersForRun(facts())).toMatchObject({ art: true, checker: true });
  expect(gameWorkersForRun(facts({ engineProfile: engine('godot') }))).toMatchObject({ checker: true });
  // A new game has no engine yet; its starter comes with the first stage.
  expect(gameWorkersForRun(facts({ engineProfile: undefined }))).toMatchObject({ checker: true });
  expect(gameWorkersForRun(facts({ engineProfile: engine('unity') }))).toMatchObject({ art: true, checker: false });
  expect(gameWorkersForRun(facts({ mediaExecution: { mode: 'disabled' } as GameWorkerFacts['mediaExecution'] }))).toMatchObject({ art: false, checker: true });
  expect(gameWorkersForRun(facts({ agentId: 'unknown-agent' }))).toBeNull();
});

it('writes a worker\'s instructions from the facts of its own run, and only while that run lasts', () => {
  const guides = createGameWorkerGuides();
  guides.keep('run-1', facts());
  expect(guides.guide('run-1', 'art')).toContain('media generate');
  expect(guides.guide('run-1', 'art')).toContain('write_stdin');
  expect(guides.guide('run-1', 'checker')).toContain('--frozen <id>');
  expect(guides.guide('run-2', 'art')).toBeNull();
  guides.keep('run-3', facts({ engineProfile: engine('unity') }));
  expect(guides.guide('run-3', 'checker')).toBeNull();
  guides.forget('run-1');
  expect(guides.guide('run-1', 'art')).toBeNull();
});

it('sends the checker to the review skill this run was given, and nowhere when it is turned off', () => {
  const staged = new Map([['C:\\app\\skills\\game-ui-hud', '.pixo-skills/game-ui-hud-1'], [path.join('skills', 'game-feel-review'), '.pixo-skills/game-feel-review-2']]);
  const guides = createGameWorkerGuides();
  guides.keep('run', facts({ reviewSkillPath: reviewSkillPath(staged) }));
  expect(guides.guide('run', 'checker')).toContain('Read `.pixo-skills/game-feel-review-2/SKILL.md`');
  expect(reviewSkillPath(new Map([['skills/game-ui-hud', 'x']]))).toBeUndefined();
});

let root: string, server: Server, base: string, guides: GameWorkerGuides;
beforeEach(async () => {
  guides = createGameWorkerGuides();
  root = await mkdtemp(path.join(tmpdir(), 'pixo-workers-'));
  const db = openDatabase(root, { dataDir: root });
  for (const id of ['game', 'other']) insertProject(db, { id, name: id, metadata: {}, createdAt: 1, updatedAt: 1 });
  const app = express();
  app.use(express.json());
  registerGameWorkerRoutes(app, {
    db, guides,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) },
    authorizeProjectRequest: async () => true,
    authorizeProjectToolRequest: async () => true,
  } as unknown as RegisterGameWorkerRoutesDeps);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => {
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  toolTokenRegistry.clear();
  await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  closeDatabase();
  await rm(root, { recursive: true, force: true });
});
const ask = (role: string, token?: string, project = 'game') => fetch(`${base}/api/projects/${project}/game/worker/${role}`,
  { headers: token ? { authorization: `Bearer ${token}` } : {} });

it('hands the instructions to the run\'s own agent and to nobody else', async () => {
  guides.keep('run', facts());
  const { token } = toolTokenRegistry.mint({ projectId: 'game', runId: 'run' });
  const answer = await ask('checker', token);
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ role: 'checker', guide: expect.stringContaining('# Checker') });
  // The app's own pages, another game, another run and a worker nobody defined.
  expect((await ask('checker')).ok).toBe(false);
  expect((await ask('checker', token, 'other')).ok).toBe(false);
  expect((await ask('writer', token)).status).toBe(400);
  const later = toolTokenRegistry.mint({ projectId: 'game', runId: 'later-run' });
  expect((await ask('checker', later.token)).status).toBe(409);
});

it('prints them for the worker, and says who does the job when there is none', async () => {
  guides.keep('run', facts());
  vi.stubEnv('PIXO_PROJECT_ID', 'game');
  vi.stubEnv('PIXO_TOOL_TOKEN', toolTokenRegistry.mint({ projectId: 'game', runId: 'run' }).token);
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await runGameWorkerCli(['worker', 'art', '--daemon-url', base]);
  expect(String(out.mock.calls[0]?.[0])).toMatch(/^# Art worker/);
  expect(process.exitCode).toBeUndefined();
  await runGameWorkerCli(['worker', 'art', '--json', '--daemon-url', base]);
  expect(JSON.parse(String(out.mock.calls[1]?.[0]))).toMatchObject({ role: 'art' });
  guides.forget('run');
  await runGameWorkerCli(['worker', 'art', '--daemon-url', base]);
  expect(String(err.mock.calls.at(-1)?.[0])).toContain('The main agent does this job itself.');
  expect(process.exitCode).toBe(1);
  await runGameWorkerCli(['worker', 'painter', '--daemon-url', base]);
  expect(String(err.mock.calls.at(-1)?.[0])).toContain('Usage:');
});
