/**
 * What a game really draws on a screen, measured while a screenshot is taken: in the page of a Phaser
 * game, in the scene tree of a Godot game's private copy.
 * Whole screens side by side hide a blurred panel edge, and the agent that built a screen called it
 * "consistent" with the user's picture while one 260×181 panel was stretched to 760×910 on most
 * screens (弹弓小巫师 run, 2026-12-26). The game only supplies numbers. The rules are here.
 */

/** One picture or text the game shows, sizes in pixels of the game's own canvas. */
export interface GameDrawnItem {
  kind: 'picture' | 'text';
  /** The picture's name in the game, or the start of the text. */
  name: string;
  /** Left, top, width and height on the captured page, as parts of its size. */
  box: [number, number, number, number];
  /** How many canvas pixels one pixel of the picture covers, across and down. */
  scale: [number, number];
  /** The picture's own size. */
  source?: [number, number];
  /** Soft light, a shadow or a plain fill: enlarging it shows nothing. */
  soft?: boolean;
  /** Pixel art, drawn without smoothing. */
  pixelated?: boolean;
  /** The game asked for a picture it does not have. */
  missing?: boolean;
  /** Reacts to a click or touch. */
  pressable?: boolean;
  /** Text only: the letter size on the canvas, the first font family, and whether the game brought that font. */
  size?: number;
  font?: string;
  fontLoaded?: boolean;
  /**
   * Godot only: which cells of a 16×16 grid over the box the figure fills, a row to four hex digits.
   * The search beside a picture then follows the figure and not what stands around it.
   */
  shape?: string;
  /** Godot only: partly hidden, turned or outside of the screen, so it is not looked for in the picture. */
  cut?: boolean;
  /** Godot only: a node of the interface. Nothing there is cut to length as the planks of a level are. */
  control?: boolean;
  /** Godot only: a picture the game also repeats as its ground. A small map shows that flat on purpose. */
  ground?: boolean;
}

/**
 * `covered` says for each cell of a 32×18 grid (18×32 upright), row by row, whether something stands
 * in front of the backdrop there. The items leave out repeats, so they cannot say it.
 */
export interface GameDrawing { width: number; height: number; items: GameDrawnItem[]; covered?: string }

export type GameDrawingFault =
  | { kind: 'enlarged' | 'stretched'; name: string; source: [number, number]; shown: [number, number]; scale: [number, number] }
  /** For a 1280×720 screen. `by` is how many of the game's own pixels one of those has, when it is not one. */
  | { kind: 'small-text'; name: string; size: number; least: number; by?: number }
  | { kind: 'font'; name: string; font: string }
  | { kind: 'missing-picture'; name: string }
  /** Beside its picture: the part of the open backdrop that is in focus where the picture's is not, or the reverse. */
  | { kind: 'too-sharp' | 'too-soft'; name: string; share: number }
  /** Beside its picture: sizes in canvas pixels. */
  | { kind: 'size'; name: string; shown: [number, number]; wanted: [number, number] }
  | { kind: 'colour'; name: string; shown: string; wanted: string }
  /** Beside the picture the screen was cut from: the share of the part's pixels that a player does not see there. */
  | { kind: 'missing-part'; name: string; share: number };

export const GAME_DRAWING_MAX_ITEMS = 160;
export const GAME_DRAWING_MAX_FAULTS = 20;
export const GAME_DRAWING_COVER = { long: 32, short: 18 } as const;
export const GAME_DRAWING_MAX_CHARS = 96 * 1024;

/** A picture may be shown a little larger than it is. A 1536-wide backdrop on a 1920 screen is 1.25. */
export const GAME_DRAWING_MAX_SCALE = 1.3;
/** A backdrop is seen as a whole and has no edges to blur. */
export const GAME_DRAWING_MAX_BACKDROP_SCALE = 1.6;
/** The part of the screen from which a picture is its backdrop. */
const BACKDROP = 0.6;
/** Breathing and squash animations stay below this. */
export const GAME_DRAWING_MAX_STRETCH = 1.2;
/** Letter sizes on a 1280×720 screen, about 9 px and 10 px high on a phone held sideways. */
export const GAME_DRAWING_LEAST_TEXT = { latin: 16, cjk: 18 } as const;

