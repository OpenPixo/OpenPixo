import { gameMarkFileName } from '@openpixo/contracts';
import { captureHostPage } from '@openpixo/host';

/**
 * The picture a user draws on to show the AI what they mean (`GameMark.tsx`): taking it off the stage, the line of the pen, and
 * the file that goes into the chat. Points are in the picture's own pixels, so the line stays where it was drawn when the panel
 * changes its size.
 */
export interface GamePicture { src: string; width: number; height: number }
export interface Point { x: number; y: number }
export type Stroke = readonly Point[];

/** Small writing in the game stays readable, and the file goes up at once. */
const LONGEST_SIDE = 1600;
/** On any game: the red shows on calm colours, the rim on a red or a busy one. */
export const PEN = { line: '#ff2323', rim: '#ffffff' } as const;

export function penWidths({ width, height }: Pick<GamePicture, 'width' | 'height'>): { line: number; rim: number } {
  const line = Math.max(3, Math.max(width, height) / 170);
  return { line, rim: line * 1.9 };
}

const at = ({ x, y }: Point) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;

/** Curves through the middles of its points: a mouse reports corners, a hand draws none. One point is a dot. */
export function strokePath(stroke: Stroke): string {
  const [first] = stroke, last = stroke[stroke.length - 1];
  if (!first || !last) return '';
  if (stroke.length === 1) return `M${at(first)}h.01`;
  const curves = stroke.slice(1, -1).map((point, index) => {
    const next = stroke[index + 2]!;
    return `Q${at(point)} ${at({ x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 })}`;
  });
  return `M${at(first)}${curves.join('')}L${at(last)}`;
}

/** From the screen into a picture that is shown whole in the middle of its box. */
export function pointInPicture(point: { clientX: number; clientY: number }, box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, picture: Pick<GamePicture, 'width' | 'height'>): Point {
  const scale = Math.min(box.width / picture.width, box.height / picture.height) || 1;
  return {
    x: (point.clientX - box.left - (box.width - picture.width * scale) / 2) / scale,
    y: (point.clientY - box.top - (box.height - picture.height * scale) / 2) / scale,
  };
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The picture did not load'));
    image.src = src;
  });
}

function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const context = element.getContext('2d');
  if (!context) throw new Error('No canvas');
  return [element, context];
}

/** What of the game is in view: tall notices above it can push its foot out of the panel. */
function inView(frame: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const { left, top, right, bottom } = frame.getBoundingClientRect();
  const view = { left, top, right, bottom };
  for (let box = frame.parentElement; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflow === 'visible') continue;
    const around = box.getBoundingClientRect();
    view.left = Math.max(view.left, around.left);
    view.top = Math.max(view.top, around.top);
    view.right = Math.min(view.right, around.right);
    view.bottom = Math.min(view.bottom, around.bottom);
  }
  return view;
}

const painted = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/**
 * The running game as it is on the screen this moment. It belongs to another origin, so only the desktop can take its picture.
 * It takes the whole window and the game is cut out here: the window can be zoomed (Ctrl +) and the screen scaled, and its real
 * size next to the window's says by how much. A note of ours that happens to lie over the game is out of the way meanwhile.
 */
export async function takeGamePicture(frame: HTMLElement): Promise<GamePicture> {
  const notes = [...document.querySelectorAll<HTMLElement>('.pixo-toast')];
  for (const note of notes) note.style.visibility = 'hidden';
  try {
    await painted();
    const view = inView(frame);
    const taken = await captureHostPage();
    if (!taken.ok) throw new Error(taken.reason);
    const page = await load(taken.dataUrl);
    const scale = page.naturalWidth / window.innerWidth;
    const left = Math.round(view.left * scale), top = Math.round(view.top * scale);
    const wide = Math.round(view.right * scale) - left, high = Math.round(view.bottom * scale) - top;
    if (!(wide > 0 && high > 0)) throw new Error('The game is out of view');
    const { width, height } = fitted(wide, high);
    const [cut, context] = canvas(width, height);
    context.drawImage(page, left, top, wide, high, 0, 0, width, height);
    return { src: cut.toDataURL('image/png'), width, height };
  } finally {
    for (const note of notes) note.style.visibility = '';
  }
}

/** A picture of the game that the stage already shows. */
export async function shownGamePicture(src: string): Promise<GamePicture> {
  const image = await load(src);
  return { src, ...fitted(image.naturalWidth, image.naturalHeight) };
}

/** The picture with the user's line in it. Its name tells the AI which of the two is the game. */
export async function markedPictureFile(picture: GamePicture, strokes: readonly Stroke[]): Promise<File> {
  const [sheet, context] = canvas(picture.width, picture.height);
  context.drawImage(await load(picture.src), 0, 0, picture.width, picture.height);
  context.lineCap = context.lineJoin = 'round';
  const widths = penWidths(picture), lines = strokes.map((stroke) => new Path2D(strokePath(stroke)));
  for (const part of ['rim', 'line'] as const) {
    context.strokeStyle = PEN[part];
    context.lineWidth = widths[part];
    for (const line of lines) context.stroke(line);
  }
  const blob = await new Promise<Blob | null>((resolve) => sheet.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture could not be saved');
  return new File([blob], gameMarkFileName(strokes.length > 0), { type: 'image/png' });
}
