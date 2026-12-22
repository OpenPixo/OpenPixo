// EntryShell — the centered-hero entry layout.
//
// This component owns the entire JSX render and local UI state for the home
// view (left rail + hero + projects views + new-project modal) and routes the
// first-run `/onboarding` view to `OnboardingView`. `EntryView` is a thin
// wrapper that passes data and callbacks through to this shell.

import { GeneratePage } from './generate/GeneratePage';
import { ToolsPage } from './tools/ToolsPage';
import { CharactersPage } from './characters/CharactersPage';
import { MotionPage } from './motion/MotionPage';
import { StoreProjectActions } from './StoreProjectActions';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { type ChatSessionMode, type CreateProjectExampleReference, type RunContextSelection, type StoreCatalogItem } from '@openpixo/contracts';
import type { OpenPixoHostProjectImportSuccess } from '@openpixo/host';
import { useAnalytics } from '../analytics/provider';
import { trackHomeNavClick, trackPageView, trackProjectsListControlsClick } from '../analytics/events';
import { useI18n } from '../i18n';
import { navigate, useRoute } from '../router';
import type {
  AgentInfo,
  ApiProtocol,
  AppConfig,
  ExecMode,
  Project,
  ProjectMetadata,
  SkillSummary,
} from '../types';
import { CenteredLoader } from './Loading';
import { useCharactersStatus } from '../providers/characters';
import { EntryNavRail, isGamesView, isStudioView, type EntryView as EntryViewKind } from './EntryNavRail';
import { GameHubView, useSharedGamesTab } from './game-hub/GameHubView';
import { ProjectSearchModal } from './ProjectSearchModal';
import { UpdaterPopup } from './UpdaterPopup';
import { WhatsNewPopup } from './WhatsNewPopup';
import { clearHomeComposerDraft, HomeView, selectHomeComposerDraft, type HomeComposerSubmit } from './HomeView';
import { entryStrategyRoutingFields } from './entry-strategy-routing';
import { homeWorkingDirCreateFields } from './home-working-dir';
import { RecentProjectsStrip } from './RecentProjectsStrip';
import {
  takeHomePromptHandoff,
  type HomePromptHandoff,
} from './home-hero/plugin-authoring';
import { Button } from '@openpixo/components';
import styles from './EntryShell.module.css';
import { IntegrationsView, type IntegrationTab } from './IntegrationsView';
import { InlineModelSwitcher } from './InlineModelSwitcher';
import { type EntrySettingsSection } from './EntrySettingsMenu';
import type { CreateInput } from './create-project-input';
import type { PluginShareAction, PluginShareProjectOutcome } from '../state/projects';
import { OnboardingView } from './onboarding/OnboardingView';
import { useFirstRunGuide } from '../state/first-run-guide';
import { SignInDialog } from './account/SignInDialog';
import onboardingStyles from './onboarding/Onboarding.module.css';
import { NewGameDialog } from './NewGameDialog';
import { homeSubmitOpensSetup } from './new-game/setup-routing';
import { NoAgentNotice } from './home/NoAgentNotice';
import { SAMPLE_TEMPLATE_ID, useQuickSample } from './new-game/quick-sample';
import { isMacPlatform } from '../utils/platform';
import { smoothScrollToTop } from '../utils/smoothScrollToTop';
import { summarizeProjectNameFromPrompt } from '../utils/projectName';
import type { ProviderModelsCache } from './providerModelsCache';
import {
  ENTRY_RAIL_STATE_EVENT,
  ENTRY_RAIL_TOGGLE_EVENT,
  ENTRY_SEARCH_OPEN_EVENT,
  readStoredRailOpen,
  requestEntryGuide,
  requestEntryNewGame,
  writeStoredRailOpen,
} from './entryRailBridge';
import { railWidthProperties, useRailWidth } from './entry-nav-rail/rail-width';

// The entry nav-rail is open by default; an explicit collapse is persisted so
// it survives both a home -> project -> home navigation (EntryShell unmounts on
// the project route) and a full reload. The storage key, the rail toggle/state
// window events, and the reader/writer live in `entryRailBridge` so the pinned
// Home tab's sidebar toggle (WorkspaceTabsBar, a sibling React tree) can share
// them without importing this module's graph.
export { ENTRY_RAIL_STATE_EVENT, ENTRY_RAIL_TOGGLE_EVENT };


