import path from 'node:path';
import type { ClaudeApprovalInput, ClaudeApprovalResult, McpServerConfig } from '@openpixo/contracts';
import { SKILLS_CWD_ALIAS, skillCwdAliasSegment } from '../cwd-aliases.js';
import { CODEX_APP_SERVER_STREAM_FORMAT } from './defs/codex.js';
import type { RuntimeAgentDef } from './types.js';

export const READ_ONLY_TURN_MESSAGE = 'OpenPixo keeps this project read-only until the user approves the plan. Use the plan tool for project files, styles and concept images when available. No shell commands can run.';

export const READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS = [
  'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Agent', 'Task',
] as const;

/** Required by the host planning tool. The daemon checks the project, budget and phase again. */
export const READ_ONLY_TURN_TOOL_OPERATIONS = [
  'approvals:request', 'project:next-steps:read', 'game:plan:edit', 'game:tuning:read', 'game:content:read', 'checkpoint:read',
  'style:read', 'style:write', 'asset:read', 'image:look', 'cloud:tool', 'media:generate', 'deliverable-syntax:check',
] as const;

/** Never ask a user to grant broad execution on an otherwise read-only turn. */
export function readOnlyTurnClaudeDecision(payload: ClaudeApprovalInput): ClaudeApprovalResult {
  return payload.tool_name === 'mcp__pixo_plan__plan' || payload.tool_name === 'TodoWrite'
    ? { behavior: 'allow', updatedInput: payload.input }
    : { behavior: 'deny', message: READ_ONLY_TURN_MESSAGE };
}

// No command-text checker can constrain shell expansion or user-defined commands.
// Keep the shell disabled with and without the optional OpenCode guard plugin.
export const OPEN_CODE_PLAN_PERMISSIONS = {
  '*': 'deny', edit: 'deny', bash: 'deny', skill: 'deny', external_directory: 'deny',
  todowrite: 'allow', pixo_plan_plan: 'allow',
} as const;

export function readOnlyTurnOpenCodeConfig(extraConfig: Record<string, unknown> = {}): Record<string, unknown> {
  const config = { ...extraConfig };
  delete config.plugin;
  delete config.mcp;
  return {
    ...config,
    snapshot: false,
    permission: { ...OPEN_CODE_PLAN_PERMISSIONS },
  };
}

/**
 * Whether a read-only turn gets the run-scoped `pixo_plan` server, which the host
 * injects through a runtime's extension injector. Antigravity has none: agy reads MCP
 * servers only from config files, and its deny rules cannot spare one server, so its
 * Plan turns keep every MCP call denied (docs/agent-adapters.md). The planning prompt
 * reads the same answer, so it never promises a tool the turn lacks.
 */
export function readOnlyTurnHasPlanTool(input: {
  def: Pick<RuntimeAgentDef, 'id' | 'extensionInjector' | 'streamFormat'>;
  toolToken: string | null | undefined; cwd: string | null | undefined; projectId: string | null | undefined;
}): boolean {
  const { def } = input;
  return Boolean(def.extensionInjector && input.toolToken && input.cwd && input.projectId)
    && (def.id !== 'codex' || def.streamFormat === CODEX_APP_SERVER_STREAM_FORMAT);
}

export const PLAN_MCP_SERVER_ID = 'pixo_plan';
/** Its name inside codex, where `codexProjectMcpConfig` prefixes every server the host adds. */
export const PLAN_CODEX_MCP_SERVER = `openpixo_${PLAN_MCP_SERVER_ID}`;

/**
 * Codex refuses an MCP call that needs approval when the approval policy is
 * `never`, as on every Plan turn, so the host's own plan tool is pre-approved.
 * Claude and OpenCode allow it through their own rules above.
 */
export const PLAN_CODEX_APPROVED_TOOLS: Readonly<Record<string, readonly string[]>> = { [PLAN_MCP_SERVER_ID]: ['plan'] };

/**
 * A read-only turn writes nothing into the game, so its skills are not copied there. The prompt still
 * lists each one under the path its copy would have, and the planning tool opens the installed file.
 */
export function planSkillPaths(skillDirs: readonly string[]): Map<string, string> {
  return new Map(skillDirs.map(dir => [dir, `${SKILLS_CWD_ALIAS}/${skillCwdAliasSegment(dir)}`]));
}

/** The folders behind `planSkillPaths`, for the run's private files: a long list does not fit an environment variable. */
export function planSkillsFile(runScratchDir: string, skillDirs: readonly string[]): { path: string; content: string } {
  return {
    path: path.join(runScratchDir, 'plan-skills.json'),
    content: JSON.stringify(Object.fromEntries(skillDirs.map(dir => [skillCwdAliasSegment(dir), dir]))),
  };
}

/** Plan mode cannot inherit any project, session, or global MCP definitions. */
export function planMcpServers(input: {
  cli: string; dataDir: string; daemonUrl: string; project: string; projectId: string; token: string; skillsFile: string;
}): McpServerConfig[] {
  return [{
    id: PLAN_MCP_SERVER_ID, enabled: true, transport: 'stdio',
    command: process.execPath, args: [input.cli, 'mcp', 'plan'],
    env: {
      PIXO_DAEMON_URL: input.daemonUrl, PIXO_TOOL_TOKEN: input.token,
      PIXO_PROJECT_ID: input.projectId, PIXO_PROJECT_DIR: input.project,
      PIXO_DATA_DIR: input.dataDir, PIXO_PLAN_SKILLS: input.skillsFile, ELECTRON_RUN_AS_NODE: '1',
    },
  }];
}

/** Only the structured handlers receive the grant. Avoid Windows case aliases. */
export function restrictPlanningEnv(env: NodeJS.ProcessEnv, openCodeScratchDir?: string): void {
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'PIXO_TOOL_TOKEN') delete env[key];
    if (openCodeScratchDir && key !== 'OPENCODE_CONFIG_CONTENT'
      && /^(?:OPENCODE_(?:CONFIG(?:_DIR|_CONTENT)?|PERMISSION|DISABLE_PROJECT_CONFIG|DISABLE_EXTERNAL_SKILLS|DISABLE_CLAUDE_CODE)|XDG_CONFIG_HOME)$/iu.test(key)) {
      delete env[key];
    }
  }
  if (openCodeScratchDir) {
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true';
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = 'true';
    env.OPENCODE_DISABLE_CLAUDE_CODE = 'true';
    env.XDG_CONFIG_HOME = openCodeScratchDir;
  }
}
