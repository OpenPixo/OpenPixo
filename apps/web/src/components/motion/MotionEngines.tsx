import type { GameEngineId, MotionMode } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { engineRefusal, playsWhere } from './game-engines';
import styles from './Motion.module.css';

/** Where a kind of moving character plays; with a game's engine that cannot play it, that instead. */
export function MotionEngines({ mode, engine }: { mode: MotionMode; engine?: GameEngineId | null }) {
  const i18n = useI18n(), refusal = engineRefusal(i18n, engine, mode);
  return refusal ? <p className={styles.problem} role="alert" data-testid="motion-plays-in">{refusal}</p>
    : <p className={styles.hint} data-testid="motion-plays-in">{playsWhere(i18n, mode)}</p>;
}
