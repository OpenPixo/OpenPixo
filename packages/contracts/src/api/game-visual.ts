import { parseGameCompareTarget } from './game-compare.js';

/** A game supplies only data, never code or a path to execute on the host. */
export interface GameVisualReport {
  screen: string;
  target: string;
  issues: string[];
  visible: string[];
  /**
   * False when the game wrote the report itself: `issues` and `visible` are then only its own word.
   * Absent when that could not be seen, and in older results.
   */
  measured?: boolean;
  /** Set when the screen is built from its cut picture and the game wrote the rest itself: only the cut parts were looked for. */
  partsOnly?: boolean;
  /** Fingerprint of the reference, component definitions and source images. */
  revision: string;
  /** The revision's parts, so a stale comparison can say what changed. Absent in older results. */
  parts?: GameVisualRevisionParts;
}

/** Each a SHA-256: the screen's inventory entry and size, its target picture (first screen only), its pieces' images. */
export interface GameVisualRevisionParts {
  inventory: string;
  target?: string;
  images: string;
}

/** For the agent, when {@link GameVisualReport.measured} is false. */
export const GAME_VISUAL_NOT_MEASURED = 'Layout not measured: the game writes this screen\'s report itself, so an empty "issues" says nothing. '
  + 'Do not report the layout as checked. Look for parts out of place, stretched art and cut-off text in the picture, or draw the screen with src/visual-kit.ts, which measures them.';

/** What the agent is told when nothing on this screen was measured. */
export const gameVisualCheckedNote = (visual?: Pick<GameVisualReport, 'measured'>): string[] => visual?.measured === false ? [GAME_VISUAL_NOT_MEASURED] : [];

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

/** Only a single explicit selection is valid. Rejected examples and later screens are ordinary prose. */
export function gameVisualTargetLines(plan: string): string[] {
  return plan.split(/\r?\n/u).map(line => line.trim())
    .filter(line => /^(?:gameplay target|画面目标)\s*[:：]/iu.test(line));
}

/** The path written on a target line, without the label or code quotes. */
export function gameVisualTargetValue(line: string): string {
  return line.replace(/^[^:：]+[:：]\s*/u, '').trim().replace(/^`([^`]+)`$/u, '$1');
}

/**
 * Any image inside the project can be the target: a concept sample, or the user's own
 * reference picture (`references/ui/combat-hud.png` in the 合兵守堤 run, 2026-12-21).
 * Only concept/ and art/ used to count, and the plan could never be approved.
 */
export function approvedVisualTarget(plan?: string): string | undefined {
  const targets = gameVisualTargetLines(plan ?? '');
  if (targets.length !== 1) return;
  const image = gameVisualTargetValue(targets[0]!);
  if (!/^(?:\.\/)?[^\r\n`<>:"|?*()[\]]{1,400}\.(?:png|webp|jpe?g)$/iu.test(image)) return;
  try { return parseGameCompareTarget(image); } catch { return; }
}
