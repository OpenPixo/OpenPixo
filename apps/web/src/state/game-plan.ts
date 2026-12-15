import type { GamePlanResponse, ApproveGamePlanRequest, ApproveGamePlanResponse, StartNextStageConversationRequest, StartNextStageConversationResponse } from '@openpixo/contracts';
import { userApprovalHeaders } from '../providers/user-approval';
import type { Project } from '../types';

/** The user approves a new game's plan; same endpoint as `pixo game plan approve`. */
export async function approveGamePlan(projectId: string, proposal: ApproveGamePlanRequest['proposal']): Promise<Project> {
  const request: ApproveGamePlanRequest = { proposal };
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/game-plan/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...await userApprovalHeaders('game-plan-approve', projectId) },
    body: JSON.stringify(request),
  });
  const body = await response.json() as ApproveGamePlanResponse & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `Approving the plan failed (${response.status})`);
  return body.project as Project;
}

/**
 * The next build stage in a fresh conversation of this project; same endpoint as
 * `pixo game plan next-stage`. The response's `firstMessage` is sent there as the first turn.
 */
export async function startNextStageConversation(projectId: string, fromConversationId: string, locale?: string): Promise<StartNextStageConversationResponse> {
  const request: StartNextStageConversationRequest = { fromConversationId, ...(locale ? { locale } : {}) };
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
