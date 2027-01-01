/**
 * A web game exported as one HTML file that plays offline: double-click it, or send
 * it to someone, with no OpenPixo, server or install. Public assets are embedded,
 * because Chromium will not load module scripts or `fetch` files next to a page
 * opened from `file://`.
 *
 *   GET  /api/projects/:id/game/export  → GameExportStatusResponse
 *   POST /api/projects/:id/game/export  → HTML or a hosting ZIP (an attachment), or an error
 *
 * PNG pictures leave as lossless WebP under their own names, and the project keeps its PNG files.
 *
 * Files that stop an export come back as `VALIDATION_FAILED` (422), named in the message
 * and in `error.details.refusedFiles`.
 *
 * The CLI (`pixo game export`) and the export menu call the same routes.
 */

export interface GameExportStatusResponse {
  /** Static games require explicit selection before distribution. */
  requiresFileReview?: boolean;
  /** False for projects that are not a web game (Godot, Unity...), which have their own exporters. */
  available: boolean;
  /** The project-relative HTML file that is the game, where the menu offers the export. */
  entry?: string;
  /** Why it is unavailable, in plain words. */
  message?: string;
}

/**
 * GET /api/projects/:id/game/export?review=1 lists eligible files before a static game goes on a public link.
 * `?review=export` lists them for a file on the user's own disk, which takes more file types and larger files.
 */
export interface PublicGameFile {
  path: string;
  size: number;
  sha256: string;
}

export interface GameFileReview {
  /** Build projects use a separate build output. Static projects need a selection including index.html. */
  files: PublicGameFile[] | null;
}

export interface GameExportRequest {
  /** Exact files reviewed by the creator. Changes invalidate the selection. */
  publicFiles?: PublicGameFile[];
  /** HTML is the default. A ZIP contains the same public files, ready for a web host. */
  format?: 'html' | 'zip';
  /**
   * The game was already built. An agent must build inside its own CLI process first
   * and send this, so the build runs in its sandbox and not in the daemon.
   */
  skipBuild?: boolean;
}

/** Response header on a successful export: how many built files the HTML carries. */
export const GAME_EXPORT_FILES_HEADER = 'x-openpixo-export-files';

/** Response header on a successful export: how many bytes its PNG pictures became smaller, with the same pixels. */
export const GAME_EXPORT_SAVED_HEADER = 'x-openpixo-export-saved-bytes';

/** Set to `1` on a ZIP whose page or code asks for the game's files at the top of the site, so it breaks in a subfolder. */
export const GAME_EXPORT_ROOT_PATHS_HEADER = 'x-openpixo-export-root-paths';

export const GAME_EXPORT_ERROR_CODES = [
  'GAME_EXPORT_UNSUPPORTED',
  'GAME_EXPORT_BUILD_FAILED',
  'GAME_EXPORT_PACKAGES_MISSING',
  'GAME_EXPORT_NO_OUTPUT',
  'GAME_EXPORT_TOO_LARGE',
  'GAME_EXPORT_SPLIT_SCRIPTS',
  'GAME_EXPORT_BUSY',
] as const;
export type GameExportErrorCode = (typeof GAME_EXPORT_ERROR_CODES)[number];

/** What the export may embed, counted with its pictures packed. A single page past this is slow to open and awkward to send. */
export const GAME_EXPORT_LIMITS = { totalBytes: 150 * 1024 * 1024, files: 2000 } as const;

/** The exported file's name: the game's title, made safe for every file system. */
export function gameExportFileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/[. ]+$/u, '').slice(0, 80);
  return `${safe || 'game'}.html`;
}
