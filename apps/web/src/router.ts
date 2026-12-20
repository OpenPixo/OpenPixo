// Tiny URL router. We avoid pulling in react-router for two reasons:
// the surface area we need is small (three routes, plain pushState), and
// we want a single source of truth for "what file is open" — encoding
// that in the URL is the simplest way to make it deep-linkable.

import { useSyncExternalStore } from 'react';

import { navigationTiming, navigationPage, observeNavigation } from './observability/navigation-timing';


// Entry-shell sub-views. The home/project landing renders one of three
// columns and each sub-view now owns a top-level path so the browser
// back/forward buttons work, deep links are shareable, and per-tab
// state isn't trapped behind a `useState` boundary.
export type EntryHomeView =
  | 'home'
  | 'onboarding'
  | 'projects'
  // Persisted workspace tabs resolve these destinations to current views.
  | 'plugins'
  | 'store'
  // 游戏管理: every public link on the account, single-player and multiplayer.
  | 'game-hub'
  // 生成: the one generator for images, audio and 3D, with or without a game.
  | 'generate'
  // 工具: tools that start from a picture the user has (specs/current/tools-page.md).
  | 'tools'
  // 角色: finished characters whose gear can be changed, for every game.
  | 'characters'
  // 动态角色: one character that moves, made from one portrait.
  | 'motion'
  | 'integrations'
  | 'community'
  | 'drafts'
  | 'all-projects'
  | 'board'
  // Full-page personal Settings surface. `/settings` renders the same
  // SettingsDialog component in its `page` presentation instead of the modal.
  | 'settings';

export type Route =
  {
      kind: 'home';
      view: EntryHomeView;
      storeItemName?: string;
      storeTab?: 'style' | 'recipe' | 'character-card';
      /** 生成 opened for this game (`/generate/:projectId`); absent is the page's last choice. */
      generateProjectId?: string;
      /** One tool (`/tools/:id`, the recipe id without `openpixo/`); absent is the gallery. */
      toolId?: string;
      /** One character (`/characters/:id`); absent is the list. */
      characterId?: string;
      /** One moving character (`/motion/:id`); absent is the page. */
      motionId?: string;
    } | {
      kind: 'project';
      projectId: string;
      /**
       * Deep-link to a specific conversation inside the project. When
       * present, the project view picks this conversation as the active
       * one instead of defaulting to `list[0]`. Falls back to the
       * default picker when the routed conversation no longer exists.
       * Added for issue #1505 (Routines history → specific conversation).
       */
      conversationId?: string | null;
      fileName: string | null;
    } | { kind: 'marketplace' } | { kind: 'marketplace-detail'; pluginId: string };

