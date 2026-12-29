/**
 * What a finished game takes along to its players, though no picture of it shows a fault.
 *
 * 堕天, 2026-12-29: every check passed. On its owner's screen the game filled half of the space with
 * black around it, a laptop would have cut off its right and bottom, the export carried 403 picture
 * sheets beside the frames cut from them (813 MB instead of 246), and the town was loaded out of the
 * folder with the design pictures. The daemon reads these from the files. They never fail a check:
 * a game under construction has them, and some are wanted.
 */
export type GameShippingNote =
  /**
   * The game does not fit common screens. `setting`: it grows in whole steps only, or not at all.
   * `cutOff`: how much of the game is outside. `small`: how much it fills of what it could.
   */
  | { kind: 'window'; setting: 'integer' | 'off'; cutOff?: GameScreenShare; small?: GameScreenShare }
  /** Pictures that ship beside the pieces cut from them. `example` is one of them, `pieces` how many were cut from it. */
  | { kind: 'uncut-sheets'; count: number; megabytes: number; example: string; pieces: number }
  /** Places in the game that load from folders for design pictures and unfinished work. */
  | { kind: 'working-files'; count: number; examples: GameWorkingFileUse[] };

export interface GameScreenShare { screen: [number, number]; percent: number }
/** `path` is a file, or the folder when the game works out the name. All paths are relative to the project. */
export interface GameWorkingFileUse { file: string; line: number; path: string }

/** Folders in a project that hold what a game is made from. */
export const GAME_WORKING_FOLDERS = ['concept', 'references', 'derived'] as const;
export const GAME_WORKING_FILE_EXAMPLES = 5;

const screenText = ({ screen, percent }: GameScreenShare, what: (percent: string) => string) => `on a ${screen.join('x')} screen ${what(`${percent}%`)}`;

/** One note for the agent: what the player gets, where it comes from, and what would be right. */
export function gameShippingNoteText(note: GameShippingNote): string {
  switch (note.kind) {
    case 'window': {
      const shares = [...note.cutOff ? [screenText(note.cutOff, percent => `${percent} of the game is cut off`)] : [],
        ...note.small ? [screenText(note.small, percent => note.setting === 'off' ? `everything has ${percent} of the size it is made for` : `it fills only ${percent} of the space it could`)] : []].join(' and ');
      return note.setting === 'off'
        ? `The game does not grow with the window (window/stretch/mode is off): ${shares}. Let it fill every screen, with mode "canvas_items" and aspect "expand", or "viewport" for pixel art.`
        : `The game grows in whole steps only (window/stretch/scale_mode="integer"): ${shares}. Players should see all of it, as large as their screen allows. Painted art scales freely ("fractional"). Pixel art that keeps "integer" needs a base size the common screens hold in whole steps, such as 640x360 or 320x180.`;
    }
    case 'uncut-sheets': return `${note.count} uncut picture ${note.count === 1 ? 'sheet ships' : 'sheets ship'} with the game (${note.megabytes} MB) beside the pictures cut from ${note.count === 1 ? 'it' : 'them'}, for example ${note.example} with its ${note.pieces} pieces. `
      + 'The game shows only the pieces, so the download is that much larger for nothing. Keep the sheets, but out of what ships: '
      + (note.example.startsWith('public/') ? 'in a folder outside public/.' : 'a file <sheet>.import with the two lines [remap] and importer="skip" does that for one picture (Godot 4.3 and later), an empty .gdignore for a folder.');
    case 'working-files': {
      const more = note.count - note.examples.length;
      return `The game loads files out of folders for design pictures and unfinished work: ${note.examples.map(({ file, line, path }) => `${file}:${line} (${path})`).join(', ')}${more > 0 ? ` and ${more} more` : ''}. `
        + 'Whoever tidies up there breaks the game. Keep what the game shows among its own art and load it from there.';
    }
  }
}

const count = (value: unknown, most = 1e6): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= most;
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 400;
function share(value: unknown): GameScreenShare | null {
  const { screen, percent } = (value ?? {}) as Partial<GameScreenShare>;
  return Array.isArray(screen) && screen.length === 2 && screen.every(side => count(side, 20_000)) && count(percent, 100) ? { screen: [screen[0], screen[1]], percent } : null;
}
function checkedNote(value: unknown): GameShippingNote | null {
  const note = (value ?? {}) as Record<string, unknown>;
  if (note.kind === 'window' && (note.setting === 'integer' || note.setting === 'off')) {
    const cutOff = note.cutOff === undefined ? undefined : share(note.cutOff), small = note.small === undefined ? undefined : share(note.small);
    return cutOff === null || small === null || (!cutOff && !small) ? null : { kind: 'window', setting: note.setting, ...(cutOff ? { cutOff } : {}), ...(small ? { small } : {}) };
  }
  if (note.kind === 'uncut-sheets' && count(note.count) && count(note.megabytes) && text(note.example) && count(note.pieces)) {
    return { kind: 'uncut-sheets', count: note.count, megabytes: note.megabytes, example: note.example, pieces: note.pieces };
  }
  if (note.kind === 'working-files' && count(note.count) && Array.isArray(note.examples) && note.examples.length <= GAME_WORKING_FILE_EXAMPLES) {
    const examples = note.examples.map((item: Partial<GameWorkingFileUse> | null) =>
      text(item?.file) && count(item.line) && text(item.path) ? { file: item.file, line: item.line, path: item.path } : null);
    return examples.length && examples.every(item => item !== null) ? { kind: 'working-files', count: note.count, examples } : null;
  }
  return null;
}
/** Notes as stored or sent, rebuilt field by field; null when anything in them is unknown. */
export function checkedGameShippingNotes(value: unknown): GameShippingNote[] | null {
  if (!Array.isArray(value) || value.length > 3) return null;
  const notes = value.map(checkedNote);
  return notes.every(note => note !== null) ? notes : null;
}
