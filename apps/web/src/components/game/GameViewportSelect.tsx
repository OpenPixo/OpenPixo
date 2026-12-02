import { Select } from '@openpixo/components';
import { GAME_VIEWPORT_DEFAULT, GAME_VIEWPORT_PRESETS, gameViewportText, sameGameViewport, type GameViewport,
  type GameViewportPresetId } from '@openpixo/contracts';
import { useT } from '../../i18n';

const OPTION_COPY = {
  '1280x720': 'gameViewport.option.1280x720',
  '1920x1080': 'gameViewport.option.1920x1080',
  '1600x900': 'gameViewport.option.1600x900',
  '540x960': 'gameViewport.option.540x960',
  '390x844': 'gameViewport.option.390x844',
} as const satisfies Record<GameViewportPresetId, string>;

/** The default size is left out of a request, so it reads exactly as before sizes existed. */
export const sendsViewport = (viewport: GameViewport) => !sameGameViewport(viewport, GAME_VIEWPORT_DEFAULT);

/**
 * The window size web screenshots and playtests open the game in (`pixo game verify/playtest
 * --viewport`). A portrait game is checked at a phone size, a desktop game at a wide one.
 */
export function GameViewportSelect({ value, onChange, disabled, id, className, labelled, describedBy }: {
  value: GameViewport; onChange: (viewport: GameViewport) => void; disabled?: boolean; id?: string; className?: string; describedBy?: string;
  /** When a visible label is rendered by the caller; otherwise the select names itself. */
  labelled?: boolean;
}) {
  const t = useT();
  return <Select id={id} className={className} value={gameViewportText(value)} disabled={disabled}
    aria-label={labelled ? undefined : t('gameViewport.label')} title={labelled ? undefined : t('gameViewport.hint')}
    aria-describedby={describedBy} data-testid="game-viewport-select"
    onChange={event => {
      const size = GAME_VIEWPORT_PRESETS.find(preset => preset.id === event.target.value);
      if (size) onChange({ width: size.width, height: size.height });
    }}>
    {GAME_VIEWPORT_PRESETS.map(size => <option key={size.id} value={size.id}>{t(OPTION_COPY[size.id])}</option>)}
  </Select>;
}
