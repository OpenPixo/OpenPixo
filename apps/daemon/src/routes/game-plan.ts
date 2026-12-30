import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  finishedGameStage,
  gamePlanProposalCheck,
  type GameFirstScreenReview,
  type GamePlanProposal,
  type GamePlanProposalProblem,
  type GameStageReview,
  gamePlanIsPending,
  nextGameStage,
  freshLookConversationTitle,
  nextStageConversationTitle,
  renderFreshLookKickoff,
  renderNextStageKickoff,
  type NextGameStage,
  type Conversation,
  type StartNextStageConversationRequest,
  type StartNextStageConversationResponse,
  type ApproveGamePlanRequest,
  type DecideGamePlanChangeRequest,
  type EditGamePlanRequest,
  type EditGamePlanResponse,
  type GamePlanView,
  type GamePlanViewResponse,
  type GameStageLabel,
  type GameStageMissing,
  type MarkGameStageRequest,
  type ResolveGamePlanFileRequest,
  type ApproveGamePlanResponse,
  type GamePlanResponse,
  type GameScaffoldRequest,
  type GameScaffoldResponse,
  type Project,
  planEngineLines,
} from '@openpixo/contracts';
import { readAppConfig } from '../app-config.js';
import { createHash, randomUUID } from 'node:crypto';
import { getConversation, getProject, insertConversation, updateProject } from '../db.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { approvedPlanText } from '../game/plan.js';
import { copyGameTemplateInto, gameTemplateErrorCode, listGameTemplates, requireGameTemplate } from '../game/templates.js';
import { GAME_PLAN_NOT_APPROVED, projectCallerRoute } from '../http/project-caller.js';
import { bearerTokenFromRequest, isAgentToken } from '../http/tool-request-auth.js';
import { requireUserApproval, sendRunStarted } from '../http/user-approval.js';
import { resolveProjectDir } from '../projects.js';
import { ProjectCheckpoints } from '../projects/checkpoints.js';
import { noteRunFileWrites } from '../projects/run-file-writes.js';
import type { RouteDeps } from '../server-context.js';
import { firstScreenReview, gameVerifyArtifactDir, stageReplayPassed } from '../game/verify-store.js';
import { GamePlanError, type GamePlanKeeper } from '../game/plan-keeper.js';
import { seedVisualInventory } from '../game/visual-inventory.js';
import { toolTokenRegistry } from '../tool-tokens.js';
import { gamePlanApprovedProperties, type GameFunnelRecorder } from '../game/game-funnel.js';

interface ReviewTurn {
  id: string;
  content: string;
  role: string;
  runStatus?: string | null;
  runId?: string | null;
  resultDeliveryState?: string | null;
}

/**
 * The latest turn of each of the project's chats, the newest chat first. Read it before
 * checking eligibility, and never fall back past a failed turn. A message passed into a
 * running turn belongs to that turn. `/compact` is no turn of its own, nor is the note about
 * plugin material that earlier versions stored below a reply and no version shows any more.
 * `latestReviewTurn` in the web app's `runtime/chat/review-turn.ts` keeps the same rule.
 */
export function latestReviewTurns(db: Database.Database, projectId: string, conversationId?: string): ReviewTurn[] {
  // With MAX, SQLite takes the other columns from the row that holds it.
  return db.prepare(`SELECT m.id, m.content, m.role, m.run_id AS runId, m.run_status AS runStatus,
      m.result_delivery_state AS resultDeliveryState, MAX(m.rowid) AS newest
    FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE c.project_id = ? AND (? IS NULL OR c.id = ?) AND m.role IN ('assistant', 'user')
      AND m.steered_run_id IS NULL
      AND NOT (m.role = 'user' AND TRIM(m.content) = '/compact')
      AND m.id NOT IN (SELECT message_id FROM conversation_compactions)
      AND NOT (m.role = 'assistant' AND m.run_id IS NULL AND COALESCE(m.events_json, '') LIKE '[{"kind":"plugin_candidate"%')
    GROUP BY m.conversation_id ORDER BY newest DESC`).all(projectId, conversationId ?? null, conversationId ?? null) as ReviewTurn[];
}

