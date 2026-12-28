import { randomUUID } from 'node:crypto';
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GAME_CLOSEUP_SIZE, gameCloseups, type GameCloseup, type GameDrawing, type GamePlaytestFrame, type GameVerifyScreenshot,
  type GameViewport } from '@openpixo/contracts';
import { GAME_IMAGE_BYTES, GAME_IMAGE_SIDE, gamePngSize } from './verify-process.js';

/**
 * Game frames and screenshots an agent looks at. Each image it opens stays in its
 * conversation and is sent again with every later request: a Codex run that opened
 * 182 full-size PNG frames (about 700 KB each) sent about 158 MB per request until
 * OpenAI refused every turn. So frames are stored as JPEG at the 1280 px game
 * viewport, each playtest gets one overview image, and old runs leave the disk.
 */
export const GAME_FRAME_MAX_WIDTH = 1280;
const FRAME_QUALITY = 82;
const OVERVIEW_QUALITY = 80;
const OVERVIEW_WIDTH = 1280;
const OVERVIEW_GAP = 4;
const OVERVIEW_CAPTION = 22;
const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Save one captured frame as the stored JPEG: a PNG from a screenshot or Godot, a JPEG from a web playtest. */
export async function saveGameFrame(artifactDir: string, image: Buffer): Promise<GameVerifyScreenshot> {
  const jpeg = image.subarray(0, 3).toString('hex') === 'ffd8ff';
  // A real image of bounded size and dimensions, before anything decodes it.
  const size = jpeg ? await gameFrameSize(image) : gamePngSize(image);
  if (!size || image.length > GAME_IMAGE_BYTES || Math.max(size.width, size.height) > GAME_IMAGE_SIDE) throw new Error('Invalid screenshot image');
  const ref = randomUUID();
  let encoded: { data: Buffer; info: { width: number; height: number } };
  try {
    encoded = await sharp(image).flatten({ background: '#000' })
      .resize({ width: GAME_FRAME_MAX_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: FRAME_QUALITY, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  } catch {
    // A frame the encoder cannot read is still evidence: keep it as it came.
    const file = path.resolve(artifactDir, `${ref}.${jpeg ? 'jpg' : 'png'}`);
    await writeFile(file, image);
    return { ref, ...size, path: file };
  }
  const file = path.resolve(artifactDir, `${ref}.jpg`);
  await writeFile(file, encoded.data);
  return { ref, width: encoded.info.width, height: encoded.info.height, path: file };
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, ch => `&#${ch.charCodeAt(0)};`);
}

/** `#3 · 1.5s · after-jump`: the frame's place in `playtest.frames`, its time and its label. */
function caption(index: number, frame: GamePlaytestFrame): string {
  return `#${index + 1} · ${(frame.atMs / 1000).toFixed(1)}s${frame.label ? ` · ${frame.label}` : ''}`;
}

/**
 * Every frame of one playtest as numbered, labelled tiles in one JPEG, up to four
 * across. A playtest with one frame gets that frame at full width.
 */
export async function saveGamePlaytestOverview(artifactDir: string, frames: GamePlaytestFrame[]): Promise<GameVerifyScreenshot | null> {
  if (!frames.length) return null;
  const columns = Math.min(4, frames.length), rows = Math.ceil(frames.length / columns);
  const tileWidth = Math.floor((OVERVIEW_WIDTH - (columns - 1) * OVERVIEW_GAP) / columns);
  const first = frames[0]!;
  const tileHeight = Math.max(1, Math.round(tileWidth * (first.height || 9) / (first.width || 16)));
  const width = columns * tileWidth + (columns + 1) * OVERVIEW_GAP;
  const height = rows * (tileHeight + OVERVIEW_CAPTION) + (rows + 1) * OVERVIEW_GAP;
  const layers = await Promise.all(frames.map(async (frame, index) => {
    const left = OVERVIEW_GAP + (index % columns) * (tileWidth + OVERVIEW_GAP);
    const top = OVERVIEW_GAP + Math.floor(index / columns) * (tileHeight + OVERVIEW_CAPTION + OVERVIEW_GAP);
    // A frame kept as it came because it could not be decoded leaves its tile black.
    const tile = await sharp(frame.path).resize(tileWidth, tileHeight, { fit: 'contain', background: '#000' }).toBuffer()
      .catch(() => sharp({ create: { width: tileWidth, height: tileHeight, channels: 3, background: '#000' } }).png().toBuffer());
    const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tileWidth}" height="${OVERVIEW_CAPTION}">`
      + `<text x="4" y="16" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#ffffff">${escapeXml(caption(index, frame))}</text></svg>`);
    return [{ input: tile, left, top }, { input: text, left, top: top + tileHeight }];
  }));
  const ref = randomUUID(), file = path.resolve(artifactDir, `${ref}.jpg`);
  const data = await sharp({ create: { width, height, channels: 3, background: '#1b1b22' } })
    .composite(layers.flat()).jpeg({ quality: OVERVIEW_QUALITY, mozjpeg: true }).toBuffer();
  await writeFile(file, data);
  return { ref, width, height, path: file };
}

