import { Button, ConfirmDialog, Dialog, DialogFooter, DialogTitle, Input } from '@openpixo/components';
import { STATUS_LABEL_KEYS } from '../state/projectRunStatus';
import { EntryBlankState } from './EntryBlankState';
import { ProjectsNoMatch } from './ProjectsEmptyState';
import styles from './RecentProjectsStrip.module.css';
import type { CSSProperties } from 'react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useT } from '../i18n';
import { useProjectOpenIntent } from '../hooks/useProjectOpenIntent';

import type { Project } from '../types';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { RemixIcon } from './RemixIcon';
import { Toast } from './Toast';

import { ProjectDeleteConfirmDialog } from './project-actions/ProjectDeleteConfirmDialog';
import { useProjectDeleteFlow } from './project-actions/useProjectDeleteFlow';

import { useProjectDuplicateFlow } from './project-actions/useProjectDuplicateFlow';

import {
  THUMBNAIL_OVERSCAN_MARGIN,
  resumeThumbnailLoads,
  suspendThumbnailLoads,
  useThumbnailLoadSlot,
} from '../lib/thumbnail-load-gate';
import { getProjectCoverSnapshot, projectCoverSnapshotKey, setProjectCoverSnapshot } from '../lib/project-cover-cache';
import { resolveProjectCover } from '../lib/project-cover-pipeline';
import { useInView } from './plugins-home/useInView';

import { mutedMotionCoverUrl } from '../lib/muted-motion-cover-url';
import { useAnalytics } from '../analytics/provider';
import { trackProjectCollectionClick, trackWorkspaceProjectActionResult } from '../analytics/events';
import { countBucket } from '../analytics/workspace';
import type { ProjectCollectionClickProps } from '@openpixo/contracts/analytics';

/** Compact Home strip or full-page local project grid. */
export type SpaceKind = 'recent' | 'drafts';
import { projectCoverUrl, type ProjectCoverOverride } from './project-cover';

interface Props {
  projects: Project[];
  /** Title for the full-page game library. */
  heading?: string;
  description?: string;
  /** Return false when opening failed and the grid stayed mounted, so aborted
   * background cover work can resume after the foreground attempt finishes. */
  onOpen: (id: string) => boolean | void | Promise<boolean | void>;
  onViewAll?: () => void;
  onDelete?: (id: string) => Promise<boolean | void> | boolean | void;
  onDuplicate?: (id: string) => Promise<void> | void;
  onRename?: (id: string, name: string) => void;
  limit?: number;
  /** Defaults to the compact Home strip. */
  space?: SpaceKind;
  onRefresh?: () => Promise<void> | void;
  onNewProject?: () => void;
  /** Project currently opening; repeated clicks wait for that attempt. */
  openingProjectId?: string | null;

  /** Whether this mounted strip is visible. EntryShell keeps Home mounted while
   * other views are active, so hidden strips must not occupy browser connection
   * slots with background cover probes. */
  isActive?: boolean;
}

type DictKey = Parameters<ReturnType<typeof useT>>[0];

/** Filter live creation types; retired metadata falls back to Game. */
type ProjectKindFilter = 'all' | ProjectKindFilterCategory;
type ProjectSort = 'updatedDesc' | 'updatedAsc' | 'nameAsc';
const KIND_FILTER_OPTIONS: Array<{ id: ProjectKindFilter; labelKey: DictKey }> = [
  { id: 'all', labelKey: 'recentProjects.kindAll' },
  { id: 'prototype', labelKey: 'homeHero.chip.prototype' },
  { id: 'image', labelKey: 'homeHero.chip.image' },
  { id: 'hyperframes', labelKey: 'homeHero.chip.hyperframes' },
  { id: 'video', labelKey: 'homeHero.chip.video' },
  { id: 'audio', labelKey: 'homeHero.chip.audio' },
  { id: 'webgl', labelKey: 'homeHero.chip.webgl' },
];

const SORT_OPTIONS: Array<{ id: ProjectSort; labelKey: DictKey }> = [
  { id: 'updatedDesc', labelKey: 'recentProjects.sortNewest' },
  { id: 'updatedAsc', labelKey: 'recentProjects.sortOldest' },
  { id: 'nameAsc', labelKey: 'recentProjects.sortName' },
];

const VIEW_OPTIONS: Array<{ id: 'grid' | 'list'; labelKey: DictKey }> = [
  { id: 'grid', labelKey: 'designs.viewGrid' },
  { id: 'list', labelKey: 'recentProjects.viewList' },
];

const DEFAULT_RECENT_PROJECT_LIMIT = 6;
const WIDE_RECENT_PROJECT_LIMIT = 7;
const PROJECT_MENU_GAP = 6;
const PROJECT_MENU_VIEWPORT_MARGIN = 24;
// Card covers are background decoration. Browsers commonly allow only six
// concurrent connections per origin, so an unbounded All Projects scan can
// occupy every slot and queue the project file list/preview the user just
// opened. Two cover probes keep the grid moving while reserving capacity for
// foreground reads.
const MAX_BACKGROUND_COVER_REQUESTS = 2;
// 7 * 180px cards + 6 * 12px gaps, matching recent-projects.css.
const WIDE_RECENT_PROJECT_MIN_ROW_WIDTH = 1332;

function coverKey(project: Project) {
  return projectCoverSnapshotKey('local', project.id, project.updatedAt);
}

type BackgroundTask<T> = {
  controller: AbortController;
  run: () => Promise<T>;
  resolve: (value: T | undefined) => void;
  reject: (reason: unknown) => void;
  started: boolean;
  released: boolean;
  settled: boolean;
};

class BackgroundTaskQueue {
  private active = 0;
  private readonly pending: BackgroundTask<unknown>[] = [];
  private pauseDepth = 0;

  constructor(private readonly concurrency: number) {}

