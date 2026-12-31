import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogTitle,
  Input,
  Notice,
} from '@openpixo/components';
import {
  GAME_HELPER_IDS,
  gameFolderNameProblem,
  gameStarterKit,
  gameStarterModules,
  gameTemplateConflicts,
  MOTION_MODES,
  motionPlaysIn,
  parseNewGameFollowUps,
  USER_APPROVAL_INVALID,
  type ChatAttachment,
  type CheckGameTargetResponse,
  type GameEngineOption,
  type GameFolderNameProblem,
  type GameScope,
  type GameTemplateConflict,
  type GameTemplateSummary,
  type MotionCharacter,
  type StoreCatalogItem,
} from '@openpixo/contracts';
import { Check, ChevronDown, Package, Search, Sparkles, X } from 'lucide-react';
import {
  isOpenPixoHostAvailable,
  pickHostWorkingDir,
  type OpenPixoHostProjectImportSuccess,
} from '@openpixo/host';

import { useI18n } from '../i18n';
import type { Dict } from '../i18n/types';
import { GameTemplateRequestError } from '../state/game-templates';
import { useCachedRead } from '../state/read-cache';
import { useEntryCatalogs } from './EntryCatalogs';
import { fetchDaemonConfig } from '../state/config';
import { checkLocation } from './new-game/check-location';
import { pickLocalFolderPath } from '../state/projects';
import { installStoreItem } from '../state/store';
import { installMotion, motionPoster } from '../providers/motion';
import { useMotionLibrary } from '../providers/motion-library';
import { useOpenPixoAccount } from '../hooks/useOpenPixoAccount';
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
import { architectureLabels, conflictingAnswers, kitRequirements } from './new-game/ArchitectureFields';
import { EnginePicker, useStarterText } from './new-game/EnginePicker';
import { GameDetailFields } from './new-game/GameDetailFields';
import { IdeaField } from './new-game/IdeaField';
import { LookPicker } from './new-game/LookPicker';
import { ScopePicker } from './new-game/ScopePicker';
import { MoreSettings, ToggleRow } from './new-game/SetupFields';
import { engineRefusal } from './motion/game-engines';
import { orderLooks } from './new-game/style-order';
import { saveGameSetup, uploadReferences } from './new-game/game-setup-api';
import { addPicked, pickedFile, referenceKind } from './new-game/design-picks';
import { useReleaseReferenceUrls } from './new-game/reference-urls';
import { closeSetupGate } from './new-game/setup-routing';
import { asksFor3d, engineAskedFor } from './new-game/idea-view';
import { SignInDialog } from './account/SignInDialog';
import { StoreCover } from './store/StoreCover';
import { useArtStyles } from './studio/useArtStyles';
import { itemTitle } from './store/workshop-catalog';
import {
  SAMPLE_TEMPLATE_ID,
  buildKickoffMessage,
  draftToSetup,
  emptyDraft,
  engineChoices,
  engineInstallHelp,
  folderNameFromTitle,
  genreValue,
  isKitFor,
  lookDimension,
  perspectiveDimension,
  recommendedStarter,
  FIRST_GAME_SCOPE,
  rememberScope,
  rememberStudio,
  rememberedScope,
  rememberedStudio,
  runnableAlternative,
  starterEngineMissing,
  starterSetup,
  startersFor,
  startersIn3d,
  startingStarter,
  suggestedLanguages,
  templateDimension,
  templateDraftDefaults,
  withSuggestedLanguages,
  withStarter,
  withSuggestedSetup,
  type WizardDraft,
  type WizardReference,
} from './new-game/wizard-state';
import { nameFromIdea } from './new-game/idea-name';

