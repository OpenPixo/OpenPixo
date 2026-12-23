import { mkdir } from 'node:fs/promises';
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
  nextStageConversationTitle,
  renderNextStageKickoff,
  type Conversation,
  type StartNextStageConversationRequest,
  type StartNextStageConversationResponse,
  type ApproveGamePlanRequest,
  type ApproveGamePlanResponse,
  type GamePlanResponse,
  type GameScaffoldRequest,
  type GameScaffoldResponse,
  type Project,
} from '@openpixo/contracts';
import { readAppConfig } from '../app-config.js';
import { createHash, randomUUID } from 'node:crypto';
import { getConversation, getProject, insertConversation, updateProject } from '../db.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { approvedPlanText, folderHoldsExistingWork } from '../game/plan.js';
import { copyGameTemplateInto, GameTemplateError, gameTemplateErrorCode, listGameTemplates, requireGameTemplate } from '../game/templates.js';
import { GAME_PLAN_NOT_APPROVED } from '../http/project-caller.js';
import { bearerTokenFromRequest, isAgentToken } from '../http/tool-request-auth.js';
import { requireUserApproval, sendRunStarted } from '../http/user-approval.js';
import { resolveProjectDir } from '../projects.js';
import type { RouteDeps } from '../server-context.js';
import { firstScreenReview, gameVerifyArtifactDir, stageReplayPassed } from '../game/verify-store.js';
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

