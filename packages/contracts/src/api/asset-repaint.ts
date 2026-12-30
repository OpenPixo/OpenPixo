/** Where `pixo asset repaint` works: one folder for each thing that is changed, with the pictures as they were in `before/`. */
export const ASSET_REPAINT_DIR = 'art/repaint';

/** What `pixo asset repaint --json` prints. */
export interface AssetRepaintResult {
  /** The folder's name under `ASSET_REPAINT_DIR`. */
  name: string;
  /** `painting`: some sheets are still on their way, run the same command again. */
  status: 'listed' | 'painting' | 'ready';
  /** Paid picture edits, one a sheet. */
  sheets: { done: number; total: number };
  /** How many drawings were found in the pictures. The same drawing in two files counts once. */
  figures: number;
  /** Files that were written, relative to the project. */
  written?: string[];
  /** Where the pictures lie as they were. */
  before?: string;
  /** Before and after of every drawing, to look at. */
  look?: string[];
  /** What the command is not sure about, one sentence each. */
  unsure?: string[];
}