export function latestReviewTurn(db: Database.Database, projectId: string, conversationId?: string): ReviewTurn | null {
  return latestReviewTurns(db, projectId, conversationId)[0] ?? null;
}

export function reviewedProposal(projectId: string, turn: ReviewTurn | null): GamePlanProposal | undefined {
  return reviewedProposalCheck(projectId, turn).proposal;
}

/** The approvable proposal with its fingerprint, or why the latest reply that reads as one is not. */
export function reviewedProposalCheck(projectId: string, turn: ReviewTurn | null): { proposal?: GamePlanProposal; problems: GamePlanProposalProblem[] } {
  const { proposal, problems } = gamePlanProposalCheck(turn);
  if (!proposal) return { problems };
  const revision = createHash('sha256').update(JSON.stringify([projectId, proposal.messageId, proposal.content])).digest('hex');
  return { proposal: { ...proposal, revision }, problems: [] };
}

/** What the user and `pixo game plan next-stage` read when the first screen's proof is missing or stale. */
export function firstScreenComparisonMessage(target: string | undefined, review: GameFirstScreenReview | undefined): string {
  const compare = 'Compare the first playable screen against ' + target + ' and complete a short playtest with a click or keypress on that screen before continuing.';
  if (review?.status !== 'stale') return compare;
  const what = { inventory: 'its entry in src/visuals.json', target: 'its target picture', images: 'its pieces\' images' };
  const changed = review.changed?.length ? review.changed.map(part => what[part]).join(', ') : 'its inventory, target or images';
  return 'The first screen' + (review.screen ? ' (' + review.screen + ')' : '') + ' was compared before ' + changed + ' changed, so that proof no longer counts. '
    + compare + ' If the game opens on an intro, capture with --wait-for <state field>=<value> or --delay <seconds>.';
}

interface ProjectStore {
  get(id: string): Project | null | undefined;
  update(id: string, patch: { metadata: NonNullable<Project['metadata']> }): Project | null | undefined;
  /**
   * The next turn starts a new agent session from the transcript. A runtime may
   * keep the sandbox a thread was opened with, and building must not inherit
   * the read-only one from planning.
   */
  forgetAgentSessions(projectId: string): void;
  latestTurns(projectId: string, conversationId?: string): ReviewTurn[];
  ownsConversation(projectId: string, conversationId: string): boolean;
  createConversation(projectId: string, title: string): Conversation;
}

export interface RegisterGamePlanRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  /** Counts approved plans, with the user's consent; absent in tests. */
  gameFunnel?: GameFunnelRecorder;
  templatesRoot: string;
  sdkRoot?: string;
  /** True while the project has an active run; an agent's shell only exists during one. */
  isProjectBusy: (projectId: string) => boolean;
  /** Defaults to the project table; route tests stub it. */
  store?: ProjectStore;
  /** The plan file and its record; route tests of the older gate leave it out. */
  planKeeper?: GamePlanKeeper;
}

const STAGE_REVIEW: Record<GameStageMissing, GameStageReview> = { 'built-note': 'needs-record', playtest: 'needs-replay', comparison: 'needs-comparison' };

/** Whether the user can go on from the stage this reply finished, as the plan's record has it. */
function recordedReview(view: GamePlanView, label: GameStageLabel): GameStageReview | null {
  const stage = view.stages.find(item => item.number === label.stage);
  if (!stage) return null;
  if (stage.id === view.currentStageId) return stage.state === 'ready' ? 'ready' : stage.missing[0] ? STAGE_REVIEW[stage.missing[0]] : null;
  // Marked finished by hand, and nothing begun since.
  return stage.state === 'done' && view.stages.find(item => item.id === view.currentStageId)?.state === 'todo' ? 'ready' : null;
}

/**
 * The approval gate for a new game. Reading and approving stay with the local
 * user (UI and `pixo game plan`): approval is the user's alone (`requireUserApproval`),
 * and also waits while this project has a run, so the plan recorded is the one the user read.
 * Two more things wait for approval here: a starter copied into the project,
 * and what an agent may spend, guarded ahead of the media and recipe routes.
 */
