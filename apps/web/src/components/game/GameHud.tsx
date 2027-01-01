import { useEffect, useId, useRef, useState } from 'react';
import { Button, Tag, VisuallyHidden } from '@openpixo/components';
import { GAME_HUD_PARTS, type GameHudInstalled, type GameHudPresetsResponse, type GameHudUndoable, type GameHudUndoResponse } from '@openpixo/contracts';

import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { relativeTimeLong } from '../../utils/chatTime';
import { GameHudEvidenceView } from './GameHudEvidence';
import { GameHudPreview } from './GameHudPreview';
import { AskToConnect, GameHudUse } from './GameHudUse';
import type { GamePlaytestController } from './GamePlaytest';
import { GameSummaryRow } from './GameSummaryRow';
import { askGameHud, hudFailure, installedFor, useHudLanguage, type FoundHud, type HudPreset } from './useGameHud';
import styles from './GameHud.module.css';

type Open = { preset: string; what: 'look' | 'use' } | null;

/**
 * What the game tells about a fight: numbers for a hit, a bar or hearts for health. The creator looks at a treatment in a
 * made-up fight, puts it into the game or takes it back, and reads what the last playtest showed of it.
 */
export function GameHudSummary({ found, playtest, now, readOnly, onShowPlaytest, onRefreshFiles }: {
  found: FoundHud; playtest: GamePlaytestController; now: number; readOnly: boolean; onShowPlaytest: () => void; onRefreshFiles: () => Promise<void>;
}) {
  const t = useT(), language = useHudLanguage(), { projectId, hud, reload } = found;
  const [expanded, setExpanded] = useState(false);
  /** One thing is open at a time: a fight that plays takes the whole width. */
  const [open, setOpen] = useState<Open>(null);
  const { playtest: played } = hud, outcome = played?.evidence.outcome ?? 'unobserved', seen = outcome !== 'unobserved';
  const changed = () => { reload(); void onRefreshFiles(); };
  const names = hud.installed.map(one => hud.presets.find(({ id }) => id === one.preset)?.name[language] ?? t(`gameHud.part.${one.part}`));
  const status = seen && !played!.changedSince ? outcome as Exclude<typeof outcome, 'unobserved'> : !hud.installed.length ? 'none' : hud.installed.some(one => !one.used) ? 'unconnected' : 'unchecked';
  // An agent may have played since. Its pictures are only linked.
  const here = played && playtest.result?.playtest && playtest.completedAt! >= played.atMs;
  const shown = <GameHudEvidenceView playtest={played} artifactBase={playtest.artifactBase} {...(here ? { onShowPlaytest } : {})} />;
  return <GameSummaryRow label={t('gameHud.title')} status={status === 'mismatch' ? 'failed' : status === 'agrees' ? 'passed' : 'skipped'} statusText={seen && played!.changedSince ? t('gameVerify.changedSince') : t(`gameHud.status.${status}`)}
    meta={<span className={styles.meta}>{names.length ? names.join(t('gameVerify.listSeparator')) : t('gameHud.count', { n: hud.presets.length })}</span>}
    {...(seen ? { completedAt: played!.atMs } : {})} now={now} expanded={expanded} onToggle={() => { setExpanded(!expanded); setOpen(null); }} testId="game-hud">
    <div className={styles.body} ref={element => { element?.toggleAttribute('inert', !expanded); }}>
      {readOnly ? null : <TakeBack projectId={projectId} hud={hud} onTaken={() => { setOpen(null); changed(); }} onRefused={reload} />}
      {/* What the row above says is explained first. Without a playtest it is only a line at the end. */}
      {played ? shown : null}
      {GAME_HUD_PARTS.map(part => {
        const presets = hud.presets.filter(one => one.part === part);
        return presets.length ? <Part key={part} {...{ projectId, hud, presets, open, setOpen, readOnly }} onApplied={changed} /> : null;
      })}
      {played ? null : shown}
    </div>
  </GameSummaryRow>;
}

