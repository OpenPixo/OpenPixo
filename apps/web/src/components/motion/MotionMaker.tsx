import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { Button, Input, Textarea } from '@openpixo/components';
import {
  MOTION_NAME_MAX, MOTION_PICTURE_MAX_BYTES, MOTION_PICTURE_TYPES, MOTION_TEXT_MAX,
  type MotionJob, type MotionPortrait, type MotionRigMode, type MotionService,
} from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { usePaidRequest, type PaidAnswers, type PaidOrder, type PaidResult } from '../../hooks/usePaidRequest';
import { fetchPortrait, MotionRequestError, motionErrorCode, orderLivingCg, orderMotion, paintPortrait, portraitPicture, refreshMotionStatus } from '../../providers/motion';
import { Icon } from '../Icon';
import { Crumbs } from '../tools/Crumbs';
import { handedPicture, letGoOfPicture } from '../tools/picture-handoff';
import neutral from '../tools/tools-theme.module.css';
import { showCamera, WHOLE } from './motion-camera';
import { codeText, errorText } from './motion-text';
import { MotionEngines } from './MotionEngines';
import { MOOD_NAMES } from './MotionViewer';
import { useMotionActor, type MotionPlayback } from './use-motion-actor';
import styles from './Motion.module.css';

/** A portrait is looked at this often while it is painted. */
const PORTRAIT_MS = 2_000;
/** Portraits of this visit kept side by side to choose from. */
const KEEP_PAINTED = 4;

type CreateKind = 'standing' | 'living-cg';
type Step = { kind: 'describe' } | { kind: 'painting'; portraitId: string } | { kind: 'portrait'; portrait: MotionPortrait } | { kind: 'confirm'; portrait: MotionPortrait };

/** The portrait being chosen, kept in this browser so that leaving the page does not lose one that counted against today. */
const KEPT = 'openpixo.motion.portrait';
const keep = (id: string | null): void => { try { if (id) localStorage.setItem(KEPT, id); else localStorage.removeItem(KEPT); } catch { /* storage is a convenience */ } };
const kept = (): string | null => { try { return localStorage.getItem(KEPT); } catch { return null; } };

/** Turn an uploaded file name (e.g. `lucheng_cg.png`) into a clean default title. */
const nameFromFile = (filename: string): string => filename.replace(/\.[^.]+$/u, '').replace(/[_-]+/gu, ' ').trim().slice(0, MOTION_NAME_MAX);

const unsure = (error: unknown): boolean => { const code = motionErrorCode(error); return code === null || code === 'CLOUD_UNAVAILABLE'; };
/** The daemon's own refusal, such as a system dialog answered with No: nothing went to the cloud. */
const refusedHere = (error: unknown): boolean => error instanceof MotionRequestError && error.code === null && error.status >= 400 && error.status < 500;
const ANSWERS: PaidAnswers = {
  unanswered: error => unsure(error) && !refusedHere(error),
  // The cloud looks for the order before it compares prices, so a changed price also says that it was never placed.
  numberRefused: error => ['MOTION_REQUEST_CONFLICT', 'MOTION_PRICE_CHANGED'].includes(motionErrorCode(error) ?? ''),
};

