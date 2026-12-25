import { useEffect, useRef } from 'react';
import { getOpenPixoHost } from '@openpixo/host';
import type { ChatRunStatusResponse } from '@openpixo/contracts';

import { useT } from '../i18n';
import { fetchChatRunStatus, listRunningRuns, RUNS_CHANGED_EVENT } from '../providers/daemon';
import { buildPath, navigate, type Route } from '../router';
import { announceRunEnd, claimRunNotice, isConversationOnScreen } from '../runtime/run-notices';
import type { NotificationsConfig, Project } from '../types';

/** While a run is going its end should be noticed soon. */
const RUNNING_POLL_MS = 5_000;
/** Otherwise only runs started elsewhere (the CLI, another window) are found this way. */
const IDLE_POLL_MS = 30_000;

/**
 * Follows every game's runs for the whole app: the taskbar shows work while any of them is
 * going, and the user is told when one ends in a conversation that is not on screen. The open
 * project tells about its own conversation (`ProjectView`).
 */
export function useRunNotices({ enabled, notifications, projects }: {
  enabled: boolean;
  notifications: NotificationsConfig;
  projects: readonly Project[];
}): void {
  const t = useT();
  const latest = useRef({ notifications, projects, t });
  useEffect(() => { latest.current = { notifications, projects, t }; });

  useEffect(() => {
    if (!enabled) return undefined;
    const attention = getOpenPixoHost()?.attention;
    const followed = new Set<string>();
    let shownRunning = false;
    let timer: number | undefined;
    let reading = false;
    let readAgain = false;
    let stopped = false;

    const showRunning = (running: boolean) => {
      if (running === shownRunning) return;
      shownRunning = running;
      attention?.setRunning(running);
    };

    const tell = (run: ChatRunStatusResponse) => {
      const { projectId, conversationId, status } = run;
      if (!projectId || !conversationId || (status !== 'succeeded' && status !== 'failed')) return;
      if (isConversationOnScreen(conversationId) || !claimRunNotice(run.id)) return;
      const route: Route = { kind: 'project', projectId, conversationId, fileName: null };
      const now = latest.current;
      announceRunEnd({
        status,
        cutShort: status === 'succeeded' ? run.cutShort ?? null : null,
        unfinished: run.endedWithUnfinishedWork,
        notifications: now.notifications,
        t: now.t,
        game: now.projects.find((project) => project.id === projectId)?.name,
        url: new URL(buildPath(route), window.location.href).href,
        onClick: () => navigate(route),
      });
    };

    const check = async () => {
      const runs = await listRunningRuns();
      // No answer says nothing about the runs being followed.
      if (!runs || stopped) return;
      showRunning(runs.length > 0);
      const running = new Set(runs.map((run) => run.id));
      for (const id of [...followed]) {
        if (running.has(id)) continue;
        let gone = false;
        const run = await fetchChatRunStatus(id, { onMissing: () => { gone = true; } });
        if (stopped) return;
        if (!run && !gone) continue; // asked again next time
        followed.delete(id);
        if (run) tell(run);
      }
      for (const id of running) followed.add(id);
    };

    const read = async () => {
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      window.clearTimeout(timer);
      do {
        readAgain = false;
        await check();
      } while (readAgain && !stopped);
      reading = false;
      if (!stopped) timer = window.setTimeout(() => void read(), followed.size > 0 ? RUNNING_POLL_MS : IDLE_POLL_MS);
    };
    const refresh = () => void read();

    refresh();
    window.addEventListener(RUNS_CHANGED_EVENT, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(RUNS_CHANGED_EVENT, refresh);
      window.removeEventListener('focus', refresh);
      showRunning(false);
    };
  }, [enabled]);
}
