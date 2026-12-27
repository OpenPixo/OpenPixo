import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { GAME_PLAN_FILE, type GameEngineId, type GamePlanChangedSsePayload, type Project, type ProjectMetadata } from '@openpixo/contracts';
import { closeDatabase, getProject, insertConversation, insertProject, openDatabase, updateProject, upsertAgentSession, upsertMessage } from '../../src/db.js';
import { GamePlanKeeper, type PlanRun, type PlanTurnFacts } from '../../src/game/plan-keeper.js';
import { gameVerifyArtifactDir, registerGameVerifyResult } from '../../src/game/verify-store.js';

export const LIGHTHOUSE_PLAN = `Step 4 of 5: Plan
A lighthouse keeper crosses wet rocks before the tide returns.
### Stage 1: Crossing
One rock field and one tide.
Pictures: 4
### Stage 2: Storm
Wind pushes every jump.
Pictures: 3
### Stage 3: Dawn
The lamp goes out and the sun comes up.
Ready for approval.`;

export const TEAHOUSE_PLAN = `第 4 步 / 共 5 步：计划
茶馆掌柜在天黑前给客人泡对的茶。
### 阶段 1：第一位客人
一张桌子，三种茶。
图片：4
### 阶段 2：雨夜
客人越来越急。
图片：3
等待批准。`;

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC';

