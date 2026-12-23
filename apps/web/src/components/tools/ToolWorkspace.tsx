import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, Select } from '@openpixo/components';
import { canUseGameStyleReference } from '@openpixo/contracts';
import type { CharacterCard, ProjectFile, RecipeCandidate, RecipeDetail, RecipeRun, RecipeRunRequest, RecipeSummary } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { openMediaSettings } from '../../settings-navigation';
import { formatCredits } from '../account/account-format';
import { Icon } from '../Icon';
import { CandidateMedia, stagedFileUrl } from '../studio/CandidateGrid';
import { RecipeInputs } from '../studio/RecipeInputs';
import { PartialBatch, RecipeFailure } from '../studio/RecipeFailure';
import { QuoteNotice } from '../studio/QuoteNotice';
import { RecipeStylePicker } from '../studio/StylePicker';
import { studioRunIsActive } from '../studio/RecipeRunner';
import { localizedRecipeCopy, localizedRecipeInputs } from '../studio/localization';
import { studioCharacters, studioRecipeDetail, useCacheEntry } from '../studio/studio-cache';
import { FadeImage, loadingFrame } from '../generate/FadeImage';
import { leadExample, recipeExampleUrl } from '../generate/PresetCards';
import { ReferenceUpload, type UploadedReference } from '../generate/ReferenceUpload';
import { uploadReferences } from '../new-game/game-setup-api';
import { useReleaseObjectUrls } from '../new-game/reference-urls';
import { uploadGenerateReference } from '../../providers/studio';
import { ResultDetail, resultActions, type GenerateGame } from '../generate/ResultDetail';
import { runTitle } from '../generate/GenerateHistory';
import { SpriteSheetPreview, spriteSheetFiles } from '../generate/SpriteSheetPreview';
import { useRunHistory } from '../generate/useRunHistory';
import theme from '../generate/studio-theme.module.css';
import neutral from './tools-theme.module.css';
import { plainRecipeId, stepInputs, toolCopy, toolFileName, toolFormFields, toolRuns, toolSlots } from './tools-catalog';
import { confirmedPrice, usePricedStart, type PricedStart } from './usePricedStart';
import { handedPicture, letGoOfPicture } from './picture-handoff';
import styles from './Tools.module.css';

const NO_CHARACTERS: CharacterCard[] = [];
const PICTURE = /\.(png|jpe?g|webp)$/iu;
const STUDIO_DIALOG = { className: `${theme.studio} ${neutral.neutral} ${neutral.light}` } as const;

/** A recipe's full manifest, read once and kept by the studio cache. */
function useRecipeDetail(id: string | undefined): RecipeDetail | null {
  const entry = id ? studioRecipeDetail(id) : null;
  const { value } = useCacheEntry(entry);
  useEffect(() => { if (entry && !entry.get().value) void entry.refresh(); }, [entry]);
  return value ?? null;
}

/** The result a run shows first: its first candidate with files, or its first. */
function firstCandidate(run: RecipeRun): RecipeCandidate | undefined {
  return run.candidates.find(candidate => candidate.stagedFiles.length > 0 && !candidate.error) ?? run.candidates[0];
}
const usable = (run: RecipeRun, candidate: RecipeCandidate | undefined) =>
  Boolean(candidate && run.status === 'ready' && !candidate.error && candidate.stagedFiles.length > 0);

/**
 * One tool's own page (specs/current/tools-page.md §5): the picture in the middle, the tool's
 * steps at the side, what it made underneath. Step 1 starts from the user's picture (an upload
 * with no game, a game file with one) or, for a character tool, a saved character. Each later
 * step runs on the result of step 1 the user picked. Every step is priced first and a paid
 * one waits for its own click, so nothing chains two spends.
 */
