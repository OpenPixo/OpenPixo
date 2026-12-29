import type { GameScreenShare, GameShippingNote } from '@openpixo/contracts';

/** A small laptop, most PCs, many gaming PCs and a 4K screen. */
const SCREENS: readonly [number, number][] = [[1366, 768], [1920, 1080], [2560, 1440], [3840, 2160]];
/** Below this share of the space it could fill, a game reads as small on the screen, not as neatly framed. */
const LEAST_FILLED = 2 / 3;
/** The screen on which a game that never grows is judged. Below two thirds its text gets hard to read. */
const LARGE: [number, number] = [2560, 1440];

const percent = (share: number) => Math.round(share * 100);

/** How a Godot 4 game fits common screens, from its settings; null when nothing is wrong with that. */
export function godotWindowNote(config: string): Extract<GameShippingNote, { kind: 'window' }> | null {
  if (!/^config_version=5\s*$/m.test(config)) return null;
  const setting = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(config)?.[1]?.trim().replace(/^"(.*)"$/, '$1');
  // Godot leaves out what it has at its default.
  const width = Number(setting('window/size/viewport_width') ?? 1152), height = Number(setting('window/size/viewport_height') ?? 648);
  if (!(width > 0 && height > 0)) return null;
  /** How large the game could be on a screen without being cut off or stretched. */
  const free = ([w, h]: [number, number]) => Math.min(w / width, h / height);
  if ((setting('window/stretch/mode') ?? 'disabled') === 'disabled') {
    const share = 1 / free(LARGE);
    return share < LEAST_FILLED ? { kind: 'window', setting: 'off', small: { screen: LARGE, percent: percent(share) } } : null;
  }
  if (setting('window/stretch/scale_mode') !== 'integer') return null;
  let cutOff: GameScreenShare | undefined, small: GameScreenShare | undefined;
  for (const screen of SCREENS) {
    const [w, h] = screen, most = free(screen), scale = Math.max(1, Math.floor(most + 1e-6));
    if (scale > most + 1e-6) {
      const lost = percent(1 - Math.min(1, w / width) * Math.min(1, h / height));
      if (lost > (cutOff?.percent ?? 0)) cutOff = { screen, percent: lost };
    } else {
      const filled = (scale / most) ** 2;
      if (filled < LEAST_FILLED && percent(filled) < (small?.percent ?? 100)) small = { screen, percent: percent(filled) };
    }
  }
  return cutOff || small ? { kind: 'window', setting: 'integer', ...(cutOff ? { cutOff } : {}), ...(small ? { small } : {}) } : null;
}