/** The registered result of a `pixo game playtest` with input that ran without errors, as the CLI leaves it. */
export async function recordReplay(artifactsRoot: string, projectId: string, runId: string): Promise<void> {
  const dir = gameVerifyArtifactDir(artifactsRoot, projectId), logRef = randomUUID(), ref = randomUUID();
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${logRef}.log`), 'ready');
  await writeFile(path.join(dir, `${ref}.png`), Buffer.from(PNG, 'base64'));
  const frame = { ref, width: 1, height: 1 };
  await registerGameVerifyResult(dir, {
    status: 'passed', missingTools: [], screenshots: [frame],
    steps: [{ name: 'run', argv: ['npm', 'run', 'dev'], exitCode: 0, durationMs: 10, logRef, timedOut: false, status: 'passed' }],
    playtest: { completed: true, inputSupported: true, inputReplayed: true, durationMs: 1000, frames: [{ ...frame, atMs: 1000 }],
      console: [], pageErrors: [], fps: { min: 55, avg: 60, samples: 30 } },
  }, runId);
}

export interface TurnOptions {
  conversation?: string;
  agent?: string;
  readOnly?: boolean;
  planTool?: boolean;
  passive?: boolean;
  lean?: boolean;
  runId?: string;
}

export interface PlanTurn {
  run: PlanRun & { sideEffectLedger: { writtenFilePaths: Set<string> } };
  messageId: string;
  facts: PlanTurnFacts | null;
}

export interface TurnEnd {
  reply?: string;
  status?: 'succeeded' | 'failed' | 'canceled';
  /** What the agent does to the plan file with its own file tools. */
  plan?: (text: string) => string;
  /** Game files it writes. */
  wrote?: string[];
  /** Its play test ran without errors. */
  played?: boolean;
}

export interface PlanGameOptions {
  plan?: string;
  engine?: GameEngineId | null;
  metadata?: Partial<ProjectMetadata>;
  /** False for a game that has no record yet, as one approved before the app kept it. */
  approve?: boolean;
  /** For tests of what goes by the real time, as checkpoints do. */
  realTime?: boolean;
}

export type PlanGame = Awaited<ReturnType<typeof openPlanGame>>;

/** A game with an approved plan in a real folder and database, and turns that work on it. Its clock moves only when told. */
export async function openPlanGame({ plan = LIGHTHOUSE_PLAN, engine = 'phaser', metadata = {}, approve = true, realTime = false }: PlanGameOptions = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'openpixo-plan-keeper-'));
  const projectsRoot = path.join(root, 'projects'), artifactsRoot = path.join(root, 'artifacts');
  const db = openDatabase(root, { dataDir: root });
  const id = 'game', active = new Set<string>(), events: GamePlanChangedSsePayload[] = [];
  let clock = realTime ? Date.now() : 1_800_000_000_000;
  const tick = (ms = 1000) => { clock = realTime ? Date.now() : clock + ms; return clock; };
  /** A second one stands for the daemon after a restart. */
  const newKeeper = () => new GamePlanKeeper({ db, projectsRoot, artifactsRoot, isRunActive: runId => active.has(runId), onChange: event => { events.push(event); }, now: () => realTime ? Date.now() : clock });
  let keeper = newKeeper();

  const conversation = (conversationId: string, projectId = id) => {
    if (!db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(conversationId)) {
      insertConversation(db, { id: conversationId, projectId, createdAt: clock, updatedAt: clock });
    }
    return conversationId;
  };
  const project = (projectId = id) => getProject(db, projectId) as Project;
  const patchMetadata = (patch: Partial<ProjectMetadata>, projectId = id) => updateProject(db, projectId, { metadata: { ...project(projectId).metadata!, ...patch } });
  const folder = (projectId = id) => project(projectId).metadata?.baseDir ?? path.join(projectsRoot, projectId);
  const planFile = () => path.join(folder(), GAME_PLAN_FILE);
  const readPlan = () => readFile(planFile(), 'utf8');
  const editPlan = async (change: (text: string) => string) => {
    const before = await readPlan(), after = change(before);
    if (after === before) throw new Error('The test did not change the plan file');
    await writeFile(planFile(), after);
  };
  const say = (content: string, conversationId = 'chat') => {
    const messageId = randomUUID();
    upsertMessage(db, conversation(conversationId), { id: messageId, role: 'user', content, createdAt: tick() });
    return messageId;
  };

  /** The user sends a message and the run that answers it begins. */
  async function begin(message: string, { conversation: conversationId = 'chat', agent = 'codex', readOnly = false, planTool = false, passive = false, lean = false, runId = `run-${randomUUID()}` }: TurnOptions = {}): Promise<PlanTurn> {
    const messageId = say(message, conversationId), assistantMessageId = randomUUID();
    upsertMessage(db, conversationId, { id: assistantMessageId, role: 'assistant', content: '', runId, runStatus: 'running', startedAt: clock, createdAt: tick() });
    const run = { id: runId, projectId: id, conversationId, assistantMessageId, status: 'running', terminalAt: null, sideEffectLedger: { writtenFilePaths: new Set<string>() } };
    active.add(runId);
    return { run, messageId, facts: await keeper.startTurn({ projectId: id, run, agentId: agent, readOnly, planTool, passive, lean }) };
  }

  /** The agent's work: what its tools write is also what they report. */
  async function work(turn: PlanTurn, { plan: change, wrote = [], played = false }: TurnEnd): Promise<void> {
    const report = turn.run.sideEffectLedger.writtenFilePaths;
    if (change) { await editPlan(change); report.add(planFile()); }
    for (const file of wrote) {
      const target = path.join(folder(), file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, `// ${turn.run.id}`);
      report.add(target);
    }
    if (played) await recordReplay(artifactsRoot, id, turn.run.id);
  }

  /** What the daemon knows once the run is over; `keeper.endRun(turn.run)` is still to come. */
  function stop(turn: PlanTurn, { reply = 'Done.', status = 'succeeded' }: TurnEnd = {}): void {
    const { run } = turn;
    upsertMessage(db, run.conversationId!, { id: run.assistantMessageId!, role: 'assistant', content: reply, runId: run.id, runStatus: status, startedAt: clock, endedAt: tick() });
    Object.assign(run, { status, terminalAt: clock });
    active.delete(run.id);
  }

  async function finish(turn: PlanTurn, end: TurnEnd = {}): Promise<void> {
    await work(turn, end);
    stop(turn, end);
    await keeper.endRun(turn.run);
    tick();
  }

  const turn = async (message: string, end: TurnEnd = {}, options: TurnOptions = {}): Promise<PlanTurn> => {
    const started = await begin(message, options);
    await finish(started, end);
    return started;
  };

  insertProject(db, { id, name: 'Game', createdAt: clock, updatedAt: clock, metadata: { kind: 'other',
    ...(engine ? { engineProfile: { engine, confidence: 'certain', detectorVersion: 1, evidence: [], languages: [], assetRoots: [], importMetadata: 'none', commands: {}, tools: [], detectedAt: 0 } } : {}),
    gamePlan: { status: 'approved', startedAt: clock, approvedAt: clock, approvedPlan: plan }, ...metadata } });
  if (approve) await keeper.approved(id);
  tick();

  return {
    id, root, projectsRoot, artifactsRoot, active, events, tick, project, patchMetadata, folder, planFile, readPlan, editPlan, say, conversation,
    begin, work, stop, finish, turn,
    get db(): Database.Database { return db; },
    get keeper() { return keeper; },
    now: () => clock,
    view: async () => (await keeper.view(id))!,
    /** The daemon stops without a word to anyone and comes back: runs in progress are gone. */
    restart: () => { active.clear(); keeper = newKeeper(); },
    /** The agent keeps its session, so the conversation's next turn goes on with the prompt it has. */
    resume: (conversationId = 'chat', agent = 'codex') => { upsertAgentSession(db, { conversationId, agentId: agent, sessionId: 'session' }); },
    close: async () => { closeDatabase(); await rm(root, { recursive: true, force: true }); },
  };
}
