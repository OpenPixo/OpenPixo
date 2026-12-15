import { parseGameCompareTarget } from './game-compare.js';

/** A game supplies only data, never code or a path to execute on the host. */
export interface GameVisualReport {
  screen: string;
  target: string;
  issues: string[];
  visible: string[];
  /** Fingerprint of the reference, component definitions and source images. */
  revision: string;
}

/** Both capture hosts run this fixed expression in the game's isolated renderer. */
export const GAME_VISUAL_PROBE = `(() => {
  if (typeof window.openpixoVisuals !== 'function') return null;
  const value = JSON.stringify(window.openpixoVisuals());
  return typeof value === 'string' && value.length <= 16384 ? value : null;
})()`;

/** The first interaction can change screens or consume a card before the replay ends. */
export const GAME_VISUAL_INPUT_PROBE = `(() => {
  if (!window.openpixoFirstInput) return null;
  const value = JSON.stringify(window.openpixoFirstInput);
  return typeof value === 'string' && value.length <= 16384 ? value : null;
})()`;

export const GAME_VISUAL_FILE = 'src/visuals.json';
export const GAME_VISUAL_TIMEOUT_MS = 90_000;

/** The approved plan names the chosen concept on one line before listing later screens. */
export function approvedVisualTarget(plan?: string): string | undefined {
  const image = plan?.match(/(?:^|[\s\x60[("'：])((?:\.\/)?(?:concepts?|art)[\\/][^\r\n\x60<>:"|?*()[\]]{1,400}?\.(?:png|webp|jpe?g))(?=$|[\s\x60"'\])，。,.])/im)?.[1];
  if (!image) return;
  try { return parseGameCompareTarget(image); } catch { return; }
}