export function parseRoute(pathname: string): Route {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (['collab-demo', 'members', 'board', 'workspace-settings', 'all-projects'].includes(parts[0] ?? '')) {
    return { kind: 'home', view: 'home' };
  }
  if (parts.length === 0) return { kind: 'home', view: 'home' };
  const movedStoreTabs = { styles: 'style', recipes: 'recipe', 'character-cards': 'character-card' } as const;
  if (parts[0] === 'store' && parts.length === 2 && Object.hasOwn(movedStoreTabs, parts[1] ?? '')) {
    return { kind: 'home', view: 'store', storeTab: movedStoreTabs[parts[1] as keyof typeof movedStoreTabs] };
  }
  if (parts[0] === 'store') return { kind: 'home', view: 'store', ...(parts[1] ? { storeItemName: decodeURIComponent(parts.slice(1).join('/')) } : {}) };
  if (parts[0] === 'game-hub' && !parts[1]) return { kind: 'home', view: 'game-hub' };
  if (parts[0] === 'characters') {
    return { kind: 'home', view: 'characters', ...(parts[1] ? { characterId: decodeURIComponent(parts[1]) } : {}) };
  }
  if (parts[0] === 'motion') {
    return { kind: 'home', view: 'motion', ...(parts[1] ? { motionId: decodeURIComponent(parts[1]) } : {}) };
  }
  if (parts[0] === 'tools') {
    return { kind: 'home', view: 'tools', ...(parts[1] ? { toolId: decodeURIComponent(parts[1]) } : {}) };
  }
  if (parts[0] === 'generate') {
    return { kind: 'home', view: 'generate', ...(parts[1] ? { generateProjectId: decodeURIComponent(parts[1]) } : {}) };
  }
  if (parts[0] === 'onboarding') {
    return { kind: 'home', view: 'onboarding' };
  }
  if (parts[0] === 'projects') {
    if (parts[1]) {
      const projectId = decodeURIComponent(parts[1]);
      // 生成 used to be a tab of each game; its old address opens the one page with that game picked.
      if (parts[2] === 'generate') return { kind: 'home', view: 'generate', generateProjectId: projectId };
      // /projects/:id/conversations/:cid[/files/...]
      if (parts[2] === 'conversations' && parts[3]) {
        const conversationId = decodeURIComponent(parts[3]);
        if (parts[4] === 'files' && parts[5]) {
          return {
            kind: 'project',
            projectId,
            conversationId,
            fileName: decodeURIComponent(parts.slice(5).join('/')),
          };
        }
        return { kind: 'project', projectId, conversationId, fileName: null };
      }
      // /projects/:id/files/...
      if (parts[2] === 'files' && parts[3]) {
        return {
          kind: 'project',
          projectId,
          conversationId: null,
          fileName: decodeURIComponent(parts.slice(3).join('/')),
        };
      }
      return { kind: 'project', projectId, conversationId: null, fileName: null };
    }
    return { kind: 'home', view: 'projects' };
  }
  if (parts[0] === 'plugins' && !parts[1]) {
    return { kind: 'home', view: 'store' };
  }
  if (parts[0] === 'integrations') {
    return { kind: 'home', view: 'integrations' };
  }
  if (parts[0] === 'settings') {
    return { kind: 'home', view: 'settings' };
  }
  if (parts[0] === 'drafts' && !parts[1]) {
    return { kind: 'home', view: 'drafts' };
  }
  // Phase 2B / spec §11.6 — marketplace deep UI routes. Two paths:
  //   /marketplace            → catalog grid (MarketplaceView)
  //   /marketplace/<pluginId> → detail page (PluginDetailView)
  // Aliases to /plugins remain reserved for the public site (spec §13);
  // in-app we keep /marketplace canonical.
  if (parts[0] === 'marketplace' || parts[0] === 'plugins') {
    if (parts[1]) {
      return { kind: 'marketplace-detail', pluginId: decodeURIComponent(parts[1]) };
    }
    return { kind: 'marketplace' };
  }
  return { kind: 'home', view: 'home' };
}

export function buildPath(route: Route): string {
  if (route.kind === 'home') {
    if (route.view === 'onboarding') return '/onboarding';
    if (route.view === 'projects') return '/projects';
    if (route.view === 'plugins') return '/store';
    if (route.view === 'store') {
      if (route.storeItemName) return `/store/${encodeURIComponent(route.storeItemName)}`;
      return route.storeTab ? `/store/${{ style: 'styles', recipe: 'recipes', 'character-card': 'character-cards' }[route.storeTab]}` : '/store';
    }
    if (route.view === 'game-hub') return '/game-hub';
    if (route.view === 'characters') return route.characterId ? `/characters/${encodeURIComponent(route.characterId)}` : '/characters';
    if (route.view === 'motion') return route.motionId ? `/motion/${encodeURIComponent(route.motionId)}` : '/motion';
    if (route.view === 'tools') return route.toolId ? `/tools/${encodeURIComponent(route.toolId)}` : '/tools';
    if (route.view === 'generate') return route.generateProjectId ? `/generate/${encodeURIComponent(route.generateProjectId)}` : '/generate';
    if (route.view === 'integrations') return '/integrations';
    if (route.view === 'community') return '/';
    if (route.view === 'drafts') return '/drafts';
    if (route.view === 'all-projects') return '/all-projects';
    if (route.view === 'board') return '/board';
    if (route.view === 'settings') return '/settings';
    return '/';
  }
  if (route.kind === 'marketplace') return '/marketplace';
  if (route.kind === 'marketplace-detail') return `/marketplace/${encodeURIComponent(route.pluginId)}`;
  const id = encodeURIComponent(route.projectId);
  const file = route.fileName
    ? route.fileName.split('/').map((s) => encodeURIComponent(s)).join('/')
    : null;
  if (route.conversationId) {
    const cid = encodeURIComponent(route.conversationId);
    return file
      ? `/projects/${id}/conversations/${cid}/files/${file}`
      : `/projects/${id}/conversations/${cid}`;
  }
  return file ? `/projects/${id}/files/${file}` : `/projects/${id}`;
}

