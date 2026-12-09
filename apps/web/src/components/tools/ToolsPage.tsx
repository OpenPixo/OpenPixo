import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select } from '@openpixo/components';
import type { ProjectFile, RecipeSummary, RecipeToolGroup } from '@openpixo/contracts';
import type { Dict } from '../../i18n/types';
import { useI18n } from '../../i18n';
import { fetchProjectFiles } from '../../providers/registry';
import { useCharactersStatus } from '../../providers/characters';
import { useMotionStatus } from '../../providers/motion';
import { isCloudAccountAvailable, useOpenPixoAccount, useOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { formatCredits } from '../account/account-format';
import { navigate } from '../../router';
import { Icon, type IconName } from '../Icon';
import { studioRecipes, useCacheEntry } from '../studio/studio-cache';
import { FadeImage, loadingFrame } from '../generate/FadeImage';
import { leadExample, recipeExampleUrl } from '../generate/PresetCards';
import { useDarkWindowControls } from '../generate/useDarkWindowControls';
import pageStyles from '../generate/GeneratePage.module.css';
import cardStyles from '../generate/Presets.module.css';
import theme from '../generate/studio-theme.module.css';
import { findTool, plainRecipeId, TOOL_GROUPS, toolCopy, toolsInGroup } from './tools-catalog';
import { ToolWorkspace } from './ToolWorkspace';
import styles from './Tools.module.css';

/** 生成 and 工具 share the game picked last: one choice of game across both pages. */
const LAST_GAME_KEY = 'pixo:generate:game';
const NO_FILES: ProjectFile[] = [];

interface PageGame { id: string; name: string; updatedAt?: number | string | undefined; createdAt?: number | string | undefined }

function storedGame(): string | null {
  try { return window.localStorage.getItem(LAST_GAME_KEY); } catch { return null; }
}
function storeGame(id: string | null) {
  try { if (id) window.localStorage.setItem(LAST_GAME_KEY, id); else window.localStorage.removeItem(LAST_GAME_KEY); } catch { /* a convenience only */ }
}
const time = (value: number | string | undefined) => typeof value === 'number' ? value : Date.parse(value ?? '') || 0;

const GROUP_TITLE: Record<RecipeToolGroup, keyof Dict> = {
  animation: 'tools.groupAnimation', picture: 'tools.groupPicture', '3d': 'tools.group3d',
};

/**
 * 工具 (specs/current/tools-page.md): tools that start from a picture the user already has,
 * beside 生成, which starts from words. `/tools` is the gallery, one section per kind of job;
 * `/tools/:id` is one tool's own page. The game picked at the top is 生成's last choice.
 */
export function ToolsPage({ toolId, games, onOpenAccount }: {
  /** `/tools/:id`: the tool to open; absent is the gallery. */
  toolId: string | undefined;
  games: readonly PageGame[];
  onOpenAccount: () => void;
}) {
  useDarkWindowControls();
  const { t, locale } = useI18n();
  const account = useOpenPixoAccount();
  const signedIn = isCloudAccountAvailable(account.status) && Boolean(account.status?.signedIn);
  const { credits } = useOpenPixoCredits(signedIn);
  const recipesEntry = studioRecipes();
  const { value: recipes, failed, pending } = useCacheEntry(recipesEntry);
  useEffect(() => { void recipesEntry.refresh(); }, [recipesEntry]);
  // Not known yet and the last read failed: say so with a way to read again, never "loading" or "not found".
  const unreadable = !recipes && failed && !pending;
  const retry = useCallback(() => { void recipesEntry.refresh({ force: true }); }, [recipesEntry]);

  const sorted = useMemo(() => [...games].sort((a, b) => time(b.updatedAt ?? b.createdAt) - time(a.updatedAt ?? a.createdAt))
    .map(game => ({ id: game.id, name: game.name })), [games]);
  const [picked, setPicked] = useState<string | null>(() => storedGame());
  const projectId = picked && games.some(game => game.id === picked) ? picked : null;
  const [files, setFiles] = useState<ProjectFile[]>(NO_FILES);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const readFiles = useCallback(async (id: string, fresh = false) => {
    try {
      const next = await fetchProjectFiles(id, fresh ? { fresh: true, afterChange: true } : undefined);
      setFiles(current => (id === projectIdRef.current ? next : current));
    } catch (cause) { console.warn('[tools] could not read the game\'s files:', cause); }
  }, []);
  useEffect(() => {
    setFiles(NO_FILES);
    if (projectId) void readFiles(projectId);
  }, [projectId, readFiles]);
  function pick(id: string | null) { setPicked(id); storeGame(id); }

  const tool = toolId && recipes ? findTool(recipes, toolId) : null;
  return <main className={`${theme.studio} ${pageStyles.page}`} data-theme="dark" data-testid="tools-page">
    <span className={pageStyles.glow} aria-hidden="true" />
    <header className={pageStyles.header}>
      <h1 className={pageStyles.title}>{t('tools.title')}</h1>
      <label className={pageStyles.game}>
        <span className={pageStyles.gameLabel}>{t('generate.forGame')}</span>
        <Select className={pageStyles.gameSelect} value={projectId ?? ''} onChange={event => pick(event.target.value || null)} data-testid="tools-game">
          <option value="">{t('generate.noGame')}</option>
          {sorted.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
        </Select>
      </label>
      <span />
      <div className={pageStyles.right}>
        {credits && <button type="button" className={pageStyles.credits} onClick={onOpenAccount} data-testid="tools-credits">
          <span className={pageStyles.creditsDot} aria-hidden="true" />
          <span>{t('generate.balance', { count: formatCredits(credits.available, locale) })}</span>
          <span className={pageStyles.topUp}>{t('generate.topUp')}</span>
        </button>}
      </div>
    </header>
    <div className={styles.scroll}>
      {toolId
        ? tool ? <ToolWorkspace key={`${tool.id}:${projectId ?? 'none'}`} tool={tool} recipes={recipes ?? []} projectId={projectId} files={files} games={sorted}
            onBack={() => navigate({ kind: 'home', view: 'tools' })} onOpenAccount={onOpenAccount}
            onFilesChanged={id => { if (id === projectId) return readFiles(id, true); }}
            onOpenFile={(id, path) => navigate({ kind: 'project', projectId: id, fileName: path })} />
          : recipes ? <p className={styles.notice} role="alert">{t('tools.notFound')}</p>
          : unreadable ? <ToolsUnreadable onRetry={retry} />
          : <p className={styles.notice} role="status">{t('tools.loading')}</p>
        : <ToolGallery recipes={recipes ?? null} unreadable={unreadable} onRetry={retry} />}
    </div>
  </main>;
}

/** The tool list could not be read: what happened and a way to read it again. */
function ToolsUnreadable({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return <div className={styles.notice} role="alert" data-testid="tools-unreadable">
    <span>{t('tools.loadFailed')}</span>
    <Button size="sm" variant="secondary" onClick={onRetry}>{t('studio.cloud.retry')}</Button>
  </div>;
}

/** The gallery: one section per kind of job, each tool a picture of what it makes. */
export function ToolGallery({ recipes, unreadable = false, onRetry }: {
  recipes: readonly RecipeSummary[] | null;
  /** The list is not known and its last read failed. */
  unreadable?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const characters = useCharactersStatus();
  const motion = useMotionStatus();
  const pages: Array<{ id: 'characters' | 'motion'; title: string; line: string; icon: IconName }> = [
    ...(characters?.available ? [{ id: 'characters' as const, title: t('characters.title'), line: t('tools.charactersLine'), icon: 'users' as const }] : []),
    ...(motion?.available ? [{ id: 'motion' as const, title: t('motion.title'), line: t('tools.motionLine'), icon: 'play' as const }] : []),
  ];
  return <div className={styles.gallery} data-testid="tools-gallery">
    <div className={styles.hero}>
      <p className={styles.kicker}>{t('tools.kicker')}</p>
      <h2 className={styles.heroTitle}>{t('tools.heroTitle')}</h2>
      <p className={styles.heroLead}>{t('tools.lead')}</p>
    </div>
    {!recipes && (unreadable && onRetry ? <ToolsUnreadable onRetry={onRetry} /> : <p className={styles.notice} role="status">{t('tools.loading')}</p>)}
    {recipes && TOOL_GROUPS.map(group => {
      const tools = toolsInGroup(recipes, group);
      if (!tools.length) return null;
      return <section key={group} className={styles.section} aria-labelledby={`tools-group-${group}`} data-group={group}>
        <h3 id={`tools-group-${group}`} className={styles.sectionTitle}>{t(GROUP_TITLE[group])}</h3>
        <ul className={styles.cards}>{tools.map(tool => <li key={tool.id}><ToolCard tool={tool} /></li>)}</ul>
      </section>;
    })}
    {pages.length > 0 && <section className={styles.section} aria-labelledby="tools-group-characters" data-group="characters">
      <h3 id="tools-group-characters" className={styles.sectionTitle}>{t('tools.groupCharacters')}</h3>
      <ul className={styles.cards}>{pages.map(page => <li key={page.id}>
        <button type="button" className={`${cardStyles.card} ${styles.card}`} onClick={() => navigate({ kind: 'home', view: page.id })}
          data-testid="tools-page-card" data-page={page.id}>
          <span className={styles.pageArt} aria-hidden="true"><Icon name={page.icon} size={44} /></span>
          <span className={cardStyles.cardShade} aria-hidden="true" />
          <span className={cardStyles.caption}>
            <span className={cardStyles.cardTitle}>{page.title}</span>
            <span className={styles.cardLine}>{page.line}</span>
          </span>
        </button>
      </li>)}</ul>
    </section>}
  </div>;
}

function ToolCard({ tool }: { tool: RecipeSummary }) {
  const { t, locale } = useI18n();
  const copy = toolCopy(tool, locale);
  const lead = leadExample(tool);
  const after = lead ? recipeExampleUrl(tool.id, lead.index, lead.example.after ? 'after' : 'cover') : null;
  const before = lead?.example.before ? recipeExampleUrl(tool.id, lead.index, 'before') : null;
  return <button type="button" className={`${cardStyles.card} ${styles.card}`} data-surface={tool.surface}
    onClick={() => navigate({ kind: 'home', view: 'tools', toolId: plainRecipeId(tool.id) })} title={copy.description || undefined}
    data-testid="tools-card" data-recipe-id={tool.id}>
    <span className={`${cardStyles.art} ${loadingFrame}`} data-cover={lead?.example.cover && !lead.example.after ? true : undefined}>
      {after ? <FadeImage src={after} loading="lazy" className={cardStyles.after} draggable={false} />
        : <span className={styles.pageArt} aria-hidden="true"><Icon name={tool.surface === 'model3d' ? 'orbit' : tool.tool?.group === 'animation' ? 'play' : 'image'} size={40} /></span>}
      {before && <span className={cardStyles.before}><FadeImage src={before} loading="lazy" draggable={false} /><span className={cardStyles.beforeArrow} aria-hidden="true">→</span></span>}
    </span>
    <span className={cardStyles.cardShade} aria-hidden="true" />
    <span className={cardStyles.caption}>
      <span className={cardStyles.cardTitle}>{copy.title}</span>
      <span className={styles.cardLine}>{copy.description}</span>
    </span>
    <span className={cardStyles.use}>
      {t('tools.open')}
      {tool.local && <span className={cardStyles.usePrice}>{t('tools.free')}</span>}
    </span>
  </button>;
}
