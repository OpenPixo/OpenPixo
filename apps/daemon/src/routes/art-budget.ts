import type { Express, Request, Response } from 'express';
import {
  ART_APPROVAL_OVER_BUDGET,
  ART_BUDGET_OVER_BALANCE,
  gamePlanIsPending,
  parseArtApprovalCredits,
  parseArtBudgetCredits,
  parseArtSpendingMode,
  suggestedArtBudgetCredits,
  type ArtBudgetAccountFacts,
  type ArtBudgetResponse,
  type OpenPixoCreditsSummary,
  type OpenPixoGenerationServicesResponse,
} from '@openpixo/contracts';
import { accountError } from '../account/errors.js';
import { getProject } from '../db.js';
import type { ArtBudgetLedger } from '../game/art-budget.js';
import { picksHostedImages } from '../game/media-contract.js';
import { bearerTokenFromRequest, isAgentToken } from '../http/tool-request-auth.js';
import { requireUserApproval, sendRunStarted, UNSIGNED_WHILE_RUNNING_MESSAGE, type UserApproval } from '../http/user-approval.js';
import type { RouteDeps } from '../server-context.js';
import { toolTokenRegistry } from '../tool-tokens.js';

const IMAGE_SERVICE = 'openpixo-image';
/** The UI re-reads this while a run makes art; a hint on a page need not hit the cloud each time. */
const BALANCE_TTL_MS = 30_000;
const SERVICES_TTL_MS = 5 * 60_000;

/** What the dedicated budget routes need. */
export interface ArtBudgetDeps {
  ledger: ArtBudgetLedger;
  account: {
    hasSession(): Promise<boolean>;
    balance(): Promise<OpenPixoCreditsSummary>;
    generationServices(): Promise<OpenPixoGenerationServicesResponse>;
    /** Says when this daemon moved the balance; absent in tests that do not need it. */
    onCreditsChanged?(listener: () => void): () => void;
  };
  /** True while the project has an active run; an agent's shell only exists during one. */
  isProjectBusy: (projectId: string) => boolean;
}

const RUN_ACTIVE_MESSAGE = 'The art budget can be changed when the current run has ended';

export type ArtBudgetSetOutcome =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string };

/**
 * Sets a budget for a request the guard already took for the user's (`requireUserApproval`).
 * Also waits while this project has a run, so the limit never moves under a run that spends it.
 * Only a raise asks the cloud: lowering or clearing must work signed out and offline.
 * The balance read is awaited, so a run that started meanwhile is checked for again, and an
 * unsigned approval is checked again with it.
 */
export async function setArtBudgetForUser(deps: ArtBudgetDeps, projectId: string, credits: number, approval: Pick<UserApproval, 'stillHolds'>, phaseMatches?: () => boolean): Promise<ArtBudgetSetOutcome> {
  const runActive: ArtBudgetSetOutcome = { ok: false, status: 409, code: 'RUN_ACTIVE', message: RUN_ACTIVE_MESSAGE };
  if (deps.isProjectBusy(projectId)) return runActive;
  const current = deps.ledger.read(projectId);
  if (credits > (current?.limitCredits ?? 0)) {
    let summary: OpenPixoCreditsSummary;
    try {
      summary = await deps.account.balance();
    } catch (error) {
      const failure = accountError(error);
      return { ok: false, status: failure.status, code: failure.code, message: failure.message };
    }
    const ceiling = (deps.ledger.read(projectId)?.usedCredits ?? 0) + summary.available;
    if (credits > ceiling) {
      return { ok: false, status: 400, code: ART_BUDGET_OVER_BALANCE, message: `The art budget cannot be more than your balance allows (${ceiling} credits).` };
    }
    if (deps.isProjectBusy(projectId)) return runActive;
  }
  if (!approval.stillHolds()) return { ok: false, status: 409, code: 'RUN_ACTIVE', message: UNSIGNED_WHILE_RUNNING_MESSAGE };
  if (phaseMatches && !phaseMatches()) return { ok: false, status: 409, code: 'ART_PHASE_CHANGED', message: 'The game plan changed. Check the budget again.' };
  deps.ledger.setLimit(projectId, credits);
  return { ok: true };
}

/**
 * Records the art card the user approved, for a request the guard already took for the
 * user's. Like the budget it waits while this project has a run, so an approval never
 * lands on a run that is already spending. It is at most what the budget has left,
 * which stays the hard limit.
 */