export interface NewGameDialogProps {
  onClose: () => void;
  onCreated: (response: OpenPixoHostProjectImportSuccess) => Promise<void> | void;
  /** Runs once the game exists, before `onCreated` opens it, with the template it was made from. */
  onMade?: (made: { projectId: string; templateId: string }) => void;
  initialTemplateId?: string;
  initialError?: unknown;
  /** The idea typed on Home. The window shows all of it to edit, and what it then says is the first message. */
  initialPrompt?: string;
  /** Pictures and design documents attached on Home, kept with the game. */
  initialFiles?: readonly File[];
  /** A Workshop asset pack chosen before opening ("Start a new game with this pack"). */
  initialPack?: StoreCatalogItem;
  /** Open an existing engine project instead of starting a new one. */
  onOpenFolder?: () => void;
  /** Settings → Game engines, where an installed engine's location is set. */
  onOpenEngineSettings?: () => void;
}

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
function queueKickoff(projectId: string, prompt: string, documents: readonly string[], pictures: readonly string[]) {
  const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const attachments: ChatAttachment[] = [
    ...documents.map(path => ({ path, name: fileName(path), kind: 'file' as const })),
    // `referencePath` numbers single pictures; the user knows them by their own names.
    ...pictures.map(path => ({ path, name: path.startsWith('art/references/') ? fileName(path).replace(/^\d+-/, '') : fileName(path), kind: 'image' as const })),
  ];
  try {
    if (attachments.length) window.sessionStorage.setItem(`pixo:auto-send-attachments:${projectId}`, JSON.stringify(attachments));
    window.sessionStorage.setItem(`pixo:auto-send-first:${projectId}`, '1');
    window.sessionStorage.setItem(`pixo:auto-send-prompt:${projectId}`, prompt);
  } catch { /* Without sessionStorage the project opens and the user starts the first turn. */ }
}

function createInitialDraft(initialTemplateId: string, initialPrompt: string): WizardDraft {
  const pitch = initialPrompt.trim();
  const scope: GameScope = rememberedScope() || FIRST_GAME_SCOPE;
  return {
    ...emptyDraft(initialTemplateId),
    studio: rememberedStudio(),
    scope,
    ...templateDraftDefaults(initialTemplateId),
    ...(pitch ? { pitch } : {}),
  };
}

const targetExists = (error: unknown) => error instanceof GameTemplateRequestError
  && (error.code === 'TARGET_EXISTS' || /already exists/i.test(error.message));

/** A game that exists but is not open yet, with what could not be added to it. */
interface MadeGame {
  response: OpenPixoHostProjectImportSuccess;
  /** The first message is built from this when the game opens, so it names only what is really there. */
  draft: WizardDraft;
  missingReferences: number;
  /** Design documents and pictures in the game, sent with the first message, where the user sees that they arrived. */
  documents: readonly string[];
  pictures: readonly string[];
  pack?: { title: string; folder?: string };
  motionNames: string[];
  missingPack: StoreCatalogItem | null;
  missingMotions: MotionCharacter[];
}

