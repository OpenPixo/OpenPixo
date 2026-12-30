// @vitest-environment jsdom
// Somebody plays, sees what is wrong and has no word for it. One press holds the picture of this moment, they draw on it, write
// what they want below it and send. The game they come back to is the one they left.
import { act, cleanup, createEvent, fireEvent, screen } from '@testing-library/react';
import { installMockOpenPixoHost } from '@openpixo/host/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pointInPicture, strokePath } from '../../../src/components/game/game-mark';
import { gameStatus, renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', () => ({ listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })) }));
vi.mock('../../../src/providers/publish', () => ({ fetchProjectEngine: vi.fn(async () => 'phaser') }));

/** The desktop's picture of the whole window: 1.5 times its size on this screen. */
const PAGE = 'data:image/png;base64,page', CUT = 'data:image/png;base64,cut';
const WEB = { status: 'running', engine: 'phaser', url: 'http://127.0.0.1:5173/' };
const CHECKED = { status: 'passed', steps: [], missingTools: [], screenshots: [{ ref: 'shots/last.png' }], picture: { ref: 'shots/last.png' } };
let run: object, checked: object | null, uploads: File[], folders: string[], uploadFails: boolean;
let page: ReturnType<typeof vi.fn>, drawn: unknown[][], restoreHost: () => void;

const flush = async () => { for (let turn = 0; turn < 4; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); };
const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
const button = () => screen.queryByRole('button', { name: 'Show the AI' });
const frame = () => screen.getByTestId('panel-game-frame') as HTMLIFrameElement;
const words = () => screen.getByRole('textbox', { name: 'What should change' }) as HTMLTextAreaElement;
const picture = () => screen.getByRole('img', { name: 'Picture of the game. You can draw on it with the mouse' });
const sheet = () => screen.queryByRole('form', { name: 'Show the AI' });
const lines = () => [...picture().querySelectorAll('[data-part="line"] path')].map((path) => path.getAttribute('d'));
const press = async (detail = 1) => { button()!.focus(); fireEvent.click(button()!, { detail }); await flush(); };
/** jsdom's pointer events carry no place of their own. */
function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', clientX: number, clientY: number) {
  const event = createEvent[type](picture(), { button: 0 });
  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY }, button: { value: 0 }, pointerId: { value: 1 } });
  fireEvent(picture(), event);
}
const draw = (...points: [number, number][]) => { pointer('pointerDown', ...points[0]!); for (const point of points.slice(1)) pointer('pointerMove', ...point); pointer('pointerUp', ...points.at(-1)!); };
async function show(props: Partial<GameViewProps> = {}, locale: 'en' | 'zh-CN' = 'en') {
  const onShowAi = vi.fn();
  const view = renderGameView({ onShowAi, ...props }, locale);
  await flush();
  return { ...view, onShowAi };
}

