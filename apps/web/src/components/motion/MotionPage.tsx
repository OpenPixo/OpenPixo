import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@openpixo/components';
import type { MotionCharacter } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { useOpenPixoAccount, useOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { usePageNavigationReady } from '../../observability/navigation-timing';
import { dropMotionSuggestion, motionErrorCode, refreshMotionStatus, useMotionStatus } from '../../providers/motion';
import { useMotionLibrary } from '../../providers/motion-library';
import { navigate } from '../../router';
import { formatCredits } from '../account/account-format';
import { Icon } from '../Icon';
import theme from '../generate/studio-theme.module.css';
import { Crumbs } from '../tools/Crumbs';
import neutral from '../tools/tools-theme.module.css';
import { MOTION_NEW, MOTION_NEW_CG } from './motion-routes';
import { engineRefusal, useGameEngine } from './game-engines';
import { errorText, isOpen } from './motion-text';
import { MotionCard } from './MotionCard';
import { MotionDetail } from './MotionDetail';
import { MotionCreate, useMotionMaker } from './MotionMaker';
import styles from './Motion.module.css';

export interface MotionPageGame { id: string; name: string; updatedAt?: number | string | undefined; createdAt?: number | string | undefined }

export { MOTION_NEW, MOTION_NEW_CG } from './motion-routes';

/** Work goes on in the cloud whether the page is open or not; this is only how often it is looked at. */
const LOOK_MS = 3_000;
/** A service that did not answer, or is paused, is asked again this often. */
const SERVICE_MS = 30_000;

/**
 * 动态角色, under 工具: one character that moves, made from one portrait. Describe or show it, take the portrait,
 * confirm the price, and a few minutes later it moves here, ready to download or to put into a game.
 */
interface MotionPageProps {
  characterId: string | undefined;
  games: readonly MotionPageGame[];
  onOpenAccount: () => void;
  onOpenProject: (id: string) => void;
}

export function MotionPage(props: MotionPageProps) {
  const { status } = useOpenPixoAccount();
  return <MotionLibraryPage key={status?.user?.id} {...props} />;
}

function MotionLibraryPage({ characterId, games, onOpenAccount, onOpenProject }: MotionPageProps) {
  const i18n = useI18n(), { t, locale } = i18n;
  const status = useMotionStatus(), signedIn = Boolean(status?.signedIn);
  const { credits } = useOpenPixoCredits(signedIn);
  const { entry, value, error, pending } = useMotionLibrary(signedIn);
  const characters = value?.characters ?? null, suggestions = value?.suggestions ?? [];
  const signedOut = motionErrorCode(error) === 'ACCOUNT_SIGNED_OUT';
  const failed = error && !signedOut ? errorText(t, error) : null;
  useEffect(() => { if (signedOut) void refreshMotionStatus(); }, [signedOut]);
  const [filter, setFilter] = useState<'all' | 'standing' | 'living-cg'>('all');
  const maker = useMotionMaker();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async (force = false): Promise<void> => { await entry?.refresh({ force }); }, [entry]);
  const updateCharacters = (change: (all: MotionCharacter[]) => MotionCharacter[]) => {
    const current = entry?.get().value;
    if (current) entry?.set({ ...current, characters: change(current.characters) });
  };
  const remove = (id: string) => updateCharacters(all => all.filter(c => c.id !== id));
  const dismiss = (id: string) => {
    const current = entry?.get().value;
    if (current) entry?.set({ ...current, suggestions: current.suggestions.filter(s => s.id !== id) });
    void dropMotionSuggestion(id).catch(() => {});
  };

  const unserved = signedIn && (!status?.service || status.service.paused);
  useEffect(() => {
    if (!unserved) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refreshMotionStatus(); }, SERVICE_MS);
    return () => clearInterval(timer);
  }, [unserved]);

  // A character paid for here exists, even before the list (or a failed read of it) shows it:
  // it is on its way, never gone, and the page keeps looking until it is listed.
  const [ordered, setOrdered] = useState<string | null>(null);
  const listed = (id: string): boolean => characters?.some(c => c.id === id) ?? false;
  const awaited = ordered && !listed(ordered) ? ordered : null;
  useEffect(() => { if (ordered && !awaited) setOrdered(null); }, [ordered, awaited]);

  // while something is made, look again
  const making = characters?.filter(c => c.state === 'making' || isOpen(c.job)).map(c => c.id) ?? [];
  const working = (awaited ? [...making, awaited] : making).join();
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void read(); }, LOOK_MS);
    return () => clearInterval(timer);
  }, [working, read]);

  const sortedGames = useMemo(() => [...games].sort((a, b) => time(b) - time(a)), [games]);
  const creating = characterId === MOTION_NEW || characterId === MOTION_NEW_CG;
  const createKind = characterId === MOTION_NEW_CG ? 'living-cg' : 'standing';
  // The game a suggestion came from: the one time the page knows where a character is meant to go before it is paid for.
  const [forGame, setForGame] = useState<{ id: string; name: string } | null>(null);
  const forEngine = useGameEngine(creating ? forGame?.id ?? null : null);
  const makingMode = createKind === 'living-cg' ? 'living-cg' : 'portrait' in maker.step ? maker.step.portrait.mode : maker.rigMode;
  const unplayable = creating && forGame ? engineRefusal(i18n, forEngine, makingMode) : null;
  const { setCreateKind } = maker;
  useEffect(() => { if (creating) setCreateKind(createKind); }, [creating, createKind, setCreateKind]);
  const open = characterId && !creating ? characters?.find(c => c.id === characterId) : undefined;
  usePageNavigationReady({ page: 'motion', visible: status !== null, ready: characters !== null || !signedIn, failure: failed !== null });

  const balance = credits ? <button type="button" className={styles.credits} onClick={onOpenAccount} data-testid="motion-credits">
    <span className={styles.creditsDot} aria-hidden="true" /><span>{t('generate.balance', { count: formatCredits(credits.available, locale) })}</span><span className={styles.topUp}>{t('generate.topUp')}</span>
  </button> : null;

  const toList = (): void => navigate({ kind: 'home', view: 'motion' });
  const toTools = (): void => navigate({ kind: 'home', view: 'tools' });
  const toNew = (kind: 'standing' | 'living-cg' = 'standing', game: { id: string; name: string } | null = null): void => {
    maker.setCreateKind(kind);
    setForGame(game);
    navigate({ kind: 'home', view: 'motion', motionId: kind === 'living-cg' ? MOTION_NEW_CG : MOTION_NEW });
  };
  const page = `${theme.studio} ${neutral.neutral} ${neutral.light} ${styles.page}`;
  if (open && status?.available && signedIn) {
    return <main className={page} data-testid="motion-detail">
      <MotionDetail key={open.id} character={open} games={sortedGames} balance={balance} onBack={toList} onTools={toTools} onOpenProject={onOpenProject}
        onChange={next => updateCharacters(all => all.map(c => c.id === next.id ? next : c))}
        onDeleted={id => { remove(id); navigate({ kind: 'home', view: 'motion' }, { replace: true }); }} />
    </main>;
  }
  if (creating && status?.available && signedIn) {
    const sample = characters?.find(c => c.state === 'ready')?.id ?? null;
    return <main className={page} data-testid="motion-create">
      {unplayable && <p className={`${styles.problem} ${styles.forGame}`} role="alert" data-testid="motion-plays-in"><strong>{t('motion.suggested', { game: forGame!.name })}</strong><span>{unplayable}</span></p>}
      <MotionCreate maker={maker} service={status.service} available={credits?.available ?? null} sampleId={sample} balance={balance} engineWarned={Boolean(unplayable)} onBack={toTools} onOpenAccount={onOpenAccount}
        onOrdered={job => { setOrdered(job.characterId); void read(true).then(() => { if (alive.current) navigate({ kind: 'home', view: 'motion', motionId: job.characterId }, { replace: true }); }); }} />
    </main>;
  }

  let body;
  if (!status) body = <div className={styles.empty} aria-busy="true">{t('common.loading')}</div>;
  else if (!status.available) body = <div className={styles.empty}><p>{t('motion.unavailable')}</p></div>;
  else if (!status.signedIn) body = <div className={styles.empty}><p>{t('motion.signedOut')}</p><Button variant="primary" onClick={onOpenAccount}>{t('motion.signIn')}</Button></div>;
  else if (!characters) body = failed ? <div className={styles.empty} role="alert"><p>{failed}</p><Button onClick={() => void read()}>{t('motion.retry')}</Button></div> : <div className={styles.empty} aria-busy="true">{t('common.loading')}</div>;
  else {
    // being made first, then finished ones, then what did not work out
    const order = { making: 0, ready: 1, failed: 2 } as const;
    const filtered = characters.filter(c => filter === 'all' ? true : filter === 'living-cg' ? c.mode === 'living-cg' : c.mode !== 'living-cg');
    const sorted = [...filtered].sort((a, b) => order[a.state] - order[b.state]);
    const card = (c: MotionCharacter) => <MotionCard key={c.id} character={c} onOpen={() => navigate({ kind: 'home', view: 'motion', motionId: c.id })}
      onDeleted={() => remove(c.id)} onChange={() => void read()} />;
    const going = maker.step.kind !== 'describe';
    body = <>
      {status.service?.paused && <p className={styles.notice} role="status">{t('motion.paused')}</p>}
      {failed && <p className={styles.notice} role="alert">{failed}</p>}
      {suggestions.map(s => <div key={s.id} className={styles.suggestion}>
        <div><strong>{t('motion.suggested', { game: s.projectName })}</strong><p>{s.text}</p></div>
        <Button size="sm" variant="primary" onClick={() => { maker.setText(s.text); maker.setStep({ kind: 'describe' }); dismiss(s.id); toNew('standing', { id: s.projectId, name: s.projectName }); }}>{t('motion.useSuggestion')}</Button>
        <Button size="sm" variant="ghost" onClick={() => dismiss(s.id)}>{t('motion.dismiss')}</Button>
      </div>)}
      <div className={styles.ways}>
        <button type="button" className={styles.way} onClick={() => toNew('standing')} data-testid="motion-new">
          <img src="/tools-art/motion-standing.webp" alt="" className={styles.wayArt} style={{ objectPosition: 'right 20%' }} />
          <span className={styles.wayText}>
            <strong>{going ? t('motion.continue') : t('motion.hero.standing.title')}</strong>
            <span>{status.service ? t('motion.hero.standing.price', { portrait: status.service.portraitPrice, bust: status.service.price, full: status.service.fullPrice }) : t('motion.pricesLater')}</span>
          </span>
          <Icon name="arrow-right" size={16} />
        </button>
        <button type="button" className={styles.way} onClick={() => toNew('living-cg')} data-testid="motion-new-cg">
          <img src="/tools-art/motion-cg.webp" alt="" className={styles.wayArt} style={{ objectPosition: '70% 40%' }} />
          <span className={styles.wayText}>
            <strong>{t('motion.cg.title')}</strong>
            <span>{status.service ? t('motion.hero.cg.price', { credits: status.service.livingCgPrice }) : t('motion.pricesLater')}</span>
          </span>
          <Icon name="arrow-right" size={16} />
        </button>
      </div>
      {characters.length > 0 && <div className={styles.libraryHead}>
        <h2>{t('motion.library')}</h2>
        {characters.length > 4 && <div className={styles.filters} role="group" aria-label={t('motion.mode.label')}>
          {([['all', 'motion.filter.all'], ['standing', 'motion.filter.standing'], ['living-cg', 'motion.filter.livingCg']] as const).map(([key, label]) => (
            <button key={key} type="button" className={styles.filterPill} aria-pressed={filter === key} onClick={() => setFilter(key)} data-testid={`motion-filter-${key}`}>
              {t(label)}
            </button>
          ))}
        </div>}
      </div>}
      {sorted.length > 0 && <div className={styles.cards}>{sorted.map(card)}</div>}
    </>;
  }

  return <main className={page} data-testid="motion-page">
    <div className={styles.scroll}>
      <header className={styles.header}>
        <Crumbs trail={[{ label: t('tools.title'), onClick: toTools }, { label: t('tools.myMotion') }]} />
        <div className={styles.right}>{balance}</div>
      </header>
      <h1 className={styles.pageTitle}>{t('tools.myMotion')}</h1>
      {status?.available && <p className={styles.lead}>{t('motion.lead')}</p>}
      {characterId && characterId === awaited && <p className={styles.notice} role="status" aria-busy="true">{t('motion.loading')}</p>}
      {characterId && characters && !pending && !open && characterId !== awaited && <p className={styles.notice} role="status"><Icon name="info" size={14} /> {t('motion.gone')}</p>}
      {body}
    </div>
  </main>;
}

const time = (g: MotionPageGame): number => { const v = g.updatedAt ?? g.createdAt; return typeof v === 'number' ? v : Date.parse(v ?? '') || 0; };