/** `reason` is the daemon's own explanation and stays in view; `detail` is technical and folds away. */
interface DialogError { message: string; detail?: string; reason?: string }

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
  /** An idea typed on Home always starts planning; its text is edited in the window like any other. */
  const fromHome = Boolean(initialPrompt.trim());
  const isSampleFallback = initialTemplateId === SAMPLE_TEMPLATE_ID;
  const { templates: templateEntry, workshop, preferredParent, experienced } = useEntryCatalogs();
  const catalog = useCachedRead(templateEntry);
  const packs = useCachedRead(isSampleFallback ? null : workshop.catalog);

  const [ownDraft, setDraftState] = useState<WizardDraft>(() => createInitialDraft(initialTemplateId, initialPrompt));
  const draft = useMemo(
    () => withSuggestedLanguages(ownDraft, suggestedLanguages(locale, false)),
    [ownDraft, locale],
  );
  // Home attachments obey the same limit, and the ones left out are named like any other pick.
  const [initialAdmission] = useState(() => addPicked([], (initialFiles ?? []).map(pickedFile)));
  const [references, setReferences] = useState<WizardReference[]>(initialAdmission.references);
  /** The Workshop gives packs to signed-in accounts only, so say so before the game is made without one. */
  const { status: account } = useOpenPixoAccount({ load: false });
  const [signInOpen, setSignInOpen] = useState(false);
  /** Outside the desktop app the daemon asks in a system dialog; the button says so while it waits. */
  const { waiting: awaitingConfirmation } = useUserConfirmationState();
  const { styles: installedLooks, loading: looksLoading, failed: looksFailed, retry: retryLooks } = useArtStyles(null);
  const [engineOpen, setEngineOpen] = useState(experienced === true);
  useEffect(() => { if (experienced) setEngineOpen(true); }, [experienced]);
  /** Answers the last engine pick could not keep, and the draft from before it. */
  const [reopened, setReopened] = useState<{ conflicts: GameTemplateConflict[]; before: WizardDraft } | null>(null);
  const [selectedPack, setSelectedPack] = useState<StoreCatalogItem | null>(initialPack ?? null);
  const packNeedsSignIn = Boolean(selectedPack) && account?.availability === 'available' && !account.signedIn;
  const availablePacks = useMemo(() => {
    const usable = packs.value?.items?.filter(item =>
      item.kind === 'asset-pack' && (item.pricing.type === 'free' || item.owned),
    ) ?? [];
    return initialPack && !usable.some(item => item.name === initialPack.name) ? [initialPack, ...usable] : usable;
  }, [packs.value, initialPack]);
  const motion = useMotionLibrary(!isSampleFallback);
  const motionItems = useMemo(() => motion.value?.characters.filter(item => item.state === 'ready') ?? [], [motion.value]);
  const [selectedMotionIds, setSelectedMotionIds] = useState<string[]>([]);
  const [openAssetTab, setOpenAssetTab] = useState<'pack' | 'motion' | null>(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [motionFilter, setMotionFilter] = useState<'all' | 'standing' | 'living-cg'>('all');

  const templates = catalog.value?.templates ?? [];
  const engines = catalog.value?.engines;
  const [recheck, setRecheck] = useState<'idle' | 'checking' | 'still-missing'>('idle');
  const loading = !catalog.value && (!catalog.failed || catalog.pending);
  const [parentPath, setParentPath] = useState(() => preferredParent === undefined ? ''
    : preferredParent || rememberedGameParent() || catalog.value?.defaultParentDir || '');
  const [createParent, setCreateParent] = useState(false);
  const [autoCreateDefault, setAutoCreateDefault] = useState(true);
  const [parentSuggested, setParentSuggested] = useState(Boolean(preferredParent));
  const [picked, setPicked] = useState<PickedParent | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  /** A game that was made while some of its pictures, pack or characters were not: it opens once the user has read why. */
  const [made, setMade] = useState<MadeGame | null>(null);
  const [closing, setClosing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [openRequest, setOpenRequest] = useState(0);
  const openMore = () => setOpenRequest(count => count + 1);
  const [check, setCheck] = useState<CheckState | null>(null);
  const [actionError, setError] = useState<DialogError | null>(() =>
    initialError ? localizedError(initialError, 'game.createFailed') : null,
  );

  const ideaRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const parentRef = useRef<HTMLInputElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const pickSeq = useRef(0);
  const userEditedParent = useRef(false);
  const defaultParent = useRef(catalog.value?.defaultParentDir ?? '');
  const name = draft.name;
  const packTitle = selectedPack ? itemTitle(selectedPack, locale) : '';
  const derivedTitle = draft.title.trim() || (packTitle ? packTitle.slice(0, 32) : '');
  const trimmedParent = parentPath.trim();
  const derivedName = folderNameFromTitle(derivedTitle);
  /** The free name found for a derived one that was taken in that folder ("my-game-2"). */
  const [numbered, setNumbered] = useState<{ parent: string; from: string; name: string } | null>(null);
  const autoName = numbered?.parent === trimmedParent && numbered.from === derivedName ? numbered.name : derivedName;
  const trimmedName = name.trim() || autoName;
  const nameProblem = gameFolderNameProblem(trimmedName);
  const parentAbsolute = isAbsoluteFolderPath(trimmedParent);
  // A suspended window can accept a click before its expiry timer runs.
  function currentToken() {
    if (!picked || picked.path !== trimmedParent || tokenExpired) return undefined;
    return picked.expiresAt !== null && picked.expiresAt <= Date.now() ? undefined : picked.token;
  }
  const token = currentToken();
  const checkKey = JSON.stringify([trimmedParent, trimmedName, token, createParent]);

  function localizedError(caught: unknown, fallback: keyof Dict): DialogError {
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

  const error = !catalog.value && catalog.failed && !catalog.pending
    ? localizedError(catalog.error, 'game.loadFailed') : actionError;

  // The template grid is independent of folder preferences. A late response
  // cannot replace a folder the user has already picked or edited.
  const [fallbackParent, setFallbackParent] = useState<string>();
  useEffect(() => {
    if (preferredParent !== undefined) return;
    let alive = true;
    void fetchDaemonConfig().then(config => {
      const preferred = config?.projectLocations?.find(location => location.id === config.defaultProjectLocationId);
      if (!alive) return;
      setFallbackParent(preferred?.path ?? '');
      if (config?.gameExperience === 'experienced') setEngineOpen(true);
    });
    return () => { alive = false; };
  }, [preferredParent]);
  const configuredParent = preferredParent ?? fallbackParent;
  useEffect(() => {
    if (!catalog.value) return;
    defaultParent.current = catalog.value.defaultParentDir ?? '';
    if (!userEditedParent.current && configuredParent !== undefined) {
      setParentPath(configuredParent || rememberedGameParent() || defaultParent.current);
      setParentSuggested(Boolean(configuredParent));
    }
  }, [catalog.value, configuredParent]);

  // Never transfer a selection to a new account or install a removed character.
  useEffect(() => {
    setSelectedMotionIds(ids => ids.length ? ids.filter(id => motionItems.some(item => item.id === id)) : ids);
  }, [motionItems]);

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

  /** `spent`: a create already used the folder's one-time grant. */
  async function preflight(signal?: AbortSignal, spent = false) {
    const atDefault = isDefaultParent(trimmedParent);
    const typed = name.trim();
    const checked = await checkLocation(
      { parentDir: trimmedParent, name: typed || derivedName, ...(createParent ? { createParent: true } : {}) },
      {
        hostMode, token: spent ? undefined : currentToken(), createDefault: atDefault && autoCreateDefault,
        renew: atDefault || !userEditedParent.current || picked?.path === trimmedParent || createParent,
        numbered: !typed,
      },
      signal,
    );
    signal?.throwIfAborted();
    const { target, token: grant } = checked;
    if (!typed) setNumbered({ parent: target.parentDir, from: derivedName, name: target.name });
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
    // Once the game is made, its own folder would count as taken.
    if (creating || made || result) return;
    const controller = new AbortController();
    setCheck({ key: checkKey, phase: 'checking' });
    const timer = window.setTimeout(() => {
      void preflight(controller.signal).catch(() => {
        if (!controller.signal.aborted) setCheck(null);
      });
    }, CHECK_DEBOUNCE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [checkKey, nameProblem, parentAbsolute, picking, creating, made, result]);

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
  /** Once the game exists its answers are settled, and the only way out is to open it. */
  const settled = busy || Boolean(made);

  const preview = result?.target
    ? splitTarget(result.target)
    : parentAbsolute ? previewGameTarget(trimmedParent, trimmedName) : null;

  const starterText = useStarterText();
  const templateLabel = starterText.name;
  const look = lookDimension(draft, installedLooks);
  const looks = useMemo(() => orderLooks(installedLooks, {
    dimension: perspectiveDimension(draft.perspective), genre: draft.genre, perspective: draft.perspective, picked: draft.styleIds,
  }), [installedLooks, draft.perspective, draft.genre, draft.styleIds]);
  const starters = startersFor(draft, templates);
  const packStarters = starters.filter(item => item.id !== SAMPLE_TEMPLATE_ID && selectedPack?.engines.includes(item.engine));
  // An engine named in the idea is the one it starts on, also when it still has to be installed.
  const named = useMemo(() => engineAskedFor([draft.pitch, draft.direction].join('\n')), [draft.pitch, draft.direction]);
  const namedStarters = named ? (packStarters.length ? packStarters : starters).filter(item => item.engine === named && item.id !== SAMPLE_TEMPLATE_ID) : [];
  const pool = namedStarters.length ? namedStarters : packStarters.length ? packStarters : starters;
  const genreName = genreValue(draft);
  const ideaIs3d = useMemo(() => asksFor3d([draft.pitch, draft.direction, genreName].join('\n')), [draft.pitch, draft.direction, genreName]);
  // With no view and no look to decide it, the user's own words choose 2D or 3D, and nothing more.
  const for3d = !draft.perspective && !look && ideaIs3d;
  const dimension = for3d ? '3d' : look;
  const recommended = recommendedStarter(draft, for3d ? startersIn3d(pool, engines) : pool, engines, dimension);
  // Store only deliberate choices, and submit the same starter the engine row names.
  const starter = startingStarter(draft, templates, recommended, engines, dimension);
  const templateId = starter?.id ?? '';
  // The user's own engine cannot do an answer given since: say so instead of swapping it quietly.
  const pickedStarter = templates.find(item => item.id === draft.templateId);
  const replaced = pickedStarter && starter && starter.engine !== pickedStarter.engine
    ? gameTemplateConflicts(pickedStarter, starterSetup(draft)) : [];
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
  const alternative = missingEngine ? runnableAlternative({ ...draft, templateId }, starters, engines, dimension) : null;

  const moreNeedsAttention = Boolean(nameMessage || locationMessage || (isSampleFallback && error));

  async function recheckEngines() {
    const engine = missingEngine?.engine;
    setRecheck('checking');
    await templateEntry.refresh({ force: true });
    const { failed, value } = templateEntry.get();
    setRecheck(failed || value?.engines?.find(item => item.engine === engine)?.available === false ? 'still-missing' : 'idle');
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

  /** Edit an answer. Whatever the last engine pick reopened is settled by then. */
  function update(patch: Partial<WizardDraft>) {
    if ('perspective' in patch || 'architecture' in patch || 'templateId' in patch) setReopened(null);
    setDraftState(current => ({ ...current, ...patch }));
  }

  /** The latest pick holds: an engine that cannot do an earlier answer opens that answer again, with a way back. */
  function pickStarter(template: GameTemplateSummary) {
    const { draft: next, conflicts } = withStarter(ownDraft, template);
    setRecheck('idle');
    setReopened(conflicts.length ? { conflicts, before: ownDraft } : null);
    setDraftState(next);
  }

  function toggleMotion(charId: string) {
    setSelectedMotionIds(current =>
      current.includes(charId) ? current.filter(idItem => idItem !== charId) : [...current, charId],
    );
  }

  /** Add what is still missing. Each part stands alone: one that fails does not stop the next. */
  async function addAssets(game: MadeGame): Promise<MadeGame> {
    const { projectId } = game.response;
    const next: MadeGame = { ...game, motionNames: [...game.motionNames], missingMotions: [] };
    if (game.missingPack) {
      const { name: packName, version } = game.missingPack;
      try {
        const installed = await installStoreItem({ name: packName, version, projectId });
        next.pack = { title: itemTitle(game.missingPack, locale), folder: installed.folder };
        next.missingPack = null;
      } catch (packErr) {
        console.warn('[NewGameDialog] Workshop pack install after create failed:', packErr);
      }
    }
    for (const character of game.missingMotions) {
      try {
        await installMotion(character.id, projectId);
        next.motionNames.push(character.name);
      } catch (motionErr) {
        console.warn('[NewGameDialog] Motion install after create failed:', motionErr);
        next.missingMotions.push(character);
      }
    }
    return next;
  }

  /** Keep the made game back while something is missing from it, and say what. */
  function explainMissing(game: MadeGame): boolean {
    const missing = [...(game.missingPack ? [itemTitle(game.missingPack, locale)] : []), ...game.missingMotions.map(character => character.name)];
    // Chinese quotes each name, as in LookPicker.
    const names = locale.startsWith('zh') ? missing.join('”、“') : new Intl.ListFormat(locale).format(missing);
    const message = [
      game.missingReferences ? t('game.launcher.referencesFailed', { count: String(game.missingReferences) }) : '',
      names ? t('game.launcher.assetsFailed', { names }) : '',
    ].filter(Boolean).join(' ');
    if (!message) return false;
    setMade(game);
    setError({ message });
    return true;
  }

  async function openMade(game: MadeGame) {
    if (fromHome || game.draft.kickoff) {
      const kickoff = buildKickoffMessage(t, game.draft, {
        ...(game.pack ? { pack: game.pack } : {}),
        ...(game.motionNames.length ? { motionNames: game.motionNames } : {}),
        ...(game.documents.length ? { design: true } : {}),
      });
      if (kickoff) queueKickoff(game.response.projectId, kickoff, game.documents, game.pictures);
    }
    setCreating(true);
    try {
      await onCreated(game.response);
      requestClose();
    } catch (err) {
      // The game is there: the next try opens it instead of making another one.
      setMade(game);
      setError(localizedError(err, 'store.action.openFailed'));
    } finally {
      setCreating(false);
    }
  }

  async function retryAssets(game: MadeGame) {
    if (busy) return;
    setCreating(true);
    setError(null);
    try {
      const next = await addAssets(game);
      if (next.missingPack || next.missingMotions.length) explainMissing(next);
      else await openMade(next);
    } finally {
      setCreating(false);
    }
  }

  async function create() {
    if (made) { if (!busy) await openMade(made); return; }
    setSubmitted(true);
    if (!templateId || picking || busy || missingEngine || configuredParent === undefined) return;
    if (blocked) { focusBlockedField(); return; }
    setCreating(true);
    setError(null);
    try {
      let checked = result?.status === 'available' && token === currentToken()
        ? { target: { parentDir: trimmedParent, name: trimmedName, ...(createParent ? { createParent: true } : {}) }, token, result }
        : await preflight();
      if (checked.result.status !== 'available') { focusBlockedField(checked.result); return; }
      const enrichedDraft = withSuggestedSetup({ ...draft, scope: draft.scope || FIRST_GAME_SCOPE }, templateId, installedLooks);
      if (!supportsModules) delete enrichedDraft.modules;
      const setup = draftToSetup(enrichedDraft);
      // Outside the desktop app the one system dialog for the game lists these, and the
      // daemon answers with a pass for each, so none of them asks again.
      const documentCount = references.filter(item => referenceKind(item) === 'document').length;
      const declared = parseNewGameFollowUps({
        ...(references.length ? { references: references.length - documentCount, documents: documentCount, setup: true } : {}),
        ...(selectedPack ? { pack: { name: selectedPack.name } } : {}),
        ...(selectedMotions.length ? { characters: selectedMotions.map(character => character.id) } : {}),
        ...(startsPlanning ? { firstMessage: true } : {}),
      });
      const followUps = declared.ok && Object.keys(declared.followUps).length ? { followUps: declared.followUps } : {};
      // Named after the idea rather than "my-game". A name or title the user typed wins.
      const projectName = name.trim() || derivedTitle ? '' : nameFromIdea(draft.pitch);
      const make = () => createGameFromTemplate({ templateId, ...checked.target, ...(projectName ? { projectName } : {}), setup, ...followUps }, checked.token);
      const created = await make().catch(async err => {
        // Taken since the check. A name the user never typed moves on to the next free one.
        if (name.trim() || !targetExists(err)) throw err;
        checked = await preflight(undefined, true);
        if (checked.result.status !== 'available') throw err;
        return make();
      });
      holdFollowUpPasses(created.followUpPasses);
      if (userEditedParent.current) rememberGameParent(checked.target.parentDir);
      const projectId = created.project.id;

      // Upload pictures and documents if any; one that is not written or not listed is missing, and the user is told.
      let missingReferences = 0;
      let documents: readonly string[] = [], pictures: readonly string[] = [];
      if (references.length) {
        const uploaded = await uploadReferences(projectId, references);
        missingReferences = uploaded.failed.length;
        documents = uploaded.documents;
        pictures = uploaded.paths;
        const added = uploaded.paths.length + documents.length;
        if (added) {
          await saveGameSetup(projectId, draftToSetup(enrichedDraft, uploaded.paths, documents))
            .catch(() => { missingReferences += added; });
        }
      }

      const game = await addAssets({
        response: { ok: true, projectId, conversationId: created.conversationId, entryFile: created.entryFile },
        draft: enrichedDraft, missingReferences, documents, pictures, motionNames: [], missingPack: selectedPack, missingMotions: selectedMotions,
      });

      rememberStudio(draft.studio);
      rememberScope(enrichedDraft.scope);
      // Everything the setup popup would ask was just offered here, so the project opens straight into its first turn.
      closeSetupGate(projectId);
      onMade?.({ projectId, templateId });
      if (!explainMissing(game)) await openMade(game);
    } catch (err) {
      // Creation may have consumed the single-use grant. Recheck before retrying.
      setTokenExpired(true);
      setCheck(null);
      if (targetExists(err)) {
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
            <Button size="sm" variant="ghost" onClick={() => pickStarter(alternative)}>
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
  const startsPlanning = fromHome || draft.kickoff;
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
  // What the chosen engine's player cannot play stays out of the game. It stays picked, so another engine takes it back.
  const gameEngine = starter?.engine;
  const selectedMotions = useMemo(
    () => motionItems.filter(character => selectedMotionIds.includes(character.id) && motionPlaysIn(gameEngine, character.mode) !== false),
    [motionItems, selectedMotionIds, gameEngine],
  );
  const unplayableModes = MOTION_MODES.filter(mode => motionPlaysIn(gameEngine, mode) === false
    && motionItems.some(character => character.mode === mode && (openAssetTab === 'motion' || selectedMotionIds.includes(character.id))));
  const toggleAssetTab = (next: 'pack' | 'motion') => {
    setAssetQuery('');
    setOpenAssetTab(current => (current === next ? null : next));
  };
  const targetPath = preview && preview.name ? `${preview.parent}${preview.name}` : '';
  const hasInstallingAssets = Boolean(selectedPack || selectedMotions.length > 0 || references.length > 0);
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
        closeOnEscape={!settled && !picking}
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
              disabled={settled || picking}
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
                  {packNeedsSignIn || !made ? (
                    <span className={styles.packBannerMeta}>{t(packNeedsSignIn ? 'workshop.pack.signInHint' : 'game.launcher.packAttached')}</span>
                  ) : null}
                </div>
                {packNeedsSignIn ? (
                  <Button size="sm" disabled={busy} onClick={() => setSignInOpen(true)}>{t('account.signIn')}</Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={settled}
                  aria-label={t('game.launcher.packRemove')}
                  onClick={() => setSelectedPack(null)}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>
            ) : null}

            {!isSampleFallback ? (
              <>
                <IdeaField inputRef={ideaRef} value={draft.pitch} onChange={pitch => update({ pitch })} disabled={settled}
                  references={references} onReferences={setReferences} initialRefused={initialAdmission.refused} />
                <LookPicker looks={looks} loading={looksLoading} failed={looksFailed} onRetry={retryLooks} disabled={settled}
                  picked={draft.styleIds} onPick={styleIds => update({ styleIds })}
                  direction={draft.direction} onDirection={direction => update({ direction })}
                  pictures={references.some(item => item.file.type.startsWith('image/'))}
                  startsIn={starter ? templateDimension(starter) : null} />
                <ScopePicker value={draft.scope || FIRST_GAME_SCOPE} onChange={scope => update({ scope })} disabled={settled} />
              </>
            ) : null}

            <EnginePicker choices={engineChoices(draft, templates)} starter={starter} recommended={recommended}
              chosen={Boolean(pickedStarter && starter && starter.engine === pickedStarter.engine)} for3d={for3d} named={Boolean(namedStarters.length)} engines={engines} loading={loading}
              open={engineOpen} onOpen={setEngineOpen} onPick={pickStarter} disabled={settled}
              onAuto={() => { setRecheck('idle'); update({ templateId: '' }); }}>
              {starter?.engine === 'godot' ? <p className={styles.engineWindow} data-testid="engine-window">{t('game.engine.ownWindow')}</p> : null}
              {replaced.length && pickedStarter && starter ? (
                <Notice tone="warning" className={styles.engineNotice} data-testid="engine-replaced"
                  action={<Button size="sm" variant="ghost" onClick={() => pickStarter(pickedStarter)}>{t('game.engine.keep', { engine: templateLabel(pickedStarter) })}</Button>}>
                  {t('game.engine.replaced', { chosen: templateLabel(pickedStarter), answers: conflictingAnswers(t, replaced, locale), engine: templateLabel(starter) })}
                </Notice>
              ) : null}
              {reopened && starter ? (
                <Notice className={styles.engineNotice} data-testid="engine-reopened"
                  action={<Button size="sm" variant="ghost" onClick={() => {
                    const { templateId: engine, perspective, architecture } = reopened.before;
                    update({ templateId: engine, perspective, architecture });
                  }}>{t('game.engine.undo')}</Button>}>
                  {t('game.engine.reopened', { engine: templateLabel(starter), answers: conflictingAnswers(t, reopened.conflicts, locale) })}
                </Notice>
              ) : null}
              {missingEngine ? engineMissingPanel(missingEngine) : null}
            </EnginePicker>

            {/* Starter assets (collapsed 1-row bar by default; expands on demand with search & scroll) */}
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
                        disabled={settled}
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
                        data-active={selectedMotions.length > 0 || openAssetTab === 'motion' || undefined}
                        disabled={settled}
                        onClick={() => toggleAssetTab('motion')}
                      >
                        <Sparkles size={14} aria-hidden="true" />
                        <span>
                          {selectedMotions.length > 0
                            ? `${t('game.launcher.pickMotion')} (${selectedMotions.length})`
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
                          disabled={settled}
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
                              disabled={settled}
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
                          const active = selectedMotions.includes(character);
                          return (
                            <button
                              key={character.id}
                              type="button"
                              className={styles.assetChip}
                              aria-pressed={active}
                              disabled={settled || motionPlaysIn(gameEngine, character.mode) === false}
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

                {unplayableModes.length > 0 ? (
                  <Notice tone="warning" className={styles.engineNotice} data-testid="new-game-motion-unplayable">
                    {unplayableModes.map(mode => {
                      const names = motionItems.filter(character => character.mode === mode && selectedMotionIds.includes(character.id)).map(character => character.name);
                      return <div key={mode}>{names.length ? <strong>{new Intl.ListFormat(locale).format(names)} </strong> : null}{engineRefusal({ t, locale }, gameEngine, mode)}</div>;
                    })}
                  </Notice>
                ) : null}
              </section>
            ) : null}

            <MoreSettings
              label={t('game.launcher.moreSettings')}
              reveal={moreNeedsAttention}
              openRequest={openRequest}
              defaultOpen={isSampleFallback}
              testId="new-game-more"
            >
              {!isSampleFallback ? (
                <div className={styles.optionalGrid}>
                  <GameDetailFields draft={draft} update={update} disabled={settled} />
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
                              <input type="checkbox" checked={included} disabled={settled || automatic}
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
                          : starter.genres?.length ? starterText.description(starter) : t('game.launcher.architecture.plain')}</span>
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
                  placeholder={autoName}
                  onChange={event => setDraftState(current => ({ ...current, name: event.target.value }))}
                  onBlur={() => setNameTouched(true)}
                  disabled={settled}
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
                    <Button size="sm" variant="ghost" disabled={settled || picking}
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
                    disabled={settled || picking}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={locationInvalid ? true : undefined}
                    aria-describedby={`${locationMessageId} ${targetId}`}
                  />
                  <Button
                    ref={browseRef}
                    className={styles.browse}
                    onClick={() => void browse()}
                    disabled={settled || picking}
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
                      disabled={settled}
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

              {fromHome ? (
                <p className={styles.message}>{t('game.wizard.firstMessage')}</p>
              ) : (
                <ToggleRow
                  tone="brand"
                  checked={draft.kickoff}
                  disabled={settled}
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
                <Button size="sm" variant="ghost" disabled={settled} onClick={() => { requestClose(); onOpenFolder(); }}>
                  {t('game.wizard.existingProjectOpen')}
                </Button>
              ) : null}
            </div>
            <div className={styles.footerActions}>
              <Button variant="ghost" onClick={requestClose} disabled={settled || picking}>
                {t('common.cancel')}
              </Button>
              {made && (made.missingPack || made.missingMotions.length) ? (
                <Button disabled={busy} onClick={() => void retryAssets(made)}>{t('game.launcher.assetsRetry')}</Button>
              ) : null}
              <Button
                type="submit"
                variant="primary"
                data-testid="new-game-submit"
                disabled={busy || (!made && (picking || loading || configuredParent === undefined || !templateId || Boolean(missingEngine)))}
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
        </div>
      </Dialog>
      {/* Beside the form, not in it: its own form would otherwise submit this one. */}
      <SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} />
    </div>
  );
}

function FolderGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.75 4.25c0-.83.67-1.5 1.5-1.5h3l1.5 1.75h5c.83 0 1.5.67 1.5 1.5v6.25c0 .83-.67 1.5-1.5 1.5h-9.5c-.83 0-1.5-.67-1.5-1.5Z" />
    </svg>
  );
}
