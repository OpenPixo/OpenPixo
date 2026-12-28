import { frameMatch, measureFrame, readRgba, type FrameMatch } from './frames.js';
import { assetPath } from './files.js';

/** At most this many frames to match; a character's sheet for one state has 16 at most. */
const MAX_MATCH_FRAMES = 64;

/** The project's frames named by `match` (a list, or the CLI's comma-separated text), measured. Throws a sentence for the caller. */
export async function readFrameMatch(root: string, value: unknown): Promise<FrameMatch> {
  const names = (typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [])
    .map((name) => (typeof name === 'string' ? name.trim() : '')).filter(Boolean);
  if (!names.length || names.length > MAX_MATCH_FRAMES) throw new Error(`match takes 1 to ${MAX_MATCH_FRAMES} frame files of the same character`);
  const measures = [];
  for (const name of names) {
    try { measures.push(measureFrame(await readRgba(await assetPath(root, name)))); }
    catch { throw new Error(`match: "${name}" is not a readable image in the project`); }
  }
  return frameMatch(measures);
}
