import type Database from 'better-sqlite3';
import {
  chooseOpenPixoAgentAutoModel, gamePlanStepOfReply, OPENPIXO_AGENT_AUTO_PLAN_MODEL, OPENPIXO_AGENT_AUTO_PLAN_TURNS_PER_GAME,
  OPENPIXO_AGENT_DEFAULT_MODEL, type OpenPixoAgentAutoChoice,
} from '@openpixo/contracts';
import type { AgentModelFallback } from './gateway.js';

/**
 * Auto, the hosted choice a user gets when they picked nothing: Flash for every turn
 * except a new game's plan, which the plan model writes (owner decision, 2026-11-13).
 *
 * The plan turns a game had are counted in their own table, not in project metadata,
 * because metadata is read-modify-written in many places and a lost count would let a
 * game run past its cap. Counting and recording happen in one synchronous transaction.
 *
 * The cloud can refuse the plan model while Flash works: its vendor does not serve every
 * region, and has its own account limits. The turn then goes on with Flash
 * ({@link openPixoAutoPlanFallback}), and so does the rest of that game's plan.
 */

/** Newest assistant replies read for a step label; a reply that answered a side question has none. */
const LABEL_LOOKBACK_REPLIES = 6;

export function migrateOpenPixoAutoModel(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS openpixo_auto_plan_turns (
      run_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_openpixo_auto_plan_turns_project ON openpixo_auto_plan_turns(project_id);
  `);
}

/** The step label of the newest labelled planning reply in this conversation. */
export function latestGamePlanStep(db: Database.Database, conversationId: string | null | undefined): number | null {
  if (!conversationId) return null;
  const rows = db.prepare(
    `SELECT content FROM messages
      WHERE conversation_id = ? AND role = 'assistant' AND content <> ''
      ORDER BY position DESC LIMIT ?`,
  ).all(conversationId, LABEL_LOOKBACK_REPLIES) as Array<{ content: string }>;
  for (const row of rows) {
    const step = gamePlanStepOfReply(row.content);
    if (step !== null) return step;
  }
  return null;
}

export function autoPlanTurnsUsed(db: Database.Database, projectId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM openpixo_auto_plan_turns WHERE project_id = ?')
    .get(projectId) as { n: number };
  return row.n;
}

/** The plan turn of this run was written by Flash, because the cloud refused the plan model. */
function recordOpenPixoAutoPlanRefused(db: Database.Database, runId: string): void {
  db.prepare('UPDATE openpixo_auto_plan_turns SET model = ? WHERE run_id = ?').run(OPENPIXO_AGENT_DEFAULT_MODEL, runId);
}

function planModelRefused(db: Database.Database, projectId: string): boolean {
  return db.prepare('SELECT 1 FROM openpixo_auto_plan_turns WHERE project_id = ? AND model = ? LIMIT 1')
    .get(projectId, OPENPIXO_AGENT_DEFAULT_MODEL) !== undefined;
}

/** What an Auto run does when the cloud refuses its plan model; null for a run that is not on it. */
export function openPixoAutoPlanFallback(db: Database.Database, run: { id: string; model?: string | null; resolvedModelId?: string | null },
  auto: boolean): AgentModelFallback | null {
  if (!auto || run.model !== OPENPIXO_AGENT_AUTO_PLAN_MODEL) return null;
  return {
    from: OPENPIXO_AGENT_AUTO_PLAN_MODEL,
    to: OPENPIXO_AGENT_DEFAULT_MODEL,
    switched: () => {
      // Asked for the plan model, answered by Flash: the run's record keeps both.
      run.resolvedModelId = OPENPIXO_AGENT_DEFAULT_MODEL;
      console.warn(`[openpixo-agent] the cloud refused the plan model; run ${run.id} goes on with ${OPENPIXO_AGENT_DEFAULT_MODEL}`);
      recordOpenPixoAutoPlanRefused(db, run.id);
    },
  };
}

export interface OpenPixoAutoRunInput {
  runId: string;
  projectId: string | null | undefined;
  conversationId: string | null | undefined;
  planPending: boolean;
  planModelOffered: boolean;
}

/**
 * The real model for one Auto run. A plan turn is recorded under the run id before the
 * run starts, so a retry of the same run keeps its model and is not counted twice.
 */
export function chooseOpenPixoAutoRunModel(
  db: Database.Database,
  input: OpenPixoAutoRunInput,
  now: () => number = Date.now,
): OpenPixoAgentAutoChoice {
  const projectId = input.projectId || null;
  return db.transaction((): OpenPixoAgentAutoChoice => {
    if (projectId) {
      const recorded = db.prepare('SELECT model FROM openpixo_auto_plan_turns WHERE run_id = ?')
        .get(input.runId) as { model: string } | undefined;
      if (recorded) return { model: recorded.model, planTurn: true };
    }
    const choice = chooseOpenPixoAgentAutoModel({
      planPending: projectId !== null && input.planPending,
      lastPlanStep: latestGamePlanStep(db, input.conversationId),
      planTurnsUsed: projectId ? autoPlanTurnsUsed(db, projectId) : OPENPIXO_AGENT_AUTO_PLAN_TURNS_PER_GAME,
      planModelOffered: input.planModelOffered && !(projectId !== null && planModelRefused(db, projectId)),
    });
    if (choice.planTurn && projectId) {
      db.prepare('INSERT INTO openpixo_auto_plan_turns (run_id, project_id, model, created_at) VALUES (?, ?, ?, ?)')
        .run(input.runId, projectId, choice.model, now());
    }
    return choice;
  })();
}