export function ToolWorkspace({ tool, recipes, projectId, files, games, onBack, onOpenAccount, onFilesChanged, onOpenFile }: {
  tool: RecipeSummary;
  recipes: readonly RecipeSummary[];
  projectId: string | null;
  files: ProjectFile[];
  games: readonly GenerateGame[];
  onBack: () => void;
  onOpenAccount: () => void;
  onFilesChanged: (projectId: string) => Promise<void> | void;
  onOpenFile: (projectId: string, path: string) => void;
}) {
  const { t, locale } = useI18n();
  const copy = toolCopy(tool, locale);
  const detail = useRecipeDetail(tool.id);
  const stepIds = tool.tool?.steps ?? [];
  const charactersEntry = projectId ? studioCharacters(projectId) : null;
  const { value: characterList } = useCacheEntry(charactersEntry);
  useEffect(() => { if (charactersEntry) void charactersEntry.refresh(); }, [charactersEntry]);
  const characters = characterList ?? NO_CHARACTERS;

  const recipe = detail?.manifest.pixo?.recipe;
  const slots = useMemo(() => recipe ? toolSlots(recipe) : { picture: null, character: null, name: null }, [recipe]);
  const fields = useMemo(() => recipe ? toolFormFields(localizedRecipeInputs(recipe.inputs, locale), slots) : [], [recipe, locale, slots]);
  const local = Boolean(tool.local);

  const [upload, setUpload] = useState<UploadedReference | null>(null);
  useReleaseObjectUrls([upload?.preview]);
  const [gameFile, setGameFile] = useState('');
  const [character, setCharacter] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [valid, setValid] = useState(true);
  const [count, setCount] = useState(1);
  const [styleId, setStyleId] = useState<string | null | undefined>();
  const canReference = projectId && recipe && canUseGameStyleReference(recipe);
  const [referenceEnabled, setReferenceEnabled] = useState(true);
  // The picture dropped on the gallery could not be added: said here, not only in the console.
  const [handedFailed, setHandedFailed] = useState(false);
  // A picture dropped on the gallery for this tool: into the game picked at the top, or uploaded like the upload button does.
  useEffect(() => {
    const file = handedPicture(plainRecipeId(tool.id));
    if (!file) return;
    let alive = true;
    const failed = (cause: unknown) => {
      if (!alive) return;
      console.warn('[tools] could not use the picture from the gallery:', cause);
      // Trying the same picture again would fail the same way; the user picks another below.
      letGoOfPicture(file);
      setHandedFailed(true);
    };
    void (async () => {
      try {
        if (projectId) {
          const { paths } = await uploadReferences(projectId, [{ id: 'handed', file, url: '' }]);
          if (!alive) return;
          if (!paths[0]) { failed('the game did not take the picture'); return; }
          letGoOfPicture(file);
          await onFilesChanged(projectId);
          if (alive) { setGameFile(paths[0]); setCharacter(''); }
        } else {
          const { ref } = await uploadGenerateReference(file);
          if (!alive) return;
          letGoOfPicture(file);
          setUpload({ ref, name: file.name, preview: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined });
        }
      } catch (cause) { failed(cause); }
    })();
    return () => { alive = false; };
  // The picture is read once, when the tool opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!recipe) return;
    setValues(Object.fromEntries(fields.filter(field => field.default !== undefined).map(field => [field.name, field.default])));
    setCount(recipe.generation?.count.default ?? 1);
  }, [recipe, fields]);

  const history = useRunHistory(projectId, true);
  const runs = useMemo(() => toolRuns(history.runs, tool), [history.runs, tool]);
  // What the stage shows, and which result of step 1 the later steps use.
  const [shown, setShown] = useState<{ runId: string; candidateId?: string } | null>(null);
  const [sheet, setSheet] = useState<{ runId: string; candidateId: string } | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const shownRun = shown ? runs.find(run => run.id === shown.runId) : undefined;
  const shownCandidate = shownRun ? shownRun.candidates.find(entry => entry.id === shown?.candidateId) ?? firstCandidate(shownRun) : undefined;
  const isFirstStep = (run: RecipeRun) => plainRecipeId(run.recipeId) === plainRecipeId(tool.id);
  // A step-1 result that finished becomes the one later steps use, unless the user picked another.
  useEffect(() => {
    if (!shownRun || !isFirstStep(shownRun) || !shownCandidate || !usable(shownRun, shownCandidate)) return;
    setSheet(current => current?.runId === shownRun.id && shownRun.candidates.some(entry => entry.id === current.candidateId) ? current
      : { runId: shownRun.id, candidateId: shownCandidate.id });
  }, [shownRun, shownCandidate]);

  const started = useCallback((run: RecipeRun) => {
    history.add(run);
    setShown({ runId: run.id });
    if (plainRecipeId(run.recipeId) === plainRecipeId(tool.id)) setReferenceEnabled(true);
  }, [history, tool.id]);
  const [referencePath, setReferencePath] = useState<string | null>(null);
  const expected = canReference && referenceEnabled ? referencePath : null;
  const priced = usePricedStart(projectId, started, {
    validateQuote: (quote, request) => (quote.styleReference ?? null) !== (request.recipeId === tool.id ? expected : null)
      ? t('studio.styleReference.changed') : undefined,
  });
  const { reset, price } = priced;
  useEffect(() => { reset(); }, [upload, gameFile, character, values, count, styleId, referenceEnabled, referencePath, projectId, reset]);

  const pictureRef = projectId ? gameFile : upload?.ref ?? '';
  const pictureName = projectId ? gameFile : upload?.name ?? '';
  const hasStart = Boolean(character || pictureRef);
  const ready = Boolean(detail) && hasStart && valid;
  function firstRequest(): RecipeRunRequest {
    const inputs: Record<string, unknown> = { ...values };
    if (character && slots.character) inputs[slots.character] = character;
    else if (slots.picture) inputs[slots.picture] = pictureRef;
    if (slots.name) inputs[slots.name] = toolFileName(character || pictureName, plainRecipeId(tool.id).replace(/-/gu, '_'));
    const takesCount = !local && !recipe?.inputs.some(field => field.type === 'count');
    return { recipeId: tool.id, inputs, ...(takesCount ? { count } : {}),
      ...(canReference && !referenceEnabled ? { noReference: true } : {}),
      ...(recipe?.surface === 'image' && !local && styleId !== undefined ? { styleId } : {}) };
  }

  /**
   * 改一下 and 再来一次 on a step-1 result: the form goes back to what made it (its picture or
   * character only when it was made for the game picked now). 再来一次 then asks for a fresh price
   * once the restored form has rendered, so a paid run still waits for its own confirmation.
   */
  function restore(run: RecipeRun) {
    if (!isFirstStep(run)) return;
    const inputs = run.inputs;
    const text = (name: string | null) => { const value = name ? inputs[name] : undefined; return typeof value === 'string' && value ? value : null; };
    if ((run.projectId ?? null) === projectId) {
      const saved = text(slots.character);
      const picture = text(slots.picture);
      if (saved) { setCharacter(saved); setGameFile(''); setUpload(null); }
      else if (picture) {
        setCharacter('');
        if (projectId) setGameFile(picture);
        // An upload is known only by its ref; the result's own file name keeps the name it was made under.
        else setUpload({ ref: picture, name: text(slots.name) ?? picture });
      }
    }
    setValues(Object.fromEntries(fields.map(field => [field.name, inputs[field.name] ?? field.default]).filter(([, value]) => value !== undefined)));
    const max = recipe?.generation?.count.max ?? 1;
    if (run.candidates.length) setCount(Math.min(max, run.candidates.length));
    if (run.styleId !== undefined) setStyleId(run.styleId);
  }
  const [again, setAgain] = useState(0);
  const pricedAgain = useRef(0);
  // After the reset above has dropped any older price: 再来一次 prices the restored request.
  useEffect(() => {
    if (again === pricedAgain.current) return;
    pricedAgain.current = again;
    if (ready) void price(tool.id, firstRequest());
  });

  const pictures = files.filter(file => PICTURE.test(file.name)).map(file => file.name);
  const example = leadExample(tool);
  const busy = priced.state.kind === 'working';
  const sheetRun = sheet ? runs.find(run => run.id === sheet.runId) : undefined;

  return <div className={styles.workspace} data-testid="tools-workspace" data-recipe-id={tool.id}>
    <nav className={styles.crumbs} aria-label={t('tools.title')}>
      <Button size="sm" variant="ghost" onClick={onBack} data-testid="tools-back"><Icon name="arrow-left" size={14} />{t('tools.allTools')}</Button>
      <span aria-hidden="true">/</span><span>{copy.title}</span>
    </nav>

    <div className={styles.stage} data-testid="tools-stage">
      {shownRun && shownCandidate
        ? <ShownResult run={shownRun} candidate={shownCandidate} title={runTitle(shownRun, recipes, locale)}
          picked={sheet?.runId === shownRun.id ? sheet.candidateId : null} choosable={isFirstStep(shownRun) && stepIds.length > 0}
          onPick={candidateId => { setShown({ runId: shownRun.id, candidateId }); if (isFirstStep(shownRun)) setSheet({ runId: shownRun.id, candidateId }); }}
          onOpen={() => setDetailOpen(true)} />
        : upload?.preview && !projectId ? <img className={styles.stagePicture} src={upload.preview} alt={upload.name} data-testid="tools-picture-preview" />
        : example ? <figure className={`${styles.example} ${loadingFrame}`} data-testid="tools-example">
          {/* The finished result leads: a tool of several steps keeps it as its cover (8 方向行走's walk, not
              step 1's green-screen sheet); a one-step tool shows what it made. */}
          <FadeImage src={recipeExampleUrl(tool.id, example.index, example.example.cover ? 'cover' : 'after')} className={styles.exampleAfter} data-testid="tools-example-picture" />
          {example.example.before && <span className={styles.exampleBefore}><img src={recipeExampleUrl(tool.id, example.index, 'before')} alt="" />
            <span aria-hidden="true">→</span></span>}
          <figcaption className={styles.exampleCaption}>{t('tools.example')}</figcaption>
        </figure>
        : <p className={styles.notice}>{copy.description}</p>}
    </div>

    <aside className={styles.panel} aria-labelledby="tools-title">
      <h2 id="tools-title" className={styles.panelTitle}>{copy.title}</h2>
      <p className={styles.panelLead}>{copy.description}</p>

      <section className={styles.step} aria-labelledby="tools-step-1" data-testid="tools-step" data-step={1}>
        <h3 id="tools-step-1" className={styles.stepTitle}>
          {stepIds.length > 0 && <span className={styles.stepNumber}>{t('tools.step', { n: 1 })}</span>}
          {stepIds.length > 0 ? localizedRecipeCopy(tool, locale).title : t('tools.picture')}</h3>
        <div className={styles.pictureRow}>
          {projectId
            ? pictures.length ? <label className={styles.field}><span>{t('tools.gamePicture')}</span>
              <Select value={gameFile} onChange={event => { setGameFile(event.target.value); if (event.target.value) { setCharacter(''); setHandedFailed(false); } }} data-testid="tools-game-picture">
                <option value="">{t('tools.pickPicture')}</option>
                {pictures.map(name => <option key={name} value={name}>{name}</option>)}
              </Select></label>
              : <p className={styles.muted}>{t('tools.noPictures')}</p>
            : <>
              {upload && <span className={styles.uploaded} title={upload.name}>
                {upload.preview && <img src={upload.preview} alt="" />}<span>{upload.name}</span></span>}
              <ReferenceUpload className={styles.uploadButton} onUploaded={next => { setUpload(next); setCharacter(''); setHandedFailed(false); }}>
                <Icon name="upload" size={15} />{upload ? t('tools.changePicture') : t('tools.uploadPicture')}</ReferenceUpload>
            </>}
        </div>
        {handedFailed && <p className={styles.problem} role="alert" data-testid="tools-handed-problem">{t('tools.handedFailed')}</p>}
        {slots.character && projectId && characters.length > 0 && <label className={styles.field}><span>{t('tools.savedCharacter')}</span>
          <Select value={character} onChange={event => { setCharacter(event.target.value); if (event.target.value) setGameFile(''); }} data-testid="tools-character">
            <option value="">{t('tools.pickPicture')}</option>
            {characters.map(card => <option key={card.slug} value={card.slug}>{card.name}</option>)}
          </Select></label>}
        {fields.length > 0 && <RecipeInputs fields={fields} values={values} files={files} characters={characters} maxCount={recipe?.generation?.count.max ?? 4}
          onChange={setValues} onValidityChange={setValid} />}
        {recipe?.surface === 'image' && !local && <RecipeStylePicker projectId={projectId} value={styleId} onChange={setStyleId} disabled={busy}
          reference={canReference ? { enabled: referenceEnabled, onChange: setReferenceEnabled, onPath: setReferencePath } : undefined} />}
        {!local && recipe?.generation && recipe.generation.count.max > 1 && <label className={styles.field}><span>{t('tools.count')}</span>
          <Select value={String(count)} onChange={event => setCount(Number(event.target.value))} data-testid="tools-count">
            {Array.from({ length: recipe.generation.count.max }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}
          </Select></label>}
        {detail && !local && detail.verified !== true && <p className={styles.muted} role="note">{t('studio.panel.untestedNote')}</p>}
        <StepButton stepKey={tool.id} request={ready ? firstRequest() : null} state={priced.state} disabled={!ready} free={local}
          onPress={() => void priced.press(tool.id, firstRequest())} onOpenAccount={onOpenAccount} />
      </section>

      {stepIds.map((stepId, index) => <LaterStep key={stepId} stepId={stepId} number={index + 2} recipes={recipes} files={files}
        sheet={sheet && sheetRun ? { ...sheet, run: sheetRun } : null} state={priced.state} onOpenAccount={onOpenAccount}
        onPress={request => void priced.press(stepId, request)} />)}

      {priced.error && <p className={styles.problem} role="alert">{priced.error}</p>}
    </aside>

    <section className={styles.results} aria-labelledby="tools-results-title">
      <h3 id="tools-results-title" className={styles.resultsTitle}>{t('tools.results')}</h3>
      {runs.length ? <ul className={styles.resultList}>{runs.map(run => {
        const candidate = firstCandidate(run);
        const file = candidate?.stagedFiles.find(entry => entry.mime.startsWith('image/'));
        const index = candidate && file ? candidate.stagedFiles.indexOf(file) : -1;
        return <li key={run.id}><button type="button" className={styles.resultTile} aria-pressed={shown?.runId === run.id}
          onClick={() => setShown({ runId: run.id })} title={runTitle(run, recipes, locale)} data-testid="tools-result" data-run-id={run.id}>
          {candidate && index >= 0 ? <img src={stagedFileUrl(run, candidate, index)} alt="" loading="lazy" />
            : <span>{studioRunIsActive(run) ? <Icon name="spinner" size={16} /> : <Icon name="image" size={16} />}</span>}
        </button></li>;
      })}</ul> : <p className={styles.muted}>{t('tools.noResults')}</p>}
    </section>

    <Dialog open={detailOpen && Boolean(shownRun && shownCandidate)} onClose={() => setDetailOpen(false)} size="lg" ariaLabelledBy="generate-detail-title" {...STUDIO_DIALOG}>
      {shownRun && shownCandidate && <ResultDetail run={shownRun} candidate={shownCandidate} title={runTitle(shownRun, recipes, locale)}
        games={games} defaultGameId={projectId} onOpenAccount={onOpenAccount} onBack={() => setDetailOpen(false)}
        onSaved={async (saved, target) => { history.add(saved); await onFilesChanged(target); }} onOpenFile={onOpenFile}
        onAgain={() => { restore(shownRun); setDetailOpen(false); setAgain(value => value + 1); }}
        onEdit={() => { restore(shownRun); setDetailOpen(false); }}
        onPickCandidate={candidateId => setShown({ runId: shownRun.id, candidateId })}
        actions={resultActions(recipes, shownRun, shownCandidate)}
        onActionStarted={next => { setDetailOpen(false); started(next); }} />}
    </Dialog>
  </div>;
}

/** What the stage shows for a result: the moving sprite sheet when there is one, else its picture. */
function ShownResult({ run, candidate, title, picked, choosable, onPick, onOpen }: {
  run: RecipeRun; candidate: RecipeCandidate; title: string;
  /** Which of this run's results the later steps use. */
  picked: string | null;
  /** This run is step 1 of a tool with later steps, so one of its results is picked for them. */
  choosable: boolean;
  onPick: (candidateId: string) => void; onOpen: () => void;
}) {
  const { t } = useI18n();
  const ok = usable(run, candidate);
  return <div className={styles.shown} data-testid="tools-shown" data-run-id={run.id}>
    <div className={styles.shownMedia}>
      {ok && spriteSheetFiles(candidate) ? <SpriteSheetPreview run={run} candidate={candidate} />
        : ok && candidate.stagedFiles[0] ? <CandidateMedia file={candidate.stagedFiles[0]} url={stagedFileUrl(run, candidate, 0)} label={title} />
        : candidate.error ? <div className={styles.problem} role="alert"><RecipeFailure error={candidate.error} errorCode={candidate.errorCode} errorReason={candidate.errorReason} /></div>
        : <p className={styles.muted} role="status"><Icon name="spinner" size={16} /> {t('tools.working')}</p>}
    </div>
    <PartialBatch className={styles.problem} run={run} />
    <div className={styles.shownBar}>
      {run.candidates.length > 1 && <div className={styles.siblings} role="group" aria-label={title}>
        {run.candidates.map(entry => <button key={entry.id} type="button" className={styles.sibling} aria-pressed={entry.id === candidate.id}
          data-picked={choosable && entry.id === picked ? true : undefined} onClick={() => onPick(entry.id)} data-testid="tools-sibling"
          aria-label={`${title} · ${entry.index + 1}`}>
          {usable(run, entry) && entry.stagedFiles[0]?.mime.startsWith('image/') ? <img src={stagedFileUrl(run, entry, 0)} alt="" /> : <span>{entry.index + 1}</span>}
        </button>)}
      </div>}
      {ok && <Button size="sm" variant="secondary" onClick={onOpen} data-testid="tools-open-result">{t('tools.saveOrDownload')}</Button>}
    </div>
  </div>;
}

/** A later step: its own inputs, and a button that runs it on the picked result of step 1. */
function LaterStep({ stepId, number, recipes, files, sheet, state, onPress, onOpenAccount }: {
  stepId: string; number: number; recipes: readonly RecipeSummary[]; files: ProjectFile[];
  sheet: { runId: string; candidateId: string; run: RecipeRun } | null;
  state: PricedStart; onPress: (request: RecipeRunRequest) => void; onOpenAccount: () => void;
}) {
  const { t, locale } = useI18n();
  const detail = useRecipeDetail(stepId);
  const summary = recipes.find(recipe => recipe.id === stepId);
  const recipe = detail?.manifest.pixo?.recipe;
  const fields = useMemo(() => recipe ? localizedRecipeInputs(recipe.inputs, locale).filter(field => field.name !== 'source') : [], [recipe, locale]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [valid, setValid] = useState(true);
  // A new picked result carries what step 1 was asked for (an attack keeps its description).
  useEffect(() => { setValues(stepInputs(fields, sheet?.run ?? null)); }, [fields, sheet?.runId]);
  const ready = Boolean(detail && sheet) && valid;
  const title = summary ? localizedRecipeCopy(summary, locale).title : stepId;
  const request: RecipeRunRequest | null = sheet && ready
    ? { recipeId: stepId, inputs: values, sourceCandidate: { runId: sheet.runId, candidateId: sheet.candidateId } } : null;
  const pickedIndex = sheet ? sheet.run.candidates.findIndex(entry => entry.id === sheet.candidateId) : -1;
  return <section className={styles.step} aria-labelledby={`tools-step-${number}`} data-testid="tools-step" data-step={number}>
    <h3 id={`tools-step-${number}`} className={styles.stepTitle}><span className={styles.stepNumber}>{t('tools.step', { n: number })}</span>{title}</h3>
    <p className={styles.muted} data-testid="tools-step-source">{sheet ? t('tools.usingResult', { n: 1, k: pickedIndex + 1 }) : t('tools.needsStep', { n: 1 })}</p>
    {sheet && <p className={styles.hint}>{t('tools.checkFirst')}</p>}
    {fields.length > 0 && <RecipeInputs fields={fields} values={values} files={files} characters={NO_CHARACTERS} maxCount={4}
      onChange={setValues} onValidityChange={setValid} />}
    {detail && !summary?.local && detail.verified !== true && <p className={styles.muted} role="note">{t('studio.panel.untestedNote')}</p>}
    <StepButton stepKey={stepId} request={request} state={state} disabled={!ready} free={Boolean(summary?.local)} onOpenAccount={onOpenAccount}
      onPress={() => { if (request) onPress(request); }} />
  </section>;
}

/**
 * A step's button: 开始, then the price to confirm when it costs credits. The price shows only
 * while `request` (what the step would run now) is the request it was quoted for.
 */
function StepButton({ stepKey, request, state, disabled, free, onPress, onOpenAccount }: {
  stepKey: string; request: RecipeRunRequest | null; state: PricedStart; disabled: boolean; free: boolean; onPress: () => void; onOpenAccount: () => void;
}) {
  const { t, locale } = useI18n();
  const mine = state.kind !== 'idle' && state.key === stepKey;
  const working = mine && state.kind === 'working';
  const confirm = confirmedPrice(state, stepKey, request);
  return <div className={styles.stepAction}>
    {confirm && <QuoteNotice quote={confirm.quote} again={confirm.again} />}
    <Button variant="primary" className={styles.runButton} disabled={disabled || (state.kind === 'working' && !working)} aria-busy={working}
      onClick={onPress} data-testid={confirm ? 'tools-confirm' : 'tools-run'}>
      {confirm ? !confirm.quote.paid ? t('studio.styleReference.confirmOwn') : t('tools.confirm', { count: formatCredits(confirm.quote.credits, locale) })
        : <><Icon name="play" size={14} />{t('tools.make')}{free && <span className={styles.freeTag}>{t('tools.free')}</span>}</>}
    </Button>
    {mine && state.kind === 'short' && <p className={styles.problem} role="alert">
      {state.credits !== undefined ? t('tools.short', { count: formatCredits(state.credits, locale) }) : t('tools.shortUnknown')}
      <Button size="sm" variant="secondary" onClick={onOpenAccount}>{t('generate.topUp')}</Button></p>}
    {mine && state.kind === 'noModel' && <p className={styles.problem} role="alert">{t('generate.noTool')}
      <Button size="sm" variant="secondary" onClick={openMediaSettings}>{t('generate.setUpTools')}</Button></p>}
  </div>;
}
