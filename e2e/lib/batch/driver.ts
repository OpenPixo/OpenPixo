// Drives one OpenPixo daemon over its HTTP API: the same endpoints the web UI and
// the `pixo` CLI call. Nothing here touches the renderer.
import { randomUUID } from 'node:crypto';

import { splitOnQuestionForms, type GamePlanResponse, type PlanProposal, type QuestionForm } from '@openpixo/contracts';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string) { super(message); }
}

export async function api<T>(base: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) as Record<string, any> : {};
  if (!response.ok) throw new ApiError(response.status, json?.error?.code ?? null, `${init.method ?? 'GET'} ${path} → ${response.status} ${text.slice(0, 400)}`);
  return json as T;
}

/** What the onboarding screens set, in one call. */
export async function configure(base: string, codexBin: string, codexHome: string, model = { model: 'default', reasoning: 'low' }): Promise<void> {
  await api(base, '/api/app-config', { method: 'PUT', body: {
    agentId: 'codex', onboardingCompleted: true, privacyDecisionAt: Date.now(), skillId: null,
    agentModels: { codex: { ...model, reasoningByModel: { [model.model]: model.reasoning } } },
    agentCliEnv: { codex: { CODEX_BIN: codexBin, CODEX_HOME: codexHome } },
    telemetry: { metrics: false, content: false, artifactManifest: false },
  } });
}

export type CreatedGame = { projectId: string; conversationId: string; baseDir: string | null };

/** The setup dialog's create call (`pixo project create-game` is the CLI twin). */
export async function createGame(base: string, input: { templateId: string; parentDir: string; name: string; setup: unknown }): Promise<CreatedGame> {
  const created = await api<{ project: { id: string; metadata?: { baseDir?: string } }; conversationId: string }>(
    base, '/api/projects/game-from-template', { body: { ...input, createParent: true, ...(input.setup ? { setup: input.setup } : {}) } });
  return { projectId: created.project.id, conversationId: created.conversationId, baseDir: created.project.metadata?.baseDir ?? null };
}

export async function startTurn(base: string, game: { projectId: string; conversationId: string }, message: string): Promise<string> {
  const started = await api<{ runId: string }>(base, '/api/runs', { body: {
    projectId: game.projectId, conversationId: game.conversationId, agentId: 'codex', message,
    assistantMessageId: randomUUID(), userMessageId: randomUUID(), clientRequestId: randomUUID(),
  } });
  return started.runId;
}

export type RunOutcome = { runId: string; status: string; ms: number; events: Record<string, number> };

/** Follows the run's SSE stream until `end`, then reads the final status. No polling of page text. */
export async function waitForRun(base: string, runId: string, timeoutMs: number, onTick?: () => Promise<void>): Promise<RunOutcome> {
  const started = Date.now();
  const counts: Record<string, number> = {};
  const response = await fetch(`${base}/api/runs/${encodeURIComponent(runId)}/events`, {
    headers: { accept: 'text/event-stream' }, signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok || !response.body) throw new ApiError(response.status, null, `run events ${runId} → ${response.status}`);
  const decoder = new TextDecoder();
  let buffer = '';
  let ended = false;
  let ticking = false;
  const timer = onTick ? setInterval(() => {
    if (ticking) return;
    ticking = true;
    onTick().catch(() => undefined).finally(() => { ticking = false; });
  }, 3000) : null;
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      let split: number;
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const event = /^event: (.*)$/m.exec(frame)?.[1] ?? 'message';
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        let type = event;
        if (event === 'agent' && data) { try { type = `agent:${String(JSON.parse(data).type)}`; } catch { /* keep the SSE name */ } }
        counts[type] = (counts[type] ?? 0) + 1;
        if (event === 'end') ended = true;
      }
      if (ended) break;
    }
  } finally {
    if (timer) clearInterval(timer);
  }
  const status = await api<{ status: string }>(base, `/api/runs/${encodeURIComponent(runId)}`);
  return { runId, status: status.status, ms: Date.now() - started, events: counts };
}

export type Message = { id: string; role: string; content: string; runStatus?: string | null };

export async function messages(base: string, game: { projectId: string; conversationId: string }): Promise<Message[]> {
  const body = await api<{ messages: Message[] }>(base, `/api/projects/${game.projectId}/conversations/${game.conversationId}/messages`);
  return body.messages;
}

/** The `<question-form>` blocks of an agent message, parsed as the chat parses them. */
export function questionForms(text: string): QuestionForm[] {
  return splitOnQuestionForms(text).flatMap(segment => (segment.kind === 'form' ? [segment.form] : []));
}

export async function reviewPlan(base: string, projectId: string): Promise<GamePlanResponse> {
  return api<GamePlanResponse>(base, `/api/projects/${encodeURIComponent(projectId)}/game-plan`);
}

/** Exact turn for an offline replay or a plan the operator has reviewed. The daemon still checks user authority. */
export async function approvePlan(base: string, projectId: string, { messageId, content }: PlanProposal): Promise<{ status: string }> {
  const body = await api<{ plan: { status: string } }>(base, `/api/projects/${encodeURIComponent(projectId)}/game-plan/approve`, {
    body: { proposal: { messageId, content } },
  });
  return body.plan;
}

export async function approveReviewedPlan(base: string, projectId: string, revision: string): Promise<{ status: string }> {
  const { plan, proposal } = await reviewPlan(base, projectId);
  if (plan?.status !== 'planning' || !/^[a-f0-9]{64}$/iu.test(revision) || proposal?.revision !== revision.toLowerCase()) {
    throw new Error('The reviewed proposal is no longer available. Review the plan again.');
  }
  return approvePlan(base, projectId, proposal);
}

/** The plan bar's "next stage in a new conversation"; `locale` is the UI language the web sends. */
export async function nextStageConversation(base: string, projectId: string, fromConversationId: string, locale: string): Promise<{ conversationId: string; firstMessage: string }> {
  const body = await api<{ conversation: { id: string }; firstMessage: string }>(
    base, `/api/projects/${projectId}/game-plan/next-stage-conversation`, { body: { fromConversationId, locale } });
  return { conversationId: body.conversation.id, firstMessage: body.firstMessage };
}

export type GamePlan = { status: string; approvedAt?: number } | null;

export async function gamePlan(base: string, projectId: string): Promise<GamePlan> {
  return (await reviewPlan(base, projectId)).plan;
}

export type ApprovalRequest = { requestId: string; method: string; command: string | null; reason: string | null; cwd: string | null; paths?: string[]; status?: string };

/** A running Codex turn's permission requests, as the chat's approval card lists them. */
export async function pendingApprovals(base: string, runId: string): Promise<ApprovalRequest[]> {
  const body = await api<{ approvals: ApprovalRequest[] }>(base, `/api/runs/${encodeURIComponent(runId)}/approvals`);
  return body.approvals.filter(request => !request.status || request.status === 'pending');
}

export async function respondApproval(base: string, runId: string, requestId: string, decision: 'accept' | 'decline'): Promise<void> {
  await api(base, `/api/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(requestId)}`, { body: { decision } });
}
