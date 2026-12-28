import { GAME_PLAYTEST_LIMITS, GAME_VIEWPORT_DEFAULT, gameViewportText, type GameViewport } from '@openpixo/contracts';
import { GODOT_MOVIE_FPS } from './playtest-godot-input.js';

/** Whether the command opens the folder it runs in, which a private copy can stand in for. */
export const godotRunsAtRoot = (argv: readonly string[]): boolean => !argv.some((arg, i) => arg === '--path' && argv[i + 1] !== '.');

/** MovieMaker needs a renderer: --headless uses the dummy renderer. --minimized requests a hidden
 * game window; windowsHide separately suppresses console windows. Real Windows GPU testing remains required. */
export function godotMovieArgs(argv: string[], movie: string, durationMs: number, viewport: GameViewport = GAME_VIEWPORT_DEFAULT): string[] {
  if (!Number.isInteger(durationMs) || durationMs < 100 || durationMs > GAME_PLAYTEST_LIMITS.durationMs) throw new Error('Invalid Godot capture duration');
  if (argv.some(arg => ['--headless', '--no-window', '--write-movie', '--fixed-fps', '--quit-after'].includes(arg))) throw new Error('Godot movie capture cannot use headless or conflicting movie flags');
  return [...argv, '--minimized', '--resolution', gameViewportText(viewport), '--audio-driver', 'Dummy', '--write-movie', movie,
    '--fixed-fps', String(GODOT_MOVIE_FPS), '--quit-after', String(Math.ceil(durationMs * GODOT_MOVIE_FPS / 1000))];
}
