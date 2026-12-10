import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select } from '@openpixo/components';
import { recipeActsOnResultOf, type RecipeCandidate, type RecipeRun, type RecipeRunQuote, type RecipeRunRequest, type RecipeSummary } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { refreshOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { adoptStudioCandidates, quoteStudioRun, startStudioRun } from '../../providers/studio';
import { formatCredits } from '../account/account-format';
import { localizedRecipeCopy } from '../studio/localization';
import { Icon } from '../Icon';
import { ImageCanvas } from '../image-viewer/ImageCanvas';
import { ImageLightbox, type LightboxImageItem } from '../image-viewer/ImageLightbox';
import type { Size } from '../image-viewer/image-view';
import { CandidateMedia, stagedFileUrl } from '../studio/CandidateGrid';
import { RecipeFailure } from '../studio/RecipeFailure';
import { formFromRun, runSummary, type GenerateForm } from './generate-request';
import { SpriteSheetPreview, spriteSheetFiles } from './SpriteSheetPreview';
import styles from './GenerateView.module.css';

/**
 * The name a download gets: the result's own name (the one 保存到游戏 uses) for its
 * main file, and the staged file's name for the rest, which already say what they are.
 */
export function downloadName(run: Pick<RecipeRun, 'inputs'>, candidate: RecipeCandidate, index: number): string {
  const file = candidate.stagedFiles[index]?.ref.split(/[\\/]/u).at(-1) ?? 'result';
  const name = run.inputs.name;
  if (index !== 0 || typeof name !== 'string' || !/^[\w-]+$/u.test(name)) return file;
  return `${name}${/\.[^.]+$/u.exec(file)?.[0] ?? ''}`;
}

/**
 * The action recipes that can act on this result: those whose `acts.on` takes its kind and whose
 * `acts.recipes`, when set, names the recipe that made it (a walk animates only a walk sheet).
 */
export function resultActions(recipes: readonly RecipeSummary[], run: Pick<RecipeRun, 'recipeId'>, candidate: Pick<RecipeCandidate, 'stagedFiles'>): RecipeSummary[] {
  const kinds = new Set(candidate.stagedFiles.map(file => file.mime.split('/')[0]));
  // A free tool changes one picture; a result of many (a sheet and its frames) has no one picture to change.
  const pictures = candidate.stagedFiles.filter(file => file.mime.startsWith('image/')).length;
  return recipes.filter(recipe => recipe.acts && recipe.acts.on.some(kind => kinds.has(kind === 'model3d' ? 'model' : kind))
    && recipeActsOnResultOf(recipe.acts, run.recipeId) && (!recipe.local || pictures === 1));
}

/** One free tool, with its choices as buttons; a click runs it on this result. */
function ToolRow({ recipe, busy, disabled, onRun }: { recipe: RecipeSummary; busy: string | null; disabled: boolean; onRun: (inputs: Record<string, string>) => void }) {
  const { locale } = useI18n();
  const name = localizedRecipeCopy(recipe, locale).title;
  const choice = recipe.choice;
  const label = (option: string) => choice?.optionLabels_i18n?.[locale]?.[option] ?? choice?.optionLabels_i18n?.en?.[option] ?? option;
  const key = (option?: string) => `${recipe.id}:${option ?? ''}`;
  return <li className={styles.toolRow} data-testid="generate-tool" data-recipe-id={recipe.id}>
    <span className={styles.toolName}>{name}</span>
    <span className={styles.toolChoices}>
      {choice ? choice.options.map(option => <button key={option} type="button" className={styles.toolChoice} disabled={disabled}
        data-default={option === choice.default ? '' : undefined} aria-busy={busy === key(option)} aria-label={`${name} · ${label(option)}`}
        onClick={() => onRun({ [choice.name]: option })} data-testid="generate-tool-choice">{label(option)}</button>)
        : <button type="button" className={styles.toolChoice} disabled={disabled} aria-busy={busy === key()} aria-label={name}
          onClick={() => onRun({})} data-testid="generate-tool-choice"><Icon name="play" size={13} /></button>}
    </span>
  </li>;
}

/** A game a result can be saved into. */
export interface GenerateGame { id: string; name: string }

/**
 * One result, large, with what made it and what to do with it
 * (specs/current/asset-generator.md §6.3). 保存到游戏 adopts it into a game's engine
 * path with provenance: the run's own game, or, for art made with no game, the game
 * picked here. 下载 saves a copy wherever the user picks; 再来一次 and 改一下 put the
 * same request back in the box (plain recipes only).
 */
export function ResultDetail({ run, candidate, title, readOnly, games, defaultGameId, onBack, onSaved, onOpenFile, onSendToChat, onAgain, onEdit, onPickCandidate,
  actions = [], onActionStarted }: {
  run: RecipeRun;
  candidate: RecipeCandidate;
  title: string;
  readOnly?: boolean | undefined;
  games: readonly GenerateGame[];
  /** The game picked on the page, offered first for a result made with no game. */
  defaultGameId: string | null;
  onBack: () => void;
  /** Saved into this game; the run comes back with where. */
  onSaved: (run: RecipeRun, projectId: string) => Promise<void>;
  onOpenFile: (projectId: string, path: string) => void;
  /** Opens the game's chat with this saved image attached (and optional AI edit prompt). */
  onSendToChat?: ((projectId: string, path: string, prompt: string) => void) | undefined;
  onAgain: (form: GenerateForm) => void;
  onEdit: (form: GenerateForm) => void;
  /** Shows another result of the same run. */
  onPickCandidate?: ((candidateId: string) => void) | undefined;
  /** Action recipes that act on this result (`resultActions`), e.g. animating a walk sheet. */
  actions?: readonly RecipeSummary[] | undefined;
  /** An action started a new run, for the same game as this result. */
  onActionStarted?: ((run: RecipeRun) => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [natural, setNatural] = useState<Size | null>(null);
  const [sheetMode, setSheetMode] = useState<'sprite' | 'sheet'>('sprite');
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    setNatural(null);
    setSheetMode('sprite');
  }, [candidate.id]);

  const form = formFromRun(run);
  const savedGame = candidate.adoptedPaths?.length ? candidate.adoptedProjectId ?? run.projectId : null;
  const [target, setTarget] = useState<string>(run.projectId ?? defaultGameId ?? savedGame ?? games[0]?.id ?? '');
  // A game's result goes only into its game; one made with no game goes into any, again if picked again.
  const saved = savedGame && savedGame === target ? candidate.adoptedPaths ?? [] : [];
  const gameName = (id: string | null) => games.find(entry => entry.id === id)?.name ?? id ?? '';
  const usable = run.status === 'ready' && !candidate.error && candidate.stagedFiles.length > 0;
  const label = title;
  const model = run.model.provider === 'openpixo' ? t('generate.paidWithCredits') : run.model.provider === 'local' ? t('generate.madeLocally') : run.model.id;
  const tools = actions.filter(recipe => recipe.local);
  const nextSteps = actions.filter(recipe => !recipe.local);
  // Which tool and choice is starting (`recipeId:option`), so only that button shows it is busy.
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  useEffect(() => { setToolBusy(null); }, [candidate.id]);
  /** A free tool needs no price: it starts at once and its result joins history. */
  async function runTool(recipe: RecipeSummary, inputs: Record<string, string>) {
    if (readOnly || toolBusy || action.kind === 'working' || !usable) return;
    setToolBusy(`${recipe.id}:${Object.values(inputs)[0] ?? ''}`); setError('');
    try {
      const started = await startStudioRun(run.projectId, { recipeId: recipe.id, inputs, sourceCandidate: { runId: run.id, candidateId: candidate.id } });
      if (!('candidates' in started)) throw new Error(t('generate.failed'));
      onActionStarted?.(started);
    } catch (cause) { setError(cause instanceof Error && cause.message ? cause.message : t('generate.failed')); }
    finally { setToolBusy(null); }
  }

  // An action runs on this result before it is saved; a price is confirmed here first, like the box's.
  const [action, setAction] = useState<{ kind: 'idle' } | { kind: 'working'; id: string }
    | { kind: 'confirm'; id: string; quote: Extract<RecipeRunQuote, { paid: true }>; request: RecipeRunRequest }>({ kind: 'idle' });
  useEffect(() => { setAction({ kind: 'idle' }); }, [run.id, candidate.id]);
  // The result on screen now, read after an await: the user may have moved to another result meanwhile.
  const shownRef = useRef({ runId: run.id, candidateId: candidate.id });
  shownRef.current = { runId: run.id, candidateId: candidate.id };
  /**
   * An action spends on the result its request names, so a request may start, or be offered
   * for confirmation, only while that result is the one shown. A price that comes back after
   * the user moved on is for a result they are no longer looking at and is dropped.
   */
  const isShown = (source: RecipeRunRequest['sourceCandidate']) =>
    source?.runId === shownRef.current.runId && source.candidateId === shownRef.current.candidateId;
  async function startAction(request: RecipeRunRequest) {
    if (!isShown(request.sourceCandidate)) { setAction({ kind: 'idle' }); return; }
    setAction({ kind: 'working', id: request.recipeId }); setError('');
    try {
      const started = await startStudioRun(run.projectId, request);
      if (!('candidates' in started)) throw new Error(t('generate.failed'));
      if (request.quoteId) void refreshOpenPixoCredits();
      setAction({ kind: 'idle' });
      onActionStarted?.(started);
    } catch (cause) { setAction({ kind: 'idle' }); setError(cause instanceof Error && cause.message ? cause.message : t('generate.failed')); }
  }
  async function act(recipe: RecipeSummary) {
    if (readOnly || action.kind === 'working' || !usable) return;
    const request: RecipeRunRequest = { recipeId: recipe.id, inputs: {}, sourceCandidate: { runId: run.id, candidateId: candidate.id } };
    setAction({ kind: 'working', id: recipe.id }); setError('');
    try {
      const quote = await quoteStudioRun(run.projectId, request);
      // Moved to another result while this was priced: its reset already left the actions idle.
      if (!isShown(request.sourceCandidate)) return;
      if (!quote.paid) { await startAction(request); return; }
      void refreshOpenPixoCredits();
      if (quote.available < quote.credits) { setAction({ kind: 'idle' }); setError(t('generate.actionShort', { count: formatCredits(quote.credits, locale) })); return; }
      setAction({ kind: 'confirm', id: recipe.id, quote, request: { ...request, quoteId: quote.quoteId } });
    } catch (cause) {
      if (!isShown(request.sourceCandidate)) return;
      setAction({ kind: 'idle' }); setError(cause instanceof Error && cause.message ? cause.message : t('generate.failed'));
    }
  }

  async function save() {
    if (readOnly || pending || !usable || saved.length || !target) return;
    setPending(true); setError('');
    try {
      await onSaved(await adoptStudioCandidates(target, run.id, [candidate.id]), target);
    } catch (cause) {
      console.warn('[generate] save failed:', cause);
      setError(cause instanceof Error && cause.message ? cause.message : t('generate.failed'));
    } finally { setPending(false); }
  }

  const sheetFiles = usable ? spriteSheetFiles(candidate) : null;
  const primaryFile = candidate.stagedFiles[0];
  const inspectFileIndex = sheetFiles
    ? sheetFiles.image
    : primaryFile?.mime.startsWith('image/')
      ? 0
      : null;
  const inspectUrl = inspectFileIndex !== null ? stagedFileUrl(run, candidate, inspectFileIndex) : null;
  const imageCandidates = useMemo(
    () => run.candidates.filter((entry) => Boolean(spriteSheetFiles(entry) || entry.stagedFiles[0]?.mime.startsWith('image/'))),
    [run.candidates],
  );
  const activeCandidateIndex = Math.max(0, imageCandidates.findIndex((entry) => entry.id === candidate.id));
  const stepCandidate = useCallback((direction: 'previous' | 'next') => {
    if (!onPickCandidate || imageCandidates.length < 2) return;
    const nextIndex = direction === 'next'
      ? (activeCandidateIndex + 1) % imageCandidates.length
      : (activeCandidateIndex - 1 + imageCandidates.length) % imageCandidates.length;
    const next = imageCandidates[nextIndex];
    if (next) onPickCandidate(next.id);
  }, [onPickCandidate, imageCandidates, activeCandidateIndex]);

  const sendToChat = useCallback(async (promptText: string): Promise<boolean> => {
    if (readOnly || !usable || !target || !onSendToChat) return false;
    let adoptedPath = saved[0];
    if (!adoptedPath) {
      setPending(true);
      setError('');
      try {
        const adoptedRun = await adoptStudioCandidates(target, run.id, [candidate.id]);
        await onSaved(adoptedRun, target);
        const updatedCandidate = adoptedRun.candidates.find((entry) => entry.id === candidate.id);
        adoptedPath = updatedCandidate?.adoptedPaths?.[0];
      } catch (cause) {
        console.warn('[generate] send to chat save failed:', cause);
        setError(cause instanceof Error && cause.message ? cause.message : t('generate.failed'));
        return false;
      } finally {
        setPending(false);
      }
    }
    if (!adoptedPath) return false;
    onSendToChat(target, adoptedPath, promptText);
    return true;
  }, [readOnly, usable, target, onSendToChat, saved, run.id, candidate.id, onSaved, t]);

  const lightboxItems = useMemo<LightboxImageItem[]>(() => imageCandidates.map((entry) => {
    const entrySheet = spriteSheetFiles(entry);
    const fileIndex = entrySheet ? entrySheet.image : 0;
    const url = stagedFileUrl(run, entry, fileIndex);
    const entrySavedGame = entry.adoptedPaths?.length ? entry.adoptedProjectId ?? run.projectId : null;
    const entrySavedPath = entrySavedGame && entrySavedGame === target ? entry.adoptedPaths?.[0] : undefined;
    return {
      key: `${run.id}:${entry.id}:${fileIndex}`,
      src: url,
      title: run.candidates.length > 1 ? `${label} · ${entry.index + 1}` : label,
      alt: label,
      projectId: entrySavedGame ?? undefined,
      projectPath: entrySavedPath,
      downloadUrl: url,
      downloadName: downloadName(run, entry, fileIndex),
      ...(entrySheet ? {
        sprite: {
          playing: true,
          stage: <SpriteSheetPreview run={run} candidate={entry} />,
        },
      } : {}),
    };
  }), [imageCandidates, run, label, target]);

  return <section className={styles.detail} aria-labelledby="generate-detail-title" data-testid="generate-detail">
    <div className={styles.stage}>
      {sheetFiles ? (
        <div className={styles.stageModeBar} role="group" aria-label={t('fileViewer.imageViewer.tools')}>
          <button
            type="button"
            className={styles.stageModeBtn}
            aria-pressed={sheetMode === 'sprite'}
            onClick={() => setSheetMode('sprite')}
          >
            {t('fileViewer.imageViewer.viewSprite')}
          </button>
          <button
            type="button"
            className={styles.stageModeBtn}
            aria-pressed={sheetMode === 'sheet'}
            onClick={() => setSheetMode('sheet')}
          >
            {t('fileViewer.imageViewer.viewSheet')}
          </button>
        </div>
      ) : null}
      <div className={inspectUrl ? `${styles.preview} ${styles.previewCanvas}` : styles.preview}>
        {inspectUrl ? (
          <ImageCanvas
            key={`${run.id}:${candidate.id}:${inspectFileIndex}`}
            src={inspectUrl}
            alt={label}
            shortcutsDisabled={expanded}
            onStep={imageCandidates.length > 1 && onPickCandidate ? stepCandidate : undefined}
            onExpand={() => setExpanded(true)}
            onNaturalSize={setNatural}
            customStage={sheetFiles ? <SpriteSheetPreview run={run} candidate={candidate} /> : undefined}
            customStageActive={Boolean(sheetFiles && sheetMode === 'sprite')}
          />
        ) : primaryFile ? (
          <CandidateMedia file={primaryFile} url={stagedFileUrl(run, candidate, 0)} label={label} />
        ) : candidate.error ? null : (
          <p className={styles.muted} role="status">{t('studio.cloud.generating')}</p>
        )}
      </div>
      {run.candidates.length > 1 && onPickCandidate && <div className={styles.siblings} role="group" aria-label={t('generate.otherResults')}>
        {run.candidates.map(entry => <button key={entry.id} type="button" className={styles.sibling} aria-pressed={entry.id === candidate.id}
          aria-label={`${title} · ${entry.index + 1}`} onClick={() => onPickCandidate(entry.id)} data-testid="generate-sibling">
          {entry.stagedFiles[0]?.mime.startsWith('image/') ? <img src={stagedFileUrl(run, entry, 0)} alt="" loading="lazy" /> : <span>{entry.index + 1}</span>}
        </button>)}
      </div>}
      {candidate.stagedFiles.length > 1 && <details className={styles.derivedBox}>
        <summary>{t('generate.allFiles')} · {candidate.stagedFiles.length}</summary>
        <ul className={styles.derived} aria-label={t('generate.allFiles')}>
          {candidate.stagedFiles.map((file, index) => <li key={file.ref}>
            <a href={stagedFileUrl(run, candidate, index)} download={downloadName(run, candidate, index)}>{downloadName(run, candidate, index)}</a>
          </li>)}
        </ul>
      </details>}
    </div>

    <aside className={styles.info}>
      <header className={styles.infoHeader}>
        <div className={styles.infoHeading}>
          <h3 id="generate-detail-title" ref={headingRef} tabIndex={-1} className={styles.detailTitle}>{label}</h3>
          <p className={styles.detailMeta}>
            <span>{new Date(run.createdAt).toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            {natural ? <span>{t('fileViewer.imageViewer.dimensions', { width: natural.width, height: natural.height })}</span> : null}
            {run.candidates.length > 1 && <span>{t('generate.resultNumber', { n: candidate.index + 1, total: run.candidates.length })}</span>}
          </p>
        </div>
        <Button size="sm" variant="ghost" className={styles.close} onClick={onBack} aria-label={t('generate.closeResult')}>
          <Icon name="close" size={16} /></Button>
      </header>
      {candidate.error && <div className={styles.problem} role="alert">
        <RecipeFailure error={candidate.error} errorCode={candidate.errorCode} errorReason={candidate.errorReason} /></div>}
      {candidate.checks.some(check => !check.ok) && <ul className={styles.checks}>
        {candidate.checks.filter(check => !check.ok).map((check, index) => <li key={`${check.check}-${index}`}>{check.check}{check.detail ? ` · ${check.detail}` : ''}</li>)}
      </ul>}
      {runSummary(run) && <figure className={styles.asked}>
        <figcaption className={styles.askedLabel}>{t('generate.askedFor')}</figcaption>
        <blockquote>{runSummary(run)}</blockquote>
      </figure>}

      <dl className={styles.facts}>
        <dt>{t('generate.madeWith')}</dt><dd>{model}</dd>
        <dt>{t('generate.madeBy')}</dt><dd>{run.origin === 'agent' ? t('generate.byAgent') : t('generate.byYou')}</dd>
        <dt>{t('generate.game')}</dt><dd>{run.projectId ? gameName(run.projectId) : t('generate.noGame')}</dd>
        {savedGame && (candidate.adoptedPaths?.length ?? 0) > 0 && <><dt>{t('generate.savedTo')}</dt><dd>
          {run.projectId === null && <span className={styles.savedGame}>{gameName(savedGame)}</span>}
          <ul className={styles.paths}>
            {candidate.adoptedPaths!.map(path => <li key={path}><Button size="sm" variant="ghost" onClick={() => onOpenFile(savedGame, path)}>{path}</Button></li>)}
          </ul></dd></>}
      </dl>

      {error && <p className={styles.problem} role="alert">{error}</p>}
      <div className={styles.saveRow}>
        {run.projectId === null && usable && !readOnly && (games.length ? <label className={styles.saveTarget}>
          <span>{t('generate.saveInto')}</span>
          <Select value={target} onChange={event => setTarget(event.target.value)} data-testid="generate-save-game">
            {games.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </Select>
        </label> : <span className={styles.muted}>{t('generate.noGamesYet')}</span>)}
        <Button className={styles.saveButton} onClick={() => void save()} disabled={readOnly || pending || !usable || saved.length > 0 || !target} aria-busy={pending}
          data-testid="generate-save"><Icon name={saved.length ? 'check' : 'folder-2'} size={15} />
          {saved.length ? t('generate.saved') : savedGame && run.projectId === null ? t('generate.saveAnother') : t('generate.save')}</Button>
      </div>
      {usable && !readOnly && nextSteps.length > 0 && <div className={styles.detailActions} role="group" aria-label={t('generate.nextStep')}>
        {nextSteps.map(recipe => {
          const name = localizedRecipeCopy(recipe, locale).title;
          const confirming = action.kind === 'confirm' && action.id === recipe.id
            && action.request.sourceCandidate?.runId === run.id && action.request.sourceCandidate.candidateId === candidate.id ? action : null;
          return confirming
            ? <Button key={recipe.id} className={styles.saveButton} onClick={() => void startAction(confirming.request)} data-testid="generate-action-confirm">
              {t('generate.actionConfirm', { name, count: formatCredits(confirming.quote.credits, locale) })}</Button>
            : <Button key={recipe.id} className={styles.saveButton} onClick={() => void act(recipe)} disabled={action.kind === 'working'}
              aria-busy={action.kind === 'working' && action.id === recipe.id} data-testid="generate-action" data-recipe-id={recipe.id}>
              <Icon name="play" size={15} />{name}</Button>;
        })}
      </div>}
      <div className={styles.detailActions}>
        {usable && <a className={styles.secondaryAction} href={stagedFileUrl(run, candidate, 0)} download={downloadName(run, candidate, 0)}
          data-testid="generate-download">{t('generate.download')}</a>}
        {usable && !readOnly && target && onSendToChat && inspectUrl && (
          <button
            type="button"
            className={styles.secondaryAction}
            disabled={pending}
            data-testid="generate-send-to-chat"
            onClick={() => void sendToChat('')}
          >
            {t('fileViewer.imageViewer.sendToChat')}
          </button>
        )}
        {form && !readOnly && <button type="button" className={styles.secondaryAction} onClick={() => onAgain(form)} data-testid="generate-again">{t('generate.again')}</button>}
        {form && !readOnly && <button type="button" className={styles.secondaryAction} onClick={() => onEdit(form)} data-testid="generate-edit">{t('generate.edit')}</button>}
      </div>
      {usable && !readOnly && tools.length > 0 && <section className={styles.tools} aria-labelledby="generate-tools-title">
        <header className={styles.toolsHeader}>
          <h4 id="generate-tools-title" className={styles.toolsTitle}>{t('generate.tools')}</h4>
          <span className={styles.toolsHint}>{t('generate.toolsHint')}</span>
        </header>
        <ul className={styles.toolList}>
          {tools.map(recipe => <ToolRow key={recipe.id} recipe={recipe} busy={toolBusy} disabled={toolBusy !== null || action.kind === 'working'}
            onRun={inputs => void runTool(recipe, inputs)} />)}
        </ul>
      </section>}
    </aside>
    {expanded && lightboxItems.length > 0 ? (
      <ImageLightbox
        items={lightboxItems}
        index={activeCandidateIndex}
        onIndex={onPickCandidate && imageCandidates.length > 1 ? (nextIndex) => {
          const next = imageCandidates[nextIndex];
          if (next) onPickCandidate(next.id);
        } : undefined}
        onClose={() => setExpanded(false)}
        theme="dark"
        testId="generate-image-lightbox"
        viewerOnly={readOnly}
        defaultSpriteView={sheetMode}
        onOpenFile={savedGame && saved.length > 0 ? (path) => onOpenFile(savedGame, path) : undefined}
        onSendToChat={!readOnly && target && onSendToChat ? ({ prompt }) => sendToChat(prompt) : undefined}
      />
    ) : null}
  </section>;
}
