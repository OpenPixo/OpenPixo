import Phaser from 'phaser';

/**
 * Nobody answers a page they have not seen. `index.html` loads this before the game, so every scene has it by itself:
 *
 * - A scene that comes up on its own, such as a pick, a level-up or a result, hears no key, click or touch until it has
 *   been on the screen for SEEN_MS. The finger that was still busy with the game chooses nothing.
 * - A scene the player opened with a press, such as a pause or a shop, hears the next press at once. Only when that press
 *   was one of a run, like blow after blow, it waits too.
 * - No scene hears a press that began before it was there, not even its repeats and its release. The key still counts as
 *   down, so whoever holds a direction goes on walking.
 *
 * Only a page that comes up inside a running scene has to say so: `pageOpens(this)`.
 */

/** A person needs about 0.25 s to see a new picture, and 0.2 s more to stop a finger that is on its way. */
const SEEN_MS = 500;
/** Presses closer together than this, in pixels of the browser page, are at the same place. */
const SAME_PLACE = 40;
/** Keys that steer. Nobody opens a page with them, but one of them is often pressed just as a page comes up. */
const STEERS = /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/;
/** A press is heard in one frame, and the scene it opens starts in the next one or two. */
const ANSWER_FRAMES = 2;

type Input = Phaser.Input.InputPlugin;
interface Press { at: number; x: number; y: number; oneOfRun: boolean; opened?: boolean }
/** `held` are the keys whose press the page heard. */
interface Page { hearsFrom: number; held: Set<number>; closedIn: number }

const pages = new WeakMap<Input, Page>();
const presses = new Map<string, Press>();
/** When each key and pointer that a scene was told of went down. */
const began = new Map<number, number>();
let last: { press: Press; frame: number } | undefined;
let game: Phaser.Game | undefined;

function remember(event: KeyboardEvent | PointerEvent) {
  const key = event instanceof KeyboardEvent, id = key ? event.code : 'pointer', before = presses.get(id);
  if (key && event.repeat) return;
  const at = performance.now(), x = key ? 0 : event.clientX, y = key ? 0 : event.clientY;
  // Whoever goes from page to page with the same key is not striking.
  const oneOfRun = !!before && !before.opened && at - before.at < SEEN_MS && Math.hypot(x - before.x, y - before.y) < SAME_PLACE;
  const press = event.type === 'pointerup' && before ? before : { at, x, y, oneOfRun };
  presses.set(id, press);
  if (!STEERS.test(id)) last = { press, frame: game?.loop.frame ?? 0 };
}
// A button may answer when it is let go.
for (const type of ['keydown', 'pointerdown', 'pointerup'] as const) window.addEventListener(type, remember, true);

/** Call this when a page comes up inside a running scene, such as a level-up over the game. A scene of its own needs no call. */
export function pageOpens(scene: Phaser.Scene) {
  const page = pages.get(scene.input);
  if (!page) return;
  const wait = () => { page.hearsFrom = performance.now() + SEEN_MS; };
  page.held.clear();
  wait();
  // Loading and building take time. What counts is when the player can see it.
  scene.events.once(Phaser.Scenes.Events.RENDER, wait);
}

function sceneStarts(input: Input) {
  const { scene } = input, { loop } = scene.game, before = pages.get(input);
  const page: Page = { hearsFrom: performance.now(), held: new Set(), closedIn: -9 };
  ({ game } = scene); pages.set(input, page);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { page.closedIn = loop.frame; });
  // Before the first press of all nobody is in the middle of anything, and a scene that only starts again is not new.
  if (!presses.size || (before && loop.frame - before.closedIn <= 1)) return;
  if (!last || last.press.oneOfRun || loop.frame - last.frame > ANSWER_FRAMES) { pageOpens(scene); return; }
  // What this scene opens in turn answers the same press.
  last.press.opened = true; last.frame = loop.frame;
}

/** Whether the scene hears this press, the repeat of a press, or its release. */
function hears(page: Page, id: number, what: 'down' | 'again' | 'up') {
  if (what === 'again') return page.held.has(id);
  if (what === 'down') began.set(id, performance.now());
  // A drag may begin on one scene and end on another. So a release counts where its press would have counted.
  const counts = (began.get(id) ?? Infinity) >= page.hearsFrom;
  if (what === 'down' && counts) page.held.add(id); else page.held.delete(id);
  return counts;
}

// Phaser calls these three for each scene. They are not in its types.
const pointers = Phaser.Input.InputPlugin.prototype as unknown as { start(): void; update(type: number, touched: Phaser.Input.Pointer[]): boolean };
const keyboards = Phaser.Input.Keyboard.KeyboardPlugin.prototype as unknown as { update(): void };
type Queue = { queue: KeyboardEvent[] };
const { start, update } = pointers, { update: updateKeys } = keyboards;

pointers.start = function (this: Input) { start.call(this); sceneStarts(this); };

pointers.update = function (this: Input, type, touched) {
  const page = pages.get(this), what = [0, 3].includes(type) ? 'down' : [2, 5, 7].includes(type) ? 'up' : undefined; // Of the mouse and of a finger.
  if (!page || !what || !this.isActive()) return update.call(this, type, touched);
  const heard = touched.filter(pointer => hears(page, -1 - pointer.id, what));
  const taken = heard.length > 0 && update.call(this, type, heard);
  // A button that does not hear a press still keeps it from the scene below.
  return taken || touched.some(pointer => !heard.includes(pointer) && this.hitTestPointer(pointer).length > 0);
};

keyboards.update = function (this: Phaser.Input.Keyboard.KeyboardPlugin) {
  const { keys } = this, manager = this.manager as unknown as Queue, { queue } = manager, page = pages.get(this.sceneInputPlugin);
  if (!page || !queue.length || !this.isActive()) return updateKeys.call(this);
  manager.queue = queue.filter(({ type, keyCode, repeat }) => {
    const down = type === 'keydown', heard = hears(page, keyCode, down ? repeat ? 'again' : 'down' : 'up'), key = keys[keyCode];
    if (!heard && key) { key.isDown = down; key.isUp = !down; }
    return heard;
  });
  try { updateKeys.call(this); } finally { manager.queue = queue; }
};
