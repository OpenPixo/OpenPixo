import { useEffect, useState } from 'react';
import type { GameMapFinding, GameMapReport, GameMapsResponse } from '@openpixo/contracts';

import { useT } from '../../i18n';
import { GameSummaryRow } from './GameSummaryRow';
import { Screenshot } from './GameVerify';
import styles from './GameMaps.module.css';

const NO_HEADERS: Record<string, string> = {};
/** Walls are missing from the map file, which is for the agent to mend. A game may draw its walls itself, and the user sees them standing. */
const mends = ({ level, kind }: GameMapFinding) => level === 'problem' && kind !== 'open-room' && kind !== 'off-wall';
interface Maps { projectId: string; maps: GameMapReport[] }

/** The places of an isometric or a side-view game that are laid out in map files. Most games have none, and then nothing shows. */
export function useGameMaps(projectId: string, enabled: boolean, refreshKey: number): Maps | null {
  const [state, setState] = useState<Maps | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(`/api/projects/${encodeURIComponent(projectId)}/game/maps`, { signal: controller.signal }).then(async response => {
      const maps = response.ok ? (await response.json() as Partial<GameMapsResponse>).maps ?? [] : [];
      // The same answer keeps the pictures that are already there.
      if (!controller.signal.aborted) setState(old => old?.projectId === projectId && JSON.stringify(old.maps) === JSON.stringify(maps) ? old : { projectId, maps });
    }).catch(() => {}); // The row is extra: without an answer it stays as it was.
    return () => controller.abort();
  }, [projectId, enabled, refreshKey]);
  return enabled && state?.projectId === projectId && state.maps.length ? state : null;
}

export function GameMapsSummary({ found: { projectId, maps }, now }: { found: Maps; now: number }) {
  const t = useT(), [expanded, setExpanded] = useState(false);
  return <GameSummaryRow label={t('gameMaps.title')} status={maps.some(map => map.faults.length || map.findings.some(mends)) ? 'failed' : 'passed'} meta={t('gameMaps.count', { n: maps.length })}
    now={now} expanded={expanded} onToggle={() => setExpanded(open => !open)} testId="game-maps">
    <div className={styles.maps}>{maps.map(map => {
      // What to mend comes first. What is only good to know folds away.
      const problems = map.findings.filter(mends), notes = map.findings.filter(found => !mends(found));
      return <section key={map.id} className={styles.map}>
        <h4>{map.name}{map.trips ? <span>{t('gameMaps.trips', { n: map.trips })}</span> : null}</h4>
        {map.faults.length ? <p>{t('gameMaps.broken')}</p> : null}
        {map.faults.length ? <ul>{map.faults.map((fault, i) => <li key={i}><code>{fault}</code></li>)}</ul> : null}
        {problems.length ? <ul>{problems.map((found, i) => <li key={i}>{findingText(t, found)}</li>)}</ul> : null}
        {map.faults.length ? null : <Screenshot index={0} headers={NO_HEADERS} alt={t('gameMaps.drawing', { name: map.name })}
          url={`/api/projects/${encodeURIComponent(projectId)}/game/maps/${encodeURIComponent(map.id)}/drawing?v=${map.version ?? ''}`} />}
        {notes.length ? <details><summary>{t('gameMaps.notes', { n: notes.length })}</summary><ul>{notes.map((found, i) => <li key={i}>{findingText(t, found)}</li>)}</ul></details> : null}
      </section>;
    })}</div>
  </GameSummaryRow>;
}

function findingText(t: ReturnType<typeof useT>, found: GameMapFinding): string {
  switch (found.kind) {
    case 'unreachable': return t('gameMaps.finding.unreachable', { name: found.id });
    case 'blocked': return found.by ? t('gameMaps.finding.inside', { name: found.id, by: found.by }) : t('gameMaps.finding.offGround', { name: found.id });
    case 'overlap': return t('gameMaps.finding.overlap', { a: found.ids[0], b: found.ids[1] });
    case 'closed-off': return t('gameMaps.finding.closedOff', { n: found.cells });
    case 'hidden': return found.by ? t('gameMaps.finding.hidden', { name: found.id, by: found.by }) : t('gameMaps.finding.outOfView', { name: found.id });
    case 'hidden-ground': return t('gameMaps.finding.hiddenGround', { by: found.by, n: found.cells });
    case 'narrow': return t('gameMaps.finding.narrow', { names: found.ids.join(t('gameVerify.listSeparator')) });
    case 'open-edge': return t(`gameMaps.finding.openEdge`);
    case 'closed-exit': return t('gameMaps.finding.closedExit', { name: found.id });
    case 'open-room': return t('gameMaps.finding.layoutOnly', { text: found.ground ? t('gameMaps.finding.openFlat', { far: found.far, of: found.of, ground: found.ground }) : !found.far ? t('gameMaps.finding.openFront', { n: found.near }) : t(found.near ? 'gameMaps.finding.openBoth' : 'gameMaps.finding.openWalls', { far: found.far, of: found.of, near: found.near }) });
    case 'jagged-wall': return t('gameMaps.finding.jaggedWall', { turns: found.turns, cells: found.cells });
    case 'bare-ends': return t(found.part === 'corner' ? 'gameMaps.finding.bareTallEnds' : 'gameMaps.finding.bareLowEnds', { n: found.count });
    case 'off-wall': return t('gameMaps.finding.offWall', { name: found.id });
    case 'empty-view': return t('gameMaps.finding.emptyView', { n: found.share });
    case 'unlike': return found.what === 'bare' ? t('gameMaps.finding.unlikeBare', { than: found.than })
      : t(found.what === 'height' ? 'gameMaps.finding.unlikeHeight' : 'gameMaps.finding.unlikeFull', { is: found.is, than: found.than, wanted: found.wanted });
    case 'stray-field': return t('gameMaps.finding.strayField', { field: found.field, like: found.like });
    case 'off-floor': return found.gap === null ? t('gameMaps.finding.offFloorGap', { name: found.id }) : t(found.gap > 0 ? 'gameMaps.finding.offFloorAbove' : 'gameMaps.finding.offFloorBelow', { name: found.id, n: Math.abs(found.gap) });
    case 'steep': return t('gameMaps.finding.steep', { n: found.degrees });
    case 'thin-ground': return t('gameMaps.finding.thinGround', { n: found.width, least: found.least });
    case 'low-ledge': return t('gameMaps.finding.lowLedge', { name: found.id });
    case 'too-far': return t('gameMaps.finding.tooFar', { name: found.id });
    case 'old-pictures': return t('gameMaps.finding.oldPictures');
    case 'few-trips': return t('gameMaps.finding.fewTrips', { n: found.found, wanted: found.wanted });
  }
}
