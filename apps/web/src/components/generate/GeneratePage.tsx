import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedTabs, Select } from '@openpixo/components';
import type { ProjectFile } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { fetchProjectFiles } from '../../providers/registry';
import { isCloudAccountAvailable, useOpenPixoAccount, useOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { formatCredits } from '../account/account-format';
import { navigate } from '../../router';
import { queueProjectComposerPrefill } from '../../state/composer-prefill';
import { takeGenerateHandoff, type GenerateHandoff } from '../studio/entry';
import { GenerateView, type GenerateSection } from './GenerateView';
import styles from './GeneratePage.module.css';
import { useDarkWindowControls } from './useDarkWindowControls';
import theme from './studio-theme.module.css';

const LAST_GAME_KEY = 'pixo:generate:game';
const NO_FILES: ProjectFile[] = [];
const NO_REFERENCES: string[] = [];

/** What an entry point inside a game handed over, and the game it was handed over for. */
interface PageHandoff { projectId: string | null; references: string[]; request: number; recipeId: string | null }

/**
 * A hand-off belongs to the game it was made for and is used once: the view for that game
 * gets it, any other game (or none) never does, and leaving that game spends it, so coming
 * back does not put the pictures in the box again. Its paths are that game's files; in
 * another game they would name a different file of the same name, or none.
 */
function nextHandoff(previous: PageHandoff, projectId: string | null, waiting: GenerateHandoff | null): PageHandoff {
  if (waiting) return { projectId, references: waiting.references ?? [], request: previous.request + 1, recipeId: waiting.recipeId ?? null };
  if (previous.projectId === projectId || previous.projectId === null) return previous;
  return { projectId: null, references: [], request: previous.request, recipeId: null };
}

interface PageGame { id: string; name: string; updatedAt?: number | string | undefined; createdAt?: number | string | undefined }

function storedGame(): string | null {
  try { return window.localStorage.getItem(LAST_GAME_KEY); } catch { return null; }
}
function storeGame(id: string | null) {
  try { if (id) window.localStorage.setItem(LAST_GAME_KEY, id); else window.localStorage.removeItem(LAST_GAME_KEY); } catch { /* a convenience only */ }
}
/**
 * The game 生成 works for: the one picked (or remembered) while the list of games has it.
 * Before the list is read the pick is kept, so opening 生成 for a game does not flicker to
 * none; once it is read, a game it lacks is gone, even when no game is left at all, and
 * nothing is made for it.
 */
export function pickedGame(picked: string | null, listed: boolean, gamesLoading: boolean): string | null {
  return picked && (listed || gamesLoading) ? picked : null;
}
const time = (value: number | string | undefined) => typeof value === 'number' ? value : Date.parse(value ?? '') || 0;

/**
 * 生成, one page beside 工坊 (owner decision 2026-11-14): the generator for every game and
 * for none. The game picker at the top decides where references come from and which
 * game a result is saved into; with no game, results wait in history until saved into one.
 */
export function GeneratePage({ routeProjectId, games, gamesLoading = false, onOpenAccount, onOpenExtensions }: {
  /** `/generate/:projectId`: the game an entry point opened 生成 for. */
  routeProjectId: string | undefined;
  games: readonly PageGame[];
  /** The list of games is still being read (or could not be read), so an empty list does not yet mean no games. */
  gamesLoading?: boolean | undefined;
  onOpenAccount: () => void;
  onOpenExtensions: () => void;
}) {
  useDarkWindowControls();
  const { t, locale } = useI18n();
  const account = useOpenPixoAccount();
  const signedIn = isCloudAccountAvailable(account.status) && Boolean(account.status?.signedIn);
  const { credits } = useOpenPixoCredits(signedIn);
  const sorted = useMemo(() => [...games].sort((a, b) => time(b.updatedAt ?? b.createdAt) - time(a.updatedAt ?? a.createdAt))
    .map(game => ({ id: game.id, name: game.name })), [games]);
  const known = useCallback((id: string | null | undefined) => Boolean(id && games.some(game => game.id === id)), [games]);
  const [picked, setPicked] = useState<string | null>(() => routeProjectId ?? storedGame());
  const projectId = pickedGame(picked, known(picked), gamesLoading);
  const [files, setFiles] = useState<ProjectFile[]>(NO_FILES);
  const [section, setSection] = useState<GenerateSection>('create');
  const [handoff, setHandoff] = useState<PageHandoff>({ projectId: null, references: [], request: 0, recipeId: null });

  useEffect(() => { if (routeProjectId) setPicked(routeProjectId); }, [routeProjectId]);
  // The Tools tab reads the shared selection. Only remember a game from this workspace.
  useEffect(() => {
    if (routeProjectId && known(routeProjectId)) storeGame(routeProjectId);
  }, [routeProjectId, known]);
  // A remembered game the list no longer has was deleted: it is not offered the next time either.
  useEffect(() => {
    if (picked && !projectId && !gamesLoading && storedGame() === picked) storeGame(null);
  }, [picked, projectId, gamesLoading]);
  // An entry point inside the game handed over pictures or a preset with it.
  useEffect(() => {
    const waiting = projectId ? takeGenerateHandoff(projectId) : null;
    setHandoff(previous => nextHandoff(previous, projectId, waiting));
  }, [projectId]);
  // This effect runs after the new game's view has mounted, so the view is given only its own game's hand-off.
  const given = handoff.projectId !== null && handoff.projectId === projectId ? handoff : null;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const readFiles = useCallback(async (id: string, fresh = false) => {
    try {
      const next = await fetchProjectFiles(id, fresh ? { fresh: true, afterChange: true } : undefined);
      setFiles(current => (id === projectIdRef.current ? next : current));
    } catch (cause) { console.warn('[generate] could not read the game\'s files:', cause); }
  }, []);
  useEffect(() => {
    setFiles(NO_FILES);
    if (projectId) void readFiles(projectId);
  }, [projectId, readFiles]);

  function pick(id: string | null) {
    setPicked(id);
    storeGame(id);
    navigate({ kind: 'home', view: 'generate', ...(id ? { generateProjectId: id } : {}) }, { replace: true });
  }

  // The studio is dark in either app theme, like the media tools it is modelled on.
  return <main className={`${theme.studio} ${styles.page}`} data-theme="dark" data-testid="generate-page">
    <span className={styles.glow} aria-hidden="true" />
    {/* A bar with no ground of its own, floating over the page so the hero reaches the top. */}
    <header className={styles.header}>
      <h1 className={styles.title}>{t('generate.pageTitle')}</h1>
      <label className={styles.game}>
        <span className={styles.gameLabel}>{t('generate.forGame')}</span>
        <Select className={styles.gameSelect} value={projectId ?? ''} onChange={event => pick(event.target.value || null)} data-testid="generate-game">
          <option value="">{t('generate.noGame')}</option>
          {sorted.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
        </Select>
      </label>
      <SegmentedTabs className={styles.sections} label={t('generate.pageTitle')} value={section} onValueChange={value => setSection(value as GenerateSection)}
        items={[{ value: 'create', label: t('generate.tabCreate') }, { value: 'library', label: t('generate.tabLibrary') },
          { value: 'sounds', label: t('generate.tabSounds') }]} />
      <div className={styles.right}>
        {credits && <button type="button" className={styles.credits} onClick={onOpenAccount} data-testid="generate-credits">
          <span className={styles.creditsDot} aria-hidden="true" />
          <span>{t('generate.balance', { count: formatCredits(credits.available, locale) })}</span>
          <span className={styles.topUp}>{t('generate.topUp')}</span>
        </button>}
      </div>
    </header>
    <GenerateView key={projectId ?? 'none'} projectId={projectId} files={files} games={sorted}
      section={section} onSection={setSection}
      initialRecipeId={given?.recipeId ?? null} referencePaths={given?.references ?? NO_REFERENCES} referenceRequest={given?.request ?? 0}
      onOpenFile={(id, path) => navigate({ kind: 'project', projectId: id, fileName: path })}
      onSendToChat={(id, path, prompt) => {
        queueProjectComposerPrefill(id, prompt, [{
          path,
          name: path.split('/').pop() || path,
          kind: 'image',
        }]);
        navigate({ kind: 'project', projectId: id, fileName: null });
      }}
      onFilesChanged={id => { if (id === projectId) return readFiles(id, true); }}
      onOpenExtensions={onOpenExtensions} onOpenAccount={onOpenAccount} />
  </main>;
}
