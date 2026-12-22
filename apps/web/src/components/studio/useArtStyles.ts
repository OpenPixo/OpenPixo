import { useEffect, useState } from 'react';
import type { ProjectArtStyleResponse } from '@openpixo/contracts';
import { useI18n, type Locale } from '../../i18n';
import { getProjectArtStyle, PROJECT_ART_STYLE_CHANGED } from '../../providers/styles';
import { useCachedRead } from '../../state/read-cache';
import { studioStyles } from './studio-cache';

/** The installed styles, and the game's own style when there is a game (none on 生成 with no game). */
export function useArtStyles(projectId: string | null) {
  const { locale } = useI18n();
  const entry = studioStyles(locale);
  const catalog = useCachedRead(entry);
  const [loaded, setLoaded] = useState<{ projectId: string; locale: Locale; style: ProjectArtStyleResponse | null } | null>(null);
  // Before the next effect, do not preview another game's reference at this project's file URL.
  const project = loaded?.projectId === projectId && loaded.locale === locale ? loaded : null;
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setLoaded(null);
    if (!projectId) return;
    const controller = new AbortController();
    void getProjectArtStyle(projectId, controller.signal, locale).catch(() => null).then(style => {
      if (!controller.signal.aborted) setLoaded({ projectId, locale, style });
    });
    return () => controller.abort();
  }, [projectId, locale, revision]);
  useEffect(() => {
    if (!projectId) return;
    function changed(event: Event) {
      if ((event as CustomEvent<{ projectId: string }>).detail.projectId === projectId) setRevision(value => value + 1);
    }
    window.addEventListener(PROJECT_ART_STYLE_CHANGED, changed);
    return () => window.removeEventListener(PROJECT_ART_STYLE_CHANGED, changed);
  }, [projectId]);
  const catalogFailed = !catalog.value && catalog.failed && !catalog.pending;
  const loading = (!catalog.value && !catalogFailed) || (!!projectId && !project);
  const failed = catalogFailed || project?.style === null;
  function retry() {
    if (catalogFailed) void entry.refresh();
    if (project?.style === null) setRevision(value => value + 1);
  }
  return { styles: catalog.value ?? [], projectStyle: project?.style ?? null, loading, failed, retry };
}
