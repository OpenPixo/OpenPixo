/**
 * The picture a user hands over from the 游戏 view to say "this here", usually with a line drawn on it by hand.
 *
 * A message carries its files by name only, so the name says what the picture is. Without that the AI takes the line for a part
 * of the game: it would look for the red ring in the code, or paint one.
 */
/** Out of the way of the game's own files. The user may delete it at any time. */
export const GAME_MARK_DIR = 'screenshots';
const MARKED = 'marked-game';
const UNMARKED = 'shown-game';
/** The daemon adds `-1` to a name that is taken. */
const NAME = new RegExp(String.raw`(?:^|[\\/])(${MARKED}|${UNMARKED})-\d{8}-\d{6}(?:-\d+)?\.png$`, 'u');

const two = (value: number) => String(value).padStart(2, '0');

export function gameMarkFileName(marked: boolean, at: Date = new Date()): string {
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `${marked ? MARKED : UNMARKED}-${day}-${time}.png`;
}

/** What the AI is told beside the file's name. Null for every other file. */
export function gameMarkNote(file: string): string | null {
  const kind = NAME.exec(file)?.[1];
  if (!kind) return null;
  const picture = 'the game as the user saw it';
  return kind === MARKED
    ? `${picture}. They drew the red line with the white rim on it by hand, to point at what the message is about. That line is not part of the game.`
    : `${picture}.`;
}
