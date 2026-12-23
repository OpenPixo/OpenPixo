import { useEffect, useState } from 'react';
import { motionEnginesFor, motionPlaysIn, type GameEngineId, type MotionEngine, type MotionMode } from '@openpixo/contracts';
import type { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { fetchGameEngine } from '../../providers/motion';
import { ENGINE_NAMES } from '../game/engine-names';

type I18n = Pick<ReturnType<typeof useI18n>, 't' | 'locale'>;

const KIND: Record<MotionMode, keyof Dict> = { bust: 'motion.engines.bust', full: 'motion.engines.full', 'living-cg': 'motion.engines.livingCg' };
const nameOf = (t: I18n['t'], engine: MotionEngine): string => engine === 'web' ? t('motion.engines.web') : ENGINE_NAMES[engine];

/** The games this kind plays in, in the reader's language. */
export const playsWhere = ({ t, locale }: I18n, mode: MotionMode): string =>
  t('motion.engines.plays', { engines: new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale).format(motionEnginesFor(mode).map(engine => nameOf(t, engine))) });

/** Why a game with this engine cannot play this kind; null when it can, or when its engine is not known yet. */
export function engineRefusal(i18n: I18n, engine: GameEngineId | null | undefined, mode: MotionMode): string | null {
  if (!engine || motionPlaysIn(engine, mode) !== false) return null;
  return `${i18n.t('motion.engines.cannot', { engine: ENGINE_NAMES[engine], what: i18n.t(KIND[mode]) })} ${playsWhere(i18n, mode)}`;
}

/** The engine of a game, as the daemon finds it; null until it is known, and when it cannot be told. */
export function useGameEngine(projectId: string | null): GameEngineId | null {
  const [found, setFound] = useState<{ projectId: string; engine: GameEngineId | null } | null>(null);
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    void fetchGameEngine(projectId, controller.signal).then(engine => { if (!controller.signal.aborted) setFound({ projectId, engine }); });
    return () => controller.abort();
  }, [projectId]);
  return found && found.projectId === projectId ? found.engine : null;
}
