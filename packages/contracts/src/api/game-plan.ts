// OpenPixo new-game plan: every new project is planned in chat (gameplay, art,
// engine, written plan) and the user approves the plan before work starts; it is
// then built one stage per turn. The state lives on `metadata.gamePlan`, is
// daemon-owned, and is absent on projects that never needed planning (an
// imported game, a project from before the rule).
import { approvedVisualTarget, gameVisualTargetLines, gameVisualTargetValue } from './game-visual.js';
import type { GamePlanView } from './game-plan-record.js';
import { plain, planInReply, withoutHostMarkers } from './game-plan-reply.js';
import type { GameEngineId, GameFirstScreenReview, GameTemplateSummary } from './game-project.js';
import { GAME_STAGE_MAX } from './game-stage.js';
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
  /** Where the project's files came from since its first starter for the approved plan, oldest first. An undo goes back by it. */
  starters?: GamePlanStarter[];
}

/** The starter a project has from `at` on. */
export interface GamePlanStarter {
  at: number;
  /** None while the project had no starter. */
  templateId?: string;
  /** What the plan said of the engine (`planEngineLines`) when this starter was copied in for it. */
  planned?: string;
  /** The run that copied it in, or whose copy an undo took back. None for the user's own. */
  runId?: string;
  /** The files that differ from the starter before it, by their path in the project. An undo moves them as one. */
  files?: string[];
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

/**
 * Why a reply that reads as a written plan cannot be approved. Before these were reported
 * the bar just stayed closed while the agent told the user to click approve (合兵守堤 run,
 * 2026-12-21: an 8324-character revision, and a target line naming the user's own
 * reference outside concept/). The bar and `pixo game plan` list every one, so the user
 * can ask the agent to fix them in one message.
 */
export type GamePlanProposalProblem =
  /** The reply is longer than the plan the daemon records. */
  | { code: 'too-long'; length: number; max: number }
  /** It ends waiting for approval but has no step 4 label. */
  | { code: 'heading' }
  /** It opens step 4 and lists stages but its last line is not the approval line. */
  | { code: 'ending' }
  /** No stage line, or more than a stage label can name. */
  | { code: 'stages'; found: number; max: number }
  /** A stage past the listed ones is written in a form the plan does not count. */
  | { code: 'stage-line'; line: string }
  /** The stage lines are not numbered 1, 2, 3… or name a different total. */
  | { code: 'stage-numbers' }
  /** More than one target line, or one whose path is not an image inside the project. */
  | { code: 'visual-target'; reason: 'several' | 'path'; target?: string };

type PlanTurn = {
  id: string; content: string; role: string; runStatus?: string | null | undefined; resultDeliveryState?: string | null | undefined;
};

export type GamePlanProposalCheck =
  | { proposal: PlanProposal & { stageCount: number; visualTarget?: string }; problems: [] }
  /** No problems: the turn is not a written plan at all (a question, a failed turn, another step). */
  | { proposal: null; problems: GamePlanProposalProblem[] };

const READY_LINE = /^(?:ready for approval\.|等待批准。)$/iu;

/**
 * The approvable proposal in a turn, or why a turn that reads as one is not. Preserve the
 * exact turn for optimistic concurrency. A heading alone may be a partial reply, and one stage
 * named under it an answer about that stage: a reply reads as a plan when it ends waiting for
 * approval, or opens step 4 and lists the stages from the first one on. In a form that is not
 * counted, such as a table, that can be an answer too, unless it names the approve button.
 *
 * The user decides how many stages the game has. The prompt recommends a count, and any
 * count a stage label can name is approvable.
 */
export function gamePlanProposalCheck(turn: PlanTurn | null | undefined): GamePlanProposalCheck {
  if (!turn?.id || turn.role !== 'assistant' || turn.runStatus !== 'succeeded' ||
    (turn.resultDeliveryState && turn.resultDeliveryState !== 'delivered') ||
    !turn.content || /<question-form\b/iu.test(turn.content)) return { proposal: null, problems: [] };
  const content = withoutHostMarkers(turn.content).trim();
  const { labelled, lines, stages, loose } = planInReply(content);
  const ending = READY_LINE.test(plain(content.slice(content.lastIndexOf('\n') + 1)));
  const named = new Set([...stages, ...loose].map(stage => stage.number));
  const button = Object.values(GAME_PLAN_APPROVE_LABELS).some(words => content.includes(words));
  if (!ending && !(labelled && named.has(1) && named.size > 1 && (stages.length || button))) return { proposal: null, problems: [] };
  const problems: GamePlanProposalProblem[] = [];
  if (turn.content.length > GAME_PLAN_RECORD_MAX_CHARS) problems.push({ code: 'too-long', length: turn.content.length, max: GAME_PLAN_RECORD_MAX_CHARS });
  if (!labelled) problems.push({ code: 'heading' });
  if (!ending) problems.push({ code: 'ending' });
  const unread = loose.find(stage => stage.line && stage.number > stages.length);
  if (stages.length <= GAME_STAGE_MAX && unread) problems.push({ code: 'stage-line', line: unread.line.slice(0, 200) });
  else if (stages.length < 1 || stages.length > GAME_STAGE_MAX) problems.push({ code: 'stages', found: stages.length, max: GAME_STAGE_MAX });
  else if (stages.some((stage, i) => stage.number !== i + 1 || (stage.total !== undefined && stage.total !== stages.length))) problems.push({ code: 'stage-numbers' });
  // A first try above the plan can have named the picture as well.
  const plan = lines.join('\n'), withTarget = gameVisualTargetLines(plan).length ? plan : content;
  const targetLines = gameVisualTargetLines(withTarget);
  const visualTarget = approvedVisualTarget(withTarget);
  if (targetLines.length && !visualTarget) {
    problems.push(targetLines.length > 1 ? { code: 'visual-target', reason: 'several' }
      : { code: 'visual-target', reason: 'path', target: gameVisualTargetValue(targetLines[0]!).slice(0, 200) });
  }
  if (problems.length) return { proposal: null, problems };
  return { proposal: { messageId: turn.id, content: turn.content, stageCount: stages.length, ...(visualTarget ? { visualTarget } : {}) }, problems: [] };
}

/** The approvable proposal in a turn, or null. See `gamePlanProposalCheck` for why one is not. */
export function gamePlanProposal(turn: PlanTurn | null | undefined): (PlanProposal & { stageCount: number; visualTarget?: string }) | null {
  return gamePlanProposalCheck(turn).proposal;
}

/** GET /api/projects/:id/game-plan. Only complete proposals are offered for review. */
export interface GamePlanResponse {
  plan: GamePlanState | null;
  /** Once approved: the plan as it reads now, with its progress and changes. Absent when the approved text has no numbered stages. */
  view?: GamePlanView;
  proposal?: GamePlanProposal;
  /** While planning: the latest reply reads as a written plan but cannot be approved, and why. */
  proposalProblems?: GamePlanProposalProblem[];
  /** Requested for a single turn when offering a conversation handoff. */
  stageReview?: { messageId: string; status: GameStageReview;
    /** For `needs-comparison`: the first screen's proof, and why it no longer counts. */
    firstScreen?: GameFirstScreenReview };
}

/** `needs-record`: the plan file does not say yet how the stage came out. */
export type GameStageReview = 'needs-replay' | 'needs-comparison' | 'needs-record' | 'ready';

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

export interface GamePlanArtStyle {
  id: string;
  title: string;
  prompt?: string | undefined;
  negativePrompt?: string | undefined;
}

/** What the game prompt needs about the plan; the daemon fills it per run. */
export interface GamePlanPromptInput {
  status: GamePlanStatus;
  engineOptions?: ReadonlyArray<GameEngineOption> | undefined;
  /** Installed art styles to offer while planning. The ones the user picked to compare also carry their style notes. */
  artStyles?: ReadonlyArray<GamePlanArtStyle> | undefined;
  /** The plan as this conversation first got it, or `GamePlanState.approvedPlan` when it has no plan file. */
  approvedPlan?: string | undefined;
  /** The approved plan as it stands, when `approvedPlan` may be an earlier copy. */
  planNow?: string | undefined;
  /** What the plan said of the engine when the project's starter was copied in for it (`GamePlanStarter.planned`). */
  settledEngine?: string | undefined;
  /** The approved plan is kept in the project as `GAME_PLAN_FILE`, and the turn note says how far it is. */
  planFile?: boolean | undefined;
}
