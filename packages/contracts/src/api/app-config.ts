

import type { FirstRunGuidePrefs } from './first-run-guide.js';

export interface AgentModelPrefs {
  model?: string;
  reasoning?: string;
  serviceTier?: string;
  /** Effort last chosen for each model, restored when the user switches back to it. */
  reasoningByModel?: Record<string, string>;
}

export type AgentCliEnvPrefs = Record<string, Record<string, string>>;
export type AgentCliEnvIntentPrefs = Record<string, { apiKeyOverride?: boolean }>;
export type AgentApprovalMode = 'in-app' | 'skip';
export type AgentApprovalModes = Record<string, AgentApprovalMode>;

export interface TelemetryPrefs {
  metrics?: boolean;
}



export interface ProjectLocationPrefs {
  id: string;
  name: string;
  path: string;
}

export interface GameEnginePaths {
  godot?: string;
  unity?: string;
  cocosCreator?: string;
}

/**
 * Whether the user has made a game before: asked once, on their first new
 * game, and changeable in Settings. A first-timer (`first`) is offered only 2D
 * perspectives and the Phaser and Godot starters.
 */
export const GAME_EXPERIENCE_LEVELS = ['first', 'some', 'experienced'] as const;
export type GameExperience = (typeof GAME_EXPERIENCE_LEVELS)[number];

export function isGameExperience(value: unknown): value is GameExperience {
  return typeof value === 'string' && (GAME_EXPERIENCE_LEVELS as readonly string[]).includes(value);
}

export interface AppConfigPrefs {
  /** Optional executable paths; empty entries use PATH discovery. */
  gameEnginePaths?: GameEnginePaths;
  onboardingCompleted?: boolean;
  /** Asked on the first new game. Absent or null: not asked yet. */
  gameExperience?: GameExperience | null;
  /** The first-login walkthrough. Absent: never offered on this installation; null clears it. */
  firstRunGuide?: FirstRunGuidePrefs | null;
  agentId?: string | null;
  agentModels?: Record<string, AgentModelPrefs>;
  /**
   * The image model the agent makes art with, whichever agent runs. Absent means
   * automatic. A pick that cannot run in a run falls back to automatic, and the
   * agent is told so it can say it. Ids come from `GET /api/media/agent-image-models`.
   */
  agentImageModel?: string;
  /** Unconfigured Claude runs use in-app approval. */
  agentApprovalModes?: AgentApprovalModes;
  agentCliEnv?: AgentCliEnvPrefs;
  agentCliEnvIntent?: AgentCliEnvIntentPrefs;
  skillId?: string | null;
  disabledSkills?: string[];
  installationId?: string | null;
  telemetry?: TelemetryPrefs;
  /**
   * Unix-millis timestamp of when the user resolved the first-run privacy
   * consent surface (Share or Decline). Set on first decision and on
   * subsequent toggles in Settings → Privacy. Independent of
   * installationId so that "Delete my data" can rotate the id without
   * re-popping the consent banner.
   */
  privacyDecisionAt?: number | null;
  allowSilentUpdates?: boolean;

  customInstructions?: string | null;
  /** External project library roots. The daemon adds its built-in .pixo/projects location at read time. */
  projectLocations?: ProjectLocationPrefs[];
  /** Project location id used for new projects when the create request does not choose one explicitly. */
  defaultProjectLocationId?: string | null;
  /**
   * Most-recently-used local working directories the user granted the agent
   * read access to (via the Home composer's working-directory picker). These
   * become a new project's `metadata.linkedDirs` — the agent perceives them
   * through `--add-dir`; they are NOT imported into Design Files. Stored
   * most-recent-first and capped by the daemon.
   */
  recentLinkedDirs?: string[];
}

export interface AppConfigResponse {
  config: AppConfigPrefs;
}

export type UpdateAppConfigRequest = Partial<AppConfigPrefs>;

/** Absent, null, an empty object and an empty list all leave a setting unset. */
function isUnsetPref(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

function samePref(a: unknown, b: unknown): boolean {
  if (isUnsetPref(a) && isUnsetPref(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => samePref(item, b[index]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
    return Object.keys({ ...left, ...right }).every(key => samePref(left[key], right[key]));
  }
  return a === b;
}

/**
 * Whether `PUT /api/app-config` with `write` would change what `GET` returned
 * as `held`. The daemon merges key by key, so a key the write leaves out
 * changes nothing. Outside the desktop app each write opens a system dialog,
 * so a write that changes nothing is not sent.
 */
export function appConfigWriteChanges(
  write: { [Key in keyof AppConfigPrefs]?: AppConfigPrefs[Key] | undefined },
  held: AppConfigPrefs,
): boolean {
  const next = write as Record<string, unknown>, current = held as Record<string, unknown>;
  return Object.keys(next).some(key => next[key] !== undefined && !samePref(next[key], current[key]));
}

/** Response body for `GET /api/recent-dirs` — recent working directories
 *  pruned to those that still exist on disk, most-recent-first. */
export interface RecentLinkedDirsResponse {
  dirs: string[];
}
