// OpenPixo new-game plan: every new project is planned in chat (gameplay, art,
// engine, written plan) and the user approves the plan before work starts; it is
// then built one stage per turn. The state lives on `metadata.gamePlan`, is
// daemon-owned, and is absent on projects that never needed planning (an
// imported game, a project from before the rule).
import { approvedVisualTarget, gameVisualTargetLines } from './game-visual.js';
import type { GameEngineId, GameTemplateSummary } from './game-project.js';
import type { Project, ProjectMetadata } from './projects.js';

export const GAME_PLAN_STATUSES = ['planning', 'approved'] as const;
export type GamePlanStatus = (typeof GAME_PLAN_STATUSES)[number];

/**
 * The longest step 4 proposal that can be approved, and the most the daemon records of it.
 * The recorded plan sits in the cached part of every build turn's prompt, so a long plan
 * costs little; the limit only stops a runaway reply from riding along in every turn.
 * 8,000 refused an ordinary 8,700-character plan for a six-stage game (2026-12-16).
 */
export const GAME_PLAN_RECORD_MAX_CHARS = 16000;

/** The length the prompt asks a plan to stay well under, because the user reads all of it before approving. */
export const GAME_PLAN_TARGET_CHARS = 8000;

/** The complete sample game: it is already a game, so it has nothing to plan. */
export const GAME_SAMPLE_TEMPLATE_ID = 'phaser3-sample-platformer';

/** Project kinds that can be a game; a deck, brand or media project skips planning. */
export const GAME_PLAN_PROJECT_KINDS = ['other', 'prototype'] as const;

/** Wording of the approve button, in the prompt so the agent can point at it. */
export const GAME_PLAN_APPROVE_LABELS = {
  en: 'Approve plan and start building',
  'zh-CN': '批准计划，开始制作',
} as const;

export interface GamePlanState {
  status: GamePlanStatus;
  startedAt: number;
  approvedAt?: number;
  /** The chosen concept for plans approved with the visual review workflow. */
  visualTarget?: string;
  /** Concept images counted while planning. No longer written or read (no cap since 2026-11-20); older projects may still hold it. */
  conceptImages?: number;
  /**
   * The agent's last message before the user approved, recorded by the daemon at
   * approval so every build turn sees the plan, whatever the transcript keeps.
   */
  approvedPlan?: string;
  /** Fingerprint of the approved turn. Older plans may not have one. */
  approvedRevision?: string;
  /** Number of stages explicitly reviewed by the user. */
  stageCount?: number;
}

/** Whether work on this project must wait for the user to approve its plan. */
export function gamePlanIsPending(metadata: Pick<ProjectMetadata, 'gamePlan'> | null | undefined): boolean {
  return metadata?.gamePlan?.status === 'planning';
}

export interface PlanProposal {
  messageId: string;
  content: string;
}

export interface GamePlanProposal extends PlanProposal {
  revision: string;
  visualTarget?: string;
  stageCount: number;
}

/** The latest turn of a planning conversation, as the plan bar and the daemon read it. */
export interface GamePlanReviewTurn {
  id: string; content: string; role: string; runStatus?: string | null | undefined; resultDeliveryState?: string | null | undefined;
}

/** A finished, delivered assistant reply that asks no question: the only kind that can be a proposal. */
function settledReply(turn: GamePlanReviewTurn | null | undefined): turn is GamePlanReviewTurn {
  return !!turn?.id && turn.role === 'assistant' && turn.runStatus === 'succeeded' &&
    (!turn.resultDeliveryState || turn.resultDeliveryState === 'delivered') &&
    !!turn.content && !/<question-form\b/iu.test(turn.content);
}