/** The treatments of one part, with the one that is in the game marked. */
function Part({ projectId, hud, presets, open, setOpen, readOnly, onApplied }: {
  projectId: string; hud: GameHudPresetsResponse; presets: HudPreset[]; open: Open; setOpen: (open: Open) => void; readOnly: boolean; onApplied: () => void;
}) {
  const t = useT(), language = useHudLanguage(), id = useId(), { part } = presets[0]!;
  const installed = installedFor(hud, presets[0]!), mine = presets.find(one => one.id === installed?.preset);
  const opener = useRef<HTMLButtonElement | null>(null);
  return <section className={styles.part}>
    <h4>{t(`gameHud.part.${part}`)}{installed && !mine && installed.style.state !== 'missing' ? <Tag>{t('gameHud.own')}</Tag> : null}</h4>
    {installed?.faults.length ? <p role="alert">{faultText(t, hud, installed)}</p> : null}
    <ul>{presets.map(preset => {
      const name = preset.name[language], yours = preset === mine ? installed : undefined, here = open?.preset === preset.id ? open.what : null;
      const region = `${id}-${preset.id}`, look = `${region}-look`;
      const toggle = (what: 'look' | 'use', button: HTMLButtonElement) => { opener.current = button; setOpen(here === what ? null : { preset: preset.id, what }); };
      // Once it is in the game, its "use this" is gone.
      const close = () => { setOpen(null); (opener.current?.isConnected ? opener.current : document.getElementById(look))?.focus(); };
      const use = !yours ? 'gameHud.use' : yours.style.state === 'outdated' || ['missing', 'outdated'].includes(yours.code.state) ? 'gameHud.update' : yours.style.state === 'edited' ? 'gameHud.original' : null;
      return <li key={preset.id} className={styles.preset} data-testid={`game-hud-${preset.id}`}>
        <div className={styles.head}>
          <strong>{name}</strong>
          {yours ? <Tag>{t('gameHud.yours')}</Tag> : null}
          {yours && [yours.style.state, yours.code.state].includes('edited') ? <Tag>{t('gameHud.edited')}</Tag> : null}
          <span className={styles.actions}>
            <Button id={look} size="sm" variant="secondary" aria-expanded={here === 'look'} aria-controls={region} onClick={event => toggle('look', event.currentTarget)}>{t('gameHud.look')}{' '}<VisuallyHidden>{name}</VisuallyHidden></Button>
            {use && !readOnly ? <Button size="sm" variant="secondary" aria-expanded={here === 'use'} aria-controls={region} onClick={event => toggle('use', event.currentTarget)}>{t(use)}{' '}<VisuallyHidden>{name}</VisuallyHidden></Button> : null}
          </span>
        </div>
        <p>{preset.intent[language]}</p>
        <p className={styles.soft}>{t('gameHud.good', { text: preset.tradeoff[language] })} {t('gameHud.risk', { text: preset.warning[language] })}</p>
        {yours && !yours.used && here !== 'use' ? <div className={styles.row}>
          <p>{t('gameHud.unconnected')}</p>
          {readOnly ? null : <AskToConnect projectId={projectId} name={name} files={[yours.code.file, yours.style.file]} needs={preset.needs} />}
        </div> : null}
        <div id={region}>
          {here === 'look' ? <GameHudPreview projectId={projectId} hud={hud} preset={preset} /> : null}
          {here === 'use' ? <GameHudUse projectId={projectId} preset={preset} onApplied={onApplied} onClose={close} /> : null}
        </div>
      </li>;
    })}</ul>
  </section>;
}

/** The daemon names each mistake in an English sentence that begins with the setting, which is the word to look for in the file. */
function faultText(t: ReturnType<typeof useT>, { limits }: GameHudPresetsResponse, { part, faults, style: { file } }: GameHudInstalled): string {
  const names = faults.map(fault => fault.split(' ')[0]!).filter(name => Object.hasOwn(limits[part], name));
  return names.length ? t('gameHud.faults', { file, names: names.join(t('gameVerify.listSeparator')) }) : t('gameHud.faults.unknown', { file });
}

/** Undoes the last time something was put into the game, and says for each file what became of it. */
function TakeBack({ projectId, hud, onTaken, onRefused }: { projectId: string; hud: GameHudPresetsResponse; onTaken: () => void; /** Something else may have been put into the game since. */ onRefused: () => void }) {
  const t = useT(), language = useHudLanguage();
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState<keyof Dict | null>(null);
  const [taken, setTaken] = useState<{ id: string; answer: GameHudUndoResponse } | null>(null);
  const result = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (taken) result.current?.focus(); }, [taken]);
  const nameOf = (preset: string) => hud.presets.find(one => one.id === preset)?.name[language] ?? '';
  const last = hud.undo?.id === taken?.id ? null : hud.undo;
  // Without files that its code asks for, a game may not even start.
  const preset = hud.presets.find(one => one.id === last?.preset), used = preset ? installedFor(hud, preset)?.used === true : false;

  const take = async ({ id }: GameHudUndoable) => {
    setBusy(true); setFailed(null);
    try {
      const answer = await askGameHud<GameHudUndoResponse>(projectId, 'undo', { id });
      setTaken({ id, answer }); setAsking(false);
      onTaken();
    } catch (cause) { setFailed(hudFailure(cause, 'gameHud.undo.failed')); onRefused(); }
    finally { setBusy(false); }
  };

  if (last) return <section className={styles.part}>
    <div className={styles.row}>
      <p>{t('gameHud.undo.last', { name: nameOf(last.preset), when: relativeTimeLong(last.atMs, t) })}</p>
      <Button ref={button} size="sm" variant="secondary" disabled={busy} {...(used ? { 'aria-expanded': asking } : {})} onClick={() => { if (used) setAsking(!asking); else void take(last); }}>{t('gameHud.undo')}</Button>
    </div>
    {asking ? <>
      <p role="alert">{t('gameHud.undo.used')}</p>
      <div className={styles.row}>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void take(last); }}>{t('gameHud.undo.anyway')}</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setAsking(false); button.current?.focus(); }}>{t('gameHud.keep')}</Button>
      </div>
    </> : null}
    {failed ? <p role="alert">{t(failed)}</p> : null}
  </section>;
  if (!taken) return null;
  const { files } = taken.answer;
  return <div ref={result} tabIndex={-1} role="status" className={styles.part} data-testid="game-hud-taken-back">
    <p>{t(files.every(one => one.change === 'kept') ? 'gameHud.undo.none' : 'gameHud.undo.done', { name: nameOf(taken.answer.preset) })}</p>
    <ul className={styles.files}>{files.map(({ file, change }) => <li key={file}><code>{file}</code> <span>{t(`gameHud.undone.${change}`)}</span></li>)}</ul>
  </div>;
}
