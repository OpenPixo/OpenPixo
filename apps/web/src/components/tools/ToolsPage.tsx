import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select } from '@openpixo/components';
import { MOTION_PICTURE_MAX_BYTES, MOTION_PICTURE_TYPES, type MotionCharacter, type MotionStatus, type ProjectFile, type RecipeSummary, type RecipeToolGroup } from '@openpixo/contracts';
import type { Dict } from '../../i18n/types';
import { useI18n } from '../../i18n';
import { fetchProjectFiles } from '../../providers/registry';
import { useCharactersStatus } from '../../providers/characters';
import { fetchMotionCharacters, motionPoster, useMotionStatus } from '../../providers/motion';
import { isCloudAccountAvailable, useOpenPixoAccount, useOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { formatCredits } from '../account/account-format';
import { navigate } from '../../router';
import { Icon, type IconName } from '../Icon';
import { studioRecipes, useCacheEntry } from '../studio/studio-cache';
import { FadeImage } from '../generate/FadeImage';
import { leadExample, recipeExampleUrl } from '../generate/PresetCards';
import pageStyles from '../generate/GeneratePage.module.css';
import theme from '../generate/studio-theme.module.css';
import { MOTION_NEW, MOTION_NEW_CG } from '../motion/motion-routes';
import { findTool, plainRecipeId, TOOL_GROUPS, toolCopy, toolsInGroup } from './tools-catalog';
import { handOffPicture } from './picture-handoff';
import neutral from './tools-theme.module.css';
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
  const balance = credits && <button type="button" className={toolId ? pageStyles.credits : styles.lightCredits} onClick={onOpenAccount} data-testid="tools-credits">
    <span className={pageStyles.creditsDot} aria-hidden="true" />
    <span>{t('generate.balance', { count: formatCredits(credits.available, locale) })}</span>
    <span className={pageStyles.topUp}>{t('generate.topUp')}</span>
  </button>;
  if (!toolId) {
    // The gallery: the app's light ground, a page title of its own, the balance on the right.
    // Which game a result goes to is asked on a tool's own page, where it matters.
    return <main className={styles.lightPage} data-testid="tools-page">
      <div className={styles.lightScroll}>
        <div className={styles.lightBar}>{balance}</div>
        <ToolGallery recipes={recipes ?? null} unreadable={unreadable} onRetry={retry} />
      </div>
    </main>;
  }
  // One tool: the studio's layout under its floating bar, in the app's light theme like the gallery.
  return <main className={`${theme.studio} ${neutral.neutral} ${neutral.light} ${pageStyles.page}`} data-testid="tools-page">
    <header className={`${pageStyles.header} ${neutral.bar}`}>
      <h1 className={pageStyles.title}>{t('tools.title')}</h1>
      <label className={pageStyles.game}>
        <span className={pageStyles.gameLabel}>{t('generate.forGame')}</span>
        <Select className={pageStyles.gameSelect} value={projectId ?? ''} onChange={event => pick(event.target.value || null)} data-testid="tools-game">
          <option value="">{t('generate.noGame')}</option>
          {sorted.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
        </Select>
      </label>
      <span />
      <div className={pageStyles.right}>{balance}</div>
    </header>
    <div className={styles.scroll}>
      {tool ? <ToolWorkspace key={`${tool.id}:${projectId ?? 'none'}`} tool={tool} recipes={recipes ?? []} projectId={projectId} files={files} games={sorted}
          onBack={() => navigate({ kind: 'home', view: 'tools' })} onOpenAccount={onOpenAccount}
          onFilesChanged={id => { if (id === projectId) return readFiles(id, true); }}
          onOpenFile={(id, path) => navigate({ kind: 'project', projectId: id, fileName: path })} />
        : recipes ? <p className={styles.notice} role="alert">{t('tools.notFound')}</p>
        : unreadable ? <ToolsUnreadable onRetry={retry} />
        : <p className={styles.notice} role="status">{t('tools.loading')}</p>}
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

/** A section's line under its title. */
const GROUP_LINE: Record<RecipeToolGroup, keyof Dict> = {
  animation: 'tools.groupAnimationLine', picture: 'tools.groupPictureLine', '3d': 'tools.group3dLine',
};
/** How many of the user's characters the row shows; the rest is one click away on the list. */
const STRIP = 6;
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/**
 * Sprite tools whose own example is a whole sheet on a dark ground: on the light gallery one frame
 * of it, cut out, stands for the tool (public/tools-art/PROMPT.md says where each came from).
 */
const POSTERS: Readonly<Record<string, string>> = {
  'sprite-walk-sheet-8dir': '/tools-art/poster-sprite-walk-sheet-8dir.webp',
  'sprite-idle-sheet-8dir': '/tools-art/poster-sprite-idle-sheet-8dir.webp',
  'sprite-walk-sheet-side': '/tools-art/poster-sprite-walk-sheet-side.webp',
  'sprite-idle-sheet-side': '/tools-art/poster-sprite-idle-sheet-side.webp',
  'sprite-attack-sheet-side': '/tools-art/poster-sprite-attack-sheet-side.webp',
};
type GalleryTab = 'all' | 'featured' | 'animation' | 'picture';

/**
 * The gallery (v5, light): the page's title and tabs, one slim place to drop a picture, then each kind
 * of tool as one grid of the same card: the three big paid tools (动态角色's two ways in and 3D), the
 * user's latest characters as a row, then animation and picture fixes.
 */
export function ToolGallery({ recipes, unreadable = false, onRetry }: {
  recipes: readonly RecipeSummary[] | null;
  /** The list is not known and its last read failed. */
  unreadable?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const characters = useCharactersStatus();
  const motion = useMotionStatus();
  const [tab, setTab] = useState<GalleryTab>('all');
  const tools = useMemo(() => recipes ? TOOL_GROUPS.flatMap(group => toolsInGroup(recipes, group)) : [], [recipes]);
  const models = useMemo(() => recipes ? toolsInGroup(recipes, '3d') : [], [recipes]);
  const groups = useMemo(() => (['animation', 'picture'] as const).map(group => ({ group, tools: recipes ? toolsInGroup(recipes, group) : [] }))
    .filter(entry => entry.tools.length > 0), [recipes]);
  const motionOn = Boolean(motion?.available);
  const featured = motionOn || models.length > 0;
  const featuredTitle = motionOn && models.length ? t('tools.featuredBoth') : motionOn ? t('motion.title') : t('tools.group3d');
  const tabs: Array<[GalleryTab, string]> = [['all', t('tools.tabAll')], ...(featured ? [['featured', featuredTitle] as [GalleryTab, string]] : []),
    ...groups.map(({ group }) => [group, t(GROUP_TITLE[group])] as [GalleryTab, string])];
  const shows = (key: GalleryTab) => tab === 'all' || tab === key;
  return <div className={styles.gallery} data-testid="tools-gallery">
    <header className={styles.pageHead}>
      <h1 className={styles.pageTitle}>{t('tools.title')}</h1>
      <p className={styles.pageLine}>{t('tools.pageLine')}</p>
      {tabs.length > 2 && <nav className={styles.tabs} aria-label={t('tools.title')}>
        {tabs.map(([key, label]) => <button key={key} type="button" className={styles.tab} aria-pressed={tab === key} onClick={() => setTab(key)}
          data-testid="tools-tab" data-tab={key}>{label}</button>)}
      </nav>}
    </header>
    <StartBar tools={tools} motion={motionOn} />
    {featured && shows('featured') && <FeaturedSection title={featuredTitle} motion={motionOn ? motion : null} models={models} />}
    {!recipes && (unreadable && onRetry ? <ToolsUnreadable onRetry={onRetry} /> : <p className={styles.notice} role="status">{t('tools.loading')}</p>)}
    {groups.map(({ group, tools: inGroup }) => shows(group) && <section key={group} className={styles.section} aria-labelledby={`tools-group-${group}`} data-group={group}>
      <header className={styles.sectionHead}>
        <h2 id={`tools-group-${group}`} className={styles.sectionTitle}>{t(GROUP_TITLE[group])}</h2>
        <p className={styles.sectionLine}>{t(GROUP_LINE[group])}</p>
      </header>
      <ul className={styles.cards}>{inGroup.map(tool => <li key={tool.id}><ToolCard tool={tool} picture={group === 'picture'} /></li>)}</ul>
    </section>)}
    {characters?.available && tab === 'all' && <section className={styles.section} aria-labelledby="tools-group-characters" data-group="characters">
      <header className={styles.sectionHead}><h2 id="tools-group-characters" className={styles.sectionTitle}>{t('characters.title')}</h2>
        <p className={styles.sectionLine}>{t('tools.charactersLine')}</p></header>
      <button type="button" className={styles.textLink} onClick={() => navigate({ kind: 'home', view: 'characters' })} data-testid="tools-page-card" data-page="characters">
        {t('characters.title')} <Icon name="arrow-right" size={14} /></button>
    </section>}
  </div>;
}

/** Where a tool is opened: its own page, carrying a picture dropped on the gallery. */
function openTool(id: string, file?: File) {
  if (file) handOffPicture(file, id);
  navigate({ kind: 'home', view: 'tools', toolId: id });
}
function openMotion(kind: 'standing' | 'living-cg', file?: File) {
  if (file) handOffPicture(file, 'motion');
  navigate({ kind: 'home', view: 'motion', motionId: kind === 'living-cg' ? MOTION_NEW_CG : MOTION_NEW });
}

/**
 * Start from a picture: one slim bar to drop or choose it, then what it becomes. Nothing is uploaded
 * here; the tool picked takes the picture and uploads it the way its own upload button does.
 */
function StartBar({ tools, motion }: { tools: readonly RecipeSummary[]; motion: boolean }) {
  const { t, locale } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [wrong, setWrong] = useState(false);
  const preview = useObjectUrl(file);
  function take(next: File | undefined | null) {
    if (!next) return;
    if (!PICTURE_TYPES.includes(next.type)) { setWrong(true); return; }
    setWrong(false); setFile(next);
  }
  const motionFits = Boolean(file && file.size <= MOTION_PICTURE_MAX_BYTES && (MOTION_PICTURE_TYPES as readonly string[]).includes(file.type));
  return <section className={styles.start} aria-label={t('tools.dropTitle')}
    onPaste={event => take(Array.from(event.clipboardData.files).find(entry => entry.type.startsWith('image/')))}>
    <input ref={input} type="file" hidden accept={PICTURE_TYPES.join(',')} data-testid="tools-hero-input"
      onChange={event => { take(event.target.files?.[0]); event.target.value = ''; }} />
    {file ? <div className={styles.chooser} data-testid="tools-hero-chooser">
      <div className={styles.chooserHead}>
        {preview && <img src={preview} alt="" className={styles.chooserPicture} />}
        <div className={styles.chooserWords}><strong>{t('tools.useFor')}</strong><span title={file.name}>{file.name}</span></div>
        <button type="button" className={styles.quietButton} onClick={() => input.current?.click()}>{t('tools.dropAnother')}</button>
      </div>
      <div className={styles.choices}>
        {motion && motionFits && <>
          <button type="button" className={styles.choice} onClick={() => openMotion('living-cg', file)} data-testid="tools-hero-choice" data-to="motion-cg">{t('motion.cg.title')}</button>
          <button type="button" className={styles.choice} onClick={() => openMotion('standing', file)} data-testid="tools-hero-choice" data-to="motion">{t('motion.hero.standing.title')}</button>
        </>}
        {tools.map(tool => <button key={tool.id} type="button" className={styles.choice} onClick={() => openTool(plainRecipeId(tool.id), file)}
          data-testid="tools-hero-choice" data-to={plainRecipeId(tool.id)}>{toolCopy(tool, locale).title}</button>)}
      </div>
    </div>
      : <div className={styles.drop} data-over={over || undefined} data-testid="tools-hero-drop"
        onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={event => { event.preventDefault(); setOver(false); take(event.dataTransfer.files[0]); }}>
        <span className={styles.dropIcon} aria-hidden="true"><Icon name="upload" size={18} /></span>
        <span className={styles.dropWords}><strong>{t('tools.dropTitle')}</strong><span>{t('tools.dropHint')}</span></span>
        {motion && <button type="button" className={styles.dropAside} onClick={() => openMotion('standing')} data-testid="tools-hero-words">
          {t('tools.noPicture')} <strong>{t('tools.noPictureAction')}</strong> <Icon name="arrow-right" size={13} /></button>}
        <button type="button" className={styles.darkButton} onClick={() => input.current?.click()} data-testid="tools-hero-choose">{t('tools.dropChoose')}</button>
      </div>}
    {wrong && <p className={styles.problemLine} role="alert">{t('tools.dropWrong')}</p>}
  </section>;
}

/** The big paid tools: 动态角色's two ways in and 3D, as one row of large cards; then the user's characters. */
function FeaturedSection({ title, motion, models }: { title: string; motion: MotionStatus | null; models: readonly RecipeSummary[] }) {
  const { t, locale } = useI18n();
  const signedIn = Boolean(motion?.signedIn);
  const service = motion?.service ?? null;
  return <section className={styles.section} aria-labelledby="tools-group-featured" data-group="featured">
    <header className={styles.sectionHead}>
      <h2 id="tools-group-featured" className={styles.sectionTitle}>{title}</h2>
      <p className={styles.sectionLine}>{t(motion ? 'tools.motionLine' : 'tools.group3dLine')}</p>
    </header>
    <ul className={styles.features}>
      {motion && <li><FeatureCard art="/tools-art/motion-standing.webp" position="right 20%" title={t('motion.hero.standing.title')} line={t('motion.hero.standing.desc')}
        price={service ? t('motion.hero.standing.price', { portrait: service.portraitPrice, bust: service.price, full: service.fullPrice }) : t('motion.pricesLater')}
        action={t('tools.motionStart')} onOpen={() => openMotion('standing')} testId="tools-motion-standing" /></li>}
      {motion && <li><FeatureCard art="/tools-art/motion-cg.webp" position="65% 40%" title={t('motion.cg.title')} line={t('motion.hero.cg.desc')}
        price={service ? t('motion.hero.cg.price', { credits: service.livingCgPrice }) : t('motion.pricesLater')}
        action={t('tools.motionUpload')} onOpen={() => openMotion('living-cg')} testId="tools-motion-cg" /></li>}
      {models.map(tool => {
        const copy = toolCopy(tool, locale);
        return <li key={tool.id}><FeatureCard art={exampleArt(tool).art} position="50% 40%" title={copy.title} line={copy.description} price={null}
          action={t('tools.open')} onOpen={() => openTool(plainRecipeId(tool.id))} testId="tools-card" recipeId={tool.id} /></li>;
      })}
    </ul>
    {motion && signedIn && <MyMotionRow />}
  </section>;
}

function FeatureCard({ art, position, title, line, price, action, onOpen, testId, recipeId }: {
  art: string | null; position: string; title: string; line: string; price: string | null; action: string;
  onOpen: () => void; testId: string; recipeId?: string;
}) {
  return <button type="button" className={styles.feature} onClick={onOpen} data-testid={testId} data-recipe-id={recipeId}>
    <span className={styles.featureArt}>
      {art ? <FadeImage src={art} loading="lazy" draggable={false} style={{ objectPosition: position }} />
        : <span className={styles.noArt} aria-hidden="true"><Icon name="orbit" size={36} /></span>}
    </span>
    <span className={styles.featureBody}>
      <strong>{title}</strong>
      <span className={styles.featureLine}>{line}</span>
      <span className={styles.featureFoot}><span>{price}</span><span className={styles.darkButton}>{action}</span></span>
    </span>
  </button>;
}

/** 我的动态角色 as one slim row: the latest characters, a new one, the whole list. */
function MyMotionRow() {
  const { t } = useI18n();
  const [characters, setCharacters] = useState<MotionCharacter[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetchMotionCharacters().then(next => { if (alive) setCharacters(next.characters); }, () => { if (alive) setCharacters([]); });
    return () => { alive = false; };
  }, []);
  const latest = useMemo(() => [...characters ?? []].sort((a, b) => time(b.updatedAt) - time(a.updatedAt)).slice(0, STRIP), [characters]);
  const count = characters?.length ?? 0;
  return <div className={styles.mine}>
    <ul className={styles.mineList} data-testid="tools-motion-strip">
      {latest.map(c => <li key={c.id}><button type="button" className={styles.mineWork} onClick={() => navigate({ kind: 'home', view: 'motion', motionId: c.id })}
        title={c.name} data-testid="tools-motion-work" data-state={c.state}>
        {c.state === 'ready' ? <img src={motionPoster(c.id)} alt="" loading="lazy" />
          : <span className={styles.mineState} aria-hidden="true"><Icon name={c.state === 'making' ? 'play' : 'image'} size={14} /></span>}
        <span className={styles.srOnly}>{c.name} · {t(c.state === 'making' ? 'motion.state.making' : c.state === 'failed' ? 'motion.state.failed'
          : c.mode === 'living-cg' ? 'motion.badge.livingCg' : c.mode === 'full' ? 'motion.badge.full' : 'motion.badge.bust')}</span>
      </button></li>)}
      <li><button type="button" className={styles.mineNew} onClick={() => openMotion('standing')} aria-label={t('tools.newOne')} data-testid="tools-motion-new">
        <Icon name="plus" size={16} /></button></li>
    </ul>
    <div className={styles.mineWords}>
      <strong>{t('tools.myMotion')}</strong>
      <span>{characters === null ? '' : count > 0 ? t('tools.myMotionCount', { count }) : t('tools.motionEmptyHint')}</span>
    </div>
    {count > 0 && <button type="button" className={styles.textLink} onClick={() => navigate({ kind: 'home', view: 'motion' })} data-testid="tools-motion-all">
      {t('tools.allWorks')} <Icon name="arrow-right" size={13} /></button>}
  </div>;
}

/**
 * A tool's lead example: its cover when it has one (a tool of several steps shows its last step's result
 * there), else what it made, and what it started from.
 */
function exampleArt(tool: RecipeSummary): { art: string | null; before: string | null } {
  const lead = leadExample(tool);
  if (!lead) return { art: null, before: null };
  return {
    art: recipeExampleUrl(tool.id, lead.index, lead.example.cover ? 'cover' : 'after'),
    before: lead.example.before ? recipeExampleUrl(tool.id, lead.index, 'before') : null,
  };
}
const fallbackIcon = (tool: RecipeSummary): IconName => tool.surface === 'model3d' ? 'orbit' : tool.tool?.group === 'animation' ? 'play' : 'image';

/** One tool as a card: its picture on a light well (a picture fix shows what it started from in the corner), its name, one line. */
function ToolCard({ tool, picture }: { tool: RecipeSummary; picture: boolean }) {
  const { t, locale } = useI18n();
  const copy = toolCopy(tool, locale);
  const { art, before } = exampleArt(tool);
  const shown = POSTERS[plainRecipeId(tool.id)] ?? art;
  return <button type="button" className={styles.card} onClick={() => openTool(plainRecipeId(tool.id))} title={copy.description || undefined}
    data-testid="tools-card" data-recipe-id={tool.id}>
    <span className={styles.cardArt} data-checker={picture || undefined}>
      {shown ? <FadeImage src={shown} loading="lazy" draggable={false} /> : <span className={styles.noArt} aria-hidden="true"><Icon name={fallbackIcon(tool)} size={28} /></span>}
      {picture && before && <img className={styles.cardBefore} src={before} alt="" loading="lazy" />}
    </span>
    <span className={styles.cardBody}>
      <strong>{copy.title}</strong>
      <span className={styles.cardLine}>{copy.description}</span>
      {picture && tool.local && <span className={styles.cardFoot}>{t('tools.free')}</span>}
    </span>
  </button>;
}

/** An object URL for a picture while it is shown. */
function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}