export function approveArtForUser(deps: Pick<ArtBudgetDeps, 'ledger' | 'isProjectBusy'>, projectId: string, credits: number): ArtBudgetSetOutcome {
  if (deps.isProjectBusy(projectId)) return { ok: false, status: 409, code: 'RUN_ACTIVE', message: RUN_ACTIVE_MESSAGE };
  const budget = deps.ledger.read(projectId);
  const left = budget?.remainingCredits ?? 0;
  if (credits > left) {
    return { ok: false, status: 409, code: ART_APPROVAL_OVER_BUDGET,
      message: `This art card asks for ${credits} credits and the art budget has ${left} left. Raise the budget or approve less.` };
  }
  deps.ledger.approve(projectId, credits);
  return { ok: true };
}

export interface RegisterArtBudgetRoutesDeps extends RouteDeps<'db' | 'http' | 'authorizeProjectRequest'>, ArtBudgetDeps {
  /** Own image tools connected on this machine. */
  readImageTools: () => Promise<readonly string[]>;
  /** The image model the user picked (`agentImageModel`), or undefined for automatic. */
  readAgentImageModel: () => Promise<string | undefined>;
}

/**
 * `GET` and `POST /api/projects/:id/art-budget`, and `POST .../art-budget/approve` for
 * an art card. Reading is open to the user and to an agent's token for its own
 * project; changing the budget or the spending mode and approving art are the
 * user's alone, see `setArtBudgetForUser` and `approveArtForUser`.
 */
