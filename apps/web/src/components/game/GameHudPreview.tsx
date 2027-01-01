import { useEffect, useId, useState } from 'react';
import { Button, Select } from '@openpixo/components';
import type { GameHudPresetsResponse, GameHudPreviewRequest, GameHudPreviewResponse } from '@openpixo/contracts';
import { LoaderCircle } from 'lucide-react';

import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { askGameHud, hudFailure, installedFor, useHudLanguage, type HudPreset } from './useGameHud';
import styles from './GameHud.module.css';

const CURRENT = 'current';
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** One treatment in the made-up fight, alone or beside another. Mounted when the creator asks for it, so nothing is drawn before. */
export function GameHudPreview({ projectId, hud, preset }: { projectId: string; hud: GameHudPresetsResponse; preset: HudPreset }) {
  const t = useT(), language = useHudLanguage(), id = useId();
  const mine = installedFor(hud, preset);
  const others = [
    // Side by side with itself says nothing, and settings with a mistake cannot be played.
    ...(mine && !mine.faults.length && mine.style.state !== 'missing' && !(mine.preset === preset.id && mine.style.state === 'current') ? [{ id: CURRENT, name: t('gameHud.besideCurrent') }] : []),
    ...hud.presets.filter(one => one.part === preset.part && one.id !== preset.id).map(one => ({ id: one.id, name: one.name[language] })),
  ];
  // The fight for hearts has a handful of health, and the others have a hundred.
  const forHearts = hud.presets.filter(one => one.part === 'hearts').map(one => one.scenario);
  const fights = hud.scenarios.filter(one => one.id === preset.scenario || forHearts.includes(one.id) === (preset.part === 'hearts'));
  const [scenario, setScenario] = useState(preset.scenario);
  const [wanted, setBeside] = useState(others[0]?.id === CURRENT ? CURRENT : '');
  const beside = others.find(one => one.id === wanted);
  const sides = !beside ? [preset.id] : beside.id === CURRENT ? [CURRENT, preset.id] : [preset.id, beside.id];
  const key = sides.join(' ');

  const [shown, setShown] = useState<{ page: string; sides: number } | null>(null);
  const [busy, setBusy] = useState(true), [failed, setFailed] = useState<keyof Dict | null>(null), [tries, setTries] = useState(0);
  useEffect(() => {
    const controller = new AbortController(), request: GameHudPreviewRequest = { presets: key.split(' '), scenario, language, ...(calm() ? { reducedMotion: true } : {}) };
    setBusy(true); setFailed(null);
    askGameHud<GameHudPreviewResponse>(projectId, 'preview', request, controller.signal).then(({ page }) => {
      if (controller.signal.aborted) return;
      setShown({ page, sides: request.presets.length }); setBusy(false);
    }, cause => {
      if (controller.signal.aborted) return;
      setFailed(hudFailure(cause, 'gameHud.previewFailed')); setShown(null); setBusy(false);
    });
    return () => controller.abort();
  }, [projectId, key, scenario, language, tries]);

  return <div className={styles.look}>
    <p>{t('gameHud.fixture')}</p>
    {fights.length > 1 || others.length ? <div className={styles.choices}>
      {fights.length > 1 ? <label htmlFor={`${id}-fight`}>{t('gameHud.scenario')}
        <Select id={`${id}-fight`} value={scenario} onChange={event => setScenario(event.target.value)}>{fights.map(one => <option key={one.id} value={one.id}>{one.name[language]}</option>)}</Select>
      </label> : null}
      {others.length ? <label htmlFor={`${id}-beside`}>{t('gameHud.beside')}
        <Select id={`${id}-beside`} value={beside?.id ?? ''} onChange={event => setBeside(event.target.value)}>
          <option value="">{t('gameHud.besideNone')}</option>
          {others.map(one => <option key={one.id} value={one.id}>{one.name}</option>)}
        </Select>
      </label> : null}
    </div> : null}
    {busy && !shown ? <p role="status" className={styles.wait}><LoaderCircle size={13} aria-hidden="true" className={styles.spinner} />{t('gameHud.loading')}</p> : null}
    {failed ? <div className={styles.row}><p role="alert">{t(failed)}</p><Button size="sm" variant="secondary" onClick={() => setTries(count => count + 1)}>{t('gameHud.retry')}</Button></div> : null}
    {/* Its own code draws it, and only that: no same origin, no forms, no links out. */}
    {shown ? <iframe className={styles.frame} data-sides={shown.sides} aria-busy={busy} sandbox="allow-scripts" srcDoc={shown.page}
      title={t('gameHud.frame', { names: [preset.name[language], ...(beside ? [beside.name] : [])].join(t('gameVerify.listSeparator')) })} /> : null}
  </div>;
}
