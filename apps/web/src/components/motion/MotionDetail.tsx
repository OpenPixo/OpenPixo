import { useState, type ReactNode } from 'react';
import { Button, ConfirmDialog, Input, Select } from '@openpixo/components';
import { MOTION_NAME_MAX, type InstalledMotionCharacter, type MotionCharacter } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { deleteMotion, installMotion, motionDownload, renameMotion } from '../../providers/motion';
import { Icon } from '../Icon';
import { Crumbs } from '../tools/Crumbs';
import { engineRefusal, useGameEngine } from './motion-engines';
import { codeText, errorText } from './motion-text';
import { MotionEngines } from './MotionEngines';
import { MotionProgress } from './MotionProgress';
import { MotionViewer } from './MotionViewer';
import styles from './Motion.module.css';

export interface MotionGame { id: string; name: string }

/** One moving character: how far it is, or the character moving, to look at, download and put into a game. */
export function MotionDetail({ character: c, games, balance, onBack, onTools, onChange, onDeleted, onOpenProject }: {
  character: MotionCharacter;
  games: readonly MotionGame[];
  balance: ReactNode;
  /** To the list of the user's moving characters. */
  onBack: () => void;
  /** To 工具, which 动态角色 is part of. */
  onTools?: () => void;
  onChange: (next: MotionCharacter) => void;
  onDeleted: (id: string) => void;
  onOpenProject: (id: string) => void;
}) {
  const i18n = useI18n(), { t } = i18n;
  const [naming, setNaming] = useState<string | null>(null), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  const [game, setGame] = useState(games[0]?.id ?? ''), [installed, setInstalled] = useState<(InstalledMotionCharacter & { game: string }) | null>(null), [problem, setProblem] = useState<string | null>(null);
  const picked = games.some(g => g.id === game) ? game : games[0]?.id ?? '';
  const engine = useGameEngine(c.state === 'ready' && picked ? picked : null), unplayable = engineRefusal(i18n, engine, c.mode) !== null;

  async function act(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    setProblem(null);
    try { await work(); } catch (error) { setProblem(errorText(t, error)); } finally { setBusy(false); }
  }
  const rename = (): Promise<void> => act(async () => { if (naming?.trim()) onChange(await renameMotion(c.id, naming.trim())); setNaming(null); });
  const install = (): Promise<void> => act(async () => {
    const done = await installMotion(c.id, picked);
    setInstalled({ ...done, game: picked });
  });

  const remove = <div className={styles.panelEnd}>
    <Button size="sm" variant="ghost" disabled={busy || c.state === 'making'} onClick={() => setAsking(true)}><Icon name="trash" size={14} /> {t('motion.delete')}</Button>
  </div>;
  const failure = problem && <p className={styles.problem} role="alert">{problem}</p>;

  const use = <>
    <section className={styles.useBox}>
      <h3>{t('motion.addToGame')}</h3>
      <p className={styles.hint}>{t('motion.addToGameHint')}</p>
      {games.length ? <div className={styles.row}>
        <Select value={picked} aria-label={t('motion.pickGame')} disabled={busy} onChange={e => { setGame(e.target.value); setInstalled(null); }} data-testid="motion-game">
          {games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Button size="sm" variant="primary" disabled={busy || !picked || unplayable} onClick={() => void install()} data-testid="motion-install">{busy ? t('motion.adding') : t('motion.add')}</Button>
      </div> : <p className={styles.hint}>{t('motion.noGames')}</p>}
      <MotionEngines mode={c.mode} engine={engine} />
      {installed && <div className={styles.notice} role="status">
        <p>{installed.playerState === 'edited' ? t('motion.addedEdited', { file: installed.file }) : t('motion.added', { file: installed.file })}</p>
        <pre className={styles.usage}>{installed.usage}</pre>
        <Button size="sm" variant="secondary" onClick={() => onOpenProject(installed.game)}>{t('motion.openGame')}</Button>
      </div>}
    </section>
    <section className={styles.useBox}>
      <h3>{t('motion.download')}</h3>
      <p className={styles.hint}>{t('motion.downloadHint')}</p>
      <a className={styles.download} href={motionDownload(c.id)} download data-testid="motion-download"><Icon name="download" size={14} /> {c.file ? t('motion.downloadSize', { size: megabytes(c.file.bytes) }) : t('motion.download')}</a>
    </section>
    {failure}
    {remove}
  </>;

  return <>
    <header className={styles.detailHeader}>
      <Button size="icon" variant="ghost" aria-label={t('motion.back')} onClick={onBack}><Icon name="arrow-left" size={16} /></Button>
      {onTools && <><Crumbs trail={[{ label: t('tools.title'), onClick: onTools }, { label: t('tools.myMotion'), onClick: onBack }]} />
        <span className={styles.crumbSep} aria-hidden="true">/</span></>}
      {naming === null ? <h1>{c.name}{c.state === 'ready' && <Button size="icon" variant="ghost" aria-label={t('motion.rename')} onClick={() => setNaming(c.name)}><Icon name="pencil" size={14} /></Button>}</h1>
        : <form className={styles.rename} onSubmit={e => { e.preventDefault(); void rename(); }}>
          <Input value={naming} maxLength={MOTION_NAME_MAX} autoFocus aria-label={t('motion.nameLabel')} onChange={e => setNaming(e.target.value)} />
          <Button size="sm" type="submit" variant="primary" disabled={busy || !naming.trim()}>{t('motion.save')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setNaming(null)}>{t('common.cancel')}</Button>
        </form>}
      <div className={styles.right}>
        {c.state === 'ready' && <a className={styles.download} href={motionDownload(c.id)} download><Icon name="download" size={14} /> {t('motion.download')}</a>}
        {balance}
      </div>
    </header>
    {c.state === 'ready' ? <MotionViewer characterId={c.id} name={c.name} mode={c.mode} use={use} />
      : <div className={styles.detail}>
        <div className={`${styles.viewer} ${styles.backdrop_dark}`}><div className={styles.stageCentered}>
          {c.state === 'making' && c.job ? <MotionProgress job={c.job} />
            : <div className={styles.cardFailed}><strong>{t('motion.state.failed')}</strong><span>{codeText(t, c.job?.errorCode ?? null)}</span><span>{t('motion.creditsBack')}</span></div>}
        </div></div>
        <aside className={styles.panel}><div className={styles.tabBody}>{failure}{remove}</div></aside>
      </div>}
    <ConfirmDialog open={asking} destructive busy={busy} title={t('motion.delete')} confirmLabel={t('motion.delete')} cancelLabel={t('common.cancel')} onCancel={() => setAsking(false)}
      onConfirm={() => void act(async () => { await deleteMotion(c.id); setAsking(false); onDeleted(c.id); })}>
      {t('motion.deleteConfirm', { name: c.name })}
    </ConfirmDialog>
  </>;
}

export const megabytes = (bytes: number): string => `${Math.max(0.1, Math.round(bytes / 100_000) / 10)} MB`;
