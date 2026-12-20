import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogTitle,
  Input,
  Notice,
  Select,
  Textarea,
  VisuallyHidden,
} from '@openpixo/components';
import {
  GAME_PERSPECTIVES,
  GAME_HELPER_IDS,
  GAME_SCOPES,
  GAME_SETUP_LIMITS,
  gameFolderNameProblem,
  gameStarterKit,
  gameStarterModules,
  gameTemplateConflicts,
  parseNewGameFollowUps,
  USER_APPROVAL_INVALID,
  type CheckGameTargetResponse,
  type GameEngineOption,
  type GameFolderNameProblem,
  type GamePerspective,
  type GameScope,
  type GameTemplateSummary,
  type MotionCharacter,
  type StoreCatalogItem,
} from '@openpixo/contracts';
import { Check, ChevronDown, ImagePlus, Package, Search, Sparkles, X } from 'lucide-react';
import {
  isOpenPixoHostAvailable,
  pickHostWorkingDir,
  type OpenPixoHostProjectImportSuccess,
} from '@openpixo/host';

import { useI18n } from '../i18n';
import type { Dict } from '../i18n/types';
import {
  fetchGameTemplates,
  GameTemplateRequestError,
} from '../state/game-templates';
import { fetchDaemonConfig } from '../state/config';
import { checkLocation } from './new-game/check-location';
import { pickLocalFolderPath } from '../state/projects';
import { fetchStoreCatalog, installStoreItem } from '../state/store';
import { fetchMotionCharacters, installMotion, motionPoster } from '../providers/motion';
import { openExternalUrl } from '../providers/registry';
import { useUserConfirmationState } from '../providers/user-confirmation';
import { holdFollowUpPasses } from '../providers/follow-up-passes';
import {
  isAbsoluteFolderPath,
  pickerTokenExpiry,
  previewGameTarget,
  splitTarget,
  splitTemplateName,
} from './new-game-target';
import styles from './NewGameDialog.module.css';
import { createGameFromTemplate } from './NewGameDialog.api';
import { gameCreationErrorKey, rememberedGameParent, rememberGameParent } from './NewGameDialog.errors';
import { MoreSettings, ToggleRow } from './new-game/WizardSteps';
import { ArchitectureFields, architectureLabels, kitRequirements } from './new-game/ArchitectureFields';
import { saveGameSetup, uploadReferences } from './new-game/game-setup-api';
import { useReleaseReferenceUrls } from './new-game/reference-urls';
import { closeSetupGate } from './new-game/setup-routing';
import { StoreCover } from './store/StoreCover';
import { itemTitle } from './store/workshop-catalog';
import {
  GENRE_GROUPS,
  SAMPLE_TEMPLATE_ID,
  admitReferences,
  buildKickoffMessage,
  clearDraft,
  describeRefusedReferences,
  draftToSetup,
  emptyDraft,
  engineInstallHelp,
  folderNameFromTitle,
  isKitFor,
  recommendedStarter,
  referencesFromFiles,
  rememberScope,
  rememberStudio,
  rememberedScope,
  rememberedStudio,
  runnableAlternative,
  starterEngineMissing,
  starterSetup,
  startersFor,
  suggestedLanguages,
  templateDimension,
  templateDraftDefaults,
  withSuggestedLanguages,
  withSuggestedSetup,
  type GenrePreset,
  type RefusedReference,
  type WizardDraft,
  type WizardReference,
} from './new-game/wizard-state';

export interface NewGameDialogProps {
  onClose: () => void;
  onCreated: (response: OpenPixoHostProjectImportSuccess) => Promise<void> | void;
  /** Runs once the game exists, before `onCreated` opens it, with the template it was made from. */
  onMade?: (made: { projectId: string; templateId: string }) => void;
  initialTemplateId?: string;
  initialError?: unknown;
  /** The idea typed on Home: it seeds the pitch and goes to the agent as the first message. */
  initialPrompt?: string;
  /** Images attached on Home, kept as the game's references. */
  initialFiles?: readonly File[];
  /** A Workshop asset pack chosen before opening ("Start a new game with this pack"). */
  initialPack?: StoreCatalogItem;
  /** Open an existing engine project instead of starting a new one. */
  onOpenFolder?: () => void;
  /** Settings → Game engines, where an installed engine's location is set. */
  onOpenEngineSettings?: () => void;
}

const FRIENDLY_ENGINE_DESC: Partial<Record<string, keyof Dict>> = {
  'phaser3-vite': 'game.launcher.engine.phaser3-vite',
  'threejs-vite': 'game.launcher.engine.threejs-vite',
  'godot4-2d': 'game.launcher.engine.godot4-2d',
  'godot4-3d': 'game.launcher.engine.godot4-3d',
  'phaser3-sample-platformer': 'game.template.phaser3-sample-platformer',
};

const NAME_PROBLEMS: Record<GameFolderNameProblem, keyof Dict> = {
  empty: 'game.dialog.nameEmpty',
  whitespace: 'game.dialog.nameWhitespace',
  dots: 'game.dialog.nameDots',
  characters: 'game.dialog.nameCharacters',
  trailing: 'game.dialog.nameTrailing',
  reserved: 'game.dialog.nameReserved',
};

const CHECK_DEBOUNCE_MS = 250;

/**
 * A parent the desktop host vouched for: the token is bound to exactly `path`.
 * `byUser` is true when the user confirmed it in the system picker; the host's
 * silent confirmation of the default folder is not something the user can see
 * expire, so only a user confirmation is ever called expired.
 */
interface PickedParent {
  path: string;
  token: string;
  expiresAt: number | null;
  byUser: boolean;
}

type CheckState =
  | { key: string; phase: 'checking' }
  | { key: string; phase: 'done'; result: CheckGameTargetResponse };

/** Session keys ProjectView reads to send the project's first message on open. */
function queueKickoff(projectId: string, prompt: string) {
  try {
    window.sessionStorage.setItem(`pixo:auto-send-first:${projectId}`, '1');
    window.sessionStorage.setItem(`pixo:auto-send-prompt:${projectId}`, prompt);
  } catch { /* Without sessionStorage the project opens and the user starts the first turn. */ }
}

function createInitialDraft(initialTemplateId: string, initialPrompt: string): WizardDraft {
  const pitch = initialPrompt.trim().slice(0, GAME_SETUP_LIMITS.pitch);
  const scope: GameScope = rememberedScope() || 'crafted';
  return {
    ...emptyDraft(initialTemplateId),
    studio: rememberedStudio(),
    scope,
    ...templateDraftDefaults(initialTemplateId),
    ...(pitch ? { pitch } : {}),
  };
}

const ALL_GENRES: readonly GenrePreset[] = GENRE_GROUPS.flatMap(group => group.genres);

