/**
 * Which agents work by the lean rules (docs/prompt-composition.md, "The lean rules"): the same approvals and
 * checks as the detailed ones, with the way there left to the model. `PIXO_LEAN_PROMPT=0` in the daemon's
 * environment gives every agent the detailed rules.
 */
export const LEAN_PROMPT_ENV_VAR = 'PIXO_LEAN_PROMPT';

/** The user's own coding agents. The hosted agent and OpenCode with a key can run any model, and a smaller one needs the detailed rules. */
const LEAN_AGENTS: ReadonlySet<string> = new Set(['codex', 'claude', 'antigravity']);

export function runUsesLeanPrompt(agentId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LEAN_PROMPT_ENV_VAR]?.trim() !== '0' && LEAN_AGENTS.has(agentId ?? '');
}
