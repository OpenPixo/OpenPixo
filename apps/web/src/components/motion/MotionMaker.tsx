import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Button, Input, Textarea } from '@openpixo/components';
import {
  MOTION_NAME_MAX, MOTION_PICTURE_MAX_BYTES, MOTION_PICTURE_TYPES, MOTION_TEXT_MAX,
  type MotionJob, type MotionPortrait, type MotionRigMode, type MotionService,
} from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { fetchPortrait, motionErrorCode, orderLivingCg, orderMotion, paintPortrait, portraitPicture, refreshMotionStatus } from '../../providers/motion';
import { Icon } from '../Icon';
import { showCamera, WHOLE } from './motion-camera';
import { codeText, errorText } from './motion-text';
import { MOOD_NAMES } from './MotionViewer';
import { useMotionActor, type MotionPlayback } from './use-motion-actor';
import styles from './Motion.module.css';

/** A portrait is looked at this often while it is painted. */
const PORTRAIT_MS = 2_000;
/** Portraits of this visit kept side by side to choose from. */
const KEEP_PAINTED = 4;

type CreateKind = 'standing' | 'living-cg';
type Step = { kind: 'describe' } | { kind: 'painting'; portraitId: string } | { kind: 'portrait'; portrait: MotionPortrait } | { kind: 'confirm'; portrait: MotionPortrait; requestId: string };

/** The portrait being chosen, kept in this browser so that leaving the page does not lose one that counted against today. */
const KEPT = 'openpixo.motion.portrait';
const keep = (id: string | null): void => { try { if (id) localStorage.setItem(KEPT, id); else localStorage.removeItem(KEPT); } catch { /* storage is a convenience */ } };
const kept = (): string | null => { try { return localStorage.getItem(KEPT); } catch { return null; } };

/** What is being made. The page holds it, so a look at a character loses nothing. */
export function useMotionMaker() {
  const [createKind, setCreateKind] = useState<CreateKind>('standing');
  const [rigMode, setRigMode] = useState<MotionRigMode>('bust');
  const [text, setText] = useState(''), [picture, setPicture] = useState<File | null>(null), [step, setStepRaw] = useState<Step>({ kind: 'describe' });
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [painted, setPainted] = useState<MotionPortrait[]>([]);
  const [cgParallax, setCgParallax] = useState(true), [cgHairBangs, setCgHairBangs] = useState(true), [cgRemoveUi, setCgRemoveUi] = useState(false);
  const [cgRequestId, setCgRequestId] = useState(() => crypto.randomUUID());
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
    setCgRemoveUi(false); setCgRequestId(crypto.randomUUID());
  }, []);
  return {
    createKind, setCreateKind, rigMode, setRigMode,
    text, setText, picture, setPicture, step, setStep, name, setName, busy, setBusy, error, setError, painted,
    cgParallax, setCgParallax, cgHairBangs, setCgHairBangs, cgRemoveUi, setCgRemoveUi, cgRequestId, setCgRequestId,
    reset,
  };
}
export type MotionMakerState = ReturnType<typeof useMotionMaker>;

const unsure = (error: unknown): boolean => { const code = motionErrorCode(error); return code === null || code === 'CLOUD_UNAVAILABLE'; };
const EXAMPLES: (keyof Dict)[] = ['motion.example.1', 'motion.example.2', 'motion.example.3', 'motion.example.4'];
const STANDING_STEPS: (keyof Dict)[] = ['motion.stepper.describe', 'motion.stepper.portrait', 'motion.stepper.make'];
const CG_STEPS: (keyof Dict)[] = ['motion.cg.stepper.upload', 'motion.stepper.make'];
const stepNumber = (step: Step): number => step.kind === 'describe' ? 1 : step.kind === 'confirm' ? 3 : 2;

/**
 * Standing Rig: 1 describe or show it → 2 pick a portrait → 3 name it, see the price and make it.
 * Living CG: 1 upload finished illustration & options → 2 animate directly without repainting the pose.
 */