  schedule<T>(
    controller: AbortController,
    run: () => Promise<T>,
  ): Promise<T | undefined> {
    return new Promise<T | undefined>((resolve, reject) => {
      const task: BackgroundTask<T> = {
        controller,
        run,
        resolve,
        reject,
        started: false,
        released: false,
        settled: false,
      };
      const abort = () => {
        if (task.settled) return;
        task.settled = true;
        task.resolve(undefined);
        this.release(task);
        this.drain();
      };
      controller.signal.addEventListener('abort', abort, { once: true });
      // Store listener cleanup on the promise path without expanding the
      // queue's public contract. A settled task's one-shot abort listener is
      // harmless, but removing it avoids retaining component closures.
      task.run = async () => {
        try {
          return await run();
        } finally {
          controller.signal.removeEventListener('abort', abort);
        }
      };
      this.pending.push(task as BackgroundTask<unknown>);
      this.drain();
    });
  }

  withoutDraining(run: () => void): void {
    this.pauseDepth += 1;
    try {
      run();
    } finally {
      this.pauseDepth -= 1;
      this.drain();
    }
  }

  private release<T>(task: BackgroundTask<T>): void {
    if (task.started && !task.released) {
      task.released = true;
      this.active -= 1;
      return;
    }
    if (!task.started) {
      const index = this.pending.indexOf(task as BackgroundTask<unknown>);
      if (index >= 0) this.pending.splice(index, 1);
    }
  }

  private drain(): void {
    if (this.pauseDepth > 0) return;
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.pending.shift()!;
      if (task.settled || task.controller.signal.aborted) continue;
      task.started = true;
      this.active += 1;
      void task.run().then(
        (value) => {
          if (task.settled) return;
          task.settled = true;
          task.resolve(value);
          this.release(task);
          this.drain();
        },
        (error) => {
          if (task.settled) return;
          task.settled = true;
          task.reject(error);
          this.release(task);
          this.drain();
        },
      );
    }
  }
}

