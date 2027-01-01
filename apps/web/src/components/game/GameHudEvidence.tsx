import { Button } from '@openpixo/components';
import type { GameHudPresetsResponse, GameHudSeen, GameHudSuspicion } from '@openpixo/contracts';
import type { ReactNode } from 'react';

import { useT } from '../../i18n';
import { relativeTimeLong } from '../../utils/chatTime';
import styles from './GameHud.module.css';

const at = (ms: number) => (ms / 1000).toFixed(1);

/** What the last playtest showed of the numbers and the health: seen, doubtful and not seen stay apart, and nothing adds up to a score. */
export function GameHudEvidenceView({ playtest, artifactBase, onShowPlaytest }: {
  playtest: GameHudPresetsResponse['playtest']; artifactBase: string;
  /** Only when this window shows that playtest. */
  onShowPlaytest?: () => void;
}) {
  const t = useT();
  if (!playtest) return <section className={styles.evidence}><h4>{t('gameHud.evidence')}</h4><p>{t('gameHud.missing.no-playtest')}</p></section>;
  const { atMs, changedSince, evidence: { outcome, observed, suspected, missing } } = playtest;
  const groups: [string, ReactNode[]][] = [
    [t('gameHud.evidence.seen'), observed.flatMap(one => {
      if (one.kind !== 'film') return seenText(t, one) ?? [];
      const text = t('gameHud.seen.film', { name: one.name, n: one.pictures });
      return [one.ref ? <a href={artifactBase + one.ref} target="_blank" rel="noreferrer">{text}</a> : text];
    })],
    [t('gameHud.evidence.suspected'), suspected.map(one => suspicionText(t, one))],
    [t('gameHud.evidence.missing'), missing.map(one => t(`gameHud.missing.${one}`))],
  ];
  return <section className={styles.evidence} data-testid="game-hud-evidence" data-outcome={outcome}>
    <h4>{t('gameHud.evidence')}</h4>
    {changedSince ? <p>{t('gameHud.changedSince', { when: relativeTimeLong(atMs, t) })}</p> : null}
    <p>{t(`gameHud.outcome.${outcome}`)}</p>
    {groups.map(([title, lines]) => lines.length ? <div key={title}><h5>{title}</h5><ul>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul></div> : null)}
    {onShowPlaytest ? <div className={styles.row}><Button size="sm" variant="secondary" onClick={onShowPlaytest}>{t('gameHud.openPlaytest')}</Button></div> : null}
  </section>;
}

function seenText(t: ReturnType<typeof useT>, one: Exclude<GameHudSeen, { kind: 'film' }>): string | null {
  switch (one.kind) {
    case 'health': return t('gameHud.seen.health', { field: one.field, from: one.from, to: one.to, time: at(one.atMs) });
    case 'numbers-fit': return t('gameHud.seen.numbers', { fits: one.fits, times: one.times });
    case 'labels': {
      // The report of the game's own code, as `labels.report()` writes it.
      const peak = / peak (\d+)/.exec(one.text)?.[1], sums = / lost ([\d.]+) healed ([\d.]+)/.exec(one.text);
      return !peak ? null : sums ? t('gameHud.seen.labels', { lost: sums[1]!, healed: sums[2]!, peak }) : t('gameHud.seen.labelsOnly', { peak });
    }
  }
}

function suspicionText(t: ReturnType<typeof useT>, one: GameHudSuspicion): string {
  switch (one.kind) {
    case 'wrong-number': return t('gameHud.suspected.wrong', { wrong: one.wrong, times: one.times, field: one.field, time: at(one.atMs), shown: one.shown, took: one.took });
    case 'odd-number': return t('gameHud.suspected.odd', { field: one.field, time: at(one.atMs), shown: one.shown, took: one.took });
    case 'labels-dropped': return t('gameHud.suspected.dropped', { n: one.dropped });
    case 'labels-moved': return t('gameHud.suspected.moved', { n: one.moved });
  }
}