beforeEach(() => {
  run = WEB; checked = null; uploads = []; folders = []; uploadFails = false; drawn = [];
  page = vi.fn(async () => ({ ok: true, dataUrl: PAGE, w: 1536, h: 1152 }));
  restoreHost = installMockOpenPixoHost({ host: { capture: { page } } as never });
  vi.stubGlobal('Image', class {
    onload?: () => void; naturalWidth = 1536; naturalHeight = 1152;
    set src(_: string) { setTimeout(() => this.onload?.()); }
  });
  vi.stubGlobal('Path2D', class { constructor(readonly d: string) {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: (...args: unknown[]) => drawn.push(args.slice(1)), stroke: (line: { d: string }) => drawn.push(['line', line.d]) }) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(CUT);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    if (this.matches('iframe')) return box(400, 100, 600, 500);
    return this.matches('svg[role="img"]') ? box(0, 0, 900, 750) : box(0, 0, 1024, 768);
  });
  vi.stubGlobal('fetch', routeFetch((path, method, init) => {
    if (path.endsWith('/game/run')) return Response.json(run);
    if (path.endsWith('/game/verify/latest')) return Response.json(checked);
    if (!path.endsWith('/upload') || method !== 'POST') return undefined;
    const file = (init!.body as FormData).get('files') as File;
    uploads.push(file); folders.push(String((init?.body as FormData).get('dir')));
    if (uploadFails) return Response.json({ error: 'disk full' }, { status: 500 });
    return Response.json({ files: [{ name: file.name, path: file.name, size: 3, originalName: file.name }] });
  }));
});
afterEach(() => { cleanup(); restoreHost(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the button', () => {
  it('is there wherever the stage shows the game', async () => {
    await show();
    expect(button()!.title).toContain('Circle what is wrong');
    cleanup();
    await show({}, 'zh-CN');
    expect(screen.getByRole('button', { name: '指给 AI 看' })).toBeTruthy();
    cleanup();
    checked = CHECKED;
    for (const other of [{ status: 'idle' }, { status: 'running', engine: 'godot' }]) {
      run = other;
      await show();
      expect(button(), JSON.stringify(other)).toBeTruthy();
      cleanup();
    }
  });

  it('is not there without a picture, a plan to build, or the right to write', async () => {
    run = { status: 'idle' };
    await show();
    expect(button()).toBeNull();
    cleanup();
    run = WEB;
    for (const props of [{ notYet: 'planning' }, { viewerOnly: true }, { onShowAi: undefined }] as Partial<GameViewProps>[]) {
      await show(props);
      expect(button(), JSON.stringify(props)).toBeNull();
      cleanup();
    }
  });

  // A browser cannot see into the running game, but the last check's picture is a file like any other.
  it('is only there for a finished picture in a browser', async () => {
    restoreHost();
    await show();
    expect(button()).toBeNull();
    cleanup();
    run = { status: 'idle' }; checked = CHECKED;
    await show();
    await press();
    expect(sheet()!.textContent).toContain('This is the latest picture.');
    expect(picture().querySelector('image')!.getAttribute('href')).toContain('shots/last.png');
  });
});

describe('the picture', () => {
  it('is cut out of the window as large as the screen shows it', async () => {
    vi.stubGlobal('innerWidth', 1024);
    await show();
    await press();
    expect(page).toHaveBeenCalledOnce();
    // 1536 pixels for a window of 1024: 1.5 each, also when it is the window that is zoomed.
    expect(drawn).toEqual([[600, 150, 900, 750, 0, 0, 900, 750]]);
    expect(picture().querySelector('image')!.getAttribute('href')).toBe(CUT);
  });

  it('has nothing of ours in it, and we are back afterwards', async () => {
    const toast = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'pixo-toast' }));
    let seen: string[] = [];
    page.mockImplementation(async () => { seen = [toast.style.visibility, screen.getByTestId('panel-game-stage').dataset.bare ?? '']; return { ok: true, dataUrl: PAGE, w: 1536, h: 1152 }; });
    await show();
    await press();
    expect(seen).toEqual(['hidden', 'true']);
    expect([toast.style.visibility, screen.getByTestId('panel-game-stage').dataset.bare]).toEqual(['', undefined]);
    toast.remove();
  });

  it('that could not be taken leaves the game as it is and says so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    page.mockResolvedValue({ ok: false, reason: 'no window' });
    await show();
    await press();
    expect(sheet()).toBeNull();
    expect(gameStatus()).toContain('No picture was taken. Press it again');
    page.mockResolvedValue({ ok: true, dataUrl: PAGE, w: 1536, h: 1152 });
    await press();
    expect(sheet()).toBeTruthy();
    expect(gameStatus()).not.toContain('No picture');
  });
});

