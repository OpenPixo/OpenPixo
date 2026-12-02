/**
 * The window size a web game is screenshotted and playtested in. A portrait or
 * phone game is checked at its phone size and a desktop game can be checked at a
 * wide size, so agents no longer write their own headless-browser harness for
 * it. Godot is not covered: its window size comes from the project.
 */
export interface GameViewport { width: number; height: number }

export const GAME_VIEWPORT_DEFAULT: Readonly<GameViewport> = Object.freeze({ width: 1280, height: 720 });
/** Each side, in CSS pixels. */
export const GAME_VIEWPORT_LIMITS = { min: 320, max: 3840 } as const;

/** The sizes the UI offers, in its order. The CLI and HTTP accept any size inside the limits. */
export const GAME_VIEWPORT_PRESETS = [
  { id: '1280x720', width: 1280, height: 720, shape: 'landscape' },
  { id: '1920x1080', width: 1920, height: 1080, shape: 'landscape' },
  { id: '1600x900', width: 1600, height: 900, shape: 'landscape' },
  { id: '540x960', width: 540, height: 960, shape: 'portrait' },
  { id: '390x844', width: 390, height: 844, shape: 'portrait' },
] as const;
export type GameViewportPresetId = typeof GAME_VIEWPORT_PRESETS[number]['id'];

const side = (value: unknown): value is number => Number.isInteger(value)
  && (value as number) >= GAME_VIEWPORT_LIMITS.min && (value as number) <= GAME_VIEWPORT_LIMITS.max;

/** `{ width, height }` within the limits; absent means the 1280x720 default. */
export function parseGameViewport(value: unknown): GameViewport {
  if (value === undefined) return { ...GAME_VIEWPORT_DEFAULT };
  const fail = (): never => {
    throw new Error('Invalid viewport: width and height must be whole numbers from ' + GAME_VIEWPORT_LIMITS.min + ' to ' + GAME_VIEWPORT_LIMITS.max);
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== 'width' && key !== 'height') || !side(input.width) || !side(input.height)) return fail();
  return { width: input.width as number, height: input.height as number };
}

/** The CLI form, `540x960`. */
export function parseGameViewportText(text: string): GameViewport {
  const match = /^(\d{1,5})[x×](\d{1,5})$/i.exec(text);
  if (!match) throw new Error('Invalid viewport "' + text + '": use WIDTHxHEIGHT, for example 540x960');
  return parseGameViewport({ width: Number(match[1]), height: Number(match[2]) });
}

export function gameViewportText(viewport: GameViewport): string {
  return viewport.width + 'x' + viewport.height;
}

export function sameGameViewport(a: GameViewport, b: GameViewport): boolean {
  return a.width === b.width && a.height === b.height;
}