/** Read the latest turn before checking eligibility. Never fall back past a failed turn. */
export function latestReviewTurn(db: Database.Database, projectId: string, conversationId?: string): ReviewTurn | null {
  return db.prepare(`SELECT m.id, m.content, m.role, m.run_id AS runId, m.run_status AS runStatus,
      m.result_delivery_state AS resultDeliveryState
    FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE c.project_id = ? AND (? IS NULL OR c.id = ?) AND m.role IN ('assistant', 'user')
      AND NOT (m.role = 'user' AND TRIM(m.content) = '/compact')
      AND m.id NOT IN (SELECT message_id FROM conversation_compactions)
    ORDER BY m.rowid DESC LIMIT 1`).get(projectId, conversationId ?? null, conversationId ?? null) as ReviewTurn | undefined ?? null;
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
  latestTurn(projectId: string, conversationId?: string): ReviewTurn | null;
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
    latestTurn: (projectId, conversationId) => latestReviewTurn(ctx.db, projectId, conversationId),
    ownsConversation: (projectId, conversationId) => {
      const conversation = getConversation(ctx.db, conversationId) as { projectId?: string } | null;
      return conversation?.projectId === projectId;
    },
    createConversation: (projectId, title) => {
      const now = Date.now();
      return insertConversation(ctx.db, { id: randomUUID(), projectId, title, sessionMode: 'design', createdAt: now, updatedAt: now }) as Conversation;
    },
  };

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
    const check = plan?.status === 'planning' && !ctx.isProjectBusy(id) ? reviewedProposalCheck(id, store.latestTurn(id)) : undefined;
    const proposal = check?.proposal;
    const body: GamePlanResponse = { plan, ...(proposal && { proposal }), ...(check?.problems.length ? { proposalProblems: check.problems } : {}) };
    const from = req.query.fromConversationId;
    if (plan?.status === 'approved' && typeof from === 'string' && from && !ctx.isProjectBusy(id)) {
      const turn = store.latestTurn(id, from);
      const label = turn?.role === 'assistant' && turn.runStatus === 'succeeded' &&
        (!turn.resultDeliveryState || turn.resultDeliveryState === 'delivered') ? finishedGameStage(turn.content) : null;
      if (turn && label && (!plan.stageCount || label.total === plan.stageCount)) {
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
    const current = () => reviewedProposal(id, store.latestTurn(id));
    const proposal = current();
    const stale = () => http.sendApiError(res, 409, 'BAD_REQUEST', 'Review the latest complete plan before approving it');
    if (!proposal || proposal.messageId !== requested?.messageId || proposal.content !== requested.content) return stale();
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
    store.forgetAgentSessions(id);
    ctx.gameFunnel?.record(req, 'game_plan_approved', gamePlanApprovedProperties({
      setup: project.metadata?.gameSetup, startedAt: plan.startedAt, now: approved.approvedAt,
      recordedPlan: Boolean(recorded), artBudgetCredits: undefined }));
    const body: ApproveGamePlanResponse = { plan: approved, project: updated };
    return res.json(body);
  });

  // A new game's next build stage in a fresh conversation of the same project. The
  // plan and the notes reach it on their own; the first message names the stage, read
  // from the newest stage label of the conversation the user came from.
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
    const { fromConversationId, locale } = (req.body ?? {}) as Partial<StartNextStageConversationRequest>;
    if (typeof fromConversationId !== 'string' || !fromConversationId) return http.sendApiError(res, 400, 'BAD_REQUEST', 'fromConversationId required');
    if (!store.ownsConversation(id, fromConversationId)) return http.sendApiError(res, 404, 'NOT_FOUND', 'conversation not found in this project');
    if (ctx.isProjectBusy(id)) return http.sendApiError(res, 409, 'RUN_ACTIVE', 'A new conversation can start when the current run has ended');
    const turn = store.latestTurn(id, fromConversationId);
    const plan = project.metadata.gamePlan;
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
      const current = store.latestTurn(id, fromConversationId);
      if (ctx.isProjectBusy(id) || current?.id !== turn.id || current.runId !== turn.runId ||
          current.content !== turn.content || current.runStatus !== 'succeeded' || current.resultDeliveryState !== turn.resultDeliveryState ||
          store.get(id)?.metadata?.gamePlan?.approvedRevision !== plan.approvedRevision) {
        return http.sendApiError(res, 409, 'BAD_REQUEST', 'The stage changed during review');
      }
    }
    const next = nextGameStage(latest, typeof locale === 'string' ? locale : null);
    if (!next) return http.sendApiError(res, 409, 'LAST_STAGE_DONE', 'The last stage of the plan is already built');
    const conversation = store.createConversation(id, nextStageConversationTitle(next));
    const body: StartNextStageConversationResponse = { conversation, firstMessage: renderNextStageKickoff(next), stage: next.stage, total: next.total };
    return res.json(body);
  });

  app.post('/api/projects/:id/game/scaffold', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    const project = store.get(id);
    if (!project) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    const write = { mode: 'write' as const, capability: 'writeFiles' as const };
    if (isAgentToken(req)) {
      const validation = toolTokenRegistry.validate(bearerTokenFromRequest(req), { operation: 'game:scaffold', endpoint: '/api/projects/:id/game/scaffold' });
      if (!validation.ok || validation.grant.projectId !== id) {
        return http.sendApiError(res, 403, 'FORBIDDEN', 'A valid token for this project is required');
      }
      if (!await ctx.authorizeProjectToolRequest(res, id, write)) return;
    } else {
      if (!http.isLocalSameOrigin(req, http.resolvedPortRef.current)) return http.sendApiError(res, 403, 'FORBIDDEN', 'local origin required');
      if (!await ctx.authorizeProjectRequest(req, res, id, write)) return;
    }
    const { templateId } = (req.body ?? {}) as Partial<GameScaffoldRequest>;
    if (typeof templateId !== 'string' || !templateId) return http.sendApiError(res, 400, 'BAD_REQUEST', 'templateId required');
    if (gamePlanIsPending(project.metadata)) {
      return http.sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, 'The user has not approved the plan yet');
    }
    try {
      const template = requireGameTemplate(await listGameTemplates(ctx.templatesRoot), templateId, project.metadata?.gameSetup);
      const projectDir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata);
      await mkdir(projectDir, { recursive: true });
      if (await folderHoldsExistingWork(projectDir)) {
        return http.sendApiError(res, 409, 'PROJECT_NOT_EMPTY', 'This project already holds files, so a starter would overwrite them');
      }
      const files = await copyGameTemplateInto(ctx.templatesRoot, template, projectDir, project.metadata?.gameSetup, ctx.sdkRoot);
      if (templateId === 'phaser3-vite' && project.metadata?.gamePlan?.visualTarget) {
        await seedVisualInventory(projectDir, project.metadata.gamePlan.visualTarget, project.metadata.gameSetup);
      }
      const config = await readAppConfig(ctx.paths.RUNTIME_DATA_DIR);
      const profile = detectEngineProfile(projectDir, { enginePaths: config.gameEnginePaths ?? {} });
      const latest = store.get(id);
      if (latest?.metadata) store.update(id, { metadata: { ...latest.metadata, templateId, engineProfile: profile } });
      const body: GameScaffoldResponse = { templateId, engine: profile.engine, projectDir, files };
      return res.json(body);
    } catch (error) {
      const status = error instanceof GameTemplateError && error.reasonCode === 'TEMPLATE_NOT_FOUND' ? 404 : 400;
      return http.sendApiError(res, status, gameTemplateErrorCode(error), error instanceof Error ? error.message : String(error));
    }
  });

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