/**
 * Both capture hosts install this before the game's own scripts. A bundled game keeps its Phaser
 * instance to itself, but its constructor sets `isBooted`, which this sees once and passes on.
 * A fast playtest has it in its clock already, so it may run twice.
 */
export const GAME_DRAWING_HOOK = `(() => {
  if (window.__pixoPhaserGames) return;
  const games = [];
  Object.defineProperty(window, '__pixoPhaserGames', { value: games, writable: true, configurable: true });
  Object.defineProperty(Object.prototype, 'isBooted', { configurable: true, enumerable: false, get() { return undefined; },
    set(value) {
      Object.defineProperty(this, 'isBooted', { value, writable: true, enumerable: true, configurable: true });
      if (games.length < 64 && this !== Object.prototype) games.push(this);
    } });
})();`;

/** Both capture hosts run this fixed expression beside the screenshot. Null when there is no Phaser game to measure. */
export const GAME_DRAWING_PROBE = `(() => { try {
  const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.scale && item.canvas && item.canvas.isConnected).at(-1);
  if (!game) return null;
  const width = game.scale.width, height = game.scale.height, page = game.canvas.getBoundingClientRect();
  if (!width || !height || !page.width || !page.height) return null;
  const round = value => Math.round(value * 1000) / 1000, items = [], softness = new Map();
  const isSoft = (frame, key) => {
    if (softness.has(key)) return softness.get(key);
    let soft = false;
    try {
      const w = Math.max(1, Math.min(192, Math.round(frame.cutWidth))), h = Math.max(1, Math.min(192, Math.round(frame.cutHeight)));
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const pen = canvas.getContext('2d', { willReadFrequently: true });
      pen.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, w, h);
      const data = pen.getImageData(0, 0, w, h).data;
      const at = (x, y) => { const i = (y * w + x) * 4, a = data[i + 3] / 255; return [data[i] * a, data[i + 1] * a, data[i + 2] * a, data[i + 3]]; };
      const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]), Math.abs(a[3] - b[3]));
      let edges = 0;
      for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const here = at(x, y); if (Math.max(apart(here, at(x + 1, y)), apart(here, at(x, y + 1))) > 40) edges++; }
      soft = edges / (w * h) < 0.002;
    } catch { /* an unreadable picture counts as one with detail */ }
    softness.set(key, soft);
    return soft;
  };
  const walk = (list, camera, alpha) => { for (const item of list) {
    if (!item || !item.visible || items.length >= 4000) continue;
    const seen = alpha * (item.alpha ?? 1);
    if (seen < 0.15) continue;
    if (Array.isArray(item.list)) { walk(item.list, camera, seen); continue; }
    const text = item.type === 'Text' || item.type === 'BitmapText';
    if (!text && !['Image', 'Sprite', 'NineSlice', 'TileSprite'].includes(item.type)) continue;
    if (typeof item.getWorldTransformMatrix !== 'function' || (text && !String(item.text || '').trim())) continue;
    const m = item.getWorldTransformMatrix(), zoomX = camera.zoomX ?? camera.zoom ?? 1, zoomY = camera.zoomY ?? camera.zoom ?? 1;
    const across = Math.hypot(m.a, m.b) * zoomX, down = Math.hypot(m.c, m.d) * zoomY;
    if (!across || !down) continue;
    const xs = [], ys = [], left = -item.displayOriginX, top = -item.displayOriginY;
    for (const [x, y] of [[left, top], [left + item.width, top], [left, top + item.height], [left + item.width, top + item.height]]) {
      const wx = m.a * x + m.c * y + m.e - camera.scrollX * (item.scrollFactorX ?? 1), wy = m.b * x + m.d * y + m.f - camera.scrollY * (item.scrollFactorY ?? 1);
      const ox = camera.width * camera.originX, oy = camera.height * camera.originY;
      xs.push((wx - ox) * zoomX + ox + camera.x); ys.push((wy - oy) * zoomY + oy + camera.y);
    }
    const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys)), x1 = Math.min(width, Math.max(...xs)), y1 = Math.min(height, Math.max(...ys));
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    const toPage = (value, size, start, length, whole) => round((start + value / size * length) / whole);
    const px = toPage(x0, width, page.left, page.width, innerWidth), py = toPage(y0, height, page.top, page.height, innerHeight);
    const box = [px, py, round((x1 - x0) / width * page.width / innerWidth), round((y1 - y0) / height * page.height / innerHeight)];
    const pressable = Boolean(item.input && item.input.enabled);
    if (text) {
      const style = item.style || {}, sharp = style.resolution || 1;
      const said = String(item.text).replace(/\\s+/g, ' ').trim().slice(0, 40);
      const entry = { kind: 'text', name: said, box, scale: [round(across / sharp), round(down / sharp)], size: round(parseFloat(item.type === 'Text' ? style.fontSize : item.fontSize) * down) };
      if (item.type === 'Text') {
        const font = String(style.fontFamily || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
        entry.font = font.slice(0, 80);
        entry.fontLoaded = [...document.fonts].some(face => face.status === 'loaded' && face.family.replace(/^["']|["']$/g, '').toLowerCase() === font.toLowerCase());
      }
      items.push({ ...entry, ...(pressable ? { pressable } : {}) });
      continue;
    }
    const frame = item.frame, texture = item.texture;
    if (!frame || !texture || ['__DEFAULT', '__WHITE', '__NORMAL'].includes(texture.key)) continue;
    const missing = texture.key === '__MISSING';
    if (!missing && (item.blendMode === 1 || item.blendMode === 3)) continue;
    const tile = item.type === 'TileSprite', density = frame.source?.resolution || 1;
    const name = String(texture.key).slice(0, 80), key = texture.key + '/' + frame.name;
    const scale = [round(across * (tile ? Math.abs(item.tileScaleX) : 1) / density), round(down * (tile ? Math.abs(item.tileScaleY) : 1) / density)];
    items.push({ kind: 'picture', name, box, scale, source: [Math.round(frame.realWidth || frame.width), Math.round(frame.realHeight || frame.height)],
      ...(missing ? { missing } : isSoft(frame, key) ? { soft: true } : {}),
      ...(frame.source?.scaleMode === 1 || game.config?.pixelArt ? { pixelated: true } : {}), ...(pressable ? { pressable } : {}),
      ...(item.isTinted ? { tint: item.tintTopLeft } : {}) });
  } };
  for (const scene of game.scene.getScenes(true)) {
    if (!scene.sys.settings.visible) continue;
    walk(scene.children.list, scene.cameras.main, 1);
  }
  const area = item => item.box[2] * item.box[3];
  const columns = width >= height ? ${GAME_DRAWING_COVER.long} : ${GAME_DRAWING_COVER.short}, rows = width >= height ? ${GAME_DRAWING_COVER.short} : ${GAME_DRAWING_COVER.long};
  const cover = new Array(columns * rows).fill('0');
  for (const item of items) {
    if (item.kind === 'picture' && area(item) >= ${BACKDROP}) continue;
    const [left, top, across, down] = item.box, margin = 0.15;
    for (let y = Math.max(0, Math.floor(top * rows - margin)); y < Math.min(rows, (top + down) * rows + margin); y++)
      for (let x = Math.max(0, Math.floor(left * columns - margin)); x < Math.min(columns, (left + across) * columns + margin); x++) cover[y * columns + x] = '1';
  }
  const kept = [], names = new Map();
  for (const item of items.sort((a, b) => area(b) - area(a))) {
    const key = item.kind + '/' + item.name + '/' + item.scale.join('x') + '/' + (item.tint || ''), many = names.get(key) || 0;
    if (many >= 2 || kept.length >= ${GAME_DRAWING_MAX_ITEMS}) continue;
    names.set(key, many + 1); delete item.tint; kept.push(item);
  }
  const value = JSON.stringify({ width: Math.round(width), height: Math.round(height), items: kept, covered: cover.join('') });
  return value.length <= ${GAME_DRAWING_MAX_CHARS} ? value : null;
} catch { return null; } })()`;