type EntryCreateProjectInput = Omit<CreateInput, 'metadata'> & {
  metadata?: CreateInput['metadata'];
  pendingPrompt?: string;
  pluginId?: string;
  pluginSource?: string;
  pluginType?: string;
  appliedPluginSnapshotId?: string;
  pluginInputs?: Record<string, unknown>;
  /** Official example card the user picked under the automatic route. */
  exampleReference?: CreateProjectExampleReference;
  initialRunContext?: RunContextSelection | null;
  conversationMode?: ChatSessionMode;
  autoSendFirstMessage?: boolean;

  /**
   * The optimistic project already flushed by `onBeginProjectCreation`. The
   * create reuses this id (the daemon accepts a caller-minted id) instead of
   * starting a second hand-off.
   */
  optimisticProjectId?: string;
  requestId?: string;
  pendingFiles?: File[];
  userWorkingDirToken?: string;
  linkedDirs?: string[] | null;
};

/**
 * What App hands back once a Home send has entered the project frame
 * optimistically: the client-minted project id the create must reuse, and the
 * way to undo the hand-off (drop the optimistic row, return to Home with the
 * draft and staged files intact) when no project is going to be created —
 * a dismissed balance dialog, or a gate that could not answer.
 */
export interface OptimisticProjectCreationHandoff {
  projectId: string;
  rollback: (options?: { notice?: string }) => void;
}

export interface ProjectTitleHint {
  name: string;
}

interface Props {
  skills: SkillSummary[];
  projects: Project[];
  integrationInitialTab?: IntegrationTab;
  skillsLoading?: boolean;
  projectsLoading?: boolean;
  projectsLoadFailed?: boolean;
  // Execution / model-switching context. Threaded down from `App` so the
  // top-bar `InlineModelSwitcher` can render the active mode/agent/model
  // and persist changes through the same callbacks the project view uses.
  config: AppConfig;
  providerModelsCache?: ProviderModelsCache;
  onProviderModelsCacheChange?: Dispatch<SetStateAction<ProviderModelsCache>>;
  agents: AgentInfo[];
  // True until the cold-start agent detection stream reaches `done`.
  agentsLoading?: boolean;


  daemonLive: boolean;
  onModeChange: (mode: ExecMode) => void;
  onAgentChange: (id: string) => void;
  onAgentModelChange: (
    id: string,
    choice: { model?: string; reasoning?: string; serviceTier?: string },
  ) => void;
  onApiProtocolChange: (protocol: ApiProtocol) => void;
  onApiModelChange: (model: string) => void;
  onConfigPersist: (cfg: AppConfig) => Promise<void> | void;
  onResetOnboarding?: (next: AppConfig) => void;
  /** True only when GET /api/app-config returned a real config object. */
  daemonAppConfigReady?: boolean;
  /** Non-optimistic daemon write for the silent-update preference. */
  onSilentUpdatePreferenceChange?: (allowSilentUpdates: boolean) => Promise<void>;
  initialSkills?: SkillSummary[];
  onSkillsRefresh?: () => Promise<SkillSummary[] | void> | void;
  onSkillsChanged?: (affectedSkillId?: string) => void;
  onRefreshAgents: () => Promise<AgentInfo[]> | AgentInfo[];
  onCreateProject: (input: EntryCreateProjectInput) => Promise<boolean> | boolean | void;
  /**
   * Flush the optimistic project frame for a Home send on the click tick,
   * before any admission check. Owned by App because the hand-off leaves the
   * Home route (and unmounts this shell).
   */
  onBeginProjectCreation: (input: EntryCreateProjectInput) => OptimisticProjectCreationHandoff;

  onCreatePluginShareProject: (
    pluginId: string,
    action: PluginShareAction,
    locale?: string,
  ) => Promise<PluginShareProjectOutcome>;
  onImportFolder?: (baseDir: string) => Promise<void> | void;
  onImportFolderResponse?: (response: OpenPixoHostProjectImportSuccess) => Promise<void> | void;
  onOpenProject: (
    id: string,
    fileName?: string,
    projectTitleHint?: ProjectTitleHint,
  ) => Promise<boolean> | boolean | void;
  onDeleteProject: (id: string) => Promise<boolean | void> | boolean | void;
  onDuplicateProject?: (id: string) => Promise<void> | void;
  onRenameProject: (id: string, name: string) => void;
  onProjectsRefresh?: () => Promise<void> | void;
  onOpenSettings: (section?: EntrySettingsSection) => void;
  onCompleteOnboarding: () => void;


}

