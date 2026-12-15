import { useEffect, useState } from 'react';
import type { ArtStyle, ProjectArtStyleResponse } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { getProjectArtStyle, listArtStyles, PROJECT_ART_STYLE_CHANGED } from '../../providers/styles';

/** The installed styles, and the game's own style when there is a game (none on 生成 with no game). */
export function useArtStyles(projectId: string | null) {
  const { locale } = useI18n();
  const [styles, setStyles] = useState<ArtStyle[]>([]);
  const [loaded, setLoaded] = useState<{ projectId: string; style: ProjectArtStyleResponse } | null>(null);
  // Before the next effect, do not preview another game's reference at this project's file URL.
  const projectStyle = loaded && loaded.projectId === projectId ? loaded.style : null;
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setFailed(false); setLoaded(null); setStyles([]);
    void Promise.allSettled([
      listArtStyles(controller.signal, locale), projectId ? getProjectArtStyle(projectId, controller.signal, locale) : Promise.resolve(null),
    ]).then(([catalog, project]) => {
      if (controller.signal.aborted) return;
      if (catalog.status === 'fulfilled') setStyles(catalog.value);
      if (projectId && project.status === 'fulfilled' && project.value) setLoaded({ projectId, style: project.value });
      setFailed(catalog.status === 'rejected' || project.status === 'rejected');
      setLoading(false);
    });
    return () => controller.abort();
  }, [projectId, locale, revision]);
  useEffect(() => {
    function changed(event: Event) {
      if ((event as CustomEvent<{ projectId: string }>).detail.projectId === projectId) setRevision(value => value + 1);
    }
    window.addEventListener(PROJECT_ART_STYLE_CHANGED, changed);
    return () => window.removeEventListener(PROJECT_ART_STYLE_CHANGED, changed);
  }, [projectId]);
  return { styles, projectStyle, loading, failed, retry: () => setRevision(value => value + 1) };
}