const COMPARISON_HEIGHT = 960;
const COMPARISON_MAX_WIDTH = 2560;

/**
 * The screen's target image (left) and a capture (right) at one height in one JPEG,
 * each half captioned, so the composition is compared at the same size instead of
 * against a thumbnail. Throws when the target cannot be decoded.
 */
export async function saveGameComparison(artifactDir: string, targetFile: string, targetLabel: string,
  shot: GameVerifyScreenshot): Promise<GameVerifyScreenshot> {
  const target = sharp(targetFile, { limitInputPixels: 64_000_000 }).flatten({ background: '#000' });
  const targetMeta = await sharp(targetFile, { limitInputPixels: 64_000_000 }).metadata();
  if (!targetMeta.width || !targetMeta.height) throw new Error('The --compare target is not an image this host can read');
  const shotWidth = shot.width || 16, shotHeight = shot.height || 9;
  let height = Math.min(COMPARISON_HEIGHT, Math.max(targetMeta.height, shotHeight));
  const widthAt = (h: number) => Math.round(targetMeta.width! * h / targetMeta.height!) + Math.round(shotWidth * h / shotHeight) + 3 * OVERVIEW_GAP;
  if (widthAt(height) > COMPARISON_MAX_WIDTH) height = Math.floor(height * COMPARISON_MAX_WIDTH / widthAt(height));
  const leftWidth = Math.max(1, Math.round(targetMeta.width * height / targetMeta.height));
  const rightWidth = Math.max(1, Math.round(shotWidth * height / shotHeight));
  const width = leftWidth + rightWidth + 3 * OVERVIEW_GAP, total = height + OVERVIEW_CAPTION + 2 * OVERVIEW_GAP;
  const left = await target.resize(leftWidth, height, { fit: 'fill' }).png().toBuffer();
  const right = await sharp(shot.path!).resize(rightWidth, height, { fit: 'fill' }).png().toBuffer()
    .catch(() => sharp({ create: { width: rightWidth, height, channels: 3, background: '#000' } }).png().toBuffer());
  const label = (text: string, w: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${OVERVIEW_CAPTION}">`
    + `<text x="4" y="16" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#ffffff">${escapeXml(text)}</text></svg>`);
  const top = OVERVIEW_GAP + OVERVIEW_CAPTION, rightLeft = 2 * OVERVIEW_GAP + leftWidth;
  const ref = randomUUID(), file = path.resolve(artifactDir, `${ref}.jpg`);
  const data = await sharp({ create: { width, height: total, channels: 3, background: '#1b1b22' } }).composite([
    { input: label(`target · ${targetLabel}`, leftWidth), left: OVERVIEW_GAP, top: OVERVIEW_GAP },
    { input: label(`capture · ${shot.width}x${shot.height}`, rightWidth), left: rightLeft, top: OVERVIEW_GAP },
    { input: left, left: OVERVIEW_GAP, top }, { input: right, left: rightLeft, top },
  ]).jpeg({ quality: OVERVIEW_QUALITY, mozjpeg: true }).toBuffer();
  await writeFile(file, data);
  return { ref, width, height: total, path: file };
}

