/**
 * `game verify --screenshot --compare <image>`: the screen's target picture (its layout
 * image) and the capture, side by side in one image. Menu screens built without a
 * picture to match came out as webpages, and an agent that put a thumbnail of the
 * target in a grid of screenshots judged them "consistent" (暗影锻炉 run, 2026-12-06).
 * The path is relative to the project folder; the daemon checks it stays inside.
 */
export const GAME_COMPARE_TARGET_MAX_LENGTH = 400;
export const GAME_COMPARE_TARGET_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;

/** A project-relative image path with `/` separators, or an error that says what to pass. */
export function parseGameCompareTarget(value: unknown): string {
  const fail = (why: string): never => {
    throw new Error(`Invalid --compare target: ${why}. Pass the path of a PNG, JPEG or WebP image inside the project, for example concept/screen-bag.png`);
  };
  if (typeof value !== 'string') return fail('not a path');
  const text = value.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!text || text.length > GAME_COMPARE_TARGET_MAX_LENGTH || text.includes('\0')) return fail('empty or too long');
  if (text.startsWith('/') || /^[a-z]:/i.test(text)) return fail('the path must be relative to the project folder');
  if (text.split('/').some(part => part === '..' || part === '')) return fail('the path must stay inside the project folder');
  if (!GAME_COMPARE_TARGET_EXTENSIONS.some(ext => text.toLowerCase().endsWith(ext))) return fail('not an image file');
  return text;
}