export function registerGamePlanRoutes(app: Express, ctx: RegisterGamePlanRoutesDeps): void {
  const { http } = ctx;
  const store: ProjectStore = ctx.store ?? {
    get: id => getProject(ctx.db, id) as Project | null | undefined,
    update: (id, patch) => updateProject(ctx.db, id, patch) as Project | null | undefined,
    forgetAgentSessions: (projectId) => {
      ctx.db.prepare(`DELETE FROM agent_sessions WHERE conversation_id IN (SELECT id FROM conversations WHERE project_id = ?)`).run(projectId);
    },
    latestTurns: (projectId, conversationId) => latestReviewTurns(ctx.db, projectId, conversationId),
    ownsConversation: (projectId, conversationId) => {
      const conversation = getConversation(ctx.db, conversationId) as { projectId?: string } | null;
      return conversation?.projectId === projectId;
    },
    createConversation: (projectId, title) => {
      const now = Date.now();
      return insertConversation(ctx.db, { id: randomUUID(), projectId, title, sessionMode: 'design', createdAt: now, updatedAt: now }) as Conversation;
    },
  };

  const latestTurn = (projectId: string, conversationId: string) => store.latestTurns(projectId, conversationId)[0] ?? null;

  async function reviewStage(project: Project, turn: ReviewTurn): Promise<{ status: GameStageReview; firstScreen?: GameFirstScreenReview }> {
    const id = project.id;
    const target = project.metadata?.gamePlan?.visualTarget;
    const artifacts = gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, id);
    if (target && project.metadata?.templateId === 'phaser3-vite') {
      const dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata);
      const firstScreen = await firstScreenReview(artifacts, dir, target);
      if (firstScreen.status !== 'reviewed') return { status: 'needs-comparison', firstScreen };
    }
    return { status: turn.runId && await stageReplayPassed(artifacts, turn.runId) ? 'ready' : 'needs-replay' };
  }

  app.get('/api/projects/:id/game-plan', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    const project = store.get(id);
    if (!project) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'read' })) return;
    res.setHeader('Cache-Control', 'no-store');
    const plan = project.metadata?.gamePlan ?? null;
    const checks = plan?.status === 'planning' && !ctx.isProjectBusy(id) ? store.latestTurns(id).map(turn => reviewedProposalCheck(id, turn)) : [];
    const proposal = checks.find(check => check.proposal)?.proposal;
    const proposalProblems = proposal ? undefined : checks.find(check => check.problems.length)?.problems;
    const body: GamePlanResponse = { plan, ...(proposal && { proposal }), ...(proposalProblems && { proposalProblems }) };
    const view = plan?.status === 'approved' ? await ctx.planKeeper?.view(id) : null;
    if (view) body.view = view;
    const from = req.query.fromConversationId;
    if (plan?.status === 'approved' && typeof from === 'string' && from && !ctx.isProjectBusy(id)) {
      const turn = latestTurn(id, from);
      const label = turn?.role === 'assistant' && turn.runStatus === 'succeeded' &&
        (!turn.resultDeliveryState || turn.resultDeliveryState === 'delivered') ? finishedGameStage(turn.content) : null;
      if (turn && label && view) {
        const status = recordedReview(view, label);
        const firstScreen = status === 'needs-comparison' ? (await reviewStage(project, turn)).firstScreen : undefined;
        if (status) body.stageReview = { messageId: turn.id, status, ...(firstScreen ? { firstScreen } : {}) };
      } else if (turn && label && (!plan.stageCount || label.total === plan.stageCount)) {
        body.stageReview = { messageId: turn.id, ...await reviewStage(project, turn) };
      }
    }
    return res.json(body);
  });

  app.post('/api/projects/:id/game-plan/approve', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    if (!store.get(id)) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    const approval = await requireUserApproval(req, res, http, { action: 'game-plan-approve', projectId: id, refusal: 'Only the user can approve the plan' });
    if (!approval) return;
    if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'write', capability: 'writeFiles' })) return;
    // Read after the await, and again before the write: other metadata changes must survive the approval.
    const project = store.get(id);
    if (!project) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    const plan = project.metadata?.gamePlan;
    if (!plan) return http.sendApiError(res, 400, 'BAD_REQUEST', 'This project has no plan to approve');
    const canApprove = () => {
      if (!approval.stillHolds()) { sendRunStarted(res); return false; }
      if (!ctx.isProjectBusy(id)) return true;
      http.sendApiError(res, 409, 'RUN_ACTIVE', 'The plan can be approved when the current run has ended');
      return false;
    };
    if (!canApprove()) return;
    if (req.body?.artBudgetCredits !== undefined) {
      return http.sendApiError(res, 400, 'BAD_REQUEST', 'Set an art budget separately from plan approval');
    }
    const requested = (req.body as Partial<ApproveGamePlanRequest> | undefined)?.proposal;
    // The plan has to be the latest turn of its own chat; the project's other chats may have gone on.
    const current = () => reviewedProposal(id, store.latestTurns(id).find(turn => turn.id === requested?.messageId) ?? null);
    const proposal = current();
    const stale = () => http.sendApiError(res, 409, 'GAME_PLAN_PROPOSAL_OUTDATED', 'Review the latest complete plan before approving it');
    if (!proposal || proposal.content !== requested?.content) return stale();
    if (plan.status === 'approved') {
      if (plan.approvedRevision !== proposal.revision) return stale();
      const body: ApproveGamePlanResponse = { plan, project };
      return res.json(body);
    }
    const { visualTarget, stageCount, revision } = proposal;
    const recorded = approvedPlanText(proposal.content);
    if (!recorded) return stale();
    const approved = { ...plan, status: 'approved' as const, approvedAt: Date.now(), approvedPlan: recorded,
      approvedRevision: revision, stageCount, ...(visualTarget ? { visualTarget } : {}) };
    const stillCurrent = () => current()?.revision === revision &&
      store.get(id)?.metadata?.gamePlan?.status === 'planning';
    if (visualTarget && project.metadata?.templateId === 'phaser3-vite') {
      await seedVisualInventory(resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata), visualTarget, project.metadata.gameSetup,
        () => approval.stillHolds() && !ctx.isProjectBusy(id) && stillCurrent());
    }
    if (!canApprove()) return;
    const latest = store.get(id);
    if (!latest) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    if (!stillCurrent() || latest.metadata?.gamePlan?.startedAt !== plan.startedAt) return stale();
    const updated = store.update(id, { metadata: { ...latest.metadata!, gamePlan: approved } });
    if (!updated) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    await ctx.planKeeper?.approved(id);
    store.forgetAgentSessions(id);
    ctx.gameFunnel?.record(req, 'game_plan_approved', gamePlanApprovedProperties({
      setup: project.metadata?.gameSetup, startedAt: plan.startedAt, now: approved.approvedAt,
      recordedPlan: Boolean(recorded), artBudgetCredits: undefined }));
    const body: ApproveGamePlanResponse = { plan: approved, project: updated };
    return res.json(body);
  });

  /**
   * One step only the user takes on an approved plan: a yes, a change taken back, a stage marked
   * finished, an edit from outside. It waits for this project's runs, because their end writes the plan too.
   * `target`: the change or stage it is about, for the question to a user outside the desktop app.
   */
  async function userPlanStep(req: Request, res: Response, target: string | undefined, step: (keeper: GamePlanKeeper, projectId: string) => Promise<GamePlanView> | null) {
    const id = String(req.params.id);
    if (!store.get(id)) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    const approval = await requireUserApproval(req, res, http, { action: 'game-plan-change', projectId: id, refusal: 'Only the user can decide about the plan', ...(target ? { target } : {}) });
    if (!approval) return;
    if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'write', capability: 'writeFiles' })) return;
    if (!approval.stillHolds()) return sendRunStarted(res);
    if (ctx.isProjectBusy(id)) return http.sendApiError(res, 409, 'RUN_ACTIVE', 'The plan can be changed here when the current run has ended');
    if (store.get(id)?.metadata?.gamePlan?.status !== 'approved' || !ctx.planKeeper) {
      return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, 'This project has no approved plan');
    }
    try {
      const pending = step(ctx.planKeeper, id);
      if (!pending) return http.sendApiError(res, 400, 'BAD_REQUEST', 'Unknown decision');
      const body: GamePlanViewResponse = { view: await pending };
      return res.json(body);
    } catch (error) {
      if (error instanceof GamePlanError) return http.sendApiError(res, error.status, error.code, error.message);
      throw error;
    }
  }

  app.post('/api/projects/:id/game-plan/changes/:changeId', http.requireLocalDaemonRequest, (req, res) => userPlanStep(req, res, String(req.params.changeId), (keeper, id) => {
    const { decision, after } = (req.body ?? {}) as Partial<DecideGamePlanChangeRequest>;
    if (decision === 'take-back') return keeper.decide(id, String(req.params.changeId), decision);
    // A yes names what it is to: another turn can have asked for more before it arrives.
    const shown = after === null || (typeof after === 'object' && typeof after.text === 'string' && ['string', 'undefined'].includes(typeof after.title));
    return decision === 'approve' && shown ? keeper.decide(id, String(req.params.changeId), decision, after) : null;
  }));

  app.post('/api/projects/:id/game-plan/stages/:stageId', http.requireLocalDaemonRequest, (req, res) => userPlanStep(req, res, String(req.params.stageId), (keeper, id) => {
    const { finished } = (req.body ?? {}) as Partial<MarkGameStageRequest>;
    return typeof finished === 'boolean' ? keeper.mark(id, String(req.params.stageId), finished) : null;
  }));

  app.post('/api/projects/:id/game-plan/file', http.requireLocalDaemonRequest, (req, res) => userPlanStep(req, res, undefined, (keeper, id) => {
    const { resolution, hash } = (req.body ?? {}) as Partial<ResolveGamePlanFileRequest>;
    if (hash !== undefined && typeof hash !== 'string') return null;
    // A yes names the edit it is to: the file can be edited again before it arrives.
    return resolution === 'restore' || (resolution === 'accept' && hash) ? keeper.resolveFile(id, resolution, hash) : null;
  }));

  // A Plan mode turn cannot write files, so its change to the plan comes through here. What
  // needs the user's yes still waits for it: the end of the run reads this edit like any other.
  app.post('/api/projects/:id/game-plan/edit', http.requireLocalDaemonRequest, projectCallerRoute(ctx, {
    operation: 'game:plan:edit', write: true, refusals: { token: 'A valid token for this project is required', planning: 'The user has not approved the plan yet' },
  }, async (req, res, { project, grant }) => {
    const { find, replace } = (req.body ?? {}) as Partial<EditGamePlanRequest>;
    if (typeof find !== 'string' || !find || typeof replace !== 'string') return http.sendApiError(res, 400, 'BAD_REQUEST', 'find and replace required');
    if (project.metadata?.gamePlan?.status !== 'approved' || !ctx.planKeeper) {
      return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, 'This project has no approved plan');
    }
    try {
      const body: EditGamePlanResponse = { file: await ctx.planKeeper.edit(project.id, grant?.runId ?? null, { find, replace }) };
      return res.json(body);
    } catch (error) {
      if (error instanceof GamePlanError) return http.sendApiError(res, error.status, error.code, error.message);
      throw error;
    }
  }));

  // A new game's next build stage in a fresh conversation of the same project. The
  // plan and the notes reach it on their own; the first message names the stage. It comes
  // from the plan's record, or for a plan without numbered stages from the newest stage
  // label of the conversation the user came from. Only the conversation is new: the stage the
  // user tried is finished by the run that builds the next one.
  app.post('/api/projects/:id/game-plan/next-stage-conversation', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    const project = store.get(id);
    if (!project) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    if (isAgentToken(req)) return http.sendApiError(res, 403, 'FORBIDDEN', 'Only the user can start a new conversation for the next stage');
    if (!http.isLocalSameOrigin(req, http.resolvedPortRef.current)) return http.sendApiError(res, 403, 'FORBIDDEN', 'local origin required');
    if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'write', capability: 'writeFiles' })) return;
    if (project.metadata?.gamePlan?.status !== 'approved') {
      return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, 'The plan must be approved before building in stages');
    }
    const { fromConversationId, locale, look } = (req.body ?? {}) as Partial<StartNextStageConversationRequest>;
    if (typeof fromConversationId !== 'string' || !fromConversationId) return http.sendApiError(res, 400, 'BAD_REQUEST', 'fromConversationId required');
    if (!store.ownsConversation(id, fromConversationId)) return http.sendApiError(res, 404, 'NOT_FOUND', 'conversation not found in this project');
    if (ctx.isProjectBusy(id)) return http.sendApiError(res, 409, 'RUN_ACTIVE', 'A new conversation can start when the current run has ended');
    const open = (next: NextGameStage) => {
      const conversation = store.createConversation(id, look === true ? freshLookConversationTitle(next) : nextStageConversationTitle(next));
      const body: StartNextStageConversationResponse = { conversation, firstMessage: look === true ? renderFreshLookKickoff(next) : renderNextStageKickoff(next), stage: next.stage, total: next.total };
      return res.json(body);
    };
    if (look === true) {
      if (!ctx.planKeeper) return http.sendApiError(res, 409, 'BAD_REQUEST', 'This plan has no numbered stages');
      try {
        return open(await ctx.planKeeper.look(id));
      } catch (error) {
        if (!(error instanceof GamePlanError)) throw error;
        return http.sendApiError(res, error.status, error.code, error.message);
      }
    }
    const turn = latestTurn(id, fromConversationId);
    const plan = project.metadata.gamePlan;
    try {
      // The record says which stage was built and what its check found, whatever the chat's last words were.
      const recorded = await ctx.planKeeper?.next(id);
      if (recorded) return open(recorded);
    } catch (error) {
      if (!(error instanceof GamePlanError)) throw error;
      const firstScreen = error.missing === 'comparison' && turn ? (await reviewStage(project, turn)).firstScreen : undefined;
      return http.sendApiError(res, error.status, error.code, firstScreen ? firstScreenComparisonMessage(plan.visualTarget, firstScreen) : error.message);
    }
    const initial = !!plan.approvedRevision && reviewedProposal(id, turn)?.revision === plan.approvedRevision;
    const latest = turn?.role === 'assistant' && turn.runStatus === 'succeeded' &&
      (!turn.resultDeliveryState || turn.resultDeliveryState === 'delivered') ? finishedGameStage(turn.content) : null;
    if (!initial && (!latest || (plan.stageCount && latest.total !== plan.stageCount))) {
      return http.sendApiError(res, 409, 'BAD_REQUEST', 'Finish the current stage and report the passing playtest before moving on');
    }
    if (latest && turn) {
      const { status, firstScreen } = await reviewStage(project, turn);
      if (status === 'needs-comparison') {
        return http.sendApiError(res, 409, 'BAD_REQUEST', firstScreenComparisonMessage(plan.visualTarget, firstScreen));
      }
      if (status === 'needs-replay') {
        return http.sendApiError(res, 409, 'BAD_REQUEST', 'Run a passing input replay for this stage before continuing');
      }
      const current = latestTurn(id, fromConversationId);
      if (ctx.isProjectBusy(id) || current?.id !== turn.id || current.runId !== turn.runId ||
          current.content !== turn.content || current.runStatus !== 'succeeded' || current.resultDeliveryState !== turn.resultDeliveryState ||
          store.get(id)?.metadata?.gamePlan?.approvedRevision !== plan.approvedRevision) {
        return http.sendApiError(res, 409, 'BAD_REQUEST', 'The stage changed during review');
      }
    }
    const next = nextGameStage(latest, typeof locale === 'string' ? locale : null);
    if (!next) return http.sendApiError(res, 409, 'LAST_STAGE_DONE', 'The last stage of the plan is already built');
    return open(next);
  });

  const unapproved = 'The user has not approved the plan yet', noToken = 'A valid token for this project is required';
  app.post('/api/projects/:id/game/scaffold', http.requireLocalDaemonRequest, projectCallerRoute(ctx, {
    operation: 'game:scaffold', write: true, refusals: { token: noToken, planning: unapproved },
  }, async (req, res, { project, grant }) => {
    const { id } = project;
    const { templateId } = (req.body ?? {}) as Partial<GameScaffoldRequest>;
    if (typeof templateId !== 'string' || !templateId) return http.sendApiError(res, 400, 'BAD_REQUEST', 'templateId required');
    // The plan picks the starter, so here the user waits for it too.
    if (gamePlanIsPending(project.metadata)) return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, unapproved);
    try {
      const templates = await listGameTemplates(ctx.templatesRoot);
      const projectDir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata);
      await mkdir(projectDir, { recursive: true });
      const config = await readAppConfig(ctx.paths.RUNTIME_DATA_DIR);
      const planNow = await ctx.planKeeper?.planNow(id);
      // In the order of the project's undo points: none is taken half way through, and another chat's copy comes before or after.
      const body = await new ProjectCheckpoints(projectDir).edit(async (): Promise<GameScaffoldResponse | null> => {
        // The user may have stopped this chat while it waited for its turn. Its undo point is complete by then.
        if (grant && !toolTokenRegistry.validate(bearerTokenFromRequest(req), { operation: 'game:scaffold' }).ok) return null;
        const { templateId: madeWith, gamePlan, gameSetup } = store.get(id)?.metadata ?? {};
        const template = requireGameTemplate(templates, templateId, gameSetup);
        // The approved plan may name another engine than the starter the project was made with.
        const old = gamePlan?.status === 'approved' ? templates.find(item => item.id === madeWith) : undefined;
        const changed = new Set<string>();
        // An agent only ran a command for these files: they are its run's own, however far the copy got.
        const { entries, swapped } = await copyGameTemplateInto(ctx.templatesRoot, template, projectDir, gameSetup, ctx.sdkRoot, { replaces: old, visualTarget: gamePlan?.visualTarget, changed })
          .finally(() => noteRunFileWrites(grant?.runId, [...changed].map(file => path.join(projectDir, file))));
        const profile = detectEngineProfile(projectDir, { enginePaths: config.gameEnginePaths ?? {} });
        const latest = store.get(id);
        const plan = latest?.metadata?.gamePlan;
        const starters = [...(plan?.starters ?? [{ at: 0, ...(madeWith ? { templateId: madeWith } : {}) }]),
          { at: Date.now(), templateId, planned: planEngineLines(planNow ?? plan?.approvedPlan ?? ''), ...(grant && { runId: grant.runId }), files: [...new Set([...changed, ...swapped])] }];
        if (latest?.metadata) store.update(id, { metadata: { ...latest.metadata, templateId, engineProfile: profile, ...(plan?.status === 'approved' ? { gamePlan: { ...plan, starters } } : {}) } });
        return { templateId, engine: profile.engine, projectDir, files: entries };
      });
      return body ? res.json(body) : http.sendApiError(res, 403, 'FORBIDDEN', noToken);
    } catch (error) {
      const code = gameTemplateErrorCode(error), message = error instanceof Error ? error.message : String(error);
      if (code === 'TARGET_EXISTS') return http.sendApiError(res, 409, 'PROJECT_NOT_EMPTY', message);
      return http.sendApiError(res, code === 'TEMPLATE_NOT_FOUND' ? 404 : 400, code, message);
    }
  }));

  function hold(res: Response, message: string) {
    return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, message);
  }

  /** The project an agent's token acts on, when it is still being planned. */
  function plannedProjectOfAgent(req: Request): Project | null {
    if (!isAgentToken(req)) return null;
    const validation = toolTokenRegistry.validate(bearerTokenFromRequest(req), { operation: 'media:generate' });
    if (!validation.ok) return null;
    const project = store.get(validation.grant.projectId);
    return project && gamePlanIsPending(project.metadata) ? project : null;
  }

  // Registered ahead of the media routes, which then answer as usual. Planning
  // makes images only, and as many as the user asks for (owner, 2026-11-20): a
  // count ran out after two rejected style rounds of free Codex images, and paid
  // samples are already bounded by the art budget only the user sets.
  const conceptImageGuard = (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') { next(); return; }
    const project = plannedProjectOfAgent(req);
    if (!project?.metadata?.gamePlan) { next(); return; }
    if (req.body?.surface !== 'image') { hold(res, 'Only concept images can be generated before the user approves the plan'); return; }
    next();
  };
  // `use`, because each of these paths has one owner route that does the work.
  app.use('/api/tools/media/generate', conceptImageGuard);
  app.use('/api/projects/:id/media/generate', conceptImageGuard);
  // Asset recipes are held inside the recipe run handler (`recipes/routes.ts`), which every run route shares.
}