const number = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
const pair = (value: unknown, max: number): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(item => number(item, max));
const colour = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
const name = (value: unknown): value is string => typeof value === 'string' && value.length <= 80;

/** The answer of a probe, or null when the game gave none or not this. A game can put anything into its page or its files. */
export function parseGameDrawing(text: unknown): GameDrawing | null {
  if (typeof text !== 'string' || text.length > GAME_DRAWING_MAX_CHARS) return null;
  let value: GameDrawing;
  try { value = JSON.parse(text) as GameDrawing; } catch { return null; }
  if (!value || !number(value.width, 16_384) || !number(value.height, 16_384) || !value.width || !value.height
    || !Array.isArray(value.items) || value.items.length > GAME_DRAWING_MAX_ITEMS) return null;
  const items = value.items.filter(item => item && ['picture', 'text'].includes(item.kind) && name(item.name)
    && Array.isArray(item.box) && item.box.length === 4 && item.box.every(part => number(Math.abs(part), 4)) && pair(item.scale, 10_000)
    && (item.kind === 'text' ? number(item.size, 10_000) : pair(item.source, 65_536)) && (item.font === undefined || name(item.font))
    && (item.shape === undefined || (typeof item.shape === 'string' && /^[0-9a-f]{64}$/u.test(item.shape))));
  const covered = typeof value.covered === 'string' && value.covered.length === GAME_DRAWING_COVER.long * GAME_DRAWING_COVER.short && /^[01]+$/u.test(value.covered) ? { covered: value.covered } : {};
  return { width: value.width, height: value.height, items, ...covered };
}

