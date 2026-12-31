export type RunApprovalDecision = 'accept' | 'decline' | 'cancel';
export type RunApprovalStatus = 'pending' | 'timed-out' | 'stopped';
/** How long a request waits for the user. Then it counts as refused, and the agent goes on without that step. */
export const RUN_APPROVAL_TIMEOUT_MS = 10 * 60 * 1_000;

export interface RunApprovalRequest {
  id: string;
  runtime: string;
  tool: string;
  summary: string;
  createdAt: number;
  paths?: string[];
  command?: string | null;
  toolUseId?: string;
  status?: RunApprovalStatus;
  fromSubAgent?: boolean;
  /** Native Codex fields retained for existing clients. */
  requestId?: string;
  method?: string;
  reason?: string | null;
  cwd?: string | null;
  details?: string;
  availableDecisions?: RunApprovalDecision[];
}

/** The shells an agent CLI wraps a command in, by a name on PATH or where the system keeps them, never one lying in a project. */
const SHELL = /^"?(?:(?:[a-z]:(?:\\{1,2})windows(?:\\{1,2})system32(?:\\{1,2})windowspowershell(?:\\{1,2})v1\.0(?:\\{1,2})|[a-z]:(?:\\{1,2})program files(?:\\{1,2})powershell(?:\\{1,2})\d+(?:\\{1,2}))?(?:powershell|pwsh)(?:\.exe)?|(?:\/usr)?(?:\/bin\/)?(?:ba|z)?sh)"?(?:\s+-(?:noprofile|noninteractive))*\s+-(?:command|c|lc)\s+/iu;
const INSTALL_GAME_PACKAGES = /^(?:&\s*)?("?)\$(?:env:)?PIXO_NODE_BIN\1\s+("?)\$(?:env:)?PIXO_BIN\2\s+game\s+install-deps(?:\s+--json)?$/u;

/**
 * Whether a command is OpenPixo's own step that fetches a game's packages, and nothing besides. The card can then say in
 * plain words what it is for and what a no costs. Read strictly: anything else in the line, and it is a command like any other.
 */
export function installsGamePackages(command: string | null | undefined): boolean {
  const line = command?.trim() ?? '', shell = SHELL.exec(line)?.[0];
  const inner = shell ? line.slice(shell.length).trim().replace(/^'([^']*)'$/u, '$1').replace(/^"((?:[^"\\]|\\.)*)"$/u, (_, text: string) => text.replaceAll('\\"', '"').replaceAll('\\$', '$')) : line;
  return INSTALL_GAME_PACKAGES.test(inner);
}

export interface RunApprovalListResponse {
  approvals: RunApprovalRequest[];
  closed?: boolean;
}

export interface RunApprovalDecisionInput {
  decision: RunApprovalDecision;
}

export interface ClaudeApprovalInput {
  tool_name: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
  [key: string]: unknown;
}

export type ClaudeApprovalResult =
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string };
