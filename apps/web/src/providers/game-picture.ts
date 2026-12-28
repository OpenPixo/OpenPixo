import type { GameVerifyResult } from '@openpixo/contracts';
import type { Project } from '../types';

/**
 * The newest picture a check or a replay took of the game itself: the best cover a game has.
 * 堕天, 2026-12-29: Home showed one cropped skeleton, the first of 1,800 files by name, and 我的游戏 an
 * empty page of the user's design notes. Null for a game nobody has pictured yet, or when it cannot be read.
 */
export async function latestGamePicture(project: Pick<Project, 'id' | 'metadata'>, signal: AbortSignal): Promise<string | null> {
  if (!project.metadata?.engineProfile) return null;
  const base = `/api/projects/${encodeURIComponent(project.id)}/game/verify`;
  try {
    // Only the picture is wanted: this header spares the daemon a look at every required file of the game.
    const response = await fetch(`${base}/latest`, { signal, headers: { 'X-OpenPixo-Live': '1' } });
    const result = response.ok ? await response.json() as GameVerifyResult | null : null;
    const ref = (result?.picture ?? result?.screenshots?.at(-1))?.ref;
    return typeof ref === 'string' ? `${base}/${encodeURIComponent(ref)}` : null;
  } catch { return null; }
}
