/**
 * The lean experiment (docs/prompt-composition.md, "The lean experiment"): the same games with fewer rules,
 * to see whether the normal ones hold a strong model back. Off unless whoever starts the daemon sets this.
 */
export const LEAN_PROMPT_ENV_VAR = 'PIXO_LEAN_PROMPT';

/** The user's own coding agents. The hosted agent and OpenCode with a key can run any model, and a smaller one needs the detailed rules. */
const LEAN_AGENTS: ReadonlySet<string> = new Set(['codex', 'claude', 'antigravity']);

export function runUsesLeanPrompt(agentId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LEAN_PROMPT_ENV_VAR]?.trim() === '1' && LEAN_AGENTS.has(agentId ?? '');
}
