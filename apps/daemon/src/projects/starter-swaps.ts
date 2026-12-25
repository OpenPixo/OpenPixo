import type { GamePlanStarter } from '@openpixo/contracts';

/**
 * What undoing one run does with the starters copied into the game since `at`, when that run began.
 * Half a starter is no game, so all their `files` go back together or `stay` together, whoever has
 * worked on them since. They stay when only the runs `keepRunIds`, which went on beside the undone
 * one, copied them. A copy of the starter that was already there counts for nothing.
 */
export function starterSwapsSince(starters: readonly GamePlanStarter[], at: number, keepRunIds: readonly string[]): { stay: boolean; files: string[]; runIds: (string | undefined)[] } {
  const swaps = starters.filter(starter => starter.at > at && starter.files?.length !== 0);
  return {
    stay: keepRunIds.length > 0 && swaps.every(swap => swap.runId !== undefined && keepRunIds.includes(swap.runId)),
    files: [...new Set(swaps.flatMap(swap => swap.files ?? []))],
    runIds: [...new Set(swaps.map(swap => swap.runId))],
  };
}