/**
 * The window a screen is captured in beside this picture: its size, up to full HD. Undefined for a
 * picture that is not 16:9 either way. A concept is often painted 3:2, and the game is not played so.
 */
export async function gameCompareViewport(targetFile: string): Promise<GameViewport | undefined> {
  const { width = 0, height = 0 } = await sharp(targetFile, { limitInputPixels: 64_000_000 }).metadata();
  const longest = Math.max(width, height), scale = Math.min(1920, Math.max(1280, longest)) / longest;
  if (!(Math.abs(longest / Math.min(width, height) / (16 / 9) - 1) < 0.03)) return undefined;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

const CLOSEUP_TITLE: Record<GameCloseup['kind'], string> = {
  panel: 'panel corner', button: 'button', 'large-text': 'largest text', 'small-text': 'smallest text', picture: 'picture', place: 'spot',
};

/**
 * The same spots of the target (left) and the capture (right), two pairs across, each at the
 * capture's own size. A stretched frame, a thin font or a missing backdrop shows here and not in
 * two whole screens side by side. Null when there is nothing to cut out.
 */
export async function saveGameCloseups(artifactDir: string, targetFile: string, capture: Buffer, drawing: GameDrawing | null): Promise<GameVerifyScreenshot | null> {
  const page = await sharp(capture).metadata(), picture = await sharp(targetFile, { limitInputPixels: 64_000_000 }).metadata();
  if (!page.width || !page.height || !picture.width || !picture.height) return null;
  const spots = gameCloseups(drawing, { width: page.width, height: page.height });
  if (!spots.length) return null;
  const { width: cutWidth, height: cutHeight } = GAME_CLOSEUP_SIZE;
  const cut = (image: string | Buffer, size: { width: number; height: number }, spot: GameCloseup) => {
    const w = Math.min(size.width, Math.round(cutWidth / page.width! * size.width)), h = Math.min(size.height, Math.round(cutHeight / page.height! * size.height));
    const left = Math.max(0, Math.min(size.width - w, Math.round(spot.at[0] * size.width - w / 2))), top = Math.max(0, Math.min(size.height - h, Math.round(spot.at[1] * size.height - h / 2)));
    return sharp(image, { limitInputPixels: 64_000_000 }).flatten({ background: '#000' }).extract({ left, top, width: Math.max(1, w), height: Math.max(1, h) })
      .resize(cutWidth, cutHeight, { fit: 'fill' }).png().toBuffer();
  };
  const pairWidth = 2 * cutWidth + OVERVIEW_GAP, rowHeight = OVERVIEW_CAPTION + cutHeight + 2 * OVERVIEW_GAP, columns = Math.min(2, spots.length);
  const width = columns * (pairWidth + 3 * OVERVIEW_GAP), height = Math.ceil(spots.length / columns) * rowHeight + OVERVIEW_GAP;
  const layers = await Promise.all(spots.map(async (spot, index) => {
    const left = OVERVIEW_GAP + (index % columns) * (pairWidth + 3 * OVERVIEW_GAP), top = OVERVIEW_GAP + Math.floor(index / columns) * rowHeight;
    const title = `${CLOSEUP_TITLE[spot.kind]}${spot.name ? ` · ${spot.name}` : ''} · target | game`;
    const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pairWidth}" height="${OVERVIEW_CAPTION}">`
      + `<text x="4" y="16" font-family="Segoe UI, Microsoft YaHei, Arial, sans-serif" font-size="14" fill="#ffffff">${escapeXml(title)}</text></svg>`);
    return [{ input: text, left, top }, { input: await cut(targetFile, { width: picture.width!, height: picture.height! }, spot), left, top: top + OVERVIEW_CAPTION },
      { input: await cut(capture, { width: page.width!, height: page.height! }, spot), left: left + cutWidth + OVERVIEW_GAP, top: top + OVERVIEW_CAPTION }];
  }));
  const ref = randomUUID(), file = path.resolve(artifactDir, `${ref}.jpg`);
  const data = await sharp({ create: { width, height, channels: 3, background: '#1b1b22' } }).composite(layers.flat()).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  await writeFile(file, data);
  return { ref, width, height, path: file };
}

