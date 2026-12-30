import sharp from 'sharp';
import { GAME_LOOK_LIMITS, GAME_LOOK_PAGE, GAME_VIEWPORT_DEFAULT, GameLookJudge, GameLookTextJudge, type EngineProfile, type GameLookPixels, type GameLookReport, type GameLookStill, type GameViewport, type GameWebPlaytestCapture } from '@openpixo/contracts';
import { unplacedArt } from './unplaced-art.js';

/** How finely two pictures of a burst are compared, and how much of the picture has to change by how much. */
const ACROSS = 160, CHANGE = 10, PART = 0.0005;

/** The colours of a picture, or null when it is none. A Godot picture may be wider than the frames that are kept, so the judge takes any size. */
async function pixelsOf(image: Buffer, channels: 3 | 4, side: number): Promise<GameLookPixels | null> {
  try {
    const picture = sharp(image, { limitInputPixels: side * side }), { data, info } = await (channels === 4 ? picture.ensureAlpha() : picture.flatten({ background: '#000' })).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    return info.channels === channels ? { width: info.width, height: info.height, channels, data } : null;
  } catch { return null; }
}

/** Whether every picture of a burst shows the same. A figure that breathes is a change, a flicker of the coding is not. */
export async function burstStandsStill(pictures: readonly Buffer[]): Promise<boolean> {
  if (pictures.length < 3) return false;
  const grey = await Promise.all(pictures.map(picture => sharp(picture).flatten({ background: '#000' }).greyscale().resize(ACROSS, null).raw().toBuffer()));
  if (grey.some(one => one.length !== grey[0]!.length)) return false;
  let changed = 0;
  for (let i = 0; i < grey[0]!.length; i++) { let low = 255, high = 0; for (const one of grey) { low = Math.min(low, one[i]!); high = Math.max(high, one[i]!); } if (high - low >= CHANGE) changed++; }
  return changed < grey[0]!.length * PART;
}

/**
 * What a player would see at once in the pictures of a round, and what the project itself tells (`game-look.ts`).
 * It only adds to the report. Whatever cannot be read is passed over.
 */
export async function lookAtPlaytest(options: {
  capture: Pick<GameWebPlaytestCapture, 'frames' | 'look'>; bursts: ReadonlyMap<string, readonly { atMs: number; image: Buffer }[]>;
  viewport?: GameViewport; projectDir: string; profile: EngineProfile;
}): Promise<GameLookReport | null> {
  const still: GameLookStill[] = [], notes = options.capture.look; let lines: Pick<GameLookReport, 'seams' | 'cuts' | 'wraps' | 'texts'> = { seams: [], cuts: [] };
  for (const [burst, pictures] of options.bursts) if (await burstStandsStill(pictures.map(({ image }) => image)).catch(() => false)) still.push({ burst, pictures: pictures.length, atMs: pictures[0]!.atMs });
  if (notes?.notes.length) {
    const copies = new Map<number, GameLookPixels>();
    for (const [id, png] of notes.copies) { const copy = await pixelsOf(Buffer.from(png, 'base64'), 4, GAME_LOOK_PAGE.copy); if (copy) copies.set(id, copy); }
    const judge = new GameLookJudge(notes, copies), words = new GameLookTextJudge(notes, copies), width = (options.viewport ?? GAME_VIEWPORT_DEFAULT).width;
    const due = options.capture.frames.filter(({ atMs }) => judge.asks(atMs) || words.asks(atMs)), open = (i: number) => due[i] ? pixelsOf(Buffer.from(due[i].imageBase64, 'base64'), 3, 8192) : null;
    // The next picture is opened, on another thread, while this one is looked at. So never more than two are open.
    for (let i = 0, next = open(0); i < due.length; i++) {
      const picture = await next, { atMs } = due[i]!; next = open(i + 1); if (!picture) continue;
      if (judge.asks(atMs)) judge.add(atMs, picture, width);
      if (words.asks(atMs)) words.add(atMs, picture, width);
    }
    const texts = words.report(); lines = { ...judge.report(), ...(texts.length ? { texts } : {}) };
  }
  const unplaced = (await unplacedArt(options.projectDir, options.profile).catch(() => [])).slice(0, GAME_LOOK_LIMITS.each);
  return lines.seams.length || lines.cuts.length || lines.wraps || lines.texts || unplaced.length || still.length ? { ...lines, unplaced, still: still.slice(0, GAME_LOOK_LIMITS.each) } : null;
}
