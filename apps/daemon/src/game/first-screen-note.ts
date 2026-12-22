import { renderFirstScreenProofTurnNote, type ProjectMetadata } from '@openpixo/contracts';
import { resolveProjectDir } from '../projects.js';
import { firstScreenReview, gameVerifyArtifactDir } from './verify-store.js';

/**
 * The per-turn note telling a building agent that the approved first screen's comparison
 * went stale, and why. Empty when there is nothing to say or the check cannot run: a
 * note must never stop a turn from starting.
 */
export async function firstScreenTurnNote(input: {
  artifactsRoot: string; projectsRoot: string; projectId: string; metadata: ProjectMetadata | null | undefined;
}): Promise<string> {
  const { metadata } = input;
  const plan = metadata?.gamePlan;
  if (!metadata || plan?.status !== 'approved' || !plan.visualTarget || metadata.templateId !== 'phaser3-vite') return '';
  try {
    const review = await firstScreenReview(gameVerifyArtifactDir(input.artifactsRoot, input.projectId),
      resolveProjectDir(input.projectsRoot, input.projectId, metadata), plan.visualTarget);
    return renderFirstScreenProofTurnNote(plan.visualTarget, review);
  } catch { return ''; }
}
