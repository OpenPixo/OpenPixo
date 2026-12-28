import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

/** Frames of game time per second in every replay, recorded or on the fast clock. */
export const GODOT_MOVIE_FPS = 30;
/**
 * Godot records into one video of JPEG pictures. A PNG file for every frame took 0.26 s each inside an
 * agent's sandbox, so fifteen seconds of play ran out of time (龙骨城, 2026-12-28).
 */
const GODOT_MOVIE_FILE = 'frame.avi';
/** In the private copy of a scripted run. The setting's name changed in Godot 4.5. */
export const GODOT_MOVIE_SETTINGS = '\n[editor]\nmovie_writer/mjpeg_quality=0.95\nmovie_writer/video_quality=0.95\n';
export const godotMovieFile = (movieDir: string) => path.join(movieDir, GODOT_MOVIE_FILE);

export interface GodotMovieFrame { offset: number; size: number }

/** Where each picture of a recording is, in play order. Empty when Godot recorded nothing. */
export async function godotMovieFrames(movieDir: string): Promise<GodotMovieFrame[]> {
  const file = await open(godotMovieFile(movieDir)).catch(() => null);
  if (!file) return [];
  try {
    const end = (await file.stat()).size;
    const at = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      return buffer.subarray(0, (await file.read(buffer, 0, length, position)).bytesRead);
    };
    const start = (await at(0, 64 * 1024)).indexOf('movi');
    const frames: GodotMovieFrame[] = [];
    if (start < 0) return frames;
    for (let position = start + 4; position + 8 <= end;) {
      const head = await at(position, 8);
      const tag = head.toString('latin1', 0, 4);
      if (!/^\d\d(?:db|dc|wb)$/.test(tag)) {
        // Chunks of an odd length may have one empty byte behind them.
        if (head[0] !== 0) break;
        position++; continue;
      }
      const size = head.readUInt32LE(4), offset = position + 8;
      if (offset + size > end) break;
      if (size && !tag.endsWith('wb')) frames.push({ offset, size });
      position = offset + size;
    }
    return frames;
  } finally { await file.close(); }
}

export async function readGodotMovieFrame(movieDir: string, frame: GodotMovieFrame): Promise<Buffer> {
  let file: FileHandle | undefined;
  try {
    file = await open(godotMovieFile(movieDir));
    const picture = Buffer.alloc(frame.size);
    const { bytesRead } = await file.read(picture, 0, frame.size, frame.offset);
    if (bytesRead !== frame.size) throw new Error('The Godot recording ended early');
    return picture;
  } finally { await file?.close(); }
}