const area = (item: GameDrawnItem) => item.box[2] * item.box[3];
/** The device's own fonts, asked for on purpose: a keyword of the browser, or one that nearly every computer has. */
const DEVICE_FONT = /^(?:|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|arial|helvetica|verdana|tahoma|georgia|impact|times new roman|trebuchet ms|courier new)$/iu;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;
/** The least part of the screen a picture covers before it is judged: planks and stones of a level are cut to length on purpose. */
const LEAST_ENLARGED = 0.003, LEAST_STRETCHED = 0.006;
/** The same for the interface, 30×30 on a 1280×720 screen: in 堕天 the wings on every panel were pulled to 2.7 times their width. */
const LEAST_STRETCHED_CONTROL = 0.001;
/** One picture is named again where it is shown this many times larger or smaller: the frame of a small map and a whole panel. */
const OTHER_SIZE = 2;
/** A picture that fills the screen, or nearly. */
export const isGameBackdrop = (item: GameDrawnItem): boolean => item.kind === 'picture' && area(item) >= BACKDROP;

/** What a player would see as wrong, the worst first and each thing once at about the same size. */
export function gameDrawingFaults(drawing: GameDrawing): GameDrawingFault[] {
  const { width, height } = drawing;
  // The sizes hold for a 1280×720 screen, or 720×1280 for a game held upright.
  const toReference = width >= height ? Math.min(1280 / width, 720 / height) : Math.min(720 / width, 1280 / height);
  const found: Array<{ fault: GameDrawingFault; weight: number }> = [], seen = new Map<string, number[]>();
  const add = (fault: GameDrawingFault, weight: number) => { found.push({ fault, weight }); };
  for (const item of drawing.items) {
    if (item.kind === 'picture') {
      if (item.missing) { add({ kind: 'missing-picture', name: item.name }, 1000); continue; }
      const [across, down] = item.scale, most = Math.max(across, down), uneven = most / Math.max(0.0001, Math.min(across, down));
      if (item.soft) continue;
      const enlarged = !item.pixelated && area(item) >= LEAST_ENLARGED && most > (area(item) >= BACKDROP ? GAME_DRAWING_MAX_BACKDROP_SCALE : GAME_DRAWING_MAX_SCALE);
      const stretched = !item.ground && area(item) >= (item.control ? LEAST_STRETCHED_CONTROL : LEAST_STRETCHED) && uneven > GAME_DRAWING_MAX_STRETCH;
      if (!enlarged && !stretched) continue;
      const source = item.source ?? [0, 0];
      add({ kind: enlarged ? 'enlarged' : 'stretched', name: item.name, source,
        shown: [Math.round(source[0] * across), Math.round(source[1] * down)], scale: [across, down] }, (enlarged ? 100 : 50) + (enlarged ? most : uneven));
      continue;
    }
    if (item.font && item.fontLoaded === false && !DEVICE_FONT.test(item.font)) add({ kind: 'font', name: item.name, font: item.font }, 40);
    const size = Math.round((item.size ?? 0) * toReference * 10) / 10, least = GAME_DRAWING_LEAST_TEXT[CJK.test(item.name) ? 'cjk' : 'latin'];
    if (size < least) add({ kind: 'small-text', name: item.name, size, least, ...(toReference === 1 ? {} : { by: Math.round(1000 / toReference) / 1000 }) }, 10 + least - size);
  }
  return found.sort((a, b) => b.weight - a.weight).map(({ fault }) => fault).filter(fault => {
    const key = fault.kind === 'font' ? `font/${fault.font}` : fault.kind === 'small-text' ? `text/${fault.name}` : fault.name;
    const size = 'shown' in fault && Array.isArray(fault.shown) ? Math.max(1, fault.shown[0] * fault.shown[1]) : 1, named = seen.get(key) ?? [];
    if (named.some(other => Math.max(size, other) / Math.min(size, other) < OTHER_SIZE)) return false;
    seen.set(key, [...named, size]);
    return true;
  }).slice(0, GAME_DRAWING_MAX_FAULTS);
}