export function RecentProjectsStrip({
  projects,
  heading,
  description,
  onOpen,
  onViewAll,
  onDelete,
  onDuplicate,
  onRename,
  limit,

  space = 'recent',
  onRefresh,
  onNewProject,

  openingProjectId = null,

  isActive = true,
}: Props) {
  const t = useT();
  const analytics = useAnalytics();
  const analyticsPage = space === 'drafts' ? 'drafts' : 'home';
  const openIntent = useProjectOpenIntent();
  const rowRef = useRef<HTMLDivElement | null>(null);

  function trackCollection(
    element: ProjectCollectionClickProps['element'],
    properties: Partial<Omit<ProjectCollectionClickProps, 'page_name' | 'area' | 'element'>> = {},
    requestId?: string,
  ) {
    trackProjectCollectionClick(analytics.track, {
      page_name: analyticsPage,
      area: 'project_collection',
      element,
      ...properties,
    }, requestId ? { requestId } : undefined);
  }

  const [responsiveLimit, setResponsiveLimit] = useState(DEFAULT_RECENT_PROJECT_LIMIT);
  const resolvedLimit = limit ?? (space === 'drafts' ? projects.length : responsiveLimit);
  const hasRecentProjects = projects.length > 0;
  const fullPageGrid = heading !== undefined || description !== undefined || space !== 'recent';

  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const inFlight = useRef(false);
  const refreshAction = useRef(onRefresh);
  refreshAction.current = onRefresh;
  const refresh = useCallback(async (manual: boolean) => {
    if (!refreshAction.current || inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      await refreshAction.current();
      setRefreshFailed(false);
    } catch {
      if (manual) setRefreshFailed(true);
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);
  const autoRefresh = Boolean(onRefresh) && isActive;
  useEffect(() => {
    if (!autoRefresh) return;
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void refresh(false);
    };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, 15_000);
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [autoRefresh, refresh]);

  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [kindFilter, setKindFilter] = useState<ProjectKindFilter>('all');
  const availableKinds = useMemo(() => new Set(projects.map(projectKindFilterCategory)), [projects]);
  const kindOptions = KIND_FILTER_OPTIONS.filter(option => option.id === 'all' || availableKinds.has(option.id));
  const [sort, setSort] = useState<ProjectSort>('updatedDesc');
  // The filter trigger shows the active selection across view changes.
  const [openHeaderMenu, setOpenHeaderMenu] = useState<'kind' | 'display' | null>(null);
  const displayTriggerRef = useRef<HTMLButtonElement>(null);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<Set<string>>(() => new Set());
  const [pendingSelection, setPendingSelection] = useState<string | null>(null);
  const resultId = useRef(0);
  const [bulkResult, setBulkResult] = useState<{ id: number; message: string; failed: boolean } | null>(null);

  useEffect(() => {
    if (limit !== undefined || space === 'drafts') return;

    const update = () => {
      const rowWidth = rowRef.current?.getBoundingClientRect().width;
      if (rowWidth === undefined) {
        setResponsiveLimit(DEFAULT_RECENT_PROJECT_LIMIT);
        return;
      }
      setResponsiveLimit(
        rowWidth >= WIDE_RECENT_PROJECT_MIN_ROW_WIDTH
          ? WIDE_RECENT_PROJECT_LIMIT
          : DEFAULT_RECENT_PROJECT_LIMIT,
      );
    };

    update();
    const node = rowRef.current;
    if (node && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(node);
      return () => observer.disconnect();
    }

    if (typeof window === 'undefined') return;

    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [hasRecentProjects, limit, space]);

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => {
      if (sort === 'updatedAsc') return a.updatedAt - b.updatedAt;
      if (sort === 'nameAsc') return a.name.localeCompare(b.name);
      return b.updatedAt - a.updatedAt;
    }),
    [projects, sort],
  );
  const [coverByProject, setCoverByProject] = useState<
    Record<string, ProjectCoverOverride | null>
  >({});
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [menuPlacement, setMenuPlacement] = useState<'down' | 'up'>('down');
  const [renameTarget, setRenameTarget] = useState<{ id: string; original: string } | null>(null);
  const [renameInput, setRenameInput] = useState('');
  // Delete confirm → request → settle, shared with the rail's 最近项目 rows
  // (OPEND-2797) so both entry points open the very same dialog. A failed
  // request keeps that dialog open with a visible reason (recvqbh189zBY6).
  const deleteFlow = useProjectDeleteFlow({ onDelete, analyticsPage });
  const duplicateFlow = useProjectDuplicateFlow({ onDuplicate, analyticsPage });
  useEffect(() => {
    if (kindFilter !== 'all' && (availableKinds.size < 2 || !availableKinds.has(kindFilter))) {
      setKindFilter('all');
    }
    if (availableKinds.size < 2 && openHeaderMenu === 'kind') setOpenHeaderMenu(null);
    if (!hasRecentProjects) {
      setQuery('');
      setSelectionMode(false);
      setOpenHeaderMenu(null);
      setMenuOpenId(null);
      setRenameTarget(null);
    }
  }, [availableKinds, hasRecentProjects, kindFilter, openHeaderMenu]);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleProjects = useMemo(
    () => sortedProjects
      .filter(project => project.name.toLowerCase().includes(normalizedQuery))
      .filter(project => kindFilter === 'all' || projectKindFilterCategory(project) === kindFilter)
      .slice(0, resolvedLimit),
    [kindFilter, normalizedQuery, resolvedLimit, sortedProjects],
  );

  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const renameTitleId = useId();

  const actionsAvailable = Boolean(onDelete || onDuplicate || onRename);

  const selectedProjects = selectedProjectIds.size
    ? visibleProjects.filter(project => selectedProjectIds.has(project.id))
    : [];
  const selectedCount = selectedProjects.length;
  const imported = selectedProjects.filter(project => project.metadata?.baseDir);
  const managed = selectedProjects.filter(project => !project.metadata?.baseDir);
  const bulkAction = t(!imported.length ? 'designs.deleteSelected'
    : managed.length ? 'designs.deleteAndRemove' : 'designs.removeSelected');
  // Background refresh may reorder or update games while the dialog is open.
  // Require renewed confirmation only when a target or its file location changes.
  const selectionKey = JSON.stringify(selectedProjects
    .map(({ id, name, metadata }) => ({ id, name, baseDir: metadata?.baseDir }))
    .sort((a, b) => a.id.localeCompare(b.id)));
  const bulkDeleteOpen = selectedCount > 0 && pendingSelection === selectionKey;
  useEffect(() => {
    if (pendingSelection !== null && !bulkDeleteOpen) setPendingSelection(null);
  }, [bulkDeleteOpen, pendingSelection]);

  useEffect(() => {
    setSelectedProjectIds((current) => {
      if (current.size === 0) return current;
      const visibleIds = new Set(visibleProjects.map(project => project.id));
      const next = new Set([...current].filter((id) => visibleIds.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visibleProjects]);

  useEffect(() => {
    if (!menuOpenId) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && menuContainerRef.current?.contains(target)) return;
      setMenuOpenId(null);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [menuOpenId]);

  useLayoutEffect(() => {
    if (!menuOpenId) return;
    const anchor = menuContainerRef.current;
    const menu = menuRef.current;
    const trigger = anchor?.querySelector<HTMLElement>('.recent-projects__card-more');
    if (!anchor || !menu || !trigger) return;

    const measureMenuPlacement = () => {
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 720;
      const scrollBoundary = anchor.closest<HTMLElement>('.entry-main--scroll');
      const scrollRect = scrollBoundary?.getBoundingClientRect();
      const visibleTop = Math.max(0, scrollRect?.top ?? 0);
      const visibleBottom = Math.min(viewportHeight, scrollRect?.bottom ?? viewportHeight);
      const triggerRect = trigger.getBoundingClientRect();
      const menuHeight = menu.getBoundingClientRect().height;
      const spaceBelow =
        visibleBottom - triggerRect.bottom - PROJECT_MENU_GAP - PROJECT_MENU_VIEWPORT_MARGIN;
      const spaceAbove =
        triggerRect.top - visibleTop - PROJECT_MENU_GAP - PROJECT_MENU_VIEWPORT_MARGIN;
      const nextPlacement =
        spaceBelow < menuHeight && spaceAbove > spaceBelow ? 'up' : 'down';

      setMenuPlacement((current) => (current === nextPlacement ? current : nextPlacement));
    };

    measureMenuPlacement();
    window.addEventListener('resize', measureMenuPlacement);
    window.addEventListener('scroll', measureMenuPlacement, true);
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(measureMenuPlacement);
    if (observer) {
      observer.observe(anchor);
      observer.observe(menu);
    }
    return () => {
      window.removeEventListener('resize', measureMenuPlacement);
      window.removeEventListener('scroll', measureMenuPlacement, true);
      observer?.disconnect();
    };
  }, [menuOpenId]);

  // Polling recreates the project list. Only membership and version changes
  // require reconciling cover probes.
  const coverFetchKey = JSON.stringify(visibleProjects.map(coverKey));
  const visibleProjectsRef = useRef(new Map<string, Project>());
  visibleProjectsRef.current = new Map(visibleProjects.map(project => [project.id, project]));
  const activeRef = useRef(isActive);
  activeRef.current = isActive;
  const coverQueueRef = useRef<BackgroundTaskQueue | null>(null);
  if (!coverQueueRef.current) {
    coverQueueRef.current = new BackgroundTaskQueue(MAX_BACKGROUND_COVER_REQUESTS);
  }
  const coverQueue = coverQueueRef.current;
  const coverRequests = useRef(new Map<string, { version: number; controller?: AbortController }>());
  const coverSentinelSeenRef = useRef(new Set<string>());

  const requestProjectCover = useCallback((project: Project) => {
    if (!activeRef.current) return;
    const { id, updatedAt } = project;
    const requests = coverRequests.current;
    const previous = requests.get(id);
    if (previous?.controller && previous.version === updatedAt) return;
    previous?.controller?.abort();
    const key = coverKey(project);
    const showCover = (cover: ProjectCoverOverride | null) => {
      if (visibleProjectsRef.current.get(id)?.updatedAt !== updatedAt) return;
      setCoverByProject(current => current[key] === cover ? current : { ...current, [key]: cover });
    };
    const snapshot = getProjectCoverSnapshot(key);
    if (snapshot !== undefined) {
      requests.set(id, { version: updatedAt });
      showCover(snapshot.cover);
      return;
    }

    // A changed game can still have a previous version in the file-list cache.
    const fresh = previous !== undefined && previous.version !== updatedAt;
    const controller = new AbortController();
    requests.set(id, { version: updatedAt, controller });
    void coverQueue.schedule(controller, () => resolveProjectCover(project, controller.signal, fresh))
      .then(cover => {
        if (controller.signal.aborted || cover === undefined) return;
        setProjectCoverSnapshot(key, cover);
        showCover(cover);
      })
      .finally(() => {
        // A late response must never clear a newer request for the same game.
        if (requests.get(id)?.controller === controller) requests.set(id, { version: updatedAt });
      });
  }, [coverQueue]);

  const abortBackgroundCoverRequests = useCallback(() => {
    coverQueue.withoutDraining(() => {
      for (const request of coverRequests.current.values()) request.controller?.abort();
      coverRequests.current.clear();
    });
  }, [coverQueue]);

  const handleCoverCardVisible = useCallback((projectId: string) => {
    if (coverSentinelSeenRef.current.has(projectId)) return;
    coverSentinelSeenRef.current.add(projectId);
    const project = visibleProjectsRef.current.get(projectId);
    if (!project) return;
    requestProjectCover(project);
  }, [requestProjectCover]);

  const resumeBackgroundCoverRequests = useCallback(() => {
    if (!activeRef.current) return;
    resumeThumbnailLoads();
    for (const project of visibleProjectsRef.current.values()) {
      if (!coverSentinelSeenRef.current.has(project.id)) continue;
      requestProjectCover(project);
    }
  }, [requestProjectCover]);

  useEffect(() => abortBackgroundCoverRequests, [abortBackgroundCoverRequests]);

  useEffect(() => {
    const visible = visibleProjectsRef.current;
    for (const id of coverSentinelSeenRef.current) {
      if (!visible.has(id)) coverSentinelSeenRef.current.delete(id);
    }
    if (!isActive) {
      abortBackgroundCoverRequests();
      return;
    }
    coverQueue.withoutDraining(() => {
      for (const [id, request] of coverRequests.current) {
        if (visible.has(id)) continue;
        request.controller?.abort();
        coverRequests.current.delete(id);
      }
    });
    const keys = new Set(Array.from(visible.values(), coverKey));
    setCoverByProject(current => {
      const entries = Object.entries(current).filter(([key]) => keys.has(key));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
    for (const project of visible.values()) {
      if (coverSentinelSeenRef.current.has(project.id)) requestProjectCover(project);
    }
  }, [abortBackgroundCoverRequests, coverFetchKey, coverQueue, isActive, requestProjectCover]);

  function startRename(project: Project) {
    trackCollection('rename', {
      project_key: project.id,
      project_relation: 'self',
    });
    setMenuOpenId(null);
    setRenameTarget({ id: project.id, original: project.name });
    setRenameInput(project.name);
  }

  function cancelRename() {
    setRenameTarget(null);
    setRenameInput('');
  }

  function commitRename() {
    if (!renameTarget || !onRename) return;
    const trimmed = renameInput.trim();
    if (trimmed && trimmed !== renameTarget.original) {
      onRename(renameTarget.id, trimmed);
    }
    cancelRename();
  }

  function requestDelete(project: Project) {
    trackCollection('delete', {
      project_key: project.id,
      project_relation: 'self',
    });
    setMenuOpenId(null);
    deleteFlow.request(project);
  }

  function requestDuplicate(project: Project) {
    if (!onDuplicate) return;
    trackCollection('duplicate', {
      project_key: project.id,
      project_relation: 'self',
    });
    setMenuOpenId(null);
    void duplicateFlow.duplicate(project);
  }

  function toggleSelection(projectId: string) {
    setSelectedProjectIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
  }

  function exitSelectionMode() {
    setSelectionMode(false);
    setSelectedProjectIds(new Set());
  }

  const bulkDeleteInFlightRef = useRef(false);
  if (visibleProjects.length === 0 && !fullPageGrid) return null;

  async function commitBulkDelete() {
    if (!bulkDeleteOpen || bulkDeleteInFlightRef.current || !onDelete || !selectedCount) return;
    const startedAt = performance.now();
    setPendingSelection(null);
    exitSelectionMode();
    bulkDeleteInFlightRef.current = true;
    const results = await Promise.all(
      selectedProjects.map(async (project) => {
        try {
          const result = await onDelete(project.id);
          return result === false ? null : project;
        } catch (err) {
          console.warn('[RecentProjectsStrip] bulk delete project failed:', err);
          return null;
        }
      }),
    ).finally(() => { bulkDeleteInFlightRef.current = false; });
    const succeeded = results.filter(project => project !== null);
    const succeededCount = succeeded.length;
    const failedCount = selectedCount - succeededCount;
    const removed = succeeded.filter(project => project.metadata?.baseDir).length;
    const deleted = succeededCount - removed;
    setBulkResult({
      id: ++resultId.current,
      message: [
        deleted && t('designs.deleteSelectedSuccess', { n: deleted }),
        removed && t('designs.removeSelectedSuccess', { n: removed }),
        failedCount && t('designs.selectedFailed', { n: failedCount }),
      ].filter(Boolean).join(' '),
      failed: failedCount > 0,
    });
    trackWorkspaceProjectActionResult(analytics.track, {
      page_name: analyticsPage,
      area: 'project_collection',
      action: 'bulk_delete',
      result: failedCount === 0 ? 'success' : succeededCount > 0 ? 'partial_success' : 'failed',
      requested_count: selectedCount,
      succeeded_count: succeededCount,
      failed_count: failedCount,
      duration_ms: Math.round(performance.now() - startedAt),
      ...(failedCount > 0 ? { error_code: 'one_or_more_failed' } : {}),
    });
  }

  const resultToast = bulkResult && (
    <Toast
      key={bulkResult.id}
      message={bulkResult.message}
      role={bulkResult.failed ? 'alert' : 'status'}
      tone={bulkResult.failed ? 'error' : 'success'}
      portalToBody
      onDismiss={() => setBulkResult(null)}
    />
  );
  // Keep the refresh listener and any final deletion result alive in an empty library.
  if (space === 'drafts' && !hasRecentProjects && onNewProject) {
    return (
      <>
        <EntryBlankState heading={heading ?? t('entry.navDrafts')} description={t('entry.blankDraftsDescription')}
          actionLabel={t('entry.blankCreate')} onCreate={onNewProject} />
        {resultToast}
      </>
    );
  }

  return (
    <section className="recent-projects" data-testid="recent-projects-strip">
      {fullPageGrid ? (
        <header className={styles.head}>
          <div className={styles.titleRow}>
            <h2 className="recent-projects__heading">{heading ?? t('recentProjects.title')}</h2>
            {onNewProject && (
              <Button size="sm" variant="primary" onClick={onNewProject} data-testid="designs-new-project">
                <Icon name="plus" size={14} />{t('entry.navNewGame')}
              </Button>
            )}
          </div>
          {description && <p className="recent-projects__description">{description}</p>}
          <div className={styles.search}>
            <Input type="search" value={query} placeholder={t('designs.searchPlaceholder')}
              aria-label={t('designs.filterAria')} onChange={event => setQuery(event.target.value)} />
            {onRefresh && <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void refresh(true)}
              aria-label={t(refreshing ? 'designs.statusRefreshing' : 'filesPanel.refresh')}
              title={t(refreshing ? 'designs.statusRefreshing' : 'filesPanel.refresh')}>
              <Icon name={refreshing ? 'spinner' : 'refresh'} size={15} />
            </Button>}
          </div>
          <div className="recent-projects__controls">
            {onDelete && (
              <button
                type="button"
                className={`recent-projects__select-toggle${selectionMode ? ' is-active' : ''}`}
                aria-pressed={selectionMode}
                onClick={() => {
                  trackCollection('multi_select_toggle', {
                    selection_count_bucket: countBucket(selectedCount),
                  });
                  setSelectionMode((current) => !current);
                  setSelectedProjectIds(new Set());
                  setMenuOpenId(null);
                }}
              >
                {t('recentProjects.multiSelect')}
              </button>
            )}
            {availableKinds.size > 1 && (
              <div className="recent-projects__filter-wrap">
                <button
                  type="button"
                  className="recent-projects__filter"
                  aria-haspopup="menu"
                  aria-expanded={openHeaderMenu === 'kind'}
                  onClick={() => setOpenHeaderMenu((current) => current === 'kind' ? null : 'kind')}
                >
                  {t(kindOptions.find(option => option.id === kindFilter)?.labelKey ?? 'recentProjects.kindAll')}
                  <Icon name="chevron-down" size={13} />
                </button>
                {openHeaderMenu === 'kind' ? (
                  <div className="recent-projects__filter-menu" role="menu">
                    {kindOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={kindFilter === option.id ? 'is-active' : undefined}
                        onClick={() => {
                          trackCollection('filter', {
                            filter_type: 'project_type',
                            filter_value: option.id,
                          });
                          setKindFilter(option.id);
                          setOpenHeaderMenu(null);
                        }}
                      >
                        {t(option.labelKey)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
            <div
              className="recent-projects__filter-wrap"
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || openHeaderMenu !== 'display') return;
                event.preventDefault();
                event.stopPropagation();
                setOpenHeaderMenu(null);
                displayTriggerRef.current?.focus();
              }}
            >
              <button
                ref={displayTriggerRef}
                type="button"
                className="recent-projects__view-btn"
                aria-label={`${t('recentProjects.sortAria')} · ${t('designs.viewToggleAria')}`}
                aria-haspopup="menu"
                aria-expanded={openHeaderMenu === 'display'}
                onClick={() =>
                  setOpenHeaderMenu((current) => current === 'display' ? null : 'display')
                }
              >
                <RemixIcon name="more-2-line" size={16} />
              </button>
              {openHeaderMenu === 'display' ? (
                <div
                  className="recent-projects__filter-menu recent-projects__filter-menu--display"
                  role="menu"
                >
                  <div
                    className="recent-projects__filter-menu-group"
                    role="group"
                    aria-label={t('recentProjects.sortAria')}
                  >
                    <span className="recent-projects__filter-menu-label" aria-hidden="true">
                      {t('recentProjects.sortAria')}
                    </span>
                    {SORT_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={sort === option.id}
                        className={sort === option.id ? 'is-active' : undefined}
                        onClick={() => {
                          trackCollection('sort', {
                            sort_value:
                              option.id === 'updatedAsc'
                                ? 'updated_asc'
                                : option.id === 'nameAsc'
                                  ? 'name_asc'
                                  : 'updated_desc',
                          });
                          setSort(option.id);
                          setOpenHeaderMenu(null);
                        }}
                      >
                        <span>{t(option.labelKey)}</span>
                        <span className="recent-projects__filter-menu-check" aria-hidden="true">
                          {sort === option.id ? <Icon name="check" size={13} /> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div
                    className="recent-projects__filter-menu-group"
                    role="group"
                    aria-label={t('designs.viewToggleAria')}
                  >
                    <span className="recent-projects__filter-menu-label" aria-hidden="true">
                      {t('designs.viewToggleAria')}
                    </span>
                    {VIEW_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={view === option.id}
                        className={view === option.id ? 'is-active' : undefined}
                        onClick={() => {
                          if (view !== option.id) {
                            trackCollection('view_toggle', { view_value: option.id });
                            setView(option.id);
                          }
                          setOpenHeaderMenu(null);
                        }}
                      >
                        <span>{t(option.labelKey)}</span>
                        <span className="recent-projects__filter-menu-check" aria-hidden="true">
                          {view === option.id ? <Icon name="check" size={13} /> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </header>
      ) : (
        <header className="recent-projects__head">
          <h2 className="recent-projects__title">{t('recentProjects.title')}</h2>
          {onViewAll ? (
            <button
              type="button"
              className="recent-projects__view-all"
              onClick={onViewAll}
              data-testid="recent-projects-view-all"
            >
              <span>{t('recentProjects.viewAll')}</span>
              <Icon name="chevron-right" size={12} />
            </button>
          ) : null}
        </header>
      )}
      {selectionMode ? (
        <div
          className="recent-projects__bulkbar"
          role="toolbar"
          aria-label={t('recentProjects.multiSelect')}
        >
          <span className="recent-projects__bulkbar-count">
            {t('designs.selectedCount', { n: selectedCount })}
          </span>
          <div className="recent-projects__bulkbar-actions">
            {onDelete ? (
              <button
                type="button"
                className="danger"
                disabled={!selectedCount}
                onClick={() => {
                  trackCollection('bulk_delete', {
                    selection_count_bucket: countBucket(selectedCount),
                  });
                  setPendingSelection(selectionKey);
                }}
              >
                <Icon name="trash" size={14} /> {bulkAction}
              </button>
            ) : null}
            <button type="button" className="ghost" onClick={exitSelectionMode}>
              {t('designs.cancelSelect')}
            </button>
          </div>
        </div>
      ) : null}
      {refreshFailed && <p role="alert">{t('common.networkFailure')}</p>}
      {normalizedQuery && !visibleProjects.length && (
        <ProjectsNoMatch query={query} onClear={() => setQuery('')} />
      )}
      <div
        ref={rowRef}
        className={`recent-projects__row${fullPageGrid ? ` recent-projects__row--${view}` : ''}${menuOpenId ? ' recent-projects__row--menu-open' : ''}${selectionMode ? ' is-selecting' : ''}`}
        role="list"
      >
        {visibleProjects.map(project => {
          const cover = projectCover(project, coverByProject[coverKey(project)] ?? null);
          const selected = selectedProjectIds.has(project.id);
          const opening = openingProjectId === project.id;
          return (
            <div
              key={project.id}
              role="listitem"
              className={`recent-projects__card${menuOpenId === project.id ? ' is-menu-open' : ''}${selected ? ' is-selected' : ''}${opening ? ' is-opening' : ''}`}
              data-project-id={project.id}
            >
              {selectionMode ? (
                <button
                  type="button"
                  className="recent-projects__select-check"
                  aria-pressed={selected}
                  aria-label={project.name}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleSelection(project.id);
                  }}
                >
                  <span aria-hidden>
                    {selected ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        width={16}
                        height={16}
                        style={{ display: 'block' }}
                      >
                        <path d="M9.9997 15.1709L19.1921 5.97852L20.6063 7.39273L9.9997 17.9993L3.63574 11.6354L5.04996 10.2212L9.9997 15.1709Z" />
                      </svg>
                    ) : null}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                className="recent-projects__card-main"
                {...(isActive && !selectionMode && !opening && openIntent(project.id))}
                onClick={() => {
                  if (selectionMode) {
                    toggleSelection(project.id);
                    return;
                  }
                  if (opening) return;
                  const openRequestId = analytics.newRequestId();
                  trackCollection('project_open', {
                    project_key: project.id,
                    project_relation: 'self',
                  }, openRequestId);
                  // Release every background cover slot before the project view
                  // starts its foreground files/content reads. Waiting for the
                  // entry shell to unmount is too late: navigation itself needs
                  // those same browser connections. Suspending the thumbnail
                  // gate also unmounts still-loading preview iframes so their
                  // document loads stop competing immediately (Batch A §4.2);
                  // already-loaded frames stay rendered.
                  abortBackgroundCoverRequests();
                  suspendThumbnailLoads();
                  try {
                    const result = onOpen(project.id);
                    if (result && typeof result === 'object' && 'then' in result) {
                      void Promise.resolve(result).then(
                        (opened) => {
                          if (opened === false) resumeBackgroundCoverRequests();
                        },
                        () => {
                          resumeBackgroundCoverRequests();
                        },
                      );
                    } else if (result === false) {
                      resumeBackgroundCoverRequests();
                    }
                  } catch {
                    resumeBackgroundCoverRequests();
                  }
                }}
                aria-busy={opening ? true : undefined}
                title={project.name}
              >
                {opening ? (
                  <span className="recent-projects__card-opening" aria-hidden>
                    <Icon name="spinner" size={20} />
                  </span>
                ) : null}
                <div
                  className={`recent-projects__card-thumb recent-projects__card-thumb-${cover.kind}`}
                  style={cover.style}
                  aria-hidden
                >
                  <CoverVisibilitySentinel
                    projectId={project.id}
                    onVisible={handleCoverCardVisible}
                  />
                  {(cover.kind === 'image' || cover.kind === 'logo') && cover.src ? (
                    <img
                      className="recent-projects__thumb-media"
                      src={cover.src}
                      alt=""
                      loading="lazy"
                    />
                  ) : cover.kind === 'video' && cover.src ? (
                    <video
                      className="recent-projects__thumb-media"
                      src={cover.src}
                      muted
                      preload="metadata"
                      playsInline
                    />
                  ) : cover.kind === 'html' && cover.src ? (
                    <RecentProjectHtmlThumb
                      src={cover.src}
                      initial={cover.initial}
                      diagnostic={`${project.id}:${cover.name ?? 'unknown'}`}

                    />
                  ) : (
                    <span className="recent-projects__card-glyph">{cover.initial}</span>
                  )}
                </div>
                <div className="recent-projects__card-meta">
                  <div className="recent-projects__card-name-row">
                    <span className="recent-projects__card-name">{project.name}</span>
                    {project.status && project.status.value !== 'not_started' && (
                      <span className={styles.status} data-status={project.status.value}>
                        {t(STATUS_LABEL_KEYS[project.status.value])}
                      </span>
                    )}
                  </div>
                  <div className="recent-projects__card-footer">
                    <div className="recent-projects__card-time">
                      <span className="recent-projects__card-when">
                        {relativeTime(project.updatedAt, t)}
                      </span>
                    </div>
                    <div className="design-card-tag-row">
                      <ProjectTag category={projectCategory(project)} />
                    </div>
                  </div>
                </div>
              </button>
              {actionsAvailable && !selectionMode ? (
                <div
                  className="recent-projects__card-menu-anchor"
                  ref={menuOpenId === project.id ? menuContainerRef : undefined}
                  onKeyDown={event => {
                    if (event.key !== 'Escape' || menuOpenId !== project.id) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setMenuOpenId(null);
                    event.currentTarget.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus();
                  }}
                >
                  <button
                    type="button"
                    className="recent-projects__card-more"
                    aria-label={t('designs.menuMore')}
                    aria-haspopup="menu"
                    aria-expanded={menuOpenId === project.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      trackCollection('more_menu', {
                        project_key: project.id,
                        project_relation: 'self',
                      });

                      setMenuOpenId((current) => current === project.id ? null : project.id);
                    }}
                  >
                    <Icon name="more-horizontal" size={14} />
                  </button>
                  {menuOpenId === project.id ? (
                    <div
                      className="recent-projects__card-menu"
                      data-placement={menuPlacement}
                      ref={menuRef}
                      role="menu"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {onRename ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => startRename(project)}
                        >
                          <Icon name="pencil" size={14} />
                          <span>{t('designs.menuRename')}</span>
                        </button>
                      ) : null}
                      {onDuplicate ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => requestDuplicate(project)}
                        >
                          <Icon name="copy" size={14} />
                          <span>{t('designs.menuDuplicate')}</span>
                        </button>
                      ) : null}
                      {null === project.id ? (
                        null
                      ) : null}
                      {onDelete ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="danger"
                          onClick={() => requestDelete(project)}
                        >
                          <Icon name="close" size={14} />
                          <span>{t(project.metadata?.baseDir ? 'designs.removeAction' : 'designs.menuDelete')}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {renameTarget ? (
        <Dialog
          as="form"
          className="modal-rename"
          onClose={cancelRename}
          closeOnEscape
          ariaLabelledBy={renameTitleId}
          onSubmit={(event) => {
            event.preventDefault();
            commitRename();
          }}
        >
          <DialogTitle id={renameTitleId}>{t('designs.renameTitle')}</DialogTitle>
          <label>
            {t('designs.renamePrompt', { name: renameTarget.original })}
            <input
              type="text"
              value={renameInput}
              autoFocus
              onChange={(event) => setRenameInput(event.target.value)}
            />
          </label>
          <DialogFooter className="row">
            <button type="button" onClick={cancelRename}>
              {t('designs.renameCancel')}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!renameInput.trim() || renameInput.trim() === renameTarget.original}
            >
              {t('designs.renameSave')}
            </button>
          </DialogFooter>
        </Dialog>
      ) : null}
      {resultToast}
      {duplicateFlow.failure ? (
        <Toast
          message={t('designs.duplicateFailed', { name: duplicateFlow.failure.name })}
          details={duplicateFlow.failure.reason}
          role="alert"
          tone="error"
          ttlMs={10_000}
          portalToBody
          onDismiss={duplicateFlow.dismissFailure}
        />
      ) : null}
      <ProjectDeleteConfirmDialog
        projectName={deleteFlow.target?.name ?? null}
        keepsFolder={Boolean(deleteFlow.target?.metadata?.baseDir)}
        pending={deleteFlow.pending}
        failed={deleteFlow.failed}
        errorCode={deleteFlow.errorCode}
        onCancel={deleteFlow.cancel}
        onConfirm={() => void deleteFlow.commit()}
      />
      <ConfirmDialog
        open={bulkDeleteOpen}
        title={bulkAction}
        destructive
        onCancel={() => setPendingSelection(null)}
        onConfirm={() => void commitBulkDelete()}
        confirmLabel={bulkAction}
        cancelLabel={t('designs.renameCancel')}
      >
        {managed.length > 0 && (
          <>
            <p>{t('designs.deleteSelectedConfirm')}</p>
            <ul className={styles.bulkNames}>
              {managed.map(project => <li key={project.id}>{project.name}</li>)}
            </ul>
          </>
        )}
        {imported.length > 0 && (
          <>
            <p>{t('designs.removeSelectedConfirm')}</p>
            <ul className={styles.bulkNames}>
              {imported.map(project => <li key={project.id}>{project.name}</li>)}
            </ul>
          </>
        )}
      </ConfirmDialog>
    </section>
  );
}

// Card thumbnails render plain HTML through a lazy sandboxed iframe.
function RecentProjectHtmlThumb({
  src,
  initial,
  diagnostic,
}: {
  src: string;
  initial: string;
  diagnostic: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  // The iframe document load is deferred until the card is near the viewport
  // and one of the shared thumbnail load slots is free, so a large grid
  // cannot flood the daemon with background document loads (Batch A §4.2).
  const { ref: inViewRef, inView } = useInView<HTMLSpanElement>({
    rootMargin: THUMBNAIL_OVERSCAN_MARGIN,
  });
  const { canLoad, settle } = useThumbnailLoadSlot(inView && !failed);
  if (failed) {
    return <span className="recent-projects__card-glyph">{initial}</span>;
  }
  if (!canLoad) {
    return (
      <span ref={inViewRef} className="recent-projects__card-glyph">
        {initial}
      </span>
    );
  }
  return (
    <iframe
      className="recent-projects__thumb-iframe"
      src={mutedMotionCoverUrl(src)}
      title=""
      loading="lazy"
      sandbox="allow-scripts"
      tabIndex={-1}
      onLoad={settle}
      onError={() => {
        settle();
        console.warn('[project-cover] failed to load HTML cover:', diagnostic);
        setFailed(true);
      }}
    />
  );
}

// Zero-interaction marker that tells the strip when a card's thumbnail area
// first comes near the viewport. Cover probes (files scan + HEAD) start only
// after this fires, so offscreen cards in a 100+ project grid cost nothing
// until scrolled toward (Batch A §4.2).
function CoverVisibilitySentinel({
  projectId,
  onVisible,
}: {
  projectId: string;
  onVisible: (projectId: string) => void;
}) {
  const { ref, inView } = useInView<HTMLSpanElement>({
    rootMargin: THUMBNAIL_OVERSCAN_MARGIN,
  });
  const seenRef = useRef(false);
  useEffect(() => {
    if (!inView || seenRef.current) return;
    seenRef.current = true;
    onVisible(projectId);
  }, [inView, onVisible, projectId]);
  return (
    <span
      ref={ref}
      aria-hidden
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', visibility: 'hidden' }}
    />
  );
}

function relativeTime(ts: number, t: ReturnType<typeof useT>): string {
  const diff = Date.now() - ts;
  const min = 60_000;
  const hr = 60 * min;
  const day = 24 * hr;
  if (diff < min) return t('common.justNow');
  if (diff < hr) return t('common.minutesAgo', { n: Math.floor(diff / min) });
  if (diff < day) return t('common.hoursAgo', { n: Math.floor(diff / hr) });
  if (diff < 7 * day) return t('common.daysAgo', { n: Math.floor(diff / day) });
  return new Date(ts).toLocaleDateString();
}

export function projectCover(
  project: Project,
  override: ProjectCoverOverride | null
): {
  kind: 'image' | 'video' | 'html' | 'logo' | 'fallback';
  src?: string;
  style: CSSProperties;
  initial: string;
  name?: string;
} {
  let h = 0;
  for (let i = 0; i < project.id.length; i += 1) {
    h = (h * 31 + project.id.charCodeAt(i)) >>> 0;
  }
  const hue = h % 360;
  const hue2 = (hue + 38) % 360;
  const style: CSSProperties = {
    background: `radial-gradient(circle at 30% 28%, hsl(${hue} 70% 78% / 0.55), transparent 42%), linear-gradient(135deg, hsl(${hue} 65% 88%), hsl(${hue2} 70% 90%))`,
  };
  const trimmed = project.name.trim();
  const initial = (trimmed ? Array.from(trimmed)[0]! : '?').toUpperCase();
  if (override) {
    return {
      kind: override.kind,
      src: override.url ?? projectCoverUrl(
        project.id,
        override.name,
        override.mtime
      ),
      style,
      initial,
      name: override.name,
    };
  }
  const meta = project.metadata;
  const entry = meta?.entryFile;
  if (entry) {
    const src = projectCoverUrl(
      project.id,
      entry,
      project.updatedAt
    );
    if (meta?.kind === 'image') return { kind: 'image', src, style, initial };
    if (meta?.kind === 'video') return { kind: 'video', src, style, initial };
    if (/\.html?$/i.test(entry)) return { kind: 'html', src, style, initial, name: entry };
  }
  return { kind: 'fallback', style, initial };
}

export type ProjectCategory = 'prototype' | 'media';
export type ProjectCardCategory = ProjectCategory;

/** The card uses a generic Game label for retired or unknown project kinds. */
export function projectCardCategory(project: Project): ProjectCardCategory {
  return projectCategory(project);
}

export type ProjectKindFilterCategory =
  | 'prototype'
  | 'image'
  | 'hyperframes'
  | 'video'
  | 'audio'
  | 'webgl';

export function projectKindFilterCategory(project: Project): ProjectKindFilterCategory {
  switch (project.metadata?.intent) {
    case 'hyperframes':
      return 'hyperframes';
    case 'webgl-experience':
      return 'webgl';
    default:
      break;
  }
  switch (project.metadata?.kind) {
    case 'image':
      return 'image';
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
    default:
      return 'prototype';
  }
}

export function projectCategory(project: Project): ProjectCategory {
  const meta = project.metadata;
  if (meta?.kind === 'image' || meta?.kind === 'video' || meta?.kind === 'audio') {
    return 'media';
  }
  return 'prototype';
}

/** The glyph each kind chip leads with — the same icon that kind wears in the
 *  Home type rail, so a card and the rail name the same thing the same way. */
const PROJECT_TAG_ICON: Record<ProjectCardCategory, IconName> = {
  prototype: 'artboard',
  media: 'image',
};

function projectTagLabel(category: ProjectCategory, t: ReturnType<typeof useT>): string {
  return category === 'media' ? t('designs.tagMedia') : t('designs.tagPrototype');
}

export function ProjectTag({ category }: { category: ProjectCategory }) {
  const t = useT();
  const label = projectTagLabel(category, t);
  return (
    <span className={`design-card-tag tag-${category}`}>
      <Icon name={PROJECT_TAG_ICON[category]} size={12} className="design-card-tag__icon" />
      {label}
    </span>
  );
}
