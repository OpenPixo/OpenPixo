import { useEffect, useRef, type PointerEvent } from 'react';
import { listConversations } from '../state/projects';

/**
 * Warm only the first read on the path to a transcript. The project and
 * sidebar share listConversations' short cache and write invalidation.
 * Loading messages or restoring tabs can replay writes, so wait for open.
 */
export function useProjectOpenIntent() {
  const hover = useRef<number>();
  const cancel = () => window.clearTimeout(hover.current);
  useEffect(() => cancel, []);

  return (projectId: string) => {
    const warm = () => {
      cancel();
      void listConversations(projectId);
    };
    return {
      'data-open-project': projectId,
      onFocus: warm,
      onPointerEnter({ currentTarget, pointerType }: PointerEvent<HTMLElement>) {
        if (pointerType === 'touch') return;
        cancel();
        hover.current = window.setTimeout(() => {
          // Filtering a list or replacing the latest game may not fire leave.
          if (currentTarget.isConnected && currentTarget.dataset.openProject === projectId) warm();
        }, 120);
      },
      onPointerLeave: cancel,
      onPointerCancel: cancel,
    };
  };
}