const times = (value: number) => `${Math.round(value * 10) / 10}×`;

/** One fault in plain words for the agent, the CLI and the log. The app has its own translated text. */
export function gameDrawingFaultText(fault: GameDrawingFault): string {
  switch (fault.kind) {
    case 'enlarged': return `${fault.name} (${fault.source.join('×')} px) is enlarged to ${fault.shown.join('×')}: ${times(fault.scale[0])} wide, ${times(fault.scale[1])} tall, so it looks blurred. Make it at the size it is shown, or cut a frame into nine parts so its edges keep their width.`;
    case 'stretched': return `${fault.name} (${fault.source.join('×')} px) is squeezed to ${fault.shown.join('×')}: ${times(fault.scale[0])} wide but ${times(fault.scale[1])} tall. Keep its proportions, or cut a frame into nine parts.`;
    case 'small-text': return `"${fault.name}" is ${fault.size} px high on a 1280×720 screen. ${fault.least} px is the least that reads on a phone${fault.by ? `, which is ${ownPixels(fault).least} px in this game` : ''}.`;
    case 'font': return `"${fault.name}" asks for the font ${fault.font}, which the game does not load, so other devices show another one.`;
    case 'missing-picture': return 'A picture is missing: the game shows the engine\'s placeholder instead.';
    case 'too-sharp': return `${fault.name} is in focus where the picture is not (${Math.round(fault.share * 100)}% of the open background), so the screen loses its depth. Soften what is far away as the picture has it and keep only what is near crisp.`;
    case 'too-soft': return `${fault.name} is blurred where the picture is crisp (${Math.round(fault.share * 100)}% of the open background).`;
    case 'size': return `${fault.name} is shown at ${fault.shown.join('×')}, but about ${fault.wanted.join('×')} in the picture. Show it at the picture's size.`;
    case 'colour': return `${fault.name} is mostly ${fault.shown}, but ${fault.wanted} in the picture. Take the colour from the picture, and check that the screen shows the same state (same level, same locks).`;
    case 'missing-part': return `${fault.name} is in the picture, but missing or changed on the screen (${Math.round(fault.share * 100)}% of it differs). Show it where it was painted, or drop it only when the user agreed.`;
  }
}