export function registerArtBudgetRoutes(app: Express, ctx: RegisterArtBudgetRoutesDeps): void {
  const { http } = ctx;
  let balanceCache: { at: number; value: number } | null = null;
  let servicesCache: { at: number; value: number | null } | null = null;
  // A redeemed code has to show at once: the art card stops asking for a top-up.
  ctx.account.onCreditsChanged?.(() => { balanceCache = null; });

  async function accountFacts(projectId: string): Promise<ArtBudgetAccountFacts> {
    const signedIn = await ctx.account.hasSession().catch(() => false);
    if (!signedIn) balanceCache = null;
    const now = Date.now();
    if (signedIn && (!balanceCache || now - balanceCache.at > BALANCE_TTL_MS)) {
      const value = await ctx.account.balance().then(summary => summary.available).catch(() => null);
      balanceCache = value === null ? null : { at: now, value };
    }
    if (!servicesCache || now - servicesCache.at > SERVICES_TTL_MS) {
      const value = await ctx.account.generationServices()
        .then(catalogue => catalogue.services.find(service => service.id === IMAGE_SERVICE)?.credits ?? null)
        .catch(() => null);
      servicesCache = value === null ? null : { at: now, value };
    }
    const availableCredits = signedIn && balanceCache ? balanceCache.value : null;
    return { signedIn, availableCredits, imageCredits: servicesCache?.value ?? null,
      maxCredits: availableCredits === null ? null : (ctx.ledger.read(projectId)?.usedCredits ?? 0) + availableCredits };
  }

  /** Everything the user's own surfaces show. */
  async function userState(id: string): Promise<ArtBudgetResponse> {
    const account = await accountFacts(id);
    const ownImageTool = (await ctx.readImageTools().catch(() => [])).length > 0;
    const creditsChosen = picksHostedImages(await ctx.readAgentImageModel().catch(() => undefined));
    return { ...ledgerState(id), account, ownImageTool, creditsChosen,
      suggestedCredits: suggestedArtBudgetCredits(account.availableCredits, ownImageTool && !creditsChosen) };
  }

  const isPlanning = (id: string) => gamePlanIsPending(getProject(ctx.db, id)?.metadata);

  /** What an agent's token may read too: nothing about the account. */
  function ledgerState(id: string): ArtBudgetResponse {
    const plan = getProject(ctx.db, id)?.metadata?.gamePlan;
    return { planning: plan?.status === 'planning', ...(typeof plan?.approvedAt === 'number' && { planApprovedAt: plan.approvedAt }),
      budget: ctx.ledger.read(id), mode: ctx.ledger.readMode(id), approval: ctx.ledger.readApproval(id), runActive: ctx.isProjectBusy(id) };
  }

  /** The guards every change shares: the user's alone (`requireUserApproval`). */
  async function userMayChange(req: Request, res: Response, id: string, action: 'art-budget-change' | 'art-approve', refusal: string): Promise<UserApproval | null> {
    if (!getProject(ctx.db, id)) { http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found'); return null; }
    const approval = await requireUserApproval(req, res, http, { action, projectId: id, refusal });
    if (!approval) return null;
    return await ctx.authorizeProjectRequest(req, res, id, { mode: 'write', capability: 'writeFiles' }) ? approval : null;
  }

  /** A valid agent token, granted for this project. */
  function agentMayRead(req: Request, projectId: string): boolean {
    const validation = toolTokenRegistry.validate(bearerTokenFromRequest(req), { operation: 'media:generate' });
    return validation.ok && validation.grant.projectId === projectId;
  }

  app.get('/api/projects/:id/art-budget', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    if (!getProject(ctx.db, id)) return http.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
    res.setHeader('Cache-Control', 'no-store');
    if (isAgentToken(req)) {
      if (!agentMayRead(req, id)) return http.sendApiError(res, 403, 'FORBIDDEN', 'A valid token for this project is required');
      return res.json(ledgerState(id));
    }
    if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'read' })) return;
    return res.json(await userState(id));
  });

  app.post('/api/projects/:id/art-budget', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    const approval = await userMayChange(req, res, id, 'art-budget-change', 'Only the user can set the art budget');
    if (!approval) return;
    const expectedPlanning: unknown = req.body?.planning;
    if (expectedPlanning !== undefined && expectedPlanning !== isPlanning(id)) {
      return http.sendApiError(res, 409, 'ART_PHASE_CHANGED', 'The game plan changed. Check the budget again.');
    }
    const { credits: rawCredits, mode: rawMode } = (req.body ?? {}) as { credits?: unknown; mode?: unknown };
    if (rawCredits === undefined && rawMode === undefined) return http.sendApiError(res, 400, 'BAD_REQUEST', 'credits or mode is required');
    const credits = rawCredits === undefined ? undefined : parseArtBudgetCredits(rawCredits);
    if (credits === null) return http.sendApiError(res, 400, 'BAD_REQUEST', 'credits must be a whole number');
    const mode = rawMode === undefined ? undefined : parseArtSpendingMode(rawMode);
    if (mode === null) return http.sendApiError(res, 400, 'BAD_REQUEST', 'mode must be ask or auto');
    // A mode change waits for the run like a budget change: letting a run switch to auto would let it spend unasked.
    if (ctx.isProjectBusy(id)) return http.sendApiError(res, 409, 'RUN_ACTIVE', RUN_ACTIVE_MESSAGE);
    if (credits !== undefined) {
      const outcome = await setArtBudgetForUser(ctx, id, credits, approval, expectedPlanning === undefined ? undefined : () => expectedPlanning === isPlanning(id));
      if (!outcome.ok) return http.sendApiError(res, outcome.status, outcome.code, outcome.message);
      balanceCache = null;
    }
    if (mode !== undefined) {
      // Checked again: setting a raise awaited the balance, and a run may have started meanwhile.
      if (ctx.isProjectBusy(id)) return http.sendApiError(res, 409, 'RUN_ACTIVE', RUN_ACTIVE_MESSAGE);
      if (!approval.stillHolds()) { sendRunStarted(res); return; }
      ctx.ledger.setMode(id, mode);
    }
    return res.json(await userState(id));
  });

  app.post('/api/projects/:id/art-budget/approve', http.requireLocalDaemonRequest, async (req, res) => {
    const id = String(req.params.id);
    const startedPlanning = isPlanning(id);
    const approval = await userMayChange(req, res, id, 'art-approve', 'Only the user can approve art');
    if (!approval) return;
    if (!approval.stillHolds()) return sendRunStarted(res);
    const credits = parseArtApprovalCredits((req.body ?? {}).credits);
    if (credits === null) return http.sendApiError(res, 400, 'BAD_REQUEST', 'credits must be a whole number above 0');
    if (startedPlanning || isPlanning(id)) {
      return http.sendApiError(res, 409, 'GAME_PLAN_NOT_APPROVED', 'Planning images use the art budget directly. Approve build art separately after planning.');
    }
    const outcome = approveArtForUser(ctx, id, credits);
    if (!outcome.ok) return http.sendApiError(res, outcome.status, outcome.code, outcome.message);
    return res.json(await userState(id));
  });
}
