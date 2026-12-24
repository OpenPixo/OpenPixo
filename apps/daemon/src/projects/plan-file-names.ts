/**
 * The names a plan has at the root of a game's folder: the file the app writes (`GAME_PLAN_FILE`),
 * and what stood in its place before, kept beside it (`writePlanFile`).
 */
export const OLD_PLAN_FILES_GLOB = 'openpixo-plan.old*.md';

/** For a path relative to the game's folder. What stood there can have been a folder, too. */
export const isPlanFilePath = (relative: string): boolean => /^openpixo-plan(?:\.old[^/]*)?\.md(?:\/|$)/iu.test(relative);