/**
 * The game was built, started and shown, and only its picture beside the design still differs. The AI has to hear of that as a
 * failure. The user read "failed" in red under a game that ran, beside a reply that said it was done (2026-12-31, two of three).
 */
export function onlyLooksDiffer({ status, steps, drawing }: Pick<import('./game-project.js').GameVerifyResult, 'status' | 'steps' | 'drawing'>): boolean {
  const failed = steps.filter(step => (step.status ?? (step.exitCode === 0 ? 'passed' : 'failed')) === 'failed');
  // Of a long list of differences the stored message holds only the beginning.
  const told = drawing?.map(gameDrawingFaultText).join('\n') ?? '';
  return status === 'failed' && Boolean(drawing?.length) && !drawing!.some(({ kind }) => kind === 'missing-picture') && failed.length > 0
    && failed.every(step => step.exitCode === 0 && !step.timedOut && Boolean(step.message) && told.startsWith(step.message!));
}

const ownPixels = ({ size, least, by = 1 }: { size: number; least: number; by?: number }) => ({ size: Math.round(size * by), least: Math.ceil(least * by) });
const MAX_COMPARISON_LINES = 5;
/** What was measured at one picture, for the agent. That art is drawn larger than it was painted stays in the report alone. */
export const gameDrawingFaultLines = (faults: readonly GameDrawingFault[]): string[] => faults.filter(({ kind }) => kind !== 'enlarged').map(gameDrawingFaultText);
/** What the comparisons with pictures leave no doubt about, each thing once and all small letters in one line. Sizes and colours can be another state of the game. */
export function gameComparisonLines(comparisons: readonly { drawing?: readonly GameDrawingFault[] }[]): string[] {
  const all = comparisons.flatMap(({ drawing = [] }) => drawing), once = new Map(all.map(fault => [`${fault.kind}/${fault.name}`, fault]));
  const small = all.flatMap(fault => fault.kind === 'small-text' ? [fault] : []).sort((a, b) => a.size / a.least - b.size / b.least), names = new Set(small.map(({ name }) => name));
  const letters = small[0] && ownPixels(small[0]);
  const lines = [...once.values()].filter(({ kind }) => kind === 'missing-picture' || kind === 'font' || kind === 'stretched').map(gameDrawingFaultText);
  return [
    ...(letters ? [`${names.size === 1 ? 'One text is' : `${names.size} texts are`} too small to read, such as "${small[0]!.name}": letters of ${letters.size} px, where ${letters.least} px is the least. The pictures they were compared with show how large they are meant to be.`] : []),
    ...lines.slice(0, MAX_COMPARISON_LINES),
  ];
}

/** Faults that came from an agent's own process, or null when they are not what the rules above produce. */
export function checkedGameDrawingFaults(value: unknown): GameDrawingFault[] | null {
  if (!Array.isArray(value) || value.length > GAME_DRAWING_MAX_FAULTS) return null;
  const faults: GameDrawingFault[] = [];
  for (const item of value as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object' || !name(item.name)) return null;
    if (item.kind === 'enlarged' || item.kind === 'stretched') {
      if (!pair(item.source, 65_536) || !pair(item.shown, 1_000_000_000) || !pair(item.scale, 10_000)) return null;
      faults.push({ kind: item.kind, name: item.name, source: item.source, shown: item.shown, scale: item.scale });
    } else if (item.kind === 'small-text') {
      if (!number(item.size, 10_000) || !number(item.least, 100) || (item.by !== undefined && !number(item.by, 100))) return null;
      faults.push({ kind: 'small-text', name: item.name, size: item.size, least: item.least, ...(item.by === undefined ? {} : { by: item.by }) });
    } else if (item.kind === 'font') {
      if (!name(item.font)) return null;
      faults.push({ kind: 'font', name: item.name, font: item.font });
    } else if (item.kind === 'missing-picture') faults.push({ kind: 'missing-picture', name: item.name });
    else if (item.kind === 'too-sharp' || item.kind === 'too-soft') {
      if (!number(item.share, 1)) return null;
      faults.push({ kind: item.kind, name: item.name, share: item.share });
    } else if (item.kind === 'size') {
      if (!pair(item.shown, 65_536) || !pair(item.wanted, 65_536)) return null;
      faults.push({ kind: 'size', name: item.name, shown: item.shown, wanted: item.wanted });
    } else if (item.kind === 'missing-part') {
      if (!number(item.share, 1)) return null;
      faults.push({ kind: 'missing-part', name: item.name, share: item.share });
    } else if (item.kind === 'colour') {
      if (!colour(item.shown) || !colour(item.wanted)) return null;
      faults.push({ kind: 'colour', name: item.name, shown: item.shown, wanted: item.wanted });
    }
    else return null;
  }
  return faults;
}

