import type {
  ApproveGamePlanRequest,
  ApproveGamePlanResponse,
  DecideGamePlanChangeRequest,
  GameMomentsResponse,
  GamePlanResponse,
  GamePlanView,
  GamePlanViewResponse,
  MarkGameStageRequest,
  ResolveGamePlanFileRequest,
  StartNextStageConversationRequest,
  StartNextStageConversationResponse,
} from '@openpixo/contracts';
import { fetchAsUser } from '../providers/user-approval';
import type { Project } from '../types';

/** The user approves a new game's plan; same endpoint as `pixo game plan approve`. */
export async function approveGamePlan(projectId: string, proposal: ApproveGamePlanRequest['proposal']): Promise<Project> {
  const request: ApproveGamePlanRequest = { proposal };
  const response = await fetchAsUser({ action: 'game-plan-approve', projectId }, `/api/projects/${encodeURIComponent(projectId)}/game-plan/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await response.json() as ApproveGamePlanResponse & { error?: { code?: string; message?: string } };
  if (!response.ok) {
    throw new GamePlanRequestError(body.error?.message ?? `Approving the plan failed (${response.status})`, response.status, body.error?.code ?? null);
  }
  return body.project as Project;
}

/**
 * The next build stage in a fresh conversation of this project; same endpoint as
 * `pixo game plan next-stage`. The response's `firstMessage` is sent there as the first turn.
 * `look`: for a fresh look at the stage that was just built instead.
 */
export async function startNextStageConversation(projectId: string, fromConversationId: string, locale?: string, look?: true): Promise<StartNextStageConversationResponse> {
  const request: StartNextStageConversationRequest = { fromConversationId, ...(locale ? { locale } : {}), ...(look ? { look } : {}) };
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/game-plan/next-stage-conversation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await response.json() as StartNextStageConversationResponse & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `Starting the next stage failed (${response.status})`);
  return body;
}

/** One check per candidate stage handoff. The daemon checks it again on submission. */
export async function fetchStageReview(projectId: string, conversationId: string, signal: AbortSignal) {
  const query = new URLSearchParams({ fromConversationId: conversationId });
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/game-plan?${query}`, { signal });
  if (!response.ok) throw new Error('Stage review unavailable');
  return (await response.json() as GamePlanResponse).stageReview;
}

/** A refusal from the plan's routes, with the daemon's error code for plain-words copy. */
export class GamePlanRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = 'GamePlanRequestError';
  }
}

/** The approved plan with its progress and changes. Null while planning, or without numbered stages. */
export async function fetchGamePlan(projectId: string, signal?: AbortSignal): Promise<GamePlanView | null> {
  const response = await fetch(planRoute(projectId), { cache: 'no-store', ...(signal ? { signal } : {}) });
  if (!response.ok) throw new Error(`Reading the plan failed (${response.status})`);
  return (await response.json() as GamePlanResponse).view ?? null;
}

/** What the plan promises for the stage at hand and no play test has seen; same endpoint as `pixo game moments`. */
export async function fetchUnseenMoments(projectId: string, signal: AbortSignal): Promise<string[]> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/game/moments`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`Reading the moments failed (${response.status})`);
  return (await response.json() as GameMomentsResponse).unseen ?? [];
}

/** The user's yes to a waiting change, or taking back one that is not built. */
export async function decideGamePlanChange(projectId: string, changeId: string, request: DecideGamePlanChangeRequest): Promise<GamePlanView> {
  return await changePlan(projectId, `/changes/${encodeURIComponent(changeId)}`, request);
}

/** The user marks a stage finished, or opens it again. */
export async function markGameStage(projectId: string, stageId: string, finished: boolean): Promise<GamePlanView> {
  const request: MarkGameStageRequest = { finished };
  return await changePlan(projectId, `/stages/${encodeURIComponent(stageId)}`, request);
}

/** What to do with a plan file edited outside a turn: use the edit the user saw (`hash`), or write the app's copy back. */
export async function resolveGamePlanFile(projectId: string, resolution: ResolveGamePlanFileRequest['resolution'], hash?: string | null): Promise<GamePlanView> {
  const request: ResolveGamePlanFileRequest = { resolution, ...(hash ? { hash } : {}) };
  return await changePlan(projectId, '/file', request);
}

function planRoute(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/game-plan`;
}

/** The user's own change: signed in the desktop app, confirmed in the system dialog elsewhere (`fetchAsUser`). */
async function changePlan(projectId: string, path: string, request: unknown): Promise<GamePlanView> {
  const response = await fetchAsUser({ action: 'game-plan-change', projectId }, `${planRoute(projectId)}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await response.json().catch(() => ({})) as Partial<GamePlanViewResponse> & { error?: { code?: string; message?: string } };
  if (!response.ok || !body.view) {
    throw new GamePlanRequestError(body.error?.message ?? `Changing the plan failed (${response.status})`, response.status, body.error?.code ?? null);
  }
  return body.view;
}
