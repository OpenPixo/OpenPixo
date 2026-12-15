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

/** The longest approved plan the daemon records; a plan is meant to be short. */
export const GAME_PLAN_RECORD_MAX_CHARS = 8000;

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

/** Preserve the exact turn for optimistic concurrency. A heading alone may be a partial reply. */
export function gamePlanProposal(turn: {
  id: string; content: string; role: string; runStatus?: string | null | undefined; resultDeliveryState?: string | null | undefined;
} | null | undefined): (PlanProposal & { stageCount: number; visualTarget?: string }) | null {
  if (!turn?.id || turn.role !== 'assistant' || turn.runStatus !== 'succeeded' ||
    (turn.resultDeliveryState && turn.resultDeliveryState !== 'delivered') ||
    !turn.content || turn.content.length > GAME_PLAN_RECORD_MAX_CHARS || /<question-form\b/iu.test(turn.content)) return null;
  const content = turn.content.replace(/<pixo-title>[\s\S]*?<\/pixo-title>|<pixo-[a-z-]+\b[^>]*\/>/giu, '').trim();
  const lines = content.split(/\r?\n/u).map(line => line.trim().replace(/^(?:#{1,6}\s*|[-*]\s+)?(?:\*\*)?/u, '').replace(/\*\*$/u, '').trim());
  if (!/^(?:step\s+4\s+of\s+5\b|第\s*4\s*步\s*[/／]\s*共\s*5\s*步)/iu.test(lines[0] ?? '') ||
      !/^(?:ready for approval\.|等待批准。)$/iu.test(lines[lines.length - 1] ?? '')) return null;
  const stages = lines.map(line => /^(?:stage\s+|阶段\s*)(\d+)(?:\s*(?:of\s+|[/／]\s*(?:共\s*)?)(\d+))?\s*[:：]\s*\S/iu.exec(line)).filter(m => !!m);
  if (stages.length < 3 || stages.length > 6 || stages.some((m, i) => Number(m[1]) !== i + 1 ||
    (m[2] !== undefined && Number(m[2]) !== stages.length))) return null;
  const visualTarget = approvedVisualTarget(content);
  if (gameVisualTargetLines(content).length && !visualTarget) return null;
  return { messageId: turn.id, content: turn.content, stageCount: stages.length, ...(visualTarget ? { visualTarget } : {}) };
}

/** GET /api/projects/:id/game-plan. Only complete proposals are offered for review. */
export interface GamePlanResponse {
  plan: GamePlanState | null;
  proposal?: GamePlanProposal;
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