// Centralized navigation. Components call this instead of mutating
// `window.location` directly so we can fan the change out to any
// `useRoute()` subscriber via a custom event.
//
// The `popstate` dispatch is deferred to a microtask so that callers
// can safely invoke `navigate()` from inside a `useState` updater or
// during a render commit phase without triggering React's
// "Cannot update a component while rendering a different component"
// warning. The `history` API call itself stays synchronous so the URL
// bar updates immediately; only the `useRoute()` subscriber updates
// are deferred past the current render.
// Each history entry carries a monotonic depth (`pixoIndex`) so `goBack()` can
// tell whether there is an in-app entry behind the current one. We store it in
// `history.state` — nothing else reads host history state — so it survives
// reloads and the browser's own back/forward. The very first entry (a fresh
// load or deep link) has no state, which reads as index 0.
interface HistoryState {
  pixoIndex: number;
}

export type NavigationGuard = () => boolean | Promise<boolean>;

const navigationGuards = new Set<NavigationGuard>();
let guardedNavigationSequence = 0;

interface AcceptedHistoryLocation {
  pathname: string;
  index: number;
}

interface ApprovedHistoryTraversal {
  expectedIndex: number;
  sequence: number;
  timingOrigin: { at: number; iso: string };
}

const routeSubscribers = new Set<() => void>();
let popstateListenerInstalled = false;
let dispatchingCommittedPopstate = false;
let acceptedHistoryLocation: AcceptedHistoryLocation | null = null;
let pendingHistoryRepair: AcceptedHistoryLocation | null = null;
let approvedHistoryTraversal: ApprovedHistoryTraversal | null = null;

export function registerNavigationGuard(guard: NavigationGuard): () => void {
  navigationGuards.add(guard);
  ensurePopstateCoordinator();
  return () => {
    navigationGuards.delete(guard);
    maybeRemovePopstateCoordinator();
  };
}

