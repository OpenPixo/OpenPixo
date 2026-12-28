import { useEffect, useMemo } from 'react';
import { assetThumbnailUrl, listProjectAssets } from '../../providers/project-assets';
import { latestGamePicture } from '../../providers/game-picture';
import type { Project } from '../../types';
import { createEntry, useCachedRead, type CacheEntry } from '../../state/read-cache';
import { STARTER_FACTS_CHANGED_EVENT } from '../project-start/events';

interface Facts {
  projectId: string | null;
  thumbnail?: string;
}

// Home displays just one game. Keep only that version's thumbnail URL, not its asset list.
let latest: { projectId: string; updatedAt?: number; entry: CacheEntry<Facts> } | undefined;

function thumbnailEntry(project: Project) {
  const { id: projectId, updatedAt } = project;
  if (latest?.projectId === projectId && latest.updatedAt === updatedAt) return latest.entry;
  const entry = createEntry<Facts>(async signal => {
    const picture = await latestGamePicture(project, signal);
    if (picture) return { projectId, thumbnail: picture };
    const result = await listProjectAssets(projectId, { kind: 'image', limit: 1 }, signal);
    if (!Array.isArray(result?.assets)) throw new Error('Invalid project assets response');
    const [image] = result.assets;
    return { projectId, thumbnail: image?.kind === 'image' ? assetThumbnailUrl(projectId, image, 256) : undefined };
  }, 30_000);
  latest = { projectId, updatedAt, entry };
  return entry;
}

export function useHomeProjectFacts(project: Project | null): Facts {
  const projectId = project?.id ?? null;
  // The entry belongs to one version of the game, not to one copy of its record.
  const entry = useMemo(() => project ? thumbnailEntry(project) : null, [projectId, project?.updatedAt]);
  const { value } = useCachedRead(entry);
  useEffect(() => {
    if (!entry) return;
    const refresh = () => { void entry.refresh({ force: true }); };
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ projectId?: string }>).detail?.projectId === projectId) refresh();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener(STARTER_FACTS_CHANGED_EVENT, changed);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(STARTER_FACTS_CHANGED_EVENT, changed);
    };
  }, [entry, projectId]);
  return value ?? { projectId };
}