/** The reply's text without host markers, one trimmed line each, markdown heading and emphasis removed. */
function proposalLines(content: string): { content: string; lines: string[] } {
  const text = content.replace(/<pixo-title>[\s\S]*?<\/pixo-title>|<pixo-[a-z-]+\b[^>]*\/>/giu, '').trim();
  const lines = text.split(/\r?\n/u).map(line => line.trim().replace(/^(?:#{1,6}\s*|[-*]\s+)?(?:\*\*)?/u, '').replace(/\*\*$/u, '').trim());
  return { content: text, lines };
}

/** Opens with the step 4 heading and ends with the approval line, as the prompt asks of a complete proposal. */
function framedAsProposal(lines: readonly string[]): boolean {
  return /^(?:step\s+4\s+of\s+5\b|第\s*4\s*步\s*[/／]\s*共\s*5\s*步)/iu.test(lines[0] ?? '') &&
    /^(?:ready for approval\.|等待批准。)$/iu.test(lines[lines.length - 1] ?? '');
}

/** Preserve the exact turn for optimistic concurrency. A heading alone may be a partial reply. */
export function gamePlanProposal(turn: GamePlanReviewTurn | null | undefined): (PlanProposal & { stageCount: number; visualTarget?: string }) | null {
  if (!settledReply(turn) || turn.content.length > GAME_PLAN_RECORD_MAX_CHARS) return null;
  const { content, lines } = proposalLines(turn.content);
  if (!framedAsProposal(lines)) return null;
  const stages = lines.map(line => /^(?:stage\s+|阶段\s*)(\d+)(?:\s*(?:of\s+|[/／]\s*(?:共\s*)?)(\d+))?\s*[:：]\s*\S/iu.exec(line)).filter(m => !!m);
  if (stages.length < 3 || stages.length > 6 || stages.some((m, i) => Number(m[1]) !== i + 1 ||
    (m[2] !== undefined && Number(m[2]) !== stages.length))) return null;
  const visualTarget = approvedVisualTarget(content);
  if (gameVisualTargetLines(content).length && !visualTarget) return null;
  return { messageId: turn.id, content: turn.content, stageCount: stages.length, ...(visualTarget ? { visualTarget } : {}) };
}

/** Why the latest reply, written as a complete proposal, is not offered for approval. */
export interface GamePlanProposalProblem {
  reason: 'too-long';
  /** Characters in the reply, as the limit counts them. */
  length: number;
  /** `GAME_PLAN_RECORD_MAX_CHARS`. */
  max: number;
}

/**
 * The reason a reply framed as a complete step 4 proposal gets no approve button, or null.
 * A proposal over the length the daemon records is never offered, and without a reason
 * the plan bar stayed closed while the agent told the user to press it: an 8,700-character
 * plan left the user with no way forward (2026-12-16). Whenever `gamePlanProposal` refuses
 * such a reply for its length, this names the length so the user can ask for a shorter one.
 */
export function gamePlanProposalProblem(turn: GamePlanReviewTurn | null | undefined): GamePlanProposalProblem | null {
  if (!settledReply(turn) || turn.content.length <= GAME_PLAN_RECORD_MAX_CHARS) return null;
  if (!framedAsProposal(proposalLines(turn.content).lines)) return null;
  return { reason: 'too-long', length: turn.content.length, max: GAME_PLAN_RECORD_MAX_CHARS };
}

/** GET /api/projects/:id/game-plan. Only complete proposals are offered for review. */
export interface GamePlanResponse {
  plan: GamePlanState | null;
  proposal?: GamePlanProposal;
  /** Set instead of `proposal` when the latest reply is a complete proposal that cannot be offered. */
  proposalProblem?: GamePlanProposalProblem;
  /** Requested for a single turn when offering a conversation handoff. */
  stageReview?: { messageId: string; status: GameStageReview };
}

export type GameStageReview = 'needs-replay' | 'needs-comparison' | 'ready';

/** POST /api/projects/:id/game-plan/approve. Art spending has a separate authorization. */
export interface ApproveGamePlanRequest {
  proposal: PlanProposal;
}

export interface ApproveGamePlanResponse {
  plan: GamePlanState;
  project: Project;
}

/** POST /api/projects/:id/game/scaffold: copies a starter into the project's own folder. */
export interface GameScaffoldRequest {
  templateId: string;
}

export interface GameScaffoldResponse {
  templateId: string;
  engine: GameEngineId;
  projectDir: string;
  /** Top-level entries the starter added. */
  files: string[];
}

/** One engine the agent may offer, with what this machine has for it. */
export interface GameEngineOption {
  engine: GameEngineId;
  name: string;
  /** Starter templates in `pixo game scaffold`; empty when the engine has none. */
  templates: Array<Pick<GameTemplateSummary, 'id' | 'name' | 'genres' | 'perspectives' | 'architecture'>>;
  /** False when a tool the engine needs was not found on this machine. */
  available: boolean;
  /** Tools the host could not find. */
  missingTools: string[];
}

/** What the game prompt needs about the plan; the daemon fills it per run. */
export interface GamePlanPromptInput {
  status: GamePlanStatus;
  engineOptions?: ReadonlyArray<GameEngineOption> | undefined;
  /** Installed art styles to offer while planning. */
  artStyles?: ReadonlyArray<{ id: string; title: string }> | undefined;
  /** `GamePlanState.approvedPlan`, once approved. */
  approvedPlan?: string | undefined;
}