describe('drawing and sending', () => {
  it('sends the picture with the line in it and the words, and the game goes on where it was', async () => {
    const { onShowAi } = await show();
    const played = frame(), told: string[] = [];
    vi.spyOn(played.contentWindow!, 'postMessage').mockImplementation(((message: { openpixo: string }) => { told.push(message.openpixo); }) as never);
    await press();
    expect(frame()).toBe(played);
    expect(screen.getByTestId('panel-game-stage').dataset.covered).toBe('true');
    expect(told).toEqual(['hold']);
    // The cursor waits in the words, also after a line was drawn.
    expect(document.activeElement).toBe(words());
    const send = screen.getByRole('button', { name: 'Send to the AI' }) as HTMLButtonElement;
    draw([90, 75], [180, 75], [180, 150]);
    expect(document.activeElement).toBe(words());
    expect(send.disabled).toBe(true);
    fireEvent.change(words(), { target: { value: ' lower, please ' } });
    fireEvent.click(send);
    await flush();
    expect(uploads.map((file) => [file.name.replace(/\d/gu, '0'), file.type])).toEqual([['marked-game-00000000-000000.png', 'image/png']]);
    // Beside the game's files, not between them.
    expect(folders).toEqual(['screenshots']);
    // The rim first, the red line on top of it.
    const line = ['line', 'M90 75Q180 75 180 112.5L180 150'];
    expect(drawn.slice(-3)).toEqual([[0, 0, 900, 750], line, line]);
    expect(onShowAi).toHaveBeenCalledOnce();
    expect(onShowAi).toHaveBeenCalledWith('lower, please', [expect.objectContaining({ path: uploads[0]!.name, kind: 'image' })]);
    expect(sheet()).toBeNull();
    expect(frame()).toBe(played);
    expect(document.activeElement).toBe(played);
    expect(told).toEqual(['hold', 'free']);
  });

  it('takes a picture without a line too, and names it for what it is', async () => {
    const { onShowAi } = await show();
    await press();
    fireEvent.change(words(), { target: { value: 'Brighter' } });
    fireEvent.keyDown(words(), { key: 'Enter' });
    await flush();
    expect(uploads[0]!.name).toMatch(/^shown-game-/u);
    expect(onShowAi).toHaveBeenCalledOnce();
  });

  it('takes the last line back, by button and by Ctrl+Z while nothing is written', async () => {
    await show();
    await press();
    const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    draw([10, 10], [20, 20]); draw([30, 30]); draw([50, 50], [60, 60]);
    expect(lines()).toEqual(['M10 10L20 20', 'M30 30h.01', 'M50 50L60 60']);
    fireEvent.click(undo);
    expect(lines()).toEqual(['M10 10L20 20', 'M30 30h.01']);
    fireEvent.keyDown(words(), { key: 'z', ctrlKey: true });
    expect(lines()).toEqual(['M10 10L20 20']);
    // From then on it belongs to the words.
    fireEvent.change(words(), { target: { value: 'low' } });
    fireEvent.keyDown(words(), { key: 'z', ctrlKey: true });
    expect(lines()).toHaveLength(1);
  });

  it('goes away with Esc, Cancel or the button, and sends nothing', async () => {
    const { onShowAi } = await show();
    const ways = [() => fireEvent.keyDown(words(), { key: 'Escape' }), () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })), () => fireEvent.click(button()!, { detail: 1 })];
    for (const leave of ways) {
      await press();
      draw([10, 10], [20, 20]);
      leave();
      await flush();
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(frame());
    }
    // With the keyboard they stand where they were.
    await press(0);
    fireEvent.keyDown(words(), { key: 'Escape' });
    await flush();
    expect(document.activeElement).toBe(button());
    await press();
    expect(lines()).toEqual([]);
    expect([uploads.length, onShowAi.mock.calls.length]).toEqual([0, 0]);
  });

  // Enter picks a word from the list and Esc closes the list.
  it('leaves Enter and Esc to Chinese that is being typed, and Shift+Enter to a new line', async () => {
    const { onShowAi } = await show();
    await press();
    fireEvent.change(words(), { target: { value: '往下' } });
    for (const key of ['Enter', 'Escape']) fireEvent.keyDown(words(), { key, isComposing: true });
    fireEvent.keyDown(words(), { key: 'Enter', shiftKey: true });
    await flush();
    expect(sheet()).toBeTruthy();
    expect(onShowAi).not.toHaveBeenCalled();
  });

  it('keeps the drawing and the words when the picture could not be saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    uploadFails = true;
    const { onShowAi } = await show();
    await press();
    draw([10, 10], [20, 20]);
    fireEvent.change(words(), { target: { value: 'lower' } });
    fireEvent.keyDown(words(), { key: 'Enter' });
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Your drawing and your words are still here');
    expect([lines(), words().value, onShowAi.mock.calls.length]).toEqual([['M10 10L20 20'], 'lower', 0]);
    uploadFails = false;
    fireEvent.keyDown(words(), { key: 'Enter' });
    await flush();
    expect(onShowAi).toHaveBeenCalledOnce();
  });
});

describe('the line', () => {
  it('goes through the middles of its points', () => {
    expect(strokePath([])).toBe('');
    expect(strokePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toBe('M0 0Q10 0 10 5Q10 10 5 10L0 10');
  });

  it('stays under the mouse in a box of another shape', () => {
    const picture = { width: 1600, height: 900 };
    // Bars above and below, then at the sides.
    expect(pointInPicture({ clientX: 110, clientY: 370 }, { left: 10, top: 20, width: 800, height: 700 }, picture)).toEqual({ x: 200, y: 450 });
    expect(pointInPicture({ clientX: 210, clientY: 20 }, { left: 10, top: 20, width: 1200, height: 450 }, picture)).toEqual({ x: 0, y: 0 });
  });
});
