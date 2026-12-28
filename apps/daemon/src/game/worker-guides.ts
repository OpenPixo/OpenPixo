import path from 'node:path';
import { gameMediaContractInput } from './media-contract.js';
import { gameIs3d, renderGameMediaGenerationContract, renderGameWorkerGuide, type EngineProfile, type GameProjectPromptInput, type GameWorkerRole,
  type GameWorkersPromptInput, type MediaExecutionPolicy } from '@openpixo/contracts';
import { waitNoteForRuntime, workerNoteForRuntime } from '../runtimes/agent-work-note.js';

/** The engines `freezeGame` can copy. Unknown: a new game, whose starter comes with the first stage. */
const FROZEN_COPY_ENGINES: ReadonlySet<EngineProfile['engine']> = new Set(['phaser', 'threejs', 'web-generic', 'godot', 'unknown']);

export type GameWorkerFacts = GameProjectPromptInput & {
  agentId?: string | null | undefined;
  mediaExecution?: MediaExecutionPolicy | undefined;
  byokMediaDefaults?: Parameters<typeof gameMediaContractInput>[1];
  agentImageModel?: string | null | undefined;
  reviewSkillPath?: string | undefined;
};

/** Where this run's copy of the skill on watching a game move is; undefined when the user turned it off. */
export function reviewSkillPath(stagedSkillDirs: ReadonlyMap<string, string>): string | undefined {
  const staged = [...stagedSkillDirs].find(([dir]) => path.basename(dir) === 'game-feel-review')?.[1];
  return staged && `${staged}/SKILL.md`;
}

/** The workers a run's prompt offers; null when its runtime has none. The prompt itself leaves them out of a read-only turn. */
export function gameWorkersForRun(input: GameWorkerFacts): GameWorkersPromptInput | null {
  const note = workerNoteForRuntime(input.agentId, input.streamFormat);
  return note ? { note, art: input.mediaExecution?.mode !== 'disabled', checker: FROZEN_COPY_ENGINES.has(input.engineProfile?.engine ?? 'unknown') } : null;
}

/**
 * What each building run's workers are told, for as long as the run lasts. It is written from the
 * same facts as the run's own prompt, so a worker never hears of another model, style or engine.
 */
export function createGameWorkerGuides() {
  const runs = new Map<string, GameWorkerFacts>();
  return {
    keep(runId: string, facts: GameWorkerFacts): void { runs.set(runId, facts); },
    forget(runId: string): void { runs.delete(runId); },
    guide(runId: string, role: GameWorkerRole): string | null {
      const facts = runs.get(runId);
      const offered = facts && gameWorkersForRun(facts);
      if (!facts || !offered?.[role]) return null;
      return renderGameWorkerGuide(role, {
        ...facts,
        waitNote: waitNoteForRuntime(facts.agentId, facts.streamFormat),
        ...(role === 'art' ? { mediaContractBlock: renderGameMediaGenerationContract({
          ...gameMediaContractInput(facts.mediaExecution, facts.byokMediaDefaults, facts.engineProfile, facts.agentImageModel, false, gameIs3d(facts)),
          ...(facts.lean ? { lean: true } : {}) }) } : {}),
      });
    },
  };
}
export type GameWorkerGuides = ReturnType<typeof createGameWorkerGuides>;
