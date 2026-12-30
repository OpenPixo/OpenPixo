/**
 * The places and story moments of the finished stage that no playtest has seen, the big moment first. The
 * app's own list (`gameMomentsOf`), not what the AI's message says. Read once the stage is there to try, and
 * again with every newer plan, which follows each turn. Empty while unknown: it only adds a sentence.
 */
import { useEffect, useState } from 'react';
import type { GamePlanView } from '@openpixo/contracts';
import { currentGameStage } from '../../runtime/chat/next-stage';
import { fetchUnseenMoments } from '../../state/game-plan';

const NONE: readonly string[] = [];

export function useUnseenMoments(projectId: string | null | undefined, view: GamePlanView | null): readonly string[] {
  const [read, setRead] = useState<{ projectId: string; stageId: string; unseen: readonly string[] } | null>(null);
  const stage = view ? currentGameStage(view) : null, stageId = stage?.state === 'ready' ? stage.id : null;
  useEffect(() => {
    if (!projectId || !stageId) return undefined;
    const abort = new AbortController();
    fetchUnseenMoments(projectId, abort.signal).then(
      (unseen) => { if (!abort.signal.aborted) setRead({ projectId, stageId, unseen }); },
      () => { if (!abort.signal.aborted) setRead(null); },
    );
    return () => abort.abort();
  }, [projectId, stageId, view]);
  return read && read.projectId === projectId && read.stageId === stageId ? read.unseen : NONE;
}
