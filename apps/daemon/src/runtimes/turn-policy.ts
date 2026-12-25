/**
 * What one turn may do, worked out once, from the game's plan and the chat's mode.
 *
 * `server.ts` reads every answer from here and passes `readOnly` to the runtime
 * definitions, which turn it into their own flags, sandbox and environment.
 */
import type { AgentApprovalMode, ChatSessionMode } from '@openpixo/contracts';
import { CHAT_TOOL_OPERATIONS, type ToolOperation } from '../tool-tokens.js';
import { READ_ONLY_TURN_TOOL_OPERATIONS } from './read-only-turn.js';

export interface TurnPolicy {
  /**
   * `planning`: a new game before the user approved its plan.
   * `review`: Plan mode chosen for a chat, on a game that has no plan waiting.
   */
  kind: 'building' | 'planning' | 'review';
  /** The mode the prompt describes. */
  sessionMode: ChatSessionMode;
  /** The turn must not change the project, whatever the agent asks for. */
  readOnly: boolean;
  /** What the turn's tool token opens in the daemon. */
  toolOperations: readonly ToolOperation[];
  /** MCP servers from the settings, the run, the project and its engine, the project's own skills and the user's OpenCode config. */
  externalTools: boolean;
  /** Skills are copied into the project, and the agent gets its folders. */
  projectFolders: boolean;
  /** Notes about the art budget and the first screen, which only matter to a turn that makes something. */
  workNotes: boolean;
  /** Auto picks the planning model. A `/compact` summary is not one of the game's plan turns. */
  planModel: boolean;
  /** Stands in for the prompt's list of `pixo` commands. */
  toolPrompt: string | null;
  /** Stands in for the per-turn note about the game's plan. */
  modeNote: string | null;
}

const REVIEW_TOOL_PROMPT = '## Planning tools\nInspect project files with the structured plan tool (pixo_plan) when available. Its planEdit action is the one change this turn can make: it edits the approved plan when the user asks for that. No shell, external tools or other project changes.';
const PLANNING_TOOL_PROMPT = '## Planning tools\nUse only the structured plan tool (pixo_plan) for project inspection, concept images, style and look. Translate any CLI examples into its named actions. No shell or external tools. If the tool is unavailable, continue in chat and explain which samples or checks are missing.';
/** For a runtime that cannot load it. The game prompt's Art step says when the samples come. */
const PLANNING_PROMPT_WITHOUT_TOOL = '## Planning tools\nRead project files and reference images with your own read-only tools. No commands, no changes. Follow the Art step for samples.';
const REVIEW_MODE_NOTE = 'Plan mode: review only. Wait for the user to request execution.';

const isMode = (value: unknown): value is ChatSessionMode => value === 'chat' || value === 'design' || value === 'plan';

export function resolveTurnPolicy(input: {
  /** The game has a plan the user has not approved. It outranks any mode the client sent. */
  gamePlanPending: boolean;
  requestedMode?: unknown;
  conversationMode?: unknown;
  purpose?: unknown;
}): TurnPolicy {
  const { gamePlanPending } = input;
  const sessionMode = gamePlanPending ? 'plan'
    : [input.requestedMode, input.conversationMode].find(isMode) ?? 'design';
  const readOnly = sessionMode === 'plan';
  const kind = gamePlanPending ? 'planning' : readOnly ? 'review' : 'building';
  return {
    kind,
    sessionMode,
    readOnly,
    toolOperations: readOnly ? READ_ONLY_TURN_TOOL_OPERATIONS : CHAT_TOOL_OPERATIONS,
    externalTools: !readOnly,
    projectFolders: !readOnly,
    workNotes: kind !== 'review',
    planModel: kind === 'planning' && input.purpose !== 'compact',
    toolPrompt: kind === 'review' ? REVIEW_TOOL_PROMPT : kind === 'planning' ? PLANNING_TOOL_PROMPT : null,
    modeNote: kind === 'review' ? REVIEW_MODE_NOTE : null,
  };
}

/** The turn's `toolPrompt`, once the runtime is known to have the planning tool or not (`readOnlyTurnHasPlanTool`). */
export function turnToolPrompt(turn: Pick<TurnPolicy, 'kind' | 'toolPrompt'>, hasPlanTool: boolean): string | null {
  return turn.kind === 'planning' && !hasPlanTool ? PLANNING_PROMPT_WITHOUT_TOOL : turn.toolPrompt;
}

export interface TurnApproval {
  mode: AgentApprovalMode;
  /** The user expects to be asked, so say so when this Claude Code cannot ask. */
  warnWhenUnsupported: boolean;
  /** Antigravity is held to a read-only turn by its settings alone, so they must be verified first. */
  needsVerifiedSettings: boolean;
}

/**
 * Who answers the agent's permission requests. A read-only turn asks the user
 * nothing: Codex stays inside its read-only sandbox, and the host answers
 * Claude's requests itself, which it can only do through the tool token.
 */
export function resolveTurnApproval(turn: Pick<TurnPolicy, 'readOnly'>, input: {
  agentId: string;
  hasToolToken: boolean;
  /** The user's setting for this agent. */
  requested: AgentApprovalMode;
}): TurnApproval {
  const { agentId, requested } = input;
  const claudeCanAsk = agentId === 'claude' && input.hasToolToken;
  return {
    mode: turn.readOnly
      ? (claudeCanAsk ? 'in-app' : 'skip')
      : agentId === 'codex' || claudeCanAsk ? requested : 'skip',
    warnWhenUnsupported: !turn.readOnly && agentId === 'claude' && requested === 'in-app',
    needsVerifiedSettings: turn.readOnly && agentId === 'antigravity',
  };
}
