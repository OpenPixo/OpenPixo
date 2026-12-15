import type { AgentInfo, AppConfig } from '../types';
import { OPENPIXO_AGENT_ID, RETAINED_AGENT_IDS } from '@openpixo/contracts';


const KEPT_AGENT_IDS = new Set<string>(RETAINED_AGENT_IDS);

export function isVisibleLocalCliAgent(agent: Pick<AgentInfo, 'id'>): boolean {
  return agent.id !== 'byok-opencode' && agent.id !== OPENPIXO_AGENT_ID;
}

/**
 * How many detected agents the picker will actually present as usable.
 *
 * Counting the raw detection list instead would include agents that are
 * deliberately hidden from the UI, so a rescan could announce more CLIs than
 * the list beneath it ever renders — "3 available" above a list of two.
 */
export function availableVisibleAgentCount(agents: AgentInfo[]): number {
  return agents.filter((agent) => isVisibleLocalCliAgent(agent) && agent.available)
    .length;
}

/**
 * Whether no AI is saved yet. The hidden API-key runtime without a key counts as
 * none: it cannot answer, and versions before 1.0.12 saved it for someone who
 * finished setup without an AI, so buying credits later left them without one.
 */
export function needsAgentPick(config: Pick<AppConfig, 'mode' | 'agentId' | 'apiKey'>): boolean {
  if (!config.agentId) return true;
  return config.mode === 'daemon' && config.agentId === 'byok-opencode' && !config.apiKey.trim();
}

/** The AI to save for someone who has none: one that is signed in before one that is not, Codex first. */
export function pickAvailableAgentId(agents: readonly AgentInfo[]): string | null {
  const visible = agents.filter((agent) => agent.available && isVisibleLocalCliAgent(agent));
  const ready = visible.filter((agent) => agent.authStatus !== 'missing');
  // Backfill a preference even before the account probe completes. A bundled
  // credits runtime is a fallback choice, never proof of a local CLI or funds.
  const hosted = agents.find((agent) => agent.available && agent.id === OPENPIXO_AGENT_ID);
  if (!ready.length && hosted) return hosted.id;
  const pool = ready.length ? ready : visible;
  return (pool.find((agent) => agent.id === 'codex') ?? pool[0])?.id ?? null;
}

/** Resolve retired saved IDs without rewriting the user's stored preference. */
export function resolveAvailableAgentId(
  savedId: string | null | undefined,
  agents: readonly AgentInfo[],
): string | null {
  // A kept CLI can be temporarily unavailable; retain its selected state so
  // the usual installation/authentication guidance remains reachable.
  if (savedId && (KEPT_AGENT_IDS.has(savedId) || agents.some((agent) => agent.id === savedId))) return savedId;
  return ['codex', 'claude', 'opencode'].find(
    (id) => agents.some((agent) => agent.id === id && agent.available),
  ) ?? agents.find((agent) => agent.available && isVisibleLocalCliAgent(agent))?.id ?? null;
}