// Map an EntryNavRail view id to the existing analytics `element` enum on
// `home/nav` ui_click. Keep this compatibility signal alongside the new
// Workspace navigation dimensions so established PostHog dashboards do not
// lose their historical series.
function navElementForView(
  next: EntryViewKind,
):
  | 'home'
  | 'projects'
  | 'integrations'
  | null {
  switch (next) {
    case 'home':
      return 'home';
    case 'projects':
      return 'projects';
    case 'integrations':
      return 'integrations';
    default:
      return null;
  }
}

// Tab views stay mounted (so previews/thumbnails survive a tab switch) but the
// inactive ones must leave layout, the accessibility tree, and tab order.
// `content-visibility: hidden` still reserves the hidden pane's block size,
// which pushes later sidebar destinations far below the sticky topbar.
function inactiveViewProps(active: boolean) {
  return {
    style: active ? undefined : ({ display: 'none' } as const),
    inert: !active,
    'aria-hidden': !active,
  };
}

function StudioNavigation({ view, onSelect }: { view: EntryViewKind; onSelect: (next: EntryViewKind) => void }) {
  const { t } = useI18n();
  const characters = useCharactersStatus();
  return (
    <nav className={[styles.sections, styles.studioSections].join(' ')} aria-label={t('entry.studio')}>
      <Button variant="ghost" aria-current={view === 'generate' ? 'page' : undefined} onClick={() => onSelect('generate')}>
        {t('generate.pageTitle')}
      </Button>
      <Button variant="ghost" aria-current={view === 'tools' || view === 'motion' ? 'page' : undefined} onClick={() => onSelect('tools')}>
        {t('tools.title')}
      </Button>
      {characters?.available && (
        <Button variant="ghost" aria-current={view === 'characters' ? 'page' : undefined} onClick={() => onSelect('characters')}>
          {t('characters.title')}
        </Button>
      )}
    </nav>
  );
}

