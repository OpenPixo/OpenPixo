import { approvedGameStages, GAME_STAGE_MAX, type GamePlanView } from '@openpixo/contracts';

/** What the plan has to ask the user. One thing at a time; everything else is in the Plan view. */
export type PlanQuestion =
  /** The plan file was edited outside a turn, or cannot be read. Decided in the Plan view, which shows the edit. `byAgent`: the AI broke it and repairs it. */
  | { kind: 'file'; readable: boolean; byAgent?: boolean | undefined }
  /** The change to decide first, and how many wait. */
  | { kind: 'change'; change: GamePlanView['changes'][number]; waiting: number };

/** The file was edited outside a turn, or cannot be read: the user decides before anything is built from it. */
export function planFileNeedsUser(view: GamePlanView, running: boolean): boolean {
  // During a turn the AI may be the one editing it.
  return !running && (view.file.status === 'changed' || view.file.status === 'unreadable');
}

/**
 * The file comes before the changes: a yes to one of them says nothing about an edit nobody
 * has looked at. Null during a turn: the daemon takes no decision while the plan can move.
 */
export function planQuestion(view: GamePlanView | null, running: boolean): PlanQuestion | null {
  if (!view || running) return null;
  if (planFileNeedsUser(view, running)) return { kind: 'file', readable: view.file.status === 'changed', byAgent: view.file.byAgent };
  // The view lists the newest first; the user is asked about what has waited longest.
  const waiting = view.changes.filter((change) => change.state === 'waiting').reverse();
  const oldest = waiting[0], stages = approvedGameStages(view).length;
  // The daemon refuses a stage too many and a plan without one, so what makes room is asked before it.
  const room = oldest?.kind === 'add' && stages >= GAME_STAGE_MAX ? 'drop' : oldest?.kind === 'drop' && stages <= 1 ? 'add' : null;
  const change = waiting.find((item) => item.kind === room) ?? oldest;
  return change ? { kind: 'change', change, waiting: waiting.length } : null;
}