/** What is being made. The page holds it, so a look at a character loses nothing. */
export function useMotionMaker() {
  const [createKind, setCreateKind] = useState<CreateKind>('standing');
  const [rigMode, setRigMode] = useState<MotionRigMode>('bust');
  const [text, setText] = useState(''), [picture, setPicture] = useState<File | null>(null), [step, setStepRaw] = useState<Step>({ kind: 'describe' });
  const [name, setName] = useState(''), [error, setError] = useState<string | null>(null), [painted, setPainted] = useState<MotionPortrait[]>([]);
  const [cgRemoveUi, setCgRemoveUi] = useState(false);
  const { busy, pay, unanswered } = usePaidRequest(ANSWERS);
  const setStep = useCallback((next: Step) => {
    setStepRaw(next);
    if (next.kind === 'portrait') setPainted(all => [...all.filter(p => p.id !== next.portrait.id), next.portrait].slice(-KEEP_PAINTED));
  }, []);
  const id = step.kind === 'painting' ? step.portraitId : step.kind === 'describe' ? null : step.portrait.id;
  const restored = useRef(false);
  useEffect(() => {
    // back on the page: the portrait that was being chosen, while it can still be ordered
    if (!restored.current) {
      restored.current = true;
      const was = kept();
      if (was && step.kind === 'describe') {
        void fetchPortrait(was).then(p => {
          if (p.state === 'painting') { setText(p.text); setRigMode(p.mode ?? 'bust'); setStep({ kind: 'painting', portraitId: p.id }); }
          else if (p.state === 'ready' && !p.used && Date.parse(p.expiresAt) > Date.now()) { setText(p.text); setRigMode(p.mode ?? 'bust'); setStep({ kind: 'portrait', portrait: p }); }
          else keep(null);
        }, () => undefined);
        return;
      }
    }
    keep(id);
  }, [id, step.kind, setStep]);
  const reset = useCallback(() => {
    setStepRaw({ kind: 'describe' }); setText(''); setPicture(null); setName(''); setPainted([]);
    setCgRemoveUi(false);
  }, []);
  return {
    createKind, setCreateKind, rigMode, setRigMode,
    text, setText, picture, setPicture, step, setStep, name, setName, busy, pay, unanswered, error, setError, painted,
    cgRemoveUi, setCgRemoveUi,
    reset,
  };
}
export type MotionMakerState = ReturnType<typeof useMotionMaker>;

const EXAMPLES: (keyof Dict)[] = ['motion.example.1', 'motion.example.2', 'motion.example.3', 'motion.example.4'];
const STANDING_STEPS: (keyof Dict)[] = ['motion.stepper.describe', 'motion.stepper.portrait', 'motion.stepper.make'];
const stepNumber = (step: Step): number => step.kind === 'describe' ? 1 : step.kind === 'confirm' ? 3 : 2;

/**
 * Under 工具, laid out like Higgsfield's tools: the picture in the middle, this tool's settings at the side.
 * Standing Rig: 1 upload a character or describe one → 2 pick a portrait → 3 name & generate.
 * Living CG: drop the illustration on the canvas, optional UI removal, 1-click animate.
 */
