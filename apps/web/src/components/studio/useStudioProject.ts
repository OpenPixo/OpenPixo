import { useCallback } from 'react';
import type { ProjectAsset } from '@openpixo/contracts';
import { useCachedRead } from '../../state/read-cache';
import { useProjectPreviewContext } from '../project-preview-context';
import { projectArtDimension } from './project-catalog';
import { studioProjectFacts } from './studio-cache';

const NO_ASSETS: ProjectAsset[] = [];

/** Read once on opening. Only a write invalidates these facts, not the initial file list arriving. */
export function useStudioProject(projectId: string | null) {
  const { projectResourceAuthority } = useProjectPreviewContext();
  const entry = projectId && projectResourceAuthority === 'local' ? studioProjectFacts(projectId) : null;
  const { value } = useCachedRead(entry);
  const refresh = useCallback(() => { void entry?.refresh({ force: true }); }, [entry]);
  const profile = value?.profile ?? null;
  const assets = value?.assets ?? NO_ASSETS;
  return {
    loading: entry !== null && value === null,
    profile,
    assets,
    dimension: projectArtDimension(profile, value?.templateId, assets),
    refresh,
  };
}
