import { useCallback, useState } from 'react';

import type { TrackingProjectCollectionPage } from '@openpixo/contracts/analytics';

import { useAnalytics } from '../../analytics/provider';
import { trackWorkspaceProjectActionResult } from '../../analytics/events';

import type { Project } from '../../types';

export type ProjectDuplicateHandler = (id: string) => Promise<void> | void;

/**
 * 复制项目 from a card or a rail row: hands the id to the shell's duplicate
 * handler (which POSTs `/api/projects/:id/duplicate`, the same call
 * `pixo project duplicate` makes) and reports the outcome once, so both
 * surfaces tell one analytics story.
 *
 * Resolves `true` once the copy exists and `false` when the request failed.
 * The switcher's row menu stays open to say so; the cards and the rail show
 * `failure` until it is dismissed.
 */
export function useProjectDuplicateFlow(input: {
  onDuplicate?: ProjectDuplicateHandler;
  analyticsPage: TrackingProjectCollectionPage;

}) {
  const { onDuplicate, analyticsPage,  } = input;
  const analytics = useAnalytics();
  const [failure, setFailure] = useState<{ name: string; reason: string } | null>(null);
  const duplicate = useCallback(async (project: Project): Promise<boolean> => {
    if (!onDuplicate) return false;
    setFailure(null);
    const startedAt = performance.now();
    const workspaceDimensions = {};
    try {
      await onDuplicate(project.id);
      trackWorkspaceProjectActionResult(analytics.track, {
        page_name: analyticsPage,
        area: 'project_collection',
        action: 'duplicate',
        result: 'success',
        requested_count: 1,
        succeeded_count: 1,
        failed_count: 0,
        duration_ms: Math.round(performance.now() - startedAt),
        ...workspaceDimensions,
      });
      return true;
    } catch (err) {
      console.warn('[useProjectDuplicateFlow] duplicate project failed:', err);
      trackWorkspaceProjectActionResult(analytics.track, {
        page_name: analyticsPage,
        area: 'project_collection',
        action: 'duplicate',
        result: 'failed',
        requested_count: 1,
        succeeded_count: 0,
        failed_count: 1,
        duration_ms: Math.round(performance.now() - startedAt),
        error_code: 'request_failed',
        ...workspaceDimensions,
      });
      setFailure({ name: project.name, reason: err instanceof Error ? err.message.replace(/^Error: /, '') : '' });
      return false;
    }
  }, [analytics.track, analyticsPage, onDuplicate]);
  return { duplicate, failure, dismissFailure: () => setFailure(null) };
}