async function navigationGuardsAllow(): Promise<boolean> {
  for (const guard of [...navigationGuards]) {
    try {
      if (!(await guard())) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function runGuardedNavigation(action: (sequence: number) => void, onCancel?: (reason: 'guard_rejected' | 'superseded') => void): void {
  // Every newer navigation intent invalidates an older async guard, including
  // the no-guard fast path and a same-path no-op.
  const sequence = ++guardedNavigationSequence;
  approvedHistoryTraversal = null;
  if (navigationGuards.size === 0) {
    action(sequence);
    return;
  }
  void navigationGuardsAllow().then((allowed) => {
    if (allowed && sequence === guardedNavigationSequence) action(sequence);
    else { try { onCancel?.(sequence === guardedNavigationSequence ? 'guard_rejected' : 'superseded'); } catch { /* Observation only. */ } }
  });
}

function readHistoryIndex(): number {
  const state = window.history.state as Partial<HistoryState> | null;
  return typeof state?.pixoIndex === 'number' ? state.pixoIndex : 0;
}

function readHistoryLocation(): AcceptedHistoryLocation {
  return { pathname: window.location.pathname, index: readHistoryIndex() };
}

function isSameHistoryLocation(
  left: AcceptedHistoryLocation | null,
  right: AcceptedHistoryLocation,
): boolean {
  return left?.pathname === right.pathname && left.index === right.index;
}

function repairHistoryTraversal(
  previous: AcceptedHistoryLocation,
  target: AcceptedHistoryLocation,
): void {
  // A newer navigation may already have committed while an older native
  // Back/Forward guard was pending. Only repair when the browser is still on
  // that unapproved target and the UI authority is still the previous route.
  if (
    !isSameHistoryLocation(readHistoryLocation(), target)
    || !isSameHistoryLocation(acceptedHistoryLocation, previous)
  ) {
    return;
  }

  const repairDelta = previous.index - target.index;
  if (repairDelta !== 0) {
    pendingHistoryRepair = previous;
    window.history.go(repairDelta);
    return;
  }

  // A foreign/deep-link entry may not carry a distinct pixoIndex. Preserve the
  // accepted route without recursively dispatching another popstate.
  window.history.pushState({ pixoIndex: previous.index }, '', previous.pathname);
  acceptedHistoryLocation = previous;
}

function notifyRouteSubscribers(): void {
  for (const subscriber of [...routeSubscribers]) subscriber();
}

function ensurePopstateCoordinator(): void {
  if (popstateListenerInstalled) return;
  acceptedHistoryLocation = readHistoryLocation();
  window.addEventListener('popstate', handlePopstate);
  popstateListenerInstalled = true;
}

function maybeRemovePopstateCoordinator(): void {
  if (!popstateListenerInstalled || navigationGuards.size > 0 || routeSubscribers.size > 0) return;
  window.removeEventListener('popstate', handlePopstate);
  popstateListenerInstalled = false;
  acceptedHistoryLocation = null;
  pendingHistoryRepair = null;
  approvedHistoryTraversal = null;
  guardedNavigationSequence += 1;
}

function handlePopstate(): void {
  const target = readHistoryLocation();
  if (dispatchingCommittedPopstate) {
    acceptedHistoryLocation = target;
    notifyRouteSubscribers();
    return;
  }

  if (
    pendingHistoryRepair
    && pendingHistoryRepair.pathname === target.pathname
    && pendingHistoryRepair.index === target.index
  ) {
    acceptedHistoryLocation = pendingHistoryRepair;
    pendingHistoryRepair = null;
    return;
  }
  pendingHistoryRepair = null;

  // goBack() already waited for the guard before asking the browser to move.
  // Consume that exact traversal here instead of running the same async safe
  // exit twice. A mismatched popstate is a different navigation and must still
  // pass through the normal guard path.
  const approvedTraversal = approvedHistoryTraversal;
  approvedHistoryTraversal = null;
  if (
    approvedTraversal
    && approvedTraversal.sequence === guardedNavigationSequence
    && approvedTraversal.expectedIndex === target.index
  ) {
    const source = parseRoute(acceptedHistoryLocation?.pathname ?? target.pathname);
    const destination = parseRoute(target.pathname);
    if (destination.kind !== 'project' && navigationPage(source) !== navigationPage(destination)) {
      observeNavigation(() => { const id = navigationTiming.beginPage(source, destination, approvedTraversal.timingOrigin); navigationTiming.commit(id); });
    }
    acceptedHistoryLocation = target;
    notifyRouteSubscribers();
    return;
  }

  const previous = acceptedHistoryLocation ?? target;
  reportUnpromptedProjectExit('history', previous.pathname, target.pathname);
  const sourceRoute = parseRoute(previous.pathname);
  const targetRoute = parseRoute(target.pathname);
  const timingId = observeNavigation(() => targetRoute.kind !== 'project' && navigationPage(sourceRoute) !== navigationPage(targetRoute)
    ? navigationTiming.beginPage(sourceRoute, targetRoute) : null);
  const commitTiming = () => { if (timingId) observeNavigation(() => navigationTiming.commit(timingId)); };
  const sequence = ++guardedNavigationSequence;
  if (navigationGuards.size === 0) {
    commitTiming();
    acceptedHistoryLocation = target;
    notifyRouteSubscribers();
    return;
  }

  void navigationGuardsAllow().then((allowed) => {
    if (sequence !== guardedNavigationSequence) {
      if (timingId) observeNavigation(() => navigationTiming.finish(timingId, 'cancelled', 'superseded'));
      repairHistoryTraversal(previous, target);
      return;
    }
    if (allowed) {
      commitTiming();
      acceptedHistoryLocation = target;
      notifyRouteSubscribers();
      return;
    }
    if (timingId) observeNavigation(() => navigationTiming.finish(timingId, 'cancelled', 'guard_rejected'));
    repairHistoryTraversal(previous, target);
  });
}

interface NavigationOptions {
  replace?: boolean;
  onCommit?: () => void;
  onCancel?: (reason: 'guard_rejected' | 'superseded' | 'same_route') => void;
}

/**
 * The desktop once left a running chat for Home with no input and nothing
 * said which code moved it (D5). Its renderer log keeps the page's warnings,
 * so a project exit with no user input behind it names the route change and
 * the stack that made it. A click or key press a moment earlier is the normal
 * way out of a project and stays quiet.
 */
function reportUnpromptedProjectExit(via: 'navigate' | 'history', fromPath: string, toPath: string): void {
  if (parseRoute(fromPath).kind !== 'project' || parseRoute(toPath).kind === 'project') return;
  const activation = (window.navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
  if (activation?.isActive !== false) return;
  const stack = new Error('route change').stack?.split('\n').slice(1).join('\n') ?? '';
  console.warn(`[openpixo] left a project without user input (${via}) ${fromPath} -> ${toPath}\n${stack}`);
}

function commitNavigation(route: Route, opts: NavigationOptions = {}): void {
  const target = buildPath(route);
  if (target === window.location.pathname) { observeNavigation(() => opts.onCancel?.('same_route')); return; }
  reportUnpromptedProjectExit('navigate', window.location.pathname, target);
  const index = readHistoryIndex();
  // `replace` keeps the current depth (it swaps the entry in place); a push
  // adds one level so the entry we are leaving becomes the "previous layer".
  const nextState: HistoryState = { pixoIndex: opts.replace ? index : index + 1 };
  if (opts.replace) {
    window.history.replaceState(nextState, '', target);
  } else {
    window.history.pushState(nextState, '', target);
  }
  acceptedHistoryLocation = readHistoryLocation();
  opts.onCommit?.();
  queueMicrotask(() => {
    dispatchingCommittedPopstate = true;
    try {
      window.dispatchEvent(new PopStateEvent('popstate'));
    } finally {
      dispatchingCommittedPopstate = false;
    }
  });
}

export function navigate(route: Route, opts: NavigationOptions = {}): void {
  const source = getRouteSnapshot();
  const id = observeNavigation(() => route.kind !== 'project' && navigationPage(source) !== navigationPage(route)
    ? navigationTiming.beginPage(source, route) : null);
  const options: NavigationOptions = { ...opts,
    onCommit: () => { observeNavigation(() => { if (id) navigationTiming.commit(id); else if (route.kind !== 'project') navigationTiming.cancel('route_changed'); }); opts.onCommit?.(); },
    onCancel: reason => { observeNavigation(() => { if (id) navigationTiming.finish(id, 'cancelled', reason); opts.onCancel?.(reason); }); },
  };
  runGuardedNavigation(() => commitNavigation(route, options), options.onCancel);
}

// Step back to the route the user actually came from. We pop the browser
// history stack (which `navigate()` builds via pushState) so "back" lands on
// the real previous layer — Projects, Tasks, a design system, wherever — not a
// hardcoded destination. When the current entry is the first in-app entry
// (`pixoIndex` 0: deep link or fresh load), there is nothing in-app to pop, so we
// navigate to `fallback` instead of letting `history.back()` escape the app.
export function goBack(fallback: Route): void {
  const timingOrigin = { at: performance.now(), iso: new Date().toISOString() };
  runGuardedNavigation((sequence) => {
    const index = readHistoryIndex();
    if (index > 0) {
      approvedHistoryTraversal = { expectedIndex: index - 1, sequence, timingOrigin };
      window.history.back();
    } else {
      commitNavigation(fallback, { replace: true });
    }
  });
}

let cachedPathname: string | null = null;
let cachedRoute: Route | null = null;

function getRouteSnapshot(): Route {
  // Native Back/Forward mutates window.location before its asynchronous guard
  // resolves. Keep render-time reads on the last accepted route until the
  // coordinator explicitly publishes the traversal.
  const pathname = acceptedHistoryLocation?.pathname ?? window.location.pathname;
  if (cachedPathname !== pathname || cachedRoute === null) {
    cachedPathname = pathname;
    cachedRoute = parseRoute(pathname);
  }
  return cachedRoute;
}

function subscribeToRouteChanges(onStoreChange: () => void): () => void {
  routeSubscribers.add(onStoreChange);
  ensurePopstateCoordinator();
  return () => {
    routeSubscribers.delete(onStoreChange);
    maybeRemovePopstateCoordinator();
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeToRouteChanges, getRouteSnapshot, getRouteSnapshot);
}