export function MotionCreate({ maker, service, available, sampleId, balance, onBack, onOrdered, onOpenAccount }: {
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
    createKind, setCreateKind, rigMode, setRigMode,
    text, setText, picture, setPicture, step, setStep, name, setName, busy, setBusy, error, setError, painted,
    cgParallax, setCgParallax, cgHairBangs, setCgHairBangs, cgRemoveUi, setCgRemoveUi, cgRequestId, setCgRequestId,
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

  const paint = useCallback(async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setCredits(false);
    try {
      const portrait = await paintPortrait(text.trim(), picture, crypto.randomUUID(), rigMode === 'full' ? 'full' : undefined);
      if (!alive.current) return;
      setStep(portrait.state === 'ready' ? { kind: 'portrait', portrait } : { kind: 'painting', portraitId: portrait.id });
      void refreshMotionStatus();
    } catch (e) { if (alive.current) setError(errorText(t, e)); }
    finally { if (alive.current) setBusy(false); }
  }, [picture, rigMode, setBusy, setError, setStep, t, text]);

  async function order(portrait: MotionPortrait, requestId: string): Promise<void> {
    setBusy(true);
    setError(null);
    setCredits(false);
    try {
      const job = await orderMotion(portrait.id, name.trim(), requestId);
      if (!alive.current) return;
      reset();
      onOrdered(job);
    } catch (e) {
      if (!alive.current) return;
      setError(errorText(t, e));
      setCredits(motionErrorCode(e) === 'INSUFFICIENT_CREDITS');
      // the same id again cannot order twice; anything else needs a new one
      if (!unsure(e)) setStep({ kind: 'confirm', portrait, requestId: crypto.randomUUID() });
    } finally { if (alive.current) setBusy(false); }
  }

  async function submitLivingCg(): Promise<void> {
    if (!picture) return;
    setBusy(true);
    setError(null);
    setCredits(false);
    try {
      const job = await orderLivingCg({
        name: name.trim(), picture, removeUi: cgRemoveUi, hairBangs: cgHairBangs, parallax: cgParallax, requestId: cgRequestId,
      });
      if (!alive.current) return;
      reset();
      onOrdered(job);
    } catch (e) {
      if (!alive.current) return;
      setError(errorText(t, e));
      setCredits(motionErrorCode(e) === 'INSUFFICIENT_CREDITS');
      if (!unsure(e)) setCgRequestId(crypto.randomUUID());
    } finally { if (alive.current) setBusy(false); }
  }

  function choose(file: File | undefined): void {
    if (!file) return;
    if (!(MOTION_PICTURE_TYPES as readonly string[]).includes(file.type) || file.size > MOTION_PICTURE_MAX_BYTES) { setError(t('motion.pictureInvalid')); return; }
    setError(null);
    setPicture(file);
  }
  const drop = (event: DragEvent<HTMLDivElement>): void => { event.preventDefault(); setDropping(false); if (!busy) choose(event.dataTransfer.files[0]); };

  const paused = !service || service.paused, left = service?.portraitsLeft ?? 0;
  const bustPrice = service?.price ?? null;
  const fullPrice = service?.fullPrice ?? 320;
  const cgBasePrice = service?.livingCgPrice ?? 90;
  const cgUiExtra = service?.livingCgRemoveUiPrice ?? 15;
  const cgPrice = service ? cgBasePrice + (cgRemoveUi ? cgUiExtra : 0) : null;
  /** A portrait costs what the same picture does through image generation: more when it is painted from a picture. */
  const portraitCost = (fromPicture: boolean): number => (fromPicture ? service?.portraitPicturePrice : service?.portraitPrice) ?? 0;
  const paintLabel = (cost: number): string => cost > 0 ? t('motion.paintFor', { credits: cost }) : t('motion.paint');
  const cannotPay = (cost: number): boolean => available !== null && available < cost;
  const problem = error && <p className={styles.problem} role="alert">{error}{credits && <> <Button size="sm" onClick={onOpenAccount}>{t('generate.topUp')}</Button></>}</p>;
  const isCg = createKind === 'living-cg';
  const steps = isCg ? CG_STEPS : STANDING_STEPS;
  const now = isCg ? (picture && name.trim() ? 2 : 1) : stepNumber(step);

  const modeSelector = step.kind === 'describe' && <div className={styles.modeCards} role="group" aria-label={t('motion.mode.label')}>
    <button type="button" className={styles.modeCard} aria-pressed={createKind === 'standing'} disabled={busy}
      onClick={() => { setCreateKind('standing'); setError(null); }} data-testid="motion-mode-standing">
      <strong>{t('motion.mode.standing.title')}</strong>
      <p>{t('motion.mode.standing.desc')}</p>
      {bustPrice !== null && <small>{t('motion.mode.standing.price', { bust: bustPrice, full: fullPrice })}</small>}
    </button>
    <button type="button" className={styles.modeCard} aria-pressed={createKind === 'living-cg'} disabled={busy}
      onClick={() => { setCreateKind('living-cg'); setError(null); }} data-testid="motion-mode-living-cg">
      <strong>{t('motion.mode.livingCg.title')}</strong>
      <p>{t('motion.mode.livingCg.desc')}</p>
      {service && <small>{t('motion.mode.livingCg.price', { credits: cgBasePrice })}</small>}
    </button>
  </div>;

  let body: ReactNode;
  if (step.kind === 'describe' && isCg) {
    const named = name.trim().length > 0 && [...name.trim()].length <= MOTION_NAME_MAX;
    const short = cgPrice !== null && available !== null && available < cgPrice;
    body = <>
      {modeSelector}
      <div className={styles.createGrid}>
        <section className={styles.box} aria-label={t('motion.cg.uploadTitle')} data-testid="motion-cg-form">
          <h2>{t('motion.cg.uploadTitle')}</h2>
          <p className={styles.hint}>{t('motion.cg.uploadHint')}</p>
          <div className={styles.drop} style={{ marginTop: 14 }} data-over={dropping ? 'true' : undefined}
            onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={drop}>
            <input ref={fileInput} type="file" hidden accept={MOTION_PICTURE_TYPES.join(',')} onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} data-testid="motion-cg-input" />
            {preview ? <>
              <img className={styles.dropPicture} src={preview} alt="" />
              <div className={styles.dropWords}><strong>{picture?.name}</strong><span>{t('motion.cg.uploadHint')}</span></div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicture(null)}>{t('motion.pictureRemove')}</Button>
            </> : <>
              <span className={styles.dropIcon}><Icon name="image" size={18} /></span>
              <div className={styles.dropWords}><strong>{t('motion.cg.uploadTitle')}</strong><span>{t('motion.pictureHint')}</span></div>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{t('motion.picture')}</Button>
            </>}
          </div>
          {preview && <img className={styles.cgPreview} src={preview} alt="" />}
          <label className={styles.field} style={{ marginTop: 16 }}>
            <span>{t('motion.nameLabel')}</span>
            <Input value={name} maxLength={MOTION_NAME_MAX} disabled={busy} placeholder={t('motion.namePlaceholder')} onChange={e => setName(e.target.value)} data-testid="motion-cg-name" />
          </label>
          <div className={styles.cgOptions}>
            <label className={styles.cgToggle}>
              <input type="checkbox" checked={cgParallax} disabled={busy} onChange={e => setCgParallax(e.target.checked)} data-testid="motion-cg-parallax" />
              <span>{t('motion.cg.parallax')}</span>
            </label>
            <label className={styles.cgToggle}>
              <input type="checkbox" checked={cgHairBangs} disabled={busy} onChange={e => setCgHairBangs(e.target.checked)} data-testid="motion-cg-hair" />
              <span>{t('motion.cg.hairBangs')}</span>
            </label>
            <label className={styles.cgToggle}>
              <input type="checkbox" checked={cgRemoveUi} disabled={busy} onChange={e => setCgRemoveUi(e.target.checked)} data-testid="motion-cg-remove-ui" />
              <span>{t('motion.cg.removeUi', { credits: cgUiExtra })}</span>
            </label>
          </div>
          {problem}
        </section>
        <aside className={`${styles.box} ${styles.get}`}>
          {cgPrice !== null && <div className={styles.price}><strong data-testid="motion-cg-price">{cgPrice}</strong><span>{t('motion.credits')}</span></div>}
          {cgPrice !== null && available !== null && <p className={styles.hint}>{short ? t('motion.short', { count: available }) : t('motion.after', { count: available, after: available - cgPrice })}</p>}
          <ul className={styles.points}>
            <li>{t('motion.priceNote')}</li>
            <li>{t('motion.cg.makingHint')}</li>
          </ul>
          <dl className={styles.facts}>
            <div><dt>{t('motion.cg.get.what')}</dt><dd>{t('motion.cg.get.whatText')}</dd></div>
            <div><dt>{t('motion.cg.get.does')}</dt><dd>{t('motion.cg.get.doesText')}</dd></div>
            <div><dt>{t('motion.get.where')}</dt><dd>{t('motion.get.whereText')}</dd></div>
          </dl>
        </aside>
      </div>
      <footer className={styles.createFoot}>
        <span className={styles.hint}>
          {!service ? t('motion.pricesLater') : short ? t('motion.short', { count: available ?? 0 }) : !named ? t('motion.nameFirst') : t('motion.priceNote')}
        </span>
        {service && short ? <Button variant="primary" size="lg" onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button variant="primary" size="lg" disabled={busy || !picture || !named || paused || cgPrice === null} onClick={() => void submitLivingCg()} data-testid="motion-cg-make">
            {busy ? t('motion.ordering') : t('motion.cg.make', { credits: cgPrice ?? 0 })} <Icon name="arrow-right" size={16} />
          </Button>}
      </footer>
    </>;
  } else if (step.kind === 'describe') {
    const enough = text.trim().length >= 2 || Boolean(picture), cost = portraitCost(Boolean(picture));
    body = <>
      {modeSelector}
      <div className={styles.createGrid}>
        <section className={styles.box} aria-label={t('motion.describe')} data-testid="motion-describe">
          <div className={styles.rigRow}>
            <h2>{t('motion.who')}</h2>
            {bustPrice !== null && <div className={styles.toggles} role="group" aria-label={t('motion.rig.label')}>
              <button type="button" className={styles.toggle} aria-pressed={rigMode === 'bust'} disabled={busy} onClick={() => setRigMode('bust')} data-testid="motion-rig-bust">
                {t('motion.rig.bust', { credits: bustPrice })}
              </button>
              <button type="button" className={styles.toggle} aria-pressed={rigMode === 'full'} disabled={busy} onClick={() => setRigMode('full')} data-testid="motion-rig-full">
                {t('motion.rig.full', { credits: fullPrice })}
              </button>
            </div>}
          </div>
          <p className={styles.hint}>{t('motion.whoHint')}</p>
          <Textarea className={styles.words} rows={4} maxLength={MOTION_TEXT_MAX} value={text} disabled={busy} placeholder={t('motion.placeholder')} aria-label={t('motion.describe')} onChange={e => setText(e.target.value)} data-testid="motion-text" />
          <div className={styles.examples}>
            {EXAMPLES.map(key => <button key={key} type="button" className={styles.example} disabled={busy} onClick={() => setText(t(key))}>{t(key)}</button>)}
          </div>
          <div className={styles.or}>{t('motion.or')}</div>
          <div className={styles.drop} data-over={dropping ? 'true' : undefined} onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={drop}>
            <input ref={fileInput} type="file" hidden accept={MOTION_PICTURE_TYPES.join(',')} onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} data-testid="motion-picture-input" />
            {preview ? <>
              <img className={styles.dropPicture} src={preview} alt="" />
              <div className={styles.dropWords}><strong>{picture?.name}</strong><span>{t('motion.pictureUsed')}</span></div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicture(null)}>{t('motion.pictureRemove')}</Button>
            </> : <>
              <span className={styles.dropIcon}><Icon name="image" size={18} /></span>
              <div className={styles.dropWords}><strong>{t('motion.pictureTitle')}</strong><span>{t('motion.pictureHint')}</span></div>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{t('motion.picture')}</Button>
            </>}
          </div>
          {problem}
        </section>
        <aside className={`${styles.box} ${styles.get}`}>
          {sampleId && <MotionSample characterId={sampleId} />}
          <dl className={styles.facts}>
            <div><dt>{t('motion.get.what')}</dt><dd>{t('motion.get.whatText')}</dd></div>
            <div><dt>{t('motion.get.does')}</dt><dd>{t('motion.get.doesText')}</dd></div>
            <div><dt>{t('motion.get.where')}</dt><dd>{t('motion.get.whereText')}</dd></div>
          </dl>
        </aside>
      </div>
      <footer className={styles.createFoot}>
        <span className={styles.hint} data-testid="motion-paint-note">
          {!service ? t('motion.pricesLater') : cannotPay(cost) ? t('motion.short', { count: available ?? 0 }) : t('motion.paintNote', { count: left })}
        </span>
        {service && cannotPay(cost) ? <Button variant="primary" size="lg" onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button variant="primary" size="lg" disabled={busy || !enough || paused || left < 1} onClick={() => void paint()} data-testid="motion-paint">
            {busy ? t('motion.painting') : paintLabel(cost)} <Icon name="arrow-right" size={16} />
          </Button>}
      </footer>
    </>;
  } else if (step.kind === 'painting' || step.kind === 'portrait') {
    const portrait = step.kind === 'portrait' ? step.portrait : null;
    // after a reload the picture is not here any more: painting again without it would paint someone else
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
          <Button variant="primary" size="lg" onClick={() => setStep({ kind: 'confirm', portrait, requestId: crypto.randomUUID() })} data-testid="motion-use">{t('motion.usePortrait')} <Icon name="arrow-right" size={16} /></Button>
          <Button variant="secondary" disabled={busy || paused || left < 1 || (!lost && cannotPay(againCost))} onClick={again} data-testid="motion-again">
            {againCost > 0 && !lost ? t('motion.againFor', { credits: againCost, count: left }) : t('motion.tryAgainLeft', { count: left })}
          </Button>
        </>}
        <Button variant="ghost" disabled={busy} onClick={() => setStep({ kind: 'describe' })} data-testid="motion-edit">{portrait ? t('motion.editWords') : t('motion.back')}</Button>
        {problem}
      </aside>
    </div>;
  } else {
    const { portrait } = step;
    const price = service ? (portrait.mode === 'full' ? fullPrice : bustPrice) : null;
    const named = name.trim().length > 0 && [...name.trim()].length <= MOTION_NAME_MAX, short = price !== null && available !== null && available < price;
    body = <div className={styles.pick} data-testid="motion-confirm">
      <div className={styles.bigStage}><img src={portraitPicture(portrait.id)} alt={t('motion.portraitAlt')} /></div>
      <aside className={`${styles.box} ${styles.side}`}>
        <h2>{t('motion.confirm')}</h2>
        <label className={styles.field}><span>{t('motion.nameLabel')}</span>
          <Input value={name} maxLength={MOTION_NAME_MAX} disabled={busy} placeholder={t('motion.namePlaceholder')} autoFocus onChange={e => setName(e.target.value)} data-testid="motion-name" /></label>
        {price !== null && <div className={styles.price}><strong data-testid="motion-price">{price}</strong><span>{t('motion.credits')}</span></div>}
        {price !== null && available !== null && <p className={styles.hint}>{short ? t('motion.short', { count: available }) : t('motion.after', { count: available, after: available - price })}</p>}
        <ul className={styles.points}>
          <li>{t('motion.priceNote')}</li>
          <li>{t('motion.makingHint')}</li>
        </ul>
        {short ? <Button variant="primary" size="lg" onClick={onOpenAccount}>{t('generate.topUp')}</Button>
          : <Button variant="primary" size="lg" disabled={busy || !named || paused || price === null} onClick={() => void order(portrait, step.requestId)} data-testid="motion-make">{busy ? t('motion.ordering') : t('motion.make', { credits: price ?? 0 })}</Button>}
        {!named && !short && <p className={styles.hint}>{t('motion.nameFirst')}</p>}
        <Button variant="ghost" disabled={busy} onClick={() => setStep({ kind: 'portrait', portrait })}>{t('motion.otherPortrait')}</Button>
        {problem}
      </aside>
    </div>;
  }

  return <>
    <header className={styles.detailHeader}>
      <Button size="icon" variant="ghost" aria-label={t('motion.back')} onClick={onBack}><Icon name="arrow-left" size={16} /></Button>
      <h1>{t('motion.new')}</h1>
      <ol className={styles.stepper} aria-label={t('motion.stepper.label')}>
        {steps.map((key, i) => <li key={key} data-state={i + 1 < now ? 'done' : i + 1 === now ? 'now' : undefined} aria-current={i + 1 === now ? 'step' : undefined}>
          <span>{i + 1 < now ? <Icon name="check" size={12} /> : i + 1}</span>{t(key)}
        </li>)}
      </ol>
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