export function MotionCreate({ maker, service, available, sampleId, balance, engineWarned, onBack, onOrdered, onOpenAccount }: {
  /** The page already says that the game this is made for cannot play it. */
  engineWarned: boolean;
  maker: MotionMakerState;
  service: MotionService | null;
  /** The user's credits; null while unknown. */
  available: number | null;
  /** A finished character of the user's to show what one does; null shows the words alone. */
  sampleId: string | null;
  balance: ReactNode;
  onBack: () => void;
  onOrdered: (job: MotionJob) => void;
  onOpenAccount: () => void;
}) {
  const { t } = useI18n();
  const {
    createKind, rigMode, setRigMode,
    text, setText, picture, setPicture, step, setStep, name, setName, busy, pay, unanswered, error, setError, painted,
    cgRemoveUi, setCgRemoveUi,
    reset,
  } = maker;
  const [preview, setPreview] = useState<string | null>(null), [credits, setCredits] = useState(false), [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!picture) { setPreview(null); return; }
    const url = URL.createObjectURL(picture);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  // while it is painted, look again
  const painting = step.kind === 'painting' ? step.portraitId : null;
  useEffect(() => {
    if (!painting) return;
    const timer = setInterval(() => {
      void fetchPortrait(painting).then(p => {
        if (!alive.current || p.state === 'painting') return;
        if (p.state === 'ready') setStep({ kind: 'portrait', portrait: p });
        else { setError(codeText(t, p.errorCode)); setStep({ kind: 'describe' }); }
      }, (e: unknown) => { if (alive.current && !unsure(e)) { setError(errorText(t, e)); setStep({ kind: 'describe' }); } });
    }, PORTRAIT_MS);
    return () => clearInterval(timer);
  }, [painting, setError, setStep, t]);

  const paused = !service || service.paused, left = service?.portraitsLeft ?? 0;
  const bustPrice = service?.price ?? null;
  const fullPrice = service?.fullPrice ?? 320;
  const cgBasePrice = service?.livingCgPrice ?? 90;
  const cgUiExtra = service?.livingCgRemoveUiPrice ?? 15;
  const cgPrice = service ? cgBasePrice + (cgRemoveUi ? cgUiExtra : 0) : null;
  const portraitCost = (fromPicture: boolean): number => (fromPicture ? service?.portraitPicturePrice : service?.portraitPrice) ?? 0;
  const makePriceOf = (portrait: MotionPortrait): number | null => service ? (portrait.mode === 'full' ? fullPrice : bustPrice) : null;

  // What each button buys. A name is not part of it: it is free to change later, so another name is no other order.
  const portraitOrder: PaidOrder = { what: { kind: 'motion-portrait', words: text.trim(), picture, rigMode }, price: portraitCost(Boolean(picture)) };
  const characterOrder = (portrait: MotionPortrait): PaidOrder => ({ what: { kind: 'motion-character', portraitId: portrait.id }, price: makePriceOf(portrait) });
  const cgOrder: PaidOrder = { what: { kind: 'motion-living-cg', picture, removeUi: cgRemoveUi }, price: cgPrice };

  async function buy<T>(order: PaidOrder, send: (number: string, price: number | null) => Promise<T>): Promise<PaidResult<T>> {
    setError(null);
    setCredits(false);
    const result = await pay(order, send);
    // The buttons have to show the new price before the user is asked again.
    if ('error' in result && motionErrorCode(result.error) === 'MOTION_PRICE_CHANGED') await refreshMotionStatus();
    if (alive.current && 'error' in result) setError(errorText(t, result.error));
    return result;
  }

  async function paint(): Promise<void> {
    const result = await buy(portraitOrder, (number, price) => paintPortrait(text.trim(), picture, number, price, rigMode === 'full' ? 'full' : undefined));
    if (result.kind !== 'paid') return;
    // Paid for, so it is kept even when the user left meanwhile.
    const portrait = result.value;
    keep(portrait.id);
    setStep(portrait.state === 'ready' ? { kind: 'portrait', portrait } : { kind: 'painting', portraitId: portrait.id });
    void refreshMotionStatus();
  }

  /** A character was ordered, or why it was not. */
  function settle(result: PaidResult<MotionJob>): void {
    if (result.kind === 'paid') {
      reset();
      if (alive.current) onOrdered(result.value);
    } else if (alive.current && 'error' in result) setCredits(motionErrorCode(result.error) === 'INSUFFICIENT_CREDITS');
  }

  async function order(portrait: MotionPortrait): Promise<void> {
    settle(await buy(characterOrder(portrait), (number, price) => orderMotion(portrait.id, name.trim(), number, price)));
  }

  async function submitLivingCg(): Promise<void> {
    if (!picture) return;
    const finalName = name.trim() || nameFromFile(picture.name) || 'Living CG';
    settle(await buy(cgOrder, (number, price) => orderLivingCg({
      name: finalName, picture, removeUi: cgRemoveUi, hairBangs: true, parallax: true, requestId: number, expectedCredits: price,
    })));
  }

  function choose(file: File | undefined, autoName = false): void {
    if (!file) return;
    if (!(MOTION_PICTURE_TYPES as readonly string[]).includes(file.type) || file.size > MOTION_PICTURE_MAX_BYTES) { setError(t('motion.pictureInvalid')); return; }
    setError(null);
    setPicture(file);
    if (autoName && !name.trim()) {
      const derived = nameFromFile(file.name);
      if (derived) setName(derived);
    }
  }
  // A picture dropped on 工具's gallery for this page.
  const isCgNow = createKind === 'living-cg';
  useEffect(() => {
    const file = handedPicture('motion');
    if (!file || step.kind !== 'describe') return;
    letGoOfPicture(file);
    choose(file, isCgNow);
  // Read once, when the page opens with the kind it was opened for.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCgNow]);
  const paste = (autoName: boolean) => (event: ClipboardEvent<HTMLElement>): void => {
    const file = Array.from(event.clipboardData.files).find(entry => entry.type.startsWith('image/'));
    if (file && !busy) { event.preventDefault(); choose(file, autoName); }
  };
  const drop = (autoName: boolean) => (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    setDropping(false);
    if (!busy) choose(event.dataTransfer.files[0], autoName);
  };

  const paintLabel = (cost: number): string => cost > 0 ? t('motion.paintFor', { credits: cost }) : t('motion.paint');
  const isCg = createKind === 'living-cg';
  // The order this step's button would send now: when it got no answer, say that pressing again is safe.
  const offered = step.kind === 'confirm' ? characterOrder(step.portrait) : step.kind === 'painting' ? null : step.kind === 'describe' && isCg ? cgOrder : portraitOrder;
  const mayBePaid = offered !== null && unanswered(offered) !== null;
  const notice = mayBePaid ? t('pay.again') : null;
  // An order that may be paid already can be asked about again whatever is left: its credits and its place in the day may be what is missing.
  const cannotPay = (cost: number): boolean => !mayBePaid && available !== null && available < cost;
  const noneLeft = !mayBePaid && left < 1;
  const problem = (error || notice) && <p className={styles.problem} role="alert">{[error, notice].filter(Boolean).join(' ')}{credits && <> <Button size="sm" onClick={onOpenAccount}>{t('generate.topUp')}</Button></>}</p>;
  const now = stepNumber(step);

  let body: ReactNode;
  if (step.kind === 'describe' && isCg) {
    const named = name.trim().length > 0 && [...name.trim()].length <= MOTION_NAME_MAX;
    const short = cgPrice !== null && cannotPay(cgPrice);
    const readyToGo = Boolean(picture) && named && !paused && cgPrice !== null;
    body = <div className={styles.canvasLayout} data-testid="motion-cg-form">
      <input ref={fileInput} type="file" hidden accept={MOTION_PICTURE_TYPES.join(',')} onChange={e => { choose(e.target.files?.[0], true); e.target.value = ''; }} data-testid="motion-cg-input" />
      <div className={styles.cgCanvas} data-over={dropping ? 'true' : undefined} onPaste={paste(true)}
        onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={drop(true)}>
        {preview ? <>
          <img className={styles.cgCanvasImg} src={preview} alt={name || picture?.name || ''} />
          <div className={styles.cgCanvasBar}>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{t('motion.cg.replace')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicture(null)}>{t('motion.pictureRemove')}</Button>
          </div>
        </> : <div className={styles.intro}>
          <div className={styles.introArt}><img className={styles.introCover} src="/tools-art/motion-cg.webp" alt="" style={{ objectPosition: '70% 40%' }} />
            <span className={styles.introTag}><i />{t('motion.sampleTag')}</span></div>
          <h2 className={styles.introTitle}>{t('motion.cg.title')}</h2>
          <p className={styles.introLead}>{t('motion.cg.subtitle')}</p>
          <button type="button" className={styles.uploadButton} disabled={busy} onClick={() => fileInput.current?.click()} data-testid="motion-cg-upload">
            <Icon name="upload" size={17} />{t('motion.cg.upload')}</button>
          <p className={styles.introHint}>{t('motion.cg.uploadHint')}</p>
        </div>}
      </div>
      <aside className={styles.setup} aria-labelledby="motion-setup-title">
        <h2 id="motion-setup-title" className={styles.setupTitle}>{t('motion.setup.cg')}</h2>
        <label className={styles.field}>
          <span>{t('motion.nameLabel')}</span>
          <Input value={name} maxLength={MOTION_NAME_MAX} disabled={busy} placeholder={t('motion.namePlaceholder')} onChange={e => setName(e.target.value)} data-testid="motion-cg-name" />
        </label>
        <label className={styles.cgToggle}>
          <input type="checkbox" checked={cgRemoveUi} disabled={busy} onChange={e => setCgRemoveUi(e.target.checked)} data-testid="motion-cg-remove-ui" />
          <span>{t('motion.cg.removeUi', { credits: cgUiExtra })}</span>
        </label>
        <ul className={styles.checks}>
          <li>{t('motion.cg.adds.blink')}</li><li>{t('motion.cg.adds.hair')}</li><li>{t('motion.cg.adds.parallax')}</li>
        </ul>
        <div className={styles.grow} />
        {cgPrice !== null && <div className={styles.cgPriceRow}>
          <div className={styles.price}><strong data-testid="motion-cg-price">{cgPrice}</strong><span>{t('motion.credits')}</span></div>
          {available !== null && !mayBePaid && <span className={styles.hint}>{short ? t('motion.short', { count: available }) : t('motion.after', { count: available, after: available - cgPrice })}</span>}
        </div>}
        {!engineWarned && <MotionEngines mode="living-cg" />}
        {service && short ? <Button variant="primary" size="lg" className={styles.wide} onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button size="lg" className={`${neutral.payButton} ${styles.wide}`} disabled={busy || !readyToGo} onClick={() => void submitLivingCg()} data-testid="motion-cg-make">
            {busy ? t('motion.ordering') : !picture ? t('motion.cg.uploadFirst') : t('motion.cg.make', { credits: cgPrice ?? 0 })}
            {picture && !busy && <Icon name="arrow-right" size={16} />}
          </Button>}
        <p className={styles.hint}>{t('motion.priceNote')} {t('motion.cg.makingHint')}</p>
        {problem}
      </aside>
    </div>;
  } else if (step.kind === 'describe') {
    const enough = text.trim().length >= 2 || Boolean(picture), cost = portraitCost(Boolean(picture));
    const makePrice = rigMode === 'full' ? fullPrice : bustPrice;
    body = <div className={styles.canvasLayout}>
      <div className={styles.canvas} data-over={dropping ? 'true' : undefined} onPaste={paste(false)}
        onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={drop(false)}>
        <section className={styles.intro} aria-label={t('motion.describe')} data-testid="motion-describe">
          <input ref={fileInput} type="file" hidden accept={MOTION_PICTURE_TYPES.join(',')} onChange={e => { choose(e.target.files?.[0], false); e.target.value = ''; }} data-testid="motion-picture-input" />
          <div className={styles.introArt}>
            {preview ? <img className={styles.introPicture} src={preview} alt={picture?.name ?? ''} data-testid="motion-picture-preview" />
              : sampleId ? <MotionSample characterId={sampleId} />
              : <img className={styles.introCover} src="/tools-art/motion-standing.webp" alt="" style={{ objectPosition: '72% 22%' }} />}
            {!preview && <span className={styles.introTag}><i />{t('motion.sampleTag')}</span>}
          </div>
          <h2 className={styles.introTitle}>{t('motion.hero.standing.title')}</h2>
          <p className={styles.introLead}>{preview ? t('motion.pictureUsed') : t('motion.uploadLead')}</p>
          {preview ? <div className={styles.introPicked}>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{t('motion.cg.replace')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicture(null)}>{t('motion.pictureRemove')}</Button>
          </div> : <>
            <button type="button" className={styles.uploadButton} disabled={busy} onClick={() => fileInput.current?.click()} data-testid="motion-upload">
              <Icon name="upload" size={17} />{t('motion.uploadCharacter')}</button>
            <p className={styles.introHint}>{t('motion.uploadHint')}</p>
          </>}
          <div className={styles.or}>{preview ? t('motion.wordsToo') : t('motion.noPicture')}</div>
          <Textarea className={styles.words} rows={2} maxLength={MOTION_TEXT_MAX} value={text} disabled={busy} placeholder={t('motion.placeholder')} aria-label={t('motion.describe')} onChange={e => setText(e.target.value)} data-testid="motion-text" />
          {!preview && <div className={styles.examples}>
            {EXAMPLES.map(key => <button key={key} type="button" className={styles.example} disabled={busy} onClick={() => setText(t(key))}>{t(key)}</button>)}
          </div>}
          {problem}
        </section>
      </div>
      <aside className={styles.setup} aria-labelledby="motion-setup-title">
        <h2 id="motion-setup-title" className={styles.setupTitle}>{t('motion.setup.standing')}</h2>
        {bustPrice !== null && <div className={styles.field}>
          <span>{t('motion.rig.label')}</span>
          <div className={styles.rigChoices} role="group" aria-label={t('motion.rig.label')}>
            <button type="button" className={styles.rigChoice} aria-pressed={rigMode === 'bust'} disabled={busy} onClick={() => setRigMode('bust')} data-testid="motion-rig-bust">
              <span className={styles.figure} data-mode="bust" aria-hidden="true" /><strong>{t('motion.badge.bust')}</strong><small>{t('motion.makeCost', { credits: bustPrice })}</small>
            </button>
            <button type="button" className={styles.rigChoice} aria-pressed={rigMode === 'full'} disabled={busy} onClick={() => setRigMode('full')} data-testid="motion-rig-full">
              <span className={styles.figure} data-mode="full" aria-hidden="true" /><strong>{t('motion.badge.full')}</strong><small>{t('motion.makeCost', { credits: fullPrice })}</small>
            </button>
          </div>
        </div>}
        <div className={styles.field}>
          <span>{t('motion.get.what')}</span>
          <ul className={styles.checks}><li>{t('motion.get.whatText')}</li><li>{t('motion.get.doesText')}</li><li>{t('motion.get.whereText')}</li></ul>
        </div>
        <div className={styles.grow} />
        {service && <dl className={styles.costs}>
          <div><dt>{t('motion.costPortrait')}</dt><dd>{cost} {t('motion.credits')}</dd></div>
          {makePrice !== null && <div><dt>{t('motion.costMake')}</dt><dd>{makePrice} {t('motion.credits')}</dd></div>}
        </dl>}
        {service && cannotPay(cost) ? <Button variant="primary" size="lg" className={styles.wide} onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button size="lg" className={`${neutral.payButton} ${styles.wide}`} disabled={busy || !enough || paused || noneLeft} onClick={() => void paint()} data-testid="motion-paint">
            {busy ? t('motion.painting') : paintLabel(cost)} <Icon name="arrow-right" size={16} />
          </Button>}
        <p className={styles.hint} data-testid="motion-paint-note">
          {!service ? t('motion.pricesLater') : cannotPay(cost) ? t('motion.short', { count: available ?? 0 }) : t('motion.paintNote', { count: left })}
        </p>
      </aside>
    </div>;
  } else if (step.kind === 'painting' || step.kind === 'portrait') {
    const portrait = step.kind === 'portrait' ? step.portrait : null;
    const lost = Boolean(portrait?.fromPicture) && !picture;
    const again = (): void => { if (lost) { setStep({ kind: 'describe' }); setError(t('motion.pictureAgain')); } else void paint(); };
    const againCost = portraitCost(Boolean(picture));
    body = <div className={styles.pick}>
      <div className={styles.bigStage}>
        {portrait ? <img key={portrait.id} src={portraitPicture(portrait.id)} alt={t('motion.portraitAlt')} />
          : <div className={styles.paintingNote} role="status"><span className={styles.shimmer} aria-hidden="true" />{t('motion.painting')}</div>}
      </div>
      <aside className={`${styles.box} ${styles.side}`} data-testid={portrait ? 'motion-portrait' : 'motion-painting'}>
        <h2>{portrait ? t('motion.portraitQuestion') : t('motion.painting')}</h2>
        <p className={styles.hint}>{portrait ? t('motion.portraitQuestionHint') : t('motion.paintingHint')}</p>
        {!portrait && <p className={styles.hint}>{t('motion.paintingBackHint')}</p>}
        {painted.length > 0 && <div className={styles.thumbs} role="group" aria-label={t('motion.painted')}>
          {painted.map((p, i) => <button key={p.id} type="button" className={styles.thumb} aria-pressed={portrait?.id === p.id} aria-label={t('motion.paintedOne', { n: i + 1 })} onClick={() => setStep({ kind: 'portrait', portrait: p })}>
            <img src={portraitPicture(p.id)} alt="" />
          </button>)}
        </div>}
        {portrait && <>
          <Button variant="primary" size="lg" onClick={() => setStep({ kind: 'confirm', portrait })} data-testid="motion-use">{t('motion.usePortrait')} <Icon name="arrow-right" size={16} /></Button>
          <Button variant="secondary" disabled={busy || paused || noneLeft || (!lost && cannotPay(againCost))} onClick={again} data-testid="motion-again">
            {againCost > 0 && !lost ? t('motion.againFor', { credits: againCost, count: left }) : t('motion.tryAgainLeft', { count: left })}
          </Button>
        </>}
        <Button variant="ghost" disabled={busy} onClick={() => setStep({ kind: 'describe' })} data-testid="motion-edit">{portrait ? t('motion.editWords') : t('motion.back')}</Button>
        {problem}
      </aside>
    </div>;
  } else {
    const { portrait } = step;
    const price = makePriceOf(portrait);
    const named = name.trim().length > 0 && [...name.trim()].length <= MOTION_NAME_MAX, short = price !== null && cannotPay(price);
    body = <div className={styles.pick} data-testid="motion-confirm">
      <div className={styles.bigStage}><img src={portraitPicture(portrait.id)} alt={t('motion.portraitAlt')} /></div>
      <aside className={`${styles.box} ${styles.side}`}>
        <h2>{t('motion.confirm')}</h2>
        <label className={styles.field}><span>{t('motion.nameLabel')}</span>
          <Input value={name} maxLength={MOTION_NAME_MAX} disabled={busy} placeholder={t('motion.namePlaceholder')} autoFocus onChange={e => setName(e.target.value)} data-testid="motion-name" /></label>
        {price !== null && <div className={styles.price}><strong data-testid="motion-price">{price}</strong><span>{t('motion.credits')}</span></div>}
        {price !== null && available !== null && !mayBePaid && <p className={styles.hint}>{short ? t('motion.short', { count: available }) : t('motion.after', { count: available, after: available - price })}</p>}
        {!engineWarned && <MotionEngines mode={portrait.mode} />}
        <ul className={styles.points}>
          <li>{t('motion.priceNote')}</li>
          <li>{t('motion.makingHint')}</li>
        </ul>
        {short ? <Button variant="primary" size="lg" onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button size="lg" className={neutral.payButton} disabled={busy || !named || paused || price === null} onClick={() => void order(portrait)} data-testid="motion-make">{busy ? t('motion.ordering') : t('motion.make', { credits: price ?? 0 })}</Button>}
        {!named && !short && <p className={styles.hint}>{t('motion.nameFirst')}</p>}
        <Button variant="ghost" disabled={busy} onClick={() => setStep({ kind: 'portrait', portrait })}>{t('motion.otherPortrait')}</Button>
        {problem}
      </aside>
    </div>;
  }

  return <>
    <header className={styles.createHeader}>
      <Crumbs trail={[{ label: t('tools.title'), onClick: onBack }, { label: isCg ? t('motion.cg.title') : t('motion.hero.standing.title') }]} />
      {!isCg ? <ol className={styles.stepper} aria-label={t('motion.stepper.label')}>
        {STANDING_STEPS.map((key, i) => <li key={key} data-state={i + 1 < now ? 'done' : i + 1 === now ? 'now' : undefined} aria-current={i + 1 === now ? 'step' : undefined}>
          <span>{i + 1 < now ? <Icon name="check" size={12} /> : i + 1}</span>{t(key)}
        </li>)}
      </ol> : <span />}
      <div className={styles.right}>{balance}</div>
    </header>
    <div className={styles.scroll}>
      <div className={styles.create}>
        {service?.paused && <p className={styles.notice} role="status">{t('motion.paused')}</p>}
        {body}
      </div>
    </div>
  </>;
}

/** One of the user's own characters going through what it can do, to show what a new one will be. */
function MotionSample({ characterId }: { characterId: string }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null), playback = useRef<MotionPlayback>({ paused: false, speed: 1 });
  const { state, actor } = useMotionActor(characterId, host, playback, a => {
    if (a.kind === 'living-cg' || a.fullBody) a.fit?.();
    else showCamera(a, WHOLE);
  });
  const [mood, setMood] = useState('calm');
  useEffect(() => {
    if (!actor) return;
    const moods = ['happy', 'smile', 'surprised', 'shy', 'calm'].filter(m => actor.moods?.includes(m) ?? true);
    let i = 0;
    const timer = setInterval(() => {
      if (moods.length > 0) {
        const next = moods[i % moods.length]!;
        setMood(actor.mood(next));
        if (next === 'smile') actor.talk(2);
      } else {
        if (i % 2 === 0) actor.talk(2);
      }
      i += 1;
      actor.lookAt(Math.sin(i) * 0.6, Math.cos(i * 1.3) * 0.35);
    }, 2200);
    return () => clearInterval(timer);
  }, [actor]);
  if (state === 'failed') return null;
  return <div ref={host} className={styles.sample} aria-hidden="true">
    {state === 'shown' && actor?.kind !== 'living-cg' && MOOD_NAMES[mood] && <span className={styles.sampleMood}>{t(MOOD_NAMES[mood])}</span>}
  </div>;
}