/** Width and height of a stored frame, or null when the bytes are not a PNG or a JPEG. */
export async function gameFrameSize(bytes: Buffer): Promise<{ width: number; height: number } | null> {
  const png = bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const jpeg = bytes.length >= 4 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  if (!png && !jpeg) return null;
  try {
    const meta = await sharp(bytes).metadata();
    return meta.width && meta.height && meta.format === (png ? 'png' : 'jpeg') ? { width: meta.width, height: meta.height } : null;
  } catch { return null; }
}

const POINTERS = ['latest.json', 'latest-playtest.json', 'latest-picture.json', 'latest-replay.json', 'first-visual.json', 'first-input.json'];
/** The last comparison of each screen with its picture. */
const SCREEN_POINTER = /^screen-[0-9a-f]{32}\.json$/u;

interface ComparisonRefs { image?: { ref?: unknown }; closeups?: { ref?: unknown } }

function refsOf(result: unknown): string[] {
  const value = result as { steps?: Array<{ logRef?: unknown }>; screenshots?: Array<{ ref?: unknown }>;
    playtest?: { frames?: Array<{ ref?: unknown }>; overview?: { ref?: unknown }; comparisons?: ComparisonRefs[] }; comparison?: ComparisonRefs } | null;
  const refs = [...(value?.steps ?? []).map(step => step?.logRef), ...(value?.screenshots ?? []).map(shot => shot?.ref),
    ...(value?.playtest?.frames ?? []).map(frame => frame?.ref), value?.playtest?.overview?.ref, ...[value?.comparison, ...(value?.playtest?.comparisons ?? [])].flatMap(pair => [pair?.image?.ref, pair?.closeups?.ref])];
  return refs.filter((ref): ref is string => typeof ref === 'string');
}

/**
 * Keep the newest `keep` registered results and whatever `latest.json`, `latest-playtest.json`, `latest-picture.json`,
 * `latest-replay.json`, the first-screen comparison and each screen's last one name; delete older records and every frame, log or
 * leftover movie folder nothing kept names. Files younger than `graceMs` stay,
 * because a playtest writes its frames before its result is registered. When a
 * record that would be kept cannot be read, nothing is deleted. Returns the count.
 */
export async function pruneGameVerifyArtifacts(dir: string,
  options: { keep?: number; graceMs?: number; now?: number } = {}): Promise<number> {
  const keep = options.keep ?? 10, graceMs = options.graceMs ?? 3600_000, now = options.now ?? Date.now();
  const entries = await readdir(dir, { withFileTypes: true });
  const dated = await Promise.all(entries.map(async entry => ({ entry, mtimeMs: (await stat(path.join(dir, entry.name))).mtimeMs })));
  const records = dated.filter(({ entry }) => entry.isFile() && entry.name.endsWith('.json') && REF.test(entry.name.slice(0, -5)))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  const kept = [...records.slice(0, keep).map(({ entry }) => entry.name), ...entries.map(entry => entry.name).filter(name => POINTERS.includes(name) || SCREEN_POINTER.test(name))];
  const referenced = new Set<string>();
  for (const name of kept) {
    try { for (const ref of refsOf(JSON.parse(await readFile(path.join(dir, name), 'utf8')))) referenced.add(ref); }
    catch { return 0; }
  }
  const doomed = [...records.slice(keep).map(({ entry }) => entry.name)];
  for (const { entry, mtimeMs } of dated) {
    if (now - mtimeMs < graceMs) continue;
    const match = /^(.+)\.(png|jpg|log)$/.exec(entry.name);
    if (entry.isFile() && match && REF.test(match[1]!) && !referenced.has(match[1]!)) doomed.push(entry.name);
    // Godot movie folders are removed after each playtest; one is left only by a crash.
    if (entry.isDirectory() && REF.test(entry.name)) doomed.push(entry.name);
  }
  let removed = 0;
  for (const name of doomed) {
    try { await rm(path.join(dir, name), { recursive: true, force: true }); removed++; } catch { /* in use: try again next time */ }
  }
  return removed;
}