export type GameCloseupKind = 'panel' | 'button' | 'large-text' | 'small-text' | 'picture' | 'place';
/** A spot to look at up close. `at` is the middle of the cut-out, as parts of the page. */
export interface GameCloseup { kind: GameCloseupKind; name: string; at: [number, number] }

export const GAME_CLOSEUP_COUNT = 6;
/** Pixels of the screenshot in one cut-out, shown at their own size: blur is only visible unscaled. */
export const GAME_CLOSEUP_SIZE = { width: 380, height: 240 } as const;

/**
 * The spots that show whether the material matches: a panel's corner, the main button, the largest
 * and smallest text, then what was measured as wrong and the largest pictures. Without a measured
 * drawing (another engine) the screen is covered evenly.
 */
export function gameCloseups(drawing: GameDrawing | null, page: { width: number; height: number }): GameCloseup[] {
  const spots: GameCloseup[] = [];
  const half: [number, number] = [GAME_CLOSEUP_SIZE.width / 2 / page.width, GAME_CLOSEUP_SIZE.height / 2 / page.height];
  const add = (kind: GameCloseupKind, title: string, at: [number, number]) => {
    const inside = at.map((value, i) => Math.min(Math.max(value, Math.min(0.5, half[i]!)), Math.max(0.5, 1 - half[i]!))) as [number, number];
    const near = spots.some(spot => Math.abs(spot.at[0] - inside[0]) < half[0] && Math.abs(spot.at[1] - inside[1]) < half[1]);
    if (!near && spots.length < GAME_CLOSEUP_COUNT) spots.push({ kind, name: title, at: inside });
  };
  const middle = ({ box }: GameDrawnItem): [number, number] => [box[0] + box[2] / 2, box[1] + box[3] / 2];
  const pictures = (drawing?.items ?? []).filter(item => item.kind === 'picture' && !item.soft).sort((a, b) => area(b) - area(a));
  const texts = (drawing?.items ?? []).filter(item => item.kind === 'text').sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const panel = pictures.find(item => area(item) >= 0.04 && area(item) < BACKDROP);
  // Its corner sits a quarter into the cut-out, so both edges and the inside show.
  if (panel) add('panel', panel.name, [panel.box[0] + half[0] / 2, panel.box[1] + half[1] / 2]);
  const pressable = pictures.filter(item => item.pressable && area(item) < 0.15 && item !== panel);
  const button = pressable.find(item => item.box[2] * page.width > item.box[3] * page.height * 1.5) ?? pressable[0];
  if (button) add('button', button.name, middle(button));
  if (texts[0]) add('large-text', texts[0].name, middle(texts[0]));
  if (texts.length > 1) add('small-text', texts.at(-1)!.name, middle(texts.at(-1)!));
  const wrong = new Set((drawing ? gameDrawingFaults(drawing) : []).map(fault => fault.name));
  for (const item of [...pictures.filter(entry => wrong.has(entry.name)), ...pictures.filter(entry => area(entry) < 0.4)]) add('picture', item.name, middle(item));
  if (!drawing) for (const y of [0.2, 0.5, 0.8]) for (const x of [0.25, 0.75]) add('place', '', [x, y]);
  return spots;
}