export function EntryShell({
  skills,
  projects,
  integrationInitialTab = 'mcp',
  skillsLoading = false,
  projectsLoading = false,
  projectsLoadFailed = false,
  config,
  providerModelsCache: sharedProviderModelsCache,
  onProviderModelsCacheChange,
  agents,
  agentsLoading = false,


  daemonLive,
  onModeChange,
  onAgentChange,
  onAgentModelChange,
  onApiProtocolChange,
  onApiModelChange,
  onConfigPersist,
  onResetOnboarding,
  daemonAppConfigReady = false,
  onSilentUpdatePreferenceChange,
  initialSkills,
  onSkillsRefresh,
  onSkillsChanged,
  onRefreshAgents,
  onCreateProject,
  onBeginProjectCreation,

  onImportFolder,
  onImportFolderResponse,
  onOpenProject,
  onDeleteProject,
  onDuplicateProject,
  onRenameProject,
  onProjectsRefresh,
  onOpenSettings,
  onCompleteOnboarding,


}: Props) {
  const { t } = useI18n();
  // Each entry view has its own URL for navigation and deep links.
  const route = useRoute();
  const view: EntryViewKind = route.kind === 'home' ? route.view : 'home';


  const studio = isStudioView(view);
  const games = isGamesView(view);
  const localGames = games && view !== 'game-hub';
  const sharedGames = useSharedGamesTab(games);
  const warmSharedGames = localGames && sharedGames ? () => { void sharedGames.refresh(); } : undefined;
  async function openLocalGame(id: string): Promise<boolean> {
    return (await onOpenProject(id)) !== false;
  }

  const [homeSetup, setHomeSetup] = useState<{ prompt: string; files: File[]; fromComposer?: boolean } | null>(null);
  // Set once the Home launcher made its game, so closing it does not pull focus back to Home.
  const homeSetupCreated = useRef(false);
  const [packNewGame, setPackNewGame] = useState<StoreCatalogItem | null>(null);
  const onboardingSample = useQuickSample(onImportFolderResponse);
  const guide = useFirstRunGuide();
  const [signInOpen, setSignInOpen] = useState(false);
  // Home has NO low-balance surface, and since T66 (product 2026-09-07) neither
  // does anywhere else: a positive balance produces nothing at all and the run
  // just starts. Home reached that end state first — ruling 2026-09-06 (T53),
  // "什么都不显示,有余额就允许运行" — and the project page has now been pulled
  // level with it, so `handlePluginLoopSubmit` having no low-balance branch is
  // simply the shape of the gate: there is no such result kind to handle.
  // The rail keeps its own compact expand affordance when collapsed. It opens
  // by default; only a user toggle (`toggleRail`) is persisted, so a default
  // is never written back as if it were a choice.
  const [railOpen, setRailOpen] = useState<boolean>(readStoredRailOpen);
  const railWidth = useRailWidth();
  const railToggledRef = useRef(false);
  const toggleRail = useCallback(() => {
    railToggledRef.current = true;
    setRailOpen((open) => !open);
  }, []);
  const [projectSearchOpen, setProjectSearchOpen] = useState(false);

  // ⌘K / Ctrl+K opens the project search palette — same as clicking the rail
  // search item. ⌘B / Ctrl+B toggles the nav rail, like its header toggle.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.isComposing
        || (
          target instanceof Element
          && target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
          )
        )
      ) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && (event.key === 'k' || event.key === 'K')) {
        event.preventDefault();
        setProjectSearchOpen(true);
        return;
      }
      const primary = isMacPlatform()
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (
        primary &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === 'b' || event.key === 'B')
      ) {
        event.preventDefault();
        toggleRail();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggleRail]);
  useEffect(() => {
    if (railToggledRef.current) {
      railToggledRef.current = false;
      writeStoredRailOpen(railOpen);
    }
    // Broadcast the state so chrome outside this tree (the pinned Home tab's
    // sidebar toggle) can mirror it via aria-expanded.
    window.dispatchEvent(
      new CustomEvent(ENTRY_RAIL_STATE_EVENT, { detail: { open: railOpen } }),
    );
  }, [railOpen]);

  // The pinned Home tab (WorkspaceTabsBar) carries a sidebar toggle; it lives
  // in a sibling tree, so the request arrives as a window event.
  useEffect(() => {
    window.addEventListener(ENTRY_RAIL_TOGGLE_EVENT, toggleRail);
    return () => window.removeEventListener(ENTRY_RAIL_TOGGLE_EVENT, toggleRail);
  }, [toggleRail]);
  // Same story for the search button, which sits in that chrome row beside the
  // rail toggle (per product: 搜索和收起跟 home icon 一起放在顶部) while the
  // palette it opens is owned here.
  useEffect(() => {
    const onOpen = () => setProjectSearchOpen(true);
    window.addEventListener(ENTRY_SEARCH_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ENTRY_SEARCH_OPEN_EVENT, onOpen);
  }, []);
  const [localProviderModelsCache, setLocalProviderModelsCache] =
    useState<ProviderModelsCache>({});
  const hasSharedProviderModelsCache =
    Boolean(sharedProviderModelsCache) && Boolean(onProviderModelsCacheChange);
  const activeProviderModelsCache =
    hasSharedProviderModelsCache
      ? sharedProviderModelsCache!
      : localProviderModelsCache;
  const activeSetProviderModelsCache =
    hasSharedProviderModelsCache
      ? onProviderModelsCacheChange!
      : setLocalProviderModelsCache;
  const [integrationTab, setIntegrationTab] = useState<IntegrationTab>(integrationInitialTab);
  // Lazy initializer, so a handoff published by a surface that then navigated
  // here — the `/marketplace/<id>` detail route, which `App` renders outside
  // this shell — is claimed on the very first render and reaches HomeView in
  // the same commit as the mount. The read is destructive, so it applies once.
  const [homePromptHandoff] = useState<HomePromptHandoff | null>(
    () => takeHomePromptHandoff(),
  );
  const entryMainScrollRef = useRef<HTMLElement | null>(null);
  // Entry views share this element, so route changes must not inherit the previous view's offset.
  useLayoutEffect(() => {
    const scrollContainer = entryMainScrollRef.current;
    if (!scrollContainer) return;
    scrollContainer.scrollTop = 0;
  }, [view]);
  const analytics = useAnalytics();

  function changeView(next: EntryViewKind) {
    const navElement = navElementForView(next);
    if (navElement) {
      trackHomeNavClick(analytics.track, {
        page_name: 'home',
        area: 'nav',
        element: navElement,
      });
    }
    navigate({ kind: 'home', view: next });
  }

  // Always-mounted entry views receive an explicit isActive prop below.
  useEffect(() => {
    if (view === 'drafts') trackPageView(analytics.track, { page_name: 'drafts' });
    else if (view === 'all-projects') trackPageView(analytics.track, { page_name: 'all_projects' });
  }, [analytics.track, view]);

  useEffect(() => {
    if (view !== 'home' || !homePromptHandoff) return;
    const frame = window.requestAnimationFrame(() => {
      const scrollContainer = entryMainScrollRef.current;
      if (!scrollContainer) return;
      smoothScrollToTop(scrollContainer);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [homePromptHandoff?.id, view]);

  // The frosted top edge exists to melt content that scrolls UP under the tab
  // strip. At rest nothing is under it, but it blurred anyway — and because
  // `.entry-main__inner` starts its content at 12px, every page's h2 sat inside
  // that 32px band and read as a smudged dark block behind the title
  // (acceptance #28). Gate the blur on actually being scrolled.
  useEffect(() => {
    const scrollContainer = entryMainScrollRef.current;
    if (!scrollContainer) return;
    const sync = () => {
      scrollContainer.classList.toggle('is-scrolled', scrollContainer.scrollTop > 0);
    };
    sync();
    scrollContainer.addEventListener('scroll', sync, { passive: true });
    return () => scrollContainer.removeEventListener('scroll', sync);
  }, [view]);

  useEffect(() => {
    setIntegrationTab(integrationInitialTab);
  }, [integrationInitialTab]);

  function openIntegrationTab(tab: IntegrationTab) {
    setIntegrationTab(tab);
    changeView('integrations');
  }

  // Plan §3.F5 — the home prompt-loop submit path. The user picks a
  // plugin (which calls /api/plugins/:id/apply and binds a snapshot),
  // edits the rendered example query if any, then presses Enter. We
  // derive a project name from the active plugin (or prompt head),
  // forward the pluginId so POST /api/projects pins the snapshot to
  // project + conversation, and request auto-send of the first
  // message so the user lands inside a running pipeline.
  //
  // Stage B of plugin-driven-flow-plan: the rail can stamp a
  // `projectKind` on the payload so the created project records the
  // chosen surface (image / video / audio, etc.). Free-form Home
  // submits carry projectKind='other', so the agent infers the task type and asks only
  // when the brief cannot be routed reliably.
  async function handlePluginLoopSubmit(payload: HomeComposerSubmit) {
    // A new game starts in its setup. The composer keeps the text until a game
    // is actually created, so cancelling loses nothing.
    if (onImportFolderResponse && homeSubmitOpensSetup(payload)) {
      homeSetupCreated.current = false;
      setHomeSetup({ prompt: payload.prompt, files: payload.attachments ?? [], fromComposer: true });
      return 'blocked' as const;
    }

    const createInput = pluginLoopCreateInput(payload);

    // Without known negative evidence, the project frame opens on the click tick,
    // before any admission check. Everything below runs behind that frame —
    // this shell is unmounted the moment the hand-off navigates, so nothing
    // after this line may rely on this instance's state or DOM. App owns the
    // hand-off and the way back.
    const handoff = onBeginProjectCreation(createInput);
    return onCreateProject({
      ...createInput,
      optimisticProjectId: handoff.projectId,

    });
  }

  /**
   * The create request a Home composer send turns into. Pure: it reads only
   * the payload, so it can be computed before the optimistic hand-off and
   * reused by the create that follows the admission check.
   */
  function pluginLoopCreateInput(payload: HomeComposerSubmit): EntryCreateProjectInput {
    const summarizedName = summarizeProjectNameFromPrompt(payload.prompt);
    const head = payload.prompt.trim().split(/\s+/).slice(0, 8).join(' ');
    const firstAttachmentName = payload.attachments?.[0]?.name ?? '';
    const fallbackName =
      summarizedName || (head.length > 0 ? head : firstAttachmentName || 'Untitled');
    const name =
      payload.pluginTitle && payload.pluginTitle.trim().length > 0
        ? payload.pluginTitle.trim()
        : fallbackName;
    const workingDirFields = homeWorkingDirCreateFields(payload);
    const metadata: ProjectMetadata = {
      ...(payload.projectMetadata ?? {}),
      kind: payload.projectKind ?? payload.projectMetadata?.kind ?? 'prototype',
      nameSource: 'prompt',
      ...(payload.contextPlugins && payload.contextPlugins.length > 0
        ? { contextPlugins: payload.contextPlugins }
        : {}),
      ...(payload.contextMcpServers && payload.contextMcpServers.length > 0
        ? { contextMcpServers: payload.contextMcpServers }
        : {}),
      ...workingDirFields.metadata,
    };
    const strategyRoutingFields = entryStrategyRoutingFields(payload, metadata);
    return {
      name,
      ...strategyRoutingFields,
      metadata,
      pendingPrompt: payload.prompt,
      ...(payload.pluginId
        ? { pluginId: payload.pluginId }
        : {}),
      ...(payload.pluginSource
        ? { pluginSource: payload.pluginSource }
        : {}),
      ...(payload.pluginType
        ? { pluginType: payload.pluginType }
        : {}),
      ...(payload.appliedPluginSnapshotId
        ? { appliedPluginSnapshotId: payload.appliedPluginSnapshotId }
        : {}),
      ...(payload.initialRunContext ? { initialRunContext: payload.initialRunContext } : {}),
      ...(payload.conversationMode ? { conversationMode: payload.conversationMode } : {}),
      ...(payload.attachments && payload.attachments.length > 0
        ? { pendingFiles: payload.attachments }
        : {}),
      ...(workingDirFields.userWorkingDirToken
        ? { userWorkingDirToken: workingDirFields.userWorkingDirToken }
        : {}),
      autoSendFirstMessage: true,
    };
  }


  function finishOnboarding() {
    onCompleteOnboarding();

    changeView('home');
  }

  // The rail supplies the updater; its trigger renders in the chrome host
  // once an installer is ready.
  const updaterSlot = (
    <UpdaterPopup
      allowSilentUpdates={config.allowSilentUpdates}
      silentUpdatePreferenceReady={daemonAppConfigReady}
      onAllowSilentUpdatesChange={
        onSilentUpdatePreferenceChange
          ?? ((allowSilentUpdates) => onConfigPersist({ ...config, allowSilentUpdates }))
      }
    />
  );

  // #5517 removes the entry top-bar settings cog: the nav-rail account menu owns
  // the settings entry (EntryNavRail onOpenSettings), so the top strip no longer
  // carries a redundant one.


  if (view === 'onboarding') {
    return (
      <div className="entry-shell entry-shell--no-header entry-shell--onboarding">
        <main className={onboardingStyles.shellMount} aria-label={t('settings.welcomeTitle')}>
          {projectsLoading ? (
            <CenteredLoader label={t('entry.loadingWorkspace')} />
          ) : projectsLoadFailed ? (
            <div role="alert">
              <p>{t('entry.projectsLoadFailed')}</p>
              <Button onClick={() => void Promise.resolve(onProjectsRefresh?.()).catch(() => {})}>{t('preview.retry')}</Button>
            </div>
          ) : (
            <OnboardingView
              config={config}
              agents={agents}
              agentsLoading={agentsLoading}
              providerModelsCache={activeProviderModelsCache}
              onProviderModelsCacheChange={activeSetProviderModelsCache}
              daemonLive={daemonLive}
              onModeChange={onModeChange}
              onAgentChange={onAgentChange}
              onAgentModelChange={onAgentModelChange}
              onApiProtocolChange={onApiProtocolChange}
              onApiModelChange={onApiModelChange}
              onConfigPersist={onConfigPersist}
              onRefreshAgents={onRefreshAgents}

              onFinish={finishOnboarding}
              onStartSample={() => void onboardingSample.start()}
              offerGuide={guide == null && projects.length === 0}
              // Home makes the sample: it shows the walkthrough getting ready, and its one queue
              // keeps a click there from making a second sample beside this one.
              onStartGuide={requestEntryGuide}
              onOpenDoctor={() => onOpenSettings('doctor')}
              onOpenAccount={() => onOpenSettings('account')}
            />
          )}
        </main>
      </div>
    );
  }

  function startGameFromList() {
    trackProjectsListControlsClick(analytics.track, { page_name: 'projects', area: 'list_controls', element: 'create_project' });
    requestEntryNewGame();
    changeView('home');
  }

  const homeExecutionSwitcher = (
    <InlineModelSwitcher
      config={config}
      agents={agents}
      providerModelsCache={activeProviderModelsCache}
      onProviderModelsCacheChange={activeSetProviderModelsCache}
      daemonLive={daemonLive}
      onModeChange={onModeChange}
      onAgentChange={onAgentChange}
      onAgentModelChange={onAgentModelChange}
      onApiProtocolChange={onApiProtocolChange}
      onApiModelChange={onApiModelChange}
      onOpenSettings={onOpenSettings}
      onSignIn={() => setSignInOpen(true)}
    />
  );

  // Home project creation uses the same handlers as the rest of the shell.
  const homeViewProps = {
    projects,
    projectsLoading,
    onSubmit: handlePluginLoopSubmit,
    onOpenProject,
    onBrowseRegistry: () => changeView('store'),
    onOpenMcp: () => openIntegrationTab('mcp'),
    onOpenDoctor: () => onOpenSettings('doctor'),
    onOpenEngineSettings: () => onOpenSettings('gameEngines'),

    skills,
    skillsLoading,
    onImportFolder,
    onImportFolderResponse,
    onViewAllProjects: () => changeView('drafts'),
  };

  return (
    <div className={`${styles.shell} entry-shell entry-shell--no-header`}>
      <div className={styles.dragStrip} aria-hidden />
      <div
        className={`${styles.layout} entry${railOpen ? ' entry--rail-open' : ''}`}
        data-rail-host
        style={railWidthProperties(railWidth)}
      >
        <EntryNavRail
          config={config}
          onResetOnboarding={onResetOnboarding}
          view={view}
          onViewChange={changeView}
          onNewProject={() => {
            trackHomeNavClick(analytics.track, {
              page_name: 'home',
              area: 'nav',
              element: 'new_project_plus',
            });
            // The same game dialog Home's own New game opens (HomeDashboard),
            // from every entry view and from inside a project.
            requestEntryNewGame();
            changeView('home');
          }}
          onOpenSearch={() => setProjectSearchOpen(true)}
          open={railOpen}
          onToggleRail={toggleRail}


          onOpenSettings={onOpenSettings}


          updaterSlot={updaterSlot}
          footerNotice={undefined}
          /* Same catalog and same opener the 全部项目 grid uses below, so the
             rail's 最近浏览过 list and that view's 最近浏览过 tab are two views of
             ONE list rather than two sorts of two lists. */
          recentProjects={projects}
          onOpenRecentProject={openLocalGame}
          /* Same handlers the projects grid drives its own row menu with, so a
             rename or a delete from the rail lands in exactly one place. */
          onRenameRecentProject={onRenameProject}
          onDeleteRecentProject={onDeleteProject}
          onDuplicateRecentProject={onDuplicateProject}
          /* And the same shared-state answer + optimistic markers the grids
             get, so 转入团队空间 from the rail updates every list at once. */


        />
        {projectSearchOpen ? (
          <ProjectSearchModal
            projects={projects}

            onOpenProject={openLocalGame}
            onAskAgent={onImportFolderResponse ? (text) => setHomeSetup({ prompt: text, files: [] }) : undefined}
            onClose={() => setProjectSearchOpen(false)}
          />
        ) : null}
        <main
          className={`entry-main entry-main--scroll${view === 'home' ? ` ${styles.homeScroll}` : ''}${studio ? ` ${styles.generateScroll}` : ''}`}
          ref={entryMainScrollRef}
        >
          {/* Navigation and search belong to the rail; the home content uses
              the full height while the updater stays in its floating host. */}
          <WhatsNewPopup active={view === 'home'} />
          {/* The campaign badge lives in EntryNavRail's top-right cluster so it
              stays beside the account module across every entry tab. */}
          <div
            className={[
              'entry-main__inner',
              view === 'home' ? '' : 'entry-main__inner--wide',
              studio ? styles.generateInner : '',
            ].filter(Boolean).join(' ')}
          >
            <div className="entry-main__view-home" data-testid="entry-view-home" data-active={view === 'home' ? 'true' : 'false'} {...inactiveViewProps(view === 'home')}>
              <HomeView
                {...homeViewProps}
                isActive={view === 'home'}
                promptHandoff={homePromptHandoff}
                executionSwitcher={view === 'home' ? homeExecutionSwitcher : undefined}
                setupNotice={view === 'home' ? (
                  <NoAgentNotice
                    agents={agents}
                    agentsLoading={agentsLoading}
                    config={config}
                    onSignIn={() => setSignInOpen(true)}
                    onBuyCredits={() => onOpenSettings('account')}
                    onSetUpOwnTools={() => (onResetOnboarding ? onResetOnboarding(config) : onOpenSettings('execution'))}
                  />
                ) : undefined}
              />
            </div>
            {studio && <StudioNavigation view={view} onSelect={changeView} />}
            {games && (
              <div data-testid="entry-view-projects" className={styles.games}>
                <nav className={styles.sections} aria-label={t('entry.navDrafts')}>
                  <Button variant="ghost" aria-current={localGames ? 'page' : undefined} onClick={() => changeView('drafts')}>
                    {t('entry.localGames')}
                  </Button>
                  <Button variant="ghost" aria-current={!localGames ? 'page' : undefined}
                    onPointerEnter={warmSharedGames} onFocus={warmSharedGames} onClick={() => changeView('game-hub')}>
                    {t('gameHub.navLabel')}
                  </Button>
                </nav>
                {!localGames ? (
                  <GameHubView entry={sharedGames} onOpenProject={onOpenProject} onOpenAccount={() => onOpenSettings('account')} />
                ) : projectsLoading ? (
                  <CenteredLoader label={t('common.loading')} />
                ) : projectsLoadFailed && !projects.length ? (
                  <div className={styles.projectListError} role="alert">
                    <p>{t('entry.projectsLoadFailed')}</p>
                    <Button onClick={() => void Promise.resolve(onProjectsRefresh?.()).catch(() => {})}>{t('preview.retry')}</Button>
                  </div>
                ) : (
                  <RecentProjectsStrip projects={projects} heading={t('entry.navDrafts')} space="drafts"
                    onOpen={openLocalGame} onDelete={onDeleteProject} onDuplicate={onDuplicateProject}
                    onRename={onRenameProject} onRefresh={onProjectsRefresh} onNewProject={startGameFromList} />
                )}
              </div>
            )}
            {view === 'generate' ? <GeneratePage routeProjectId={route.kind === 'home' ? route.generateProjectId : undefined} games={projects}
              gamesLoading={projectsLoading || projectsLoadFailed}
              onOpenAccount={() => onOpenSettings('account')} onOpenExtensions={() => changeView('store')} /> : null}
            {view === 'tools' ? <ToolsPage toolId={route.kind === 'home' ? route.toolId : undefined} games={projects}
              onOpenAccount={() => onOpenSettings('account')} /> : null}
            {view === 'characters' ? <CharactersPage characterId={route.kind === 'home' ? route.characterId : undefined} games={projects}
              onOpenAccount={() => onOpenSettings('account')} onOpenProject={onOpenProject} /> : null}
            {view === 'motion' ? <MotionPage characterId={route.kind === 'home' ? route.motionId : undefined} games={projects}
              onOpenAccount={() => onOpenSettings('account')} onOpenProject={onOpenProject} /> : null}
            {view === 'store' ? (
              <StoreProjectActions
                itemName={route.kind === 'home' ? route.storeItemName : undefined}
                initialTab={route.kind === 'home' ? route.storeTab : undefined}
                projects={projects}
                onOpenProject={onOpenProject}
                onOpenAccount={() => onOpenSettings('account')}
                {...(onImportFolderResponse ? { onStartGameWithPack: (item: StoreCatalogItem) => setPackNewGame(item) } : {})}
              />
            ) : null}
            {view === 'integrations' ? (
              <IntegrationsView
                config={config}
                initialTab={integrationTab}
                onConfigPersist={onConfigPersist}
                agents={agents}
                initialSkills={initialSkills}
                onSkillsRefresh={onSkillsRefresh}
                onSkillsChanged={onSkillsChanged}
              />
            ) : null}
          </div>
        </main>
      </div>
      {onboardingSample.fallback && onImportFolderResponse && (
        <NewGameDialog
          initialTemplateId={SAMPLE_TEMPLATE_ID}
          initialError={onboardingSample.fallback.error}
          onMade={onboardingSample.fallback.onMade}
          onClose={onboardingSample.closeFallback}
          onCreated={onImportFolderResponse}
        />
      )}
      {homeSetup && onImportFolderResponse && (
        <NewGameDialog
          initialPrompt={homeSetup.prompt}
          initialFiles={homeSetup.files}
          onClose={() => {
            setHomeSetup(null);
            // Cancelled: the idea stays in the composer, selected, so pasting
            // it again replaces it instead of doubling it.
            if (homeSetup.fromComposer && !homeSetupCreated.current) selectHomeComposerDraft();
          }}
          onOpenEngineSettings={() => onOpenSettings('gameEngines')}
          onCreated={async response => {
            homeSetupCreated.current = true;
            clearHomeComposerDraft();
            await onImportFolderResponse(response);
          }}
        />
      )}
      {packNewGame && onImportFolderResponse && (
        <NewGameDialog
          initialPack={packNewGame}
          onClose={() => setPackNewGame(null)}
          onOpenEngineSettings={() => onOpenSettings('gameEngines')}
          onCreated={async response => {
            setPackNewGame(null);
            await onImportFolderResponse(response);
          }}
        />
      )}
      <SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} />
    </div>
  );
}