export function NewGameDialog({
  onClose,
  onCreated,
  onMade,
  initialTemplateId = '',
  initialError,
  initialPrompt = '',
  initialFiles,
  initialPack,
  onOpenFolder,
  onOpenEngineSettings,
}: NewGameDialogProps) {
  const { t, locale } = useI18n();
  const id = useId();
  const hostMode = useMemo(() => isOpenPixoHostAvailable(), []);
  const firstMessage = initialPrompt.trim();
  const isSampleFallback = initialTemplateId === SAMPLE_TEMPLATE_ID;

  const [ownDraft, setDraftState] = useState<WizardDraft>(() => createInitialDraft(initialTemplateId, initialPrompt));
  const draft = useMemo(
    () => withSuggestedLanguages(ownDraft, suggestedLanguages(locale, false)),
    [ownDraft, locale],
  );
  // Home attachments obey the same limit, and the ones left out are named like any other pick.
  const [initialAdmission] = useState(() => admitReferences(initialFiles ?? [], GAME_SETUP_LIMITS.references));
  const [references, setReferences] = useState<WizardReference[]>(() =>
    initialAdmission.accepted.length ? referencesFromFiles(initialAdmission.accepted) : [],
  );
  /** Pictures from the last pick that were not added, named in a notice until the next pick or a dismissal. */
  const [refusedReferences, setRefusedReferences] = useState<RefusedReference[]>(initialAdmission.refused);
  /** Outside the desktop app the daemon asks in a system dialog; the button says so while it waits. */
  const { waiting: awaitingConfirmation } = useUserConfirmationState();
  const [selectedPack, setSelectedPack] = useState<StoreCatalogItem | null>(initialPack ?? null);
  const [availablePacks, setAvailablePacks] = useState<StoreCatalogItem[]>(() => (initialPack ? [initialPack] : []));
  const [motionItems, setMotionItems] = useState<MotionCharacter[]>([]);
  const [selectedMotionIds, setSelectedMotionIds] = useState<string[]>([]);
  const [openAssetTab, setOpenAssetTab] = useState<'pack' | 'motion' | null>(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [motionFilter, setMotionFilter] = useState<'all' | 'standing' | 'living-cg'>('all');

  const [templates, setTemplates] = useState<GameTemplateSummary[]>([]);
  const [engines, setEngines] = useState<GameEngineOption[] | undefined>(undefined);
  const [recheck, setRecheck] = useState<'idle' | 'checking' | 'still-missing'>('idle');
  const [loading, setLoading] = useState(true);
  const [parentPath, setParentPath] = useState('');
  const [createParent, setCreateParent] = useState(false);
  const [autoCreateDefault, setAutoCreateDefault] = useState(true);
  const [parentSuggested, setParentSuggested] = useState(false);
  const [picked, setPicked] = useState<PickedParent | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  /** A game that was made while some reference images were not: it opens once the user has read why. */
  const [made, setMade] = useState<OpenPixoHostProjectImportSuccess | null>(null);
  const [closing, setClosing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [openRequest, setOpenRequest] = useState(0);
  const openMore = () => setOpenRequest(count => count + 1);
  const [check, setCheck] = useState<CheckState | null>(null);
  const [error, setError] = useState<{ message: string; detail?: string; reason?: string } | null>(() =>
    initialError ? localizedError(initialError, 'game.createFailed') : null,
  );

  const ideaRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const parentRef = useRef<HTMLInputElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const radioRefs = useRef(new Map<string, HTMLButtonElement>());
  const pickSeq = useRef(0);
  const userEditedParent = useRef(false);
  const defaultParent = useRef('');
  const name = draft.name;
  const packTitle = selectedPack ? itemTitle(selectedPack, locale) : '';
  const derivedTitle = draft.title.trim() || (packTitle ? packTitle.slice(0, 32) : '');
  const trimmedName = name.trim() || folderNameFromTitle(derivedTitle);
  const trimmedParent = parentPath.trim();
  const nameProblem = gameFolderNameProblem(trimmedName);
  const parentAbsolute = isAbsoluteFolderPath(trimmedParent);
  // A suspended window can accept a click before its expiry timer runs.
  function currentToken() {
    if (!picked || picked.path !== trimmedParent || tokenExpired) return undefined;
    return picked.expiresAt !== null && picked.expiresAt <= Date.now() ? undefined : picked.token;
  }
  const token = currentToken();
  const checkKey = JSON.stringify([trimmedParent, trimmedName, token, createParent]);

  function localizedError(caught: unknown, fallback: keyof Dict) {
    const code = caught instanceof GameTemplateRequestError ? caught.code : undefined;
    // The daemon's own reason (said No, no answer in time…) is the useful part, so it stays in view.
    if (code === USER_APPROVAL_INVALID && caught instanceof Error) {
      return { message: t('game.dialog.confirmationRefused'), ...(caught.message ? { reason: caught.message } : {}) };
    }
    const key = gameCreationErrorKey(code);
    return {
      message: t(key ?? fallback),
      ...(!key || code === 'CREATE_FAILED' || code === 'PARENT_UNREADABLE'
        ? { detail: caught instanceof Error ? caught.message : String(caught) }
        : {}),
    };
  }

  /**
   * The suggested default folder is the default however the field got there:
   * typed back after a look elsewhere, it is vouched for again like the
   * untouched default, instead of asking for the system picker.
   */
  function isDefaultParent(parent: string) {
    return Boolean(parent) && parent === defaultParent.current;
  }

  function changeParent(value: string) {
    userEditedParent.current = true;
    setParentPath(value);
    setParentSuggested(false);
    setAutoCreateDefault(true);
    setCreateParent(false);
    setError(null);
  }

  const requestClose = useCallback(() => setClosing(true), []);

  // Load templates and machine engines. The current setup determines the suggestion.
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([fetchGameTemplates(controller.signal), fetchDaemonConfig()]).then(([catalog, config]) => {
      if (controller.signal.aborted) return;
      defaultParent.current = catalog.defaultParentDir ?? '';
      setTemplates(catalog.templates);
      setEngines(catalog.engines);
      if (!userEditedParent.current) {
        const preferred = config?.projectLocations?.find(location => location.id === config.defaultProjectLocationId);
        setParentPath(preferred?.path || rememberedGameParent() || defaultParent.current);
        setParentSuggested(Boolean(preferred?.path));
      }
    }).catch(err => {
      if (!controller.signal.aborted) setError(localizedError(err, 'game.loadFailed'));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [t]);

  // Silently load usable Workshop asset packs & ready Pixo Motion characters (never blocks creation).
  useEffect(() => {
    if (isSampleFallback) return;
    let alive = true;
    void fetchStoreCatalog({}, locale).then(result => {
      if (!alive || !result?.items) return;
      const usable = result.items.filter(item =>
        item.kind === 'asset-pack' && (item.pricing.type === 'free' || item.owned),
      );
      setAvailablePacks(current => {
        const seen = new Set(usable.map(item => item.name));
        const extra = current.filter(item => !seen.has(item.name));
        return [...extra, ...usable];
      });
    }).catch(() => { /* Optional enrichment only. */ });

    void fetchMotionCharacters().then(result => {
      if (!alive || !result?.characters) return;
      setMotionItems(result.characters.filter(item => item.state === 'ready'));
    }).catch(() => { /* Signed out or motion unavailable. */ });

    return () => { alive = false; };
  }, [isSampleFallback, locale]);

  // Picker token expiry tracking.
  useEffect(() => {
    setTokenExpired(false);
    if (!picked?.expiresAt) return;
    const lapse = () => setTokenExpired(true);
    const remaining = picked.expiresAt - Date.now();
    if (remaining <= 0) { lapse(); return; }
    const timer = window.setTimeout(lapse, remaining);
    return () => window.clearTimeout(timer);
  }, [picked]);

  // A pending check never owns the input. Editing, browsing or submitting cancels it.
  const result = check?.key === checkKey && check.phase === 'done' ? check.result : null;
  const checking = check?.key === checkKey && check.phase === 'checking';

  async function preflight(signal?: AbortSignal) {
    const atDefault = isDefaultParent(trimmedParent);
    const checked = await checkLocation(
      { parentDir: trimmedParent, name: trimmedName, ...(createParent ? { createParent: true } : {}) },
      {
        hostMode, token: currentToken(), createDefault: atDefault && autoCreateDefault,
        renew: atDefault || !userEditedParent.current || picked?.path === trimmedParent || createParent,
      },
      signal,
    );
    signal?.throwIfAborted();
    const { target, token: grant } = checked;
    if (grant && grant !== token) {
      if (atDefault) defaultParent.current = target.parentDir;
      setParentPath(target.parentDir);
      setPicked({ path: target.parentDir, token: grant, expiresAt: pickerTokenExpiry(grant), byUser: picked?.byUser ?? false });
      setTokenExpired(false);
    }
    setCreateParent(Boolean(target.createParent));
    setCheck({
      key: JSON.stringify([target.parentDir, target.name, grant, Boolean(target.createParent)]),
      phase: 'done', result: checked.result,
    });
    return checked;
  }

  useEffect(() => {
    if (nameProblem || !parentAbsolute || picking) { setCheck(null); return; }
    if (creating || result) return;
    const controller = new AbortController();
    setCheck({ key: checkKey, phase: 'checking' });
    const timer = window.setTimeout(() => {
      void preflight(controller.signal).catch(() => {
        if (!controller.signal.aborted) setCheck(null);
      });
    }, CHECK_DEBOUNCE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [checkKey, nameProblem, parentAbsolute, picking, creating, result]);

  useEffect(() => {
    if (picking) stopRef.current?.focus();
  }, [picking]);

  useReleaseReferenceUrls(references);

  const showNameProblem = nameProblem && (nameTouched || submitted || nameProblem !== 'empty');
  const nameMessage = showNameProblem
    ? t(NAME_PROBLEMS[nameProblem], { name: trimmedName })
    : result?.status === 'exists' ? t('game.dialog.nameExists')
      : result?.status === 'invalid-name' && result.nameProblem ? t(NAME_PROBLEMS[result.nameProblem], { name: trimmedName })
        : null;

  const locationMessage = (() => {
    if (!trimmedParent) return submitted ? t('game.dialog.locationHint') : null;
    if (!parentAbsolute) return t('game.dialog.locationRelative');
    if (!result) return null;
    if (result.status === 'invalid-parent') return t(gameCreationErrorKey(result.reasonCode) ?? 'game.dialog.parentUnreadable');
    if (result.status === 'rejected') return t('game.dialog.targetRejected');
    if (result.status === 'picker-required') {
      return picked?.path === trimmedParent && picked.byUser && tokenExpired
        ? t('game.dialog.locationExpired')
        : t('game.dialog.locationPicker');
    }
    return null;
  })();
  const locationInvalid = Boolean(locationMessage) && Boolean(trimmedParent || submitted);
  const locationDetail = result?.message && ['invalid-parent', 'rejected'].includes(result.status)
    && (!gameCreationErrorKey(result.reasonCode) || result.reasonCode === 'PARENT_UNREADABLE') ? result.message : null;

  const blocked = Boolean(nameProblem) || !parentAbsolute || Boolean(nameMessage) || Boolean(locationMessage);
  const busy = creating || closing;
  /** Once the game exists, the only way out is to open it. */
  const closeLocked = busy || Boolean(made);

  const preview = result?.target
    ? splitTarget(result.target)
    : parentAbsolute ? previewGameTarget(trimmedParent, trimmedName) : null;

  const templateLabel = (template: GameTemplateSummary) => locale === 'zh-CN' ? template.nameZhCN || template.name : template.name;
  const starters = startersFor(draft, templates);
  const packStarters = starters.filter(item => item.id !== SAMPLE_TEMPLATE_ID && selectedPack?.engines.includes(item.engine));
  const recommended = recommendedStarter(draft, packStarters.length ? packStarters : starters, engines);
  // Store only deliberate choices. Display and submit the same visible starter even
  // when changing the genre or perspective hides a previously selected kit.
  const starter = starters.find(item => item.id === draft.templateId) ?? starters.find(item => item.id === recommended);
  const templateId = starter?.id ?? '';
  const supportsModules = templateId === 'phaser3-vite' || templateId === 'threejs-vite';
  const previewSetup = starterSetup(draft);
  const starterModules = gameStarterModules(templateId, previewSetup);
  const playable = gameStarterKit(templateId, previewSetup);
  const kitFeatures = playable ? [
    t(`game.launcher.modules.${playable}`),
    ...(playable === 'action-rpg' && starterModules.includes('runs') ? [t('game.launcher.modules.runs')] : []),
  ] : starter?.genres?.length ? [
    ...(starter.perspectives?.length === 1 ? [t(`game.wizard.perspective.${starter.perspectives[0]!}`)] : []),
    ...architectureLabels(t, starter.architecture),
  ] : [];
  // Explain only an actual mismatch, never a choice between compatible starters.
  const excludedKit = starter && !isSampleFallback && draft.genre && !starters.some(item => isKitFor(item, draft.genre))
    ? templates.find(item => isKitFor(item, draft.genre))
    : undefined;
  const requirements = excludedKit ? kitRequirements(t, gameTemplateConflicts(excludedKit, {
    perspective: draft.perspective || undefined, architecture: draft.architecture,
  })) : '';
  const missingEngine = starterEngineMissing(templateId, templates, engines);
  const alternative = missingEngine ? runnableAlternative({ ...draft, templateId }, starters, engines) : null;

  const moreNeedsAttention = Boolean(nameMessage || locationMessage || (isSampleFallback && error));

  async function recheckEngines() {
    const engine = missingEngine?.engine;
    setRecheck('checking');
    try {
      const { engines: machine } = await fetchGameTemplates();
      setEngines(machine);
      setRecheck(machine?.find(item => item.engine === engine)?.available === false ? 'still-missing' : 'idle');
    } catch {
      setRecheck('still-missing');
    }
  }

  async function browse() {
    const seq = ++pickSeq.current;
    setPicking(true);
    setError(null);
    try {
      if (hostMode) {
        const chosen = await pickHostWorkingDir();
        if (seq !== pickSeq.current) return;
        if (!chosen.ok) {
          if ('canceled' in chosen && chosen.canceled) return;
          throw new Error('reason' in chosen ? chosen.reason : t('game.pickFailed'));
        }
        changeParent(chosen.baseDir);
        setPicked({ path: chosen.baseDir, token: chosen.token, expiresAt: pickerTokenExpiry(chosen.token), byUser: true });
      } else {
        const chosen = await pickLocalFolderPath();
        if (seq !== pickSeq.current || !chosen) return;
        changeParent(chosen);
        setPicked(null);
      }
    } catch (err) {
      if (seq === pickSeq.current) setError(localizedError(err, 'game.pickFailed'));
    } finally {
      if (seq === pickSeq.current) {
        setPicking(false);
        window.setTimeout(() => browseRef.current?.focus(), 0);
      }
    }
  }

  function stopWaiting() {
    pickSeq.current += 1;
    setPicking(false);
    window.setTimeout(() => browseRef.current?.focus(), 0);
  }

  function focusBlockedField(outcome = result) {
    setSubmitted(true);
    openMore();
    window.setTimeout(() => {
      if (nameProblem || outcome?.status === 'exists' || outcome?.status === 'invalid-name') nameRef.current?.focus();
      else if (outcome?.status === 'picker-required') browseRef.current?.focus();
      else parentRef.current?.focus();
    }, 0);
  }

  function handleAddReferences(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    const { accepted, refused } = admitReferences(files, Math.max(0, GAME_SETUP_LIMITS.references - references.length));
    setRefusedReferences(refused);
    if (accepted.length) setReferences(current => [...current, ...referencesFromFiles(accepted)]);
  }

  function removeReference(refId: string) {
    setReferences(current => {
      const target = current.find(item => item.id === refId);
      if (target) URL.revokeObjectURL(target.url);
      return current.filter(item => item.id !== refId);
    });
  }

  function toggleMotion(charId: string) {
    setSelectedMotionIds(current =>
      current.includes(charId) ? current.filter(idItem => idItem !== charId) : [...current, charId],
    );
  }

  async function openMade(response: OpenPixoHostProjectImportSuccess) {
    setCreating(true);
    try {
      await onCreated(response);
      requestClose();
    } finally {
      setCreating(false);
    }
  }

  async function create() {
    if (made) { await openMade(made); return; }
    setSubmitted(true);
    if (!templateId || picking || busy || missingEngine) return;
    if (blocked) { focusBlockedField(); return; }
    setCreating(true);
    setError(null);
    try {
      const checked = result?.status === 'available' && token === currentToken()
        ? { target: { parentDir: trimmedParent, name: trimmedName, ...(createParent ? { createParent: true } : {}) }, token, result }
        : await preflight();
      if (checked.result.status !== 'available') { focusBlockedField(checked.result); return; }
      const enrichedDraft = withSuggestedSetup({ ...draft, scope: draft.scope || 'crafted' }, templateId);
      if (!supportsModules) delete enrichedDraft.modules;
      const setup = draftToSetup(enrichedDraft);
      // Outside the desktop app the one system dialog for the game lists these, and the
      // daemon answers with a pass for each, so none of them asks again.
      const declared = parseNewGameFollowUps({
        ...(references.length ? { references: references.length, setup: true } : {}),
        ...(selectedPack ? { pack: { name: selectedPack.name } } : {}),
        ...(selectedMotionIds.length ? { characters: selectedMotionIds } : {}),
        ...(firstMessage || draft.kickoff ? { firstMessage: true } : {}),
      });
      const followUps = declared.ok && Object.keys(declared.followUps).length ? { followUps: declared.followUps } : {};
      const created = await createGameFromTemplate({ templateId, ...checked.target, setup, ...followUps }, checked.token);
      holdFollowUpPasses(created.followUpPasses);
      if (userEditedParent.current) rememberGameParent(checked.target.parentDir);
      const projectId = created.project.id;

      // Upload references if any; a picture that is not written or not listed is missing, and the user is told.
      let missingReferences = 0;
      if (references.length) {
        const uploaded = await uploadReferences(projectId, references);
        missingReferences = uploaded.failed.length;
        if (uploaded.paths.length) {
          await saveGameSetup(projectId, draftToSetup(enrichedDraft, uploaded.paths))
            .catch(() => { missingReferences += uploaded.paths.length; });
        }
      }

      // Install attached Workshop asset pack if selected.
      let installedPackFolder: string | undefined;
      if (selectedPack) {
        try {
          const installed = await installStoreItem({ name: selectedPack.name, version: selectedPack.version, projectId });
          installedPackFolder = installed.folder;
        } catch (packErr) {
          console.warn('[NewGameDialog] Workshop pack install after create failed:', packErr);
        }
      }

      // Install selected Pixo Motion characters / Living CGs if any.
      const installedMotionNames: string[] = [];
      for (const charId of selectedMotionIds) {
        const charItem = motionItems.find(item => item.id === charId);
        try {
          await installMotion(charId, projectId);
          if (charItem) installedMotionNames.push(charItem.name);
        } catch (motionErr) {
          console.warn('[NewGameDialog] Motion install after create failed:', motionErr);
        }
      }

      // Queue kickoff message with the user's idea + any pre-installed real assets.
      if (firstMessage || draft.kickoff) {
        const kickoff = buildKickoffMessage(t, enrichedDraft, {
          ...(firstMessage ? { firstMessage } : {}),
          ...(selectedPack ? { pack: { title: packTitle, folder: installedPackFolder } } : {}),
          ...(installedMotionNames.length ? { motionNames: installedMotionNames } : {}),
        });
        if (kickoff) queueKickoff(projectId, kickoff);
      }

      rememberStudio(draft.studio);
      rememberScope(enrichedDraft.scope);
      clearDraft();
      // The user just finished the 1-screen launcher; skip the legacy 6-step in-project setup gate so kickoff runs immediately.
      closeSetupGate(projectId);
      onMade?.({ projectId, templateId });
      const response: OpenPixoHostProjectImportSuccess = { ok: true, projectId, conversationId: created.conversationId, entryFile: created.entryFile };
      if (missingReferences) {
        setMade(response);
        setError({ message: t('game.launcher.referencesFailed', { count: String(missingReferences) }) });
        return;
      }
      await onCreated(response);
      requestClose();
    } catch (err) {
      // Creation may have consumed the single-use grant. Recheck before retrying.
      setTokenExpired(true);
      setCheck(null);
      if (err instanceof GameTemplateRequestError && (err.code === 'TARGET_EXISTS' || /already exists/i.test(err.message))) {
        setCheck({ key: JSON.stringify([trimmedParent, trimmedName, undefined, createParent]), phase: 'done', result: { status: 'exists' } });
        openMore();
        window.setTimeout(() => nameRef.current?.focus(), 0);
      } else {
        setError(localizedError(err, 'game.createFailed'));
      }
    } finally {
      setCreating(false);
    }
  }

  function selectTemplate(next: string, focus: boolean) {
    setRecheck('idle');
    setDraftState(current => ({ ...current, templateId: next }));
    if (focus) radioRefs.current.get(next)?.focus();
  }

  function onTemplateKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!starters.length) return;
    const index = Math.max(0, starters.findIndex(template => template.id === templateId));
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % starters.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + starters.length) % starters.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = starters.length - 1;
    if (next == null) return;
    event.preventDefault();
    selectTemplate(starters[next]!.id, true);
  }

  function engineDescription(template: GameTemplateSummary): string {
    const friendlyKey = FRIENDLY_ENGINE_DESC[template.id];
    if (friendlyKey) return t(friendlyKey);
    return (locale === 'zh-CN' ? template.descriptionZhCN : undefined) || template.description;
  }

  function engineMissingPanel(machine: GameEngineOption) {
    const install = engineInstallHelp(machine);
    const downloadName = install.tool === 'npm' ? 'Node.js' : machine.name;
    const alternativeName = alternative ? splitTemplateName(templateLabel(alternative)).engine : '';
    const tip = install.tool === 'godot'
      ? t('game.wizard.engineMissingGodotTip')
      : install.tool === 'npm' ? t('game.wizard.engineMissingNodeTip') : '';
    return (
      <div className={styles.engineMissing} data-testid="engine-missing">
        <p className={styles.engineMissingTitle}>{t('game.wizard.engineMissingTitle', { tool: machine.name })}</p>
        <p className={styles.engineMissingBody}>{[t('game.wizard.engineMissingBody'), tip].filter(Boolean).join(' ')}</p>
        <p className={styles.messageError} role="status" aria-live="polite">
          {recheck === 'still-missing' ? t('game.wizard.engineStillMissing', { tool: machine.name }) : null}
        </p>
        <div className={styles.engineMissingActions}>
          {install.downloadUrl ? (
            <Button size="sm" variant="primary" onClick={() => void openExternalUrl(install.downloadUrl!)}>
              {t('game.wizard.engineDownload', { tool: downloadName })}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => void recheckEngines()} disabled={recheck === 'checking'} aria-busy={recheck === 'checking'}>
            {t(recheck === 'checking' ? 'game.wizard.engineRechecking' : 'game.wizard.engineRecheck')}
          </Button>
          {install.configurable && onOpenEngineSettings ? (
            <Button size="sm" variant="ghost" onClick={() => { requestClose(); onOpenEngineSettings(); }}>{t('game.wizard.engineLocate')}</Button>
          ) : null}
          {alternative ? (
            <Button size="sm" variant="ghost" onClick={() => selectTemplate(alternative.id, false)}>
              {t('game.wizard.engineSwitch', { engine: alternativeName })}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const nameMessageId = `${id}-name-message`;
  const locationMessageId = `${id}-location-message`;
  const targetId = `${id}-target`;
  const startsPlanning = Boolean(firstMessage) || draft.kickoff;
  const hasAssetsSection = !isSampleFallback && (availablePacks.length > 0 || motionItems.length > 0);
  const normalizedAssetQuery = assetQuery.trim().toLocaleLowerCase(locale);
  const filteredPacks = useMemo(() => {
    if (!normalizedAssetQuery) return availablePacks;
    return availablePacks.filter(pack =>
      `${itemTitle(pack, locale)} ${pack.name} ${(pack.tags ?? []).join(' ')}`.toLocaleLowerCase(locale).includes(normalizedAssetQuery),
    );
  }, [availablePacks, locale, normalizedAssetQuery]);
  const hasBothMotionModes = useMemo(() => {
    const hasCg = motionItems.some(c => c.mode === 'living-cg');
    const hasStanding = motionItems.some(c => c.mode !== 'living-cg');
    return hasCg && hasStanding;
  }, [motionItems]);
  const filteredMotions = useMemo(() => motionItems.filter(character => {
    if (motionFilter === 'living-cg' && character.mode !== 'living-cg') return false;
    if (motionFilter === 'standing' && character.mode === 'living-cg') return false;
    if (!normalizedAssetQuery) return true;
    return character.name.toLocaleLowerCase(locale).includes(normalizedAssetQuery);
  }), [motionItems, motionFilter, normalizedAssetQuery, locale]);
  const selectedMotions = useMemo(
    () => motionItems.filter(character => selectedMotionIds.includes(character.id)),
    [motionItems, selectedMotionIds],
  );
  const toggleAssetTab = (next: 'pack' | 'motion') => {
    setAssetQuery('');
    setOpenAssetTab(current => (current === next ? null : next));
  };
  const targetPath = preview && preview.name ? `${preview.parent}${preview.name}` : '';
  const hasInstallingAssets = Boolean(selectedPack || selectedMotionIds.length > 0 || references.length > 0);
  const refusedNotice = describeRefusedReferences(t, locale, refusedReferences);
  const referenceLimitId = `${id}-reference-limit`;

  return (
    <div onKeyDown={event => { if (event.key === 'Escape' && picking) { event.preventDefault(); stopWaiting(); } }}>
      <Dialog
        ariaLabelledBy={`${id}-title`}
        open={!closing}
        onAfterClose={() => { if (closing) onClose(); }}
        onClose={onClose}
        initialFocusRef={ideaRef}
        className={styles.launcherDialog}
        layout="sectioned"
        closeOnEscape={!closeLocked && !picking}
        closeOnBackdrop={false}
        as="form"
        onSubmit={event => { event.preventDefault(); void create(); }}
      >
        <div className={styles.launcherForm} data-testid="new-game-launcher" aria-busy={busy}>
          <header className={styles.launcherHeader}>
            <div className={styles.launcherTitleGroup}>
              <DialogTitle id={`${id}-title`} className={styles.launcherTitle}>{t('game.new')}</DialogTitle>
              <p className={styles.launcherSubtitle}>{t('game.launcher.subtitle')}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className={styles.closeBtn}
              onClick={requestClose}
              disabled={closeLocked || picking}
              aria-label={t('common.cancel')}
              title={t('common.cancel')}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </header>

          <DialogBody className={styles.launcherBody}>
            {error ? (
              <div>
                <p className={styles.alert} role="alert">
                  {error.message}
                  {error.reason ? <span className={styles.alertReason}>{error.reason}</span> : null}
                </p>
                {error.detail ? <details className={styles.details}><summary>{t('game.errorDetails')}</summary><pre>{error.detail}</pre></details> : null}
              </div>
            ) : null}

            {/* Attached Workshop Pack spotlight banner when selected */}
            {selectedPack ? (
              <div className={styles.packBanner} data-testid="new-game-pack-banner">
                <div className={styles.packBannerThumb}><StoreCover item={selectedPack} /></div>
                <div className={styles.packBannerInfo}>
                  <span className={styles.packBannerTitle}>{packTitle}</span>
                  <span className={styles.packBannerMeta}>{t('game.launcher.packAttached')}</span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={t('game.launcher.packRemove')}
                  onClick={() => setSelectedPack(null)}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>
            ) : null}

            {/* 1. Idea / Pitch */}
            {!isSampleFallback ? (
              <div className={styles.section}>
                <div className={styles.fieldRowHead}>
                  <label className={styles.label} htmlFor={`${id}-idea`}>{t('game.launcher.ideaLabel')}</label>
                  <input
                    ref={refInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={handleAddReferences}
                  />
                  <div className={styles.refControls}>
                    <span id={referenceLimitId} className={styles.refLimit} data-testid="new-game-reference-limit">
                      {references.length
                        ? t('game.launcher.referenceCount', { count: String(references.length), max: String(GAME_SETUP_LIMITS.references) })
                        : t('game.launcher.referenceLimit', { max: String(GAME_SETUP_LIMITS.references) })}
                    </span>
                    <button
                      type="button"
                      className={styles.refTrigger}
                      disabled={busy || references.length >= GAME_SETUP_LIMITS.references}
                      aria-describedby={referenceLimitId}
                      onClick={() => refInputRef.current?.click()}
                    >
                      <ImagePlus size={14} aria-hidden="true" />
                      {t('game.launcher.addReference')}
                    </button>
                  </div>
                </div>
                <Textarea
                  ref={ideaRef}
                  id={`${id}-idea`}
                  data-testid="new-game-idea"
                  className={styles.ideaTextarea}
                  rows={3}
                  maxLength={GAME_SETUP_LIMITS.pitch}
                  value={draft.pitch}
                  placeholder={t('game.launcher.ideaPlaceholder')}
                  disabled={busy}
                  onChange={event => setDraftState(current => ({ ...current, pitch: event.target.value }))}
                />
                {references.length > 0 ? (
                  <div className={styles.refThumbs}>
                    {references.map(ref => (
                      <div key={ref.id} className={styles.refThumb}>
                        <img src={ref.url} alt={ref.file.name} />
                        <button
                          type="button"
                          className={styles.refRemove}
                          aria-label={t('game.launcher.removeReference')}
                          onClick={() => removeReference(ref.id)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                {refusedNotice.length ? (
                  <Notice
                    tone="warning"
                    className={styles.refNotice}
                    data-testid="new-game-references-skipped"
                    action={(
                      <Button variant="ghost" size="sm" aria-label={t('common.dismiss')} title={t('common.dismiss')}
                        onClick={() => setRefusedReferences([])}>
                        <X size={12} aria-hidden="true" />
                      </Button>
                    )}
                  >
                    {refusedNotice.map(line => <span key={line} className={styles.refNoticeLine}>{line}</span>)}
                  </Notice>
                ) : null}
              </div>
            ) : null}

            {/* 2. Scope (3 compact pills, never blocking) */}
            {!isSampleFallback ? (
              <fieldset className={styles.section} disabled={busy}>
                <legend className={styles.label}>{t('game.launcher.scopeLabel')}</legend>
                <div className={styles.scopeGroup} role="radiogroup" aria-label={t('game.launcher.scopeLabel')}>
                  {GAME_SCOPES.map(scopeValue => {
                    const checked = (draft.scope || 'crafted') === scopeValue;
                    return (
                      <button
                        key={scopeValue}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        className={styles.scopePill}
                        onClick={() => setDraftState(current => ({ ...current, scope: scopeValue }))}
                      >
                        <span className={styles.scopePillTitle}>{t(`game.wizard.scope.${scopeValue}` as keyof Dict)}</span>
                        <span className={styles.scopePillMeta}>{t(`game.wizard.scopeTime.${scopeValue}` as keyof Dict)} · {t(`game.wizard.scopeHint.${scopeValue}` as keyof Dict)}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}

            {/* 3. Engine / Starter (All 2D & 3D engines always visible) */}
            <fieldset className={styles.section} disabled={busy}>
              <legend id={`${id}-engine`} className={styles.label}>{t('game.launcher.engineLabel')}</legend>
              {loading ? (
                <div className={styles.grid} role="status" aria-label={t('game.loading')}>
                  {[0, 1, 2, 3].map(index => <span key={index} className={styles.skeleton} />)}
                </div>
              ) : starters.length ? (
                <div className={styles.grid} role="radiogroup" aria-labelledby={`${id}-engine`} onKeyDown={onTemplateKeyDown}>
                  {starters.map((template, index) => {
                    const selected = template.id === templateId;
                    const sample = template.id === SAMPLE_TEMPLATE_ID;
                    const label = templateLabel(template);
                    const { engine } = splitTemplateName(label);
                    const dimensionTag = templateDimension(template).toUpperCase();
                    const description = engineDescription(template);
                    const machine = engines?.find(item => item.engine === template.engine);
                    return (
                      <button
                        key={template.id}
                        ref={node => { if (node) radioRefs.current.set(template.id, node); else radioRefs.current.delete(template.id); }}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={label}
                        aria-describedby={`${id}-${template.id}-desc`}
                        tabIndex={selected || (!starters.some(item => item.id === templateId) && index === 0) ? 0 : -1}
                        disabled={busy}
                        className={styles.card}
                        style={{ ['--i' as string]: index } as CSSProperties}
                        data-engine={template.engine}
                        onClick={() => selectTemplate(template.id, false)}
                      >
                        <span className={styles.art} aria-hidden="true">
                          {sample ? <PlatformerGlyph /> : dimensionTag === '3D' ? <CubeGlyph /> : <SpriteGlyph />}
                        </span>
                        <span className={styles.cardText}>
                          <span className={styles.cardTitle}>
                            <span className={styles.engine}>{engine}</span>
                            {sample ? <span className={styles.tag}>{t('game.template.sampleTag')}</span> : <span className={styles.tag}>{dimensionTag}</span>}
                            {template.id === recommended ? <span className={styles.recommended}>{t('game.wizard.suggested')}</span> : null}
                          </span>
                          <span id={`${id}-${template.id}-desc`} className={styles.cardDescription}>{description}</span>
                          {machine && !machine.available ? (
                            <span className={styles.machineMissing}>
                              {t('game.wizard.engineMissing', { tool: machine.name })}
                            </span>
                          ) : null}
                        </span>
                        <span className={styles.tick} aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
                      </button>
                    );
                  })}
                </div>
              ) : !error ? (
                <p className={styles.empty} role="status">{t('game.noTemplates')}</p>
              ) : null}
              {missingEngine ? engineMissingPanel(missingEngine) : null}
            </fieldset>

            {/* 4. Starter Assets (Collapsed 1-row bar by default; expands on demand with search & scroll) */}
            {hasAssetsSection ? (
              <section className={styles.assetsBar} data-testid="new-game-assets" aria-label={t('game.launcher.assetsLabel')}>
                <div className={styles.assetsBarRow}>
                  <span className={styles.assetsBarLabel}>{t('game.launcher.assetsLabel')}</span>
                  <div className={styles.assetsBarActions}>
                    {availablePacks.length > 0 ? (
                      <button
                        type="button"
                        className={styles.assetTrigger}
                        data-testid="new-game-pick-pack"
                        aria-expanded={openAssetTab === 'pack'}
                        data-active={Boolean(selectedPack) || openAssetTab === 'pack' || undefined}
                        disabled={busy}
                        onClick={() => toggleAssetTab('pack')}
                      >
                        <Package size={14} aria-hidden="true" />
                        <span>{selectedPack ? packTitle : t('game.launcher.pickPack')}</span>
                        <ChevronDown size={13} aria-hidden="true" className={styles.assetChevron} data-open={openAssetTab === 'pack' || undefined} />
                      </button>
                    ) : null}
                    {motionItems.length > 0 ? (
                      <button
                        type="button"
                        className={styles.assetTrigger}
                        data-testid="new-game-pick-motion"
                        aria-expanded={openAssetTab === 'motion'}
                        data-active={selectedMotionIds.length > 0 || openAssetTab === 'motion' || undefined}
                        disabled={busy}
                        onClick={() => toggleAssetTab('motion')}
                      >
                        <Sparkles size={14} aria-hidden="true" />
                        <span>
                          {selectedMotionIds.length > 0
                            ? `${t('game.launcher.pickMotion')} (${selectedMotionIds.length})`
                            : t('game.launcher.pickMotion')}
                        </span>
                        <ChevronDown size={13} aria-hidden="true" className={styles.assetChevron} data-open={openAssetTab === 'motion' || undefined} />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Selected Motion summary pills when drawer is collapsed */}
                {openAssetTab !== 'motion' && selectedMotions.length > 0 ? (
                  <div className={styles.selectedSummaryRow}>
                    {selectedMotions.map(character => (
                      <span key={character.id} className={styles.selectedPill}>
                        <img src={motionPoster(character.id)} alt="" />
                        <span>{character.name}</span>
                        <button
                          type="button"
                          className={styles.selectedPillRemove}
                          aria-label={character.name}
                          onClick={() => toggleMotion(character.id)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Expandable drawer for Workshop packs */}
                {openAssetTab === 'pack' ? (
                  <div className={styles.assetDrawer} data-testid="new-game-pack-drawer">
                    {availablePacks.length > 4 ? (
                      <div className={styles.assetSearch}>
                        <Search size={14} aria-hidden="true" />
                        <Input
                          type="search"
                          value={assetQuery}
                          placeholder={t('game.launcher.searchAssets')}
                          aria-label={t('game.launcher.searchAssets')}
                          onChange={event => setAssetQuery(event.target.value)}
                        />
                      </div>
                    ) : null}
                    {filteredPacks.length > 0 ? (
                      <div className={styles.assetScrollStrip} role="group" aria-label={t('game.launcher.packLabel')}>
                        {filteredPacks.map(pack => {
                          const active = selectedPack?.name === pack.name;
                          const label = itemTitle(pack, locale);
                          return (
                            <button
                              key={pack.name}
                              type="button"
                              className={styles.assetChip}
                              aria-pressed={active}
                              disabled={busy}
                              onClick={() => setSelectedPack(current => (current?.name === pack.name ? null : pack))}
                            >
                              <span className={styles.assetChipThumb}><StoreCover item={pack} /></span>
                              <span>{label}</span>
                              {active ? <Check size={13} aria-hidden="true" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className={styles.assetEmpty}>{t('game.launcher.noAssetMatch')}</p>
                    )}
                  </div>
                ) : null}

                {/* Expandable drawer for Pixo Motion characters / Living CGs */}
                {openAssetTab === 'motion' ? (
                  <div className={styles.assetDrawer} data-testid="new-game-motion-drawer">
                    {(motionItems.length > 4 || hasBothMotionModes) ? (
                      <div className={styles.assetDrawerTools}>
                        {motionItems.length > 4 ? (
                          <div className={styles.assetSearch}>
                            <Search size={14} aria-hidden="true" />
                            <Input
                              type="search"
                              value={assetQuery}
                              placeholder={t('game.launcher.searchAssets')}
                              aria-label={t('game.launcher.searchAssets')}
                              onChange={event => setAssetQuery(event.target.value)}
                            />
                          </div>
                        ) : null}
                        {hasBothMotionModes ? (
                          <div className={styles.motionFilterRow} role="group" aria-label={t('game.launcher.motionLabel')}>
                            {([['all', 'motion.filter.all'], ['standing', 'motion.filter.standing'], ['living-cg', 'motion.filter.livingCg']] as const).map(([key, labelKey]) => (
                              <button
                                key={key}
                                type="button"
                                className={styles.miniFilterBtn}
                                aria-pressed={motionFilter === key}
                                onClick={() => setMotionFilter(key)}
                              >
                                {t(labelKey)}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {filteredMotions.length > 0 ? (
                      <div className={styles.assetScrollStrip} role="group" aria-label={t('game.launcher.motionLabel')}>
                        {filteredMotions.map(character => {
                          const active = selectedMotionIds.includes(character.id);
                          return (
                            <button
                              key={character.id}
                              type="button"
                              className={styles.assetChip}
                              aria-pressed={active}
                              disabled={busy}
                              onClick={() => toggleMotion(character.id)}
                            >
                              <span className={styles.assetChipThumb}>
                                <img src={motionPoster(character.id)} alt="" loading="lazy" />
                              </span>
                              <span>{character.name}</span>
                              <span className={styles.assetChipMeta}>
                                {character.mode === 'living-cg' ? t('motion.filter.livingCg') : t('motion.filter.standing')}
                              </span>
                              {active ? <Check size={13} aria-hidden="true" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className={styles.assetEmpty}>{t('game.launcher.noAssetMatch')}</p>
                    )}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* 5. Collapsible More Settings (optional title/genre/view/art + folder location + kickoff) */}
            <MoreSettings
              label={t('game.launcher.moreSettings')}
              reveal={moreNeedsAttention}
              openRequest={openRequest}
              defaultOpen={isSampleFallback}
              testId="new-game-more"
            >
              {!isSampleFallback ? (
                <div className={styles.optionalGrid}>
                  <div className={styles.optionalField}>
                    <label htmlFor={`${id}-title-input`}>{t('game.launcher.optionalTitle')}</label>
                    <Input
                      id={`${id}-title-input`}
                      value={draft.title}
                      maxLength={GAME_SETUP_LIMITS.title}
                      placeholder={t('game.launcher.optionalTitlePlaceholder')}
                      disabled={busy}
                      onChange={event => setDraftState(current => ({ ...current, title: event.target.value }))}
                    />
                  </div>
                  <div className={styles.optionalField}>
                    <label htmlFor={`${id}-genre`}>{t('game.launcher.optionalGenre')}</label>
                    <Select
                      id={`${id}-genre`}
                      value={draft.genre === 'custom' ? '' : draft.genre}
                      disabled={busy}
                      onChange={event => setDraftState(current => ({ ...current, genre: event.target.value as GenrePreset | '' }))}
                    >
                      <option value="">{t('game.launcher.optionalGenreAny')}</option>
                      {ALL_GENRES.map(g => (
                        <option key={g} value={g}>{t(`game.wizard.genre.${g}` as keyof Dict)}</option>
                      ))}
                    </Select>
                  </div>
                  <div className={styles.optionalField}>
                    <label htmlFor={`${id}-perspective`}>{t('game.launcher.optionalPerspective')}</label>
                    <Select
                      id={`${id}-perspective`}
                      value={draft.perspective}
                      disabled={busy}
                      onChange={event => {
                        const perspective = event.target.value as GamePerspective | '';
                        setDraftState(current => ({ ...current, perspective }));
                      }}
                    >
                      <option value="">{t('game.launcher.optionalPerspectiveAny')}</option>
                      {GAME_PERSPECTIVES.map(view => (
                        <option key={view} value={view}>{t(`game.wizard.perspective.${view}` as keyof Dict)}</option>
                      ))}
                    </Select>
                  </div>
                  <div className={styles.optionalField}>
                    <label htmlFor={`${id}-direction`}>{t('game.launcher.optionalDirection')}</label>
                    <Input
                      id={`${id}-direction`}
                      value={draft.direction}
                      maxLength={GAME_SETUP_LIMITS.direction}
                      placeholder={t('game.launcher.optionalDirectionPlaceholder')}
                      disabled={busy}
                      onChange={event => setDraftState(current => ({ ...current, direction: event.target.value }))}
                    />
                  </div>
                  <ArchitectureFields
                    value={draft.architecture}
                    disabled={busy}
                    onChange={architecture => setDraftState(current => ({ ...current, architecture }))}
                  />
                  {supportsModules && (
                    <details className={styles.modulePicker}>
                      <summary>{t('game.launcher.modules.customize')}</summary>
                      <p id={id + '-modules-help'}>{t('game.launcher.modules.help')}</p>
                      <div className={styles.moduleGrid} role="group" aria-label={t('game.launcher.modules.customize')}
                        aria-describedby={id + '-modules-help'}>
                        {GAME_HELPER_IDS.map(moduleId => {
                          const included = starterModules.includes(moduleId);
                          const automatic = included && !draft.modules?.includes(moduleId);
                          return (
                            <label key={moduleId} data-automatic={automatic} title={automatic ? t('game.launcher.modules.required') : undefined}>
                              <input type="checkbox" checked={included} disabled={busy || automatic}
                                onChange={() => setDraftState(current => {
                                  const selected = current.modules ?? [];
                                  return { ...current, modules: selected.includes(moduleId)
                                    ? selected.filter(value => value !== moduleId) : [...selected, moduleId] };
                                })} />
                              {t(`game.launcher.modules.${moduleId}`)}
                            </label>
                          );
                        })}
                      </div>
                    </details>
                  )}
                  <div className={styles.starterHint} aria-live="polite">
                    {starter && (draft.genre || draft.perspective || draft.architecture || starterModules.length) ? (
                      <>
                        <strong>{templateLabel(starter)}</strong>{' '}
                        <span>{kitFeatures.length
                          ? t('game.launcher.architecture.kit', { features: kitFeatures.join(' · ') })
                          : starter.genres?.length ? engineDescription(starter) : t('game.launcher.architecture.plain')}</span>
                        {excludedKit && requirements && (
                          <span>{' '}{t('game.launcher.architecture.excluded', { kit: templateLabel(excludedKit), requirements })}</span>
                        )}
                        {starterModules.length > 0 && (
                          <div>{t('game.launcher.modules.included', {
                            modules: new Intl.ListFormat(locale).format(starterModules.map(id => t(`game.launcher.modules.${id}`))),
                          })}</div>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Folder name & location */}
              <div className={styles.section}>
                <label className={styles.label} htmlFor={`${id}-name`}>{t('game.dialog.name')}</label>
                <Input
                  ref={nameRef}
                  id={`${id}-name`}
                  className={styles.input}
                  value={name}
                  placeholder={folderNameFromTitle(derivedTitle)}
                  onChange={event => setDraftState(current => ({ ...current, name: event.target.value }))}
                  onBlur={() => setNameTouched(true)}
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={nameMessage ? true : undefined}
                  aria-describedby={nameMessageId}
                />
                <p id={nameMessageId} className={nameMessage ? styles.messageError : styles.message} aria-live="polite">
                  {nameMessage ?? t('game.dialog.nameHint')}
                </p>
              </div>

              <div className={styles.section}>
                <div className={styles.locationLabel}>
                  <label className={styles.label} htmlFor={`${id}-parent`}>{t('game.dialog.location')}</label>
                  {defaultParent.current && !isDefaultParent(trimmedParent) ? (
                    <Button size="sm" variant="ghost" disabled={busy || picking}
                      onClick={() => changeParent(defaultParent.current)}>
                      {t('game.dialog.useDefaultFolder')}
                    </Button>
                  ) : null}
                </div>
                <div className={styles.locationRow}>
                  <Input
                    ref={parentRef}
                    id={`${id}-parent`}
                    className={[styles.input, styles.pathInput].join(' ')}
                    value={parentPath}
                    placeholder={t('game.dialog.locationPlaceholder')}
                    onChange={event => changeParent(event.target.value)}
                    disabled={busy || picking}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={locationInvalid ? true : undefined}
                    aria-describedby={`${locationMessageId} ${targetId}`}
                  />
                  <Button
                    ref={browseRef}
                    className={styles.browse}
                    onClick={() => void browse()}
                    disabled={busy || picking}
                    aria-busy={picking}
                  >
                    <FolderGlyph />
                    {t('game.dialog.browse')}
                  </Button>
                </div>
                {picking ? (
                  <div className={styles.waiting} role="status">
                    <span className={styles.spinner} aria-hidden="true" />
                    <span className={styles.waitingText}>
                      <strong>{t('game.dialog.pickerWaiting')}</strong>
                      <span>{t('game.dialog.pickerWaitingHint')}</span>
                    </span>
                    <Button ref={stopRef} size="sm" variant="ghost" onClick={stopWaiting}>{t('game.dialog.pickerStop')}</Button>
                  </div>
                ) : (
                  <p id={locationMessageId} className={locationInvalid ? styles.messageError : styles.message} aria-live="polite">
                    {locationMessage ?? (parentSuggested ? t('game.dialog.locationSuggested') : t('game.dialog.locationHint'))}
                  </p>
                )}

                {locationDetail ? <details className={styles.details}><summary>{t('game.errorDetails')}</summary><pre>{locationDetail}</pre></details> : null}
                {hostMode || result?.reasonCode === 'PARENT_NOT_FOUND' || createParent ? (
                  <label className={styles.createParent} htmlFor={`${id}-create-parent`}>
                    <Input
                      id={`${id}-create-parent`}
                      type="checkbox"
                      checked={createParent}
                      disabled={busy}
                      onChange={event => {
                        setAutoCreateDefault(false);
                        setCreateParent(event.target.checked);
                      }}
                    />
                    {t('game.dialog.createParent')}
                  </label>
                ) : null}

                <div id={targetId} className={styles.target} data-state={result?.status ?? (checking ? 'checking' : 'idle')}>
                  <span className={styles.targetLabel}>{t('game.dialog.target')}</span>
                  {preview ? (
                    <span className={styles.targetPath} data-testid="new-game-target">
                      <span className={styles.targetParent}>{preview.parent}</span>
                      <span className={styles.targetName}>{preview.name || '…'}</span>
                    </span>
                  ) : (
                    <span className={styles.targetPending}>{t('game.dialog.targetPending')}</span>
                  )}
                  {checking ? (
                    <span className={styles.targetStatus} role="status">
                      <span className={styles.spinner} aria-hidden="true" />{t('game.dialog.checking')}
                    </span>
                  ) : result?.status === 'available' ? (
                    <span className={[styles.targetStatus, styles.targetReady].join(' ')} role="status">
                      <span className={styles.readyTick} aria-hidden="true" />{t('game.dialog.available')}
                    </span>
                  ) : null}
                </div>
              </div>

              {firstMessage ? (
                <p className={styles.message}>{t('game.wizard.firstMessage')}</p>
              ) : (
                <ToggleRow
                  tone="brand"
                  checked={draft.kickoff}
                  disabled={busy}
                  title={t('game.wizard.kickoff')}
                  hint={t('game.wizard.kickoffHint')}
                  onChange={kickoff => setDraftState(current => ({ ...current, kickoff }))}
                />
              )}
            </MoreSettings>
          </DialogBody>

          <DialogFooter className={styles.launcherFooter}>
            <div className={styles.footerLeft}>
              <button
                type="button"
                className={styles.footerTargetBtn}
                data-invalid={Boolean(nameMessage || locationMessage) || undefined}
                onClick={() => {
                  openMore();
                  window.setTimeout(() => parentRef.current?.focus(), 0);
                }}
                title={targetPath || t('game.dialog.locationPlaceholder')}
              >
                <FolderGlyph />
                <span>{t('game.launcher.saveTo')}</span>
                <span className={styles.footerTargetMono}>
                  {targetPath || t('game.dialog.targetPending')}
                </span>
              </button>
              {onOpenFolder && !missingEngine ? (
                <Button size="sm" variant="ghost" disabled={closeLocked} onClick={() => { requestClose(); onOpenFolder(); }}>
                  {t('game.wizard.existingProjectOpen')}
                </Button>
              ) : null}
            </div>
            <div className={styles.footerActions}>
              <Button variant="ghost" onClick={requestClose} disabled={closeLocked || picking}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                data-testid="new-game-submit"
                disabled={busy || picking || loading || !templateId || Boolean(missingEngine)}
                aria-busy={creating}
              >
                {made
                  ? t('game.launcher.openGame')
                  : creating
                    ? t(awaitingConfirmation ? 'game.launcher.waitingForConfirmation'
                      : hasInstallingAssets ? 'game.launcher.installingAssets' : 'game.creating')
                    : t(startsPlanning ? 'game.wizard.createAndPlan' : 'game.create')}
              </Button>
            </div>
          </DialogFooter>
          <VisuallyHidden>{t('game.dialog.engine')}</VisuallyHidden>
        </div>
      </Dialog>
    </div>
  );
}

/** A little pixel sprite standing on the ground: 2D. */
function SpriteGlyph() {
  const pixels = [
    [2, 0], [3, 0], [4, 0],
    [1, 1], [2, 1], [3, 1], [4, 1], [5, 1],
    [1, 2], [3, 2], [5, 2],
    [1, 3], [2, 3], [3, 3], [4, 3], [5, 3],
    [2, 4], [4, 4],
    [1, 5], [5, 5],
  ];
  return (
    <svg width="28" height="28" viewBox="0 0 28 28">
      {pixels.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={5 + x! * 3} y={3 + y! * 3} width="3" height="3" fill="currentColor" />
      ))}
      <rect x="3" y="23" width="22" height="2" rx="1" fill="currentColor" opacity=".35" />
    </svg>
  );
}

/** Platforms, a coin, and a goal flag: a playable sample. */
function PlatformerGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 24h8m3-6h10M20 17V4l6 3-6 3" />
      <circle cx="10" cy="8" r="2.5" />
      <path d="M5 19v-5h4v5m-5 1h2m2 0h2" />
    </svg>
  );
}

/** A shaded isometric cube: 3D. */
function CubeGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" strokeLinejoin="round">
      <path d="M14 3.5 24 9v11l-10 5.5L4 20V9Z" fill="currentColor" opacity=".18" />
      <path d="M14 14.5 24 9v11l-10 5.5Z" fill="currentColor" opacity=".45" />
      <path d="M14 3.5 24 9l-10 5.5L4 9Z" fill="currentColor" opacity=".8" />
      <path d="M14 3.5 24 9v11l-10 5.5L4 20V9Zm0 11v11M4 9l10 5.5L24 9" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function FolderGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.75 4.25c0-.83.67-1.5 1.5-1.5h3l1.5 1.75h5c.83 0 1.5.67 1.5 1.5v6.25c0 .83-.67 1.5-1.5 1.5h-9.5c-.83 0-1.5-.67-1.5-1.5Z" />
    </svg>
  );
}
