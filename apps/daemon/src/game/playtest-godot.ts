import { GAME_PLAYTEST_LIMITS, gameViewportText, type GameViewport } from '@openpixo/contracts';
import { GODOT_MOVIE_FPS } from './playtest-godot-input.js';

/** Whether the command opens the folder it runs in, which a private copy can stand in for. */
export const godotRunsAtRoot = (argv: readonly string[]): boolean => !argv.some((arg, i) => arg === '--path' && argv[i + 1] !== '.');

/** MovieMaker needs a renderer: --headless uses the dummy renderer. windowsHide suppresses console windows;
 * a private copy keeps the game's own window away (playtest-godot-window.ts). Real Windows GPU testing remains required.
 * Without a requested size the game opens at its own: in any other window a portrait game loses its sides. */
export function godotMovieArgs(argv: string[], movie: string, durationMs: number, viewport?: GameViewport): string[] {
  if (!Number.isInteger(durationMs) || durationMs < 100 || durationMs > GAME_PLAYTEST_LIMITS.durationMs) throw new Error('Invalid Godot capture duration');
  if (argv.some(arg => ['--headless', '--no-window', '--write-movie', '--fixed-fps', '--quit-after'].includes(arg))) throw new Error('Godot movie capture cannot use headless or conflicting movie flags');
  return [...argv, ...(viewport ? ['--resolution', gameViewportText(viewport)] : []), '--audio-driver', 'Dummy', '--write-movie', movie,
    '--fixed-fps', String(GODOT_MOVIE_FPS), '--quit-after', String(Math.ceil(durationMs * GODOT_MOVIE_FPS / 1000))];
}
