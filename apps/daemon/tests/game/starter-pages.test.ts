import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/*
 * Three finished games, 2026-12-30: a page that opened took the press the player was just making. A pick was made by the
 * key in use, and a result was gone 0.4 s after the last life. The real engines are asked in templates-godot.test.ts and,
 * for Phaser, by hand: the repository does not install Phaser, so this drives the starter's file with the few calls
 * Phaser makes to each scene.
 */
const templates = path.resolve(import.meta.dirname, '../../../../game-templates');
const read = async (file: string) => (await readFile(path.join(templates, file), 'utf8')).replaceAll('\r\n', '\n');
const PHASER = `
export class InputPlugin {
  constructor(scene) { this.scene = scene; this.heard = []; }
  start() {}
  isActive() { return !this.scene.paused; }
  hitTestPointer() { return this.scene.covers ? [{}] : []; }
  update(type, pointers) { this.heard.push(...pointers.map(() => type === 0 ? 'click' : 'let go')); return this.scene.covers; }
}
export class KeyboardPlugin {
  constructor(input) { this.sceneInputPlugin = input; this.manager = input.scene.game.keyboard; this.keys = {}; }
  isActive() { return this.sceneInputPlugin.isActive(); }
  update() { for (const { type, code } of this.manager.queue) this.sceneInputPlugin.heard.push(type === 'keydown' ? code : code + ' up'); }
}
export default { Input: { InputPlugin, Keyboard: { KeyboardPlugin } }, Scenes: { Events: { SHUTDOWN: 'shutdown', RENDER: 'render' } } };
`;
class KeyboardEvent extends Event {
  constructor(type: string, readonly code: string, readonly repeat = false) { super(type); }
  get keyCode() { return this.code.charCodeAt(3); }
}
interface Key { isDown: boolean; isUp: boolean }
interface FakeScene { game: Game; paused: boolean; covers: boolean; heard: string[]; keys: Record<number, Key>; events: { once(name: string, then: () => void): void; emit(name: string): void }; stop(): void }

let dir: string, browser: EventTarget, pageOpens: (scene: unknown) => void, game: Game;

/** The part of Phaser's loop that matters here: a press is heard in the next frame, and a scene it launches starts one later. */
class Game {
  loop = { frame: 0 }; keyboard = { queue: [] as KeyboardEvent[] }; scenes: Array<FakeScene & { step(): void; point(type: number): boolean }> = [];
  constructor(private phaser: { InputPlugin: new (scene: unknown) => any; KeyboardPlugin: new (input: unknown) => any }) {}
  open(covers = false): FakeScene {
    const waiting = new Map<string, Array<() => void>>();
    const scene = { game: this, paused: false, covers, events: { once: (name: string, then: () => void) => { waiting.set(name, [...waiting.get(name) ?? [], then]); },
      emit: (name: string) => { const all = waiting.get(name) ?? []; waiting.delete(name); for (const then of all) then(); } } } as any;
    const input = new this.phaser.InputPlugin(scene), keyboard = new this.phaser.KeyboardPlugin(input);
    Object.assign(scene, { input, heard: input.heard, keys: keyboard.keys, step: () => { if (!scene.paused) keyboard.update(); }, point: (type: number) => input.update(type, [{ id: 0 }]),
      stop: () => { this.scenes = this.scenes.filter(one => one !== scene); scene.events.emit('shutdown'); } });
    this.wait(16); this.scenes.unshift(scene); input.start();
    return scene;
  }
  wait(ms: number) {
    for (let left = ms; left > 0; left -= 16) {
      vi.advanceTimersByTime(16); this.loop.frame++;
      for (const scene of [...this.scenes]) scene.step();
      this.keyboard.queue = [];
      for (const scene of this.scenes) scene.events.emit('render');
    }
  }
  key(type: 'keydown' | 'keyup', code: string, repeat = false) {
    const event = new KeyboardEvent(type, code, repeat); browser.dispatchEvent(event); this.keyboard.queue.push(event); this.wait(16);
  }
  press(code: string) { this.key('keydown', code); this.wait(48); this.key('keyup', code); }
  click(x = 100, dragged = () => {}) {
    for (const [type, code] of [['pointerdown', 0], ['pointerup', 2]] as const) {
      browser.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: 100 }));
      for (const scene of this.scenes) if (scene.point(code)) break;
      dragged(); this.wait(48);
    }
  }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout'] });
  browser = new EventTarget(); vi.stubGlobal('window', browser); vi.stubGlobal('KeyboardEvent', KeyboardEvent);
  dir = await mkdtemp(path.join(tmpdir(), 'pixo-pages-'));
  await mkdir(path.join(dir, 'node_modules/phaser'), { recursive: true });
  await writeFile(path.join(dir, 'node_modules/phaser/package.json'), '{"name":"phaser","type":"module","exports":"./index.js"}');
  await writeFile(path.join(dir, 'node_modules/phaser/index.js'), PHASER);
  await cp(path.join(templates, 'phaser3-vite/files/src/pages.ts'), path.join(dir, 'pages.ts'));
  game = new Game(await import(pathToFileURL(path.join(dir, 'node_modules/phaser/index.js')).href));
  ({ pageOpens } = await import(pathToFileURL(path.join(dir, 'pages.ts')).href));
});
afterEach(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); await rm(dir, { recursive: true, force: true }); });

/** Somebody has played for a while. */
function play() { const scene = game.open(); game.press('KeyA'); game.wait(1000); scene.heard.length = 0; return scene; }

it('a page that comes up on its own hears nothing until the player has seen it', () => {
  play();
  const page = game.open(true);
  game.wait(100); game.press('KeyJ'); game.click();
  game.wait(100); game.press('Space');
  expect(page.heard).toEqual([]);
  game.wait(200); game.press('Space'); game.click();
  expect(page.heard).toEqual(['Space', 'Space up', 'click', 'let go']);
});

it('a press from before the page is not for it, and the key still counts as down', () => {
  play();
  game.key('keydown', 'KeyD'); game.wait(300);
  const page = game.open(), key = page.keys['D'.charCodeAt(0)] = { isDown: false, isUp: true };
  game.wait(1000); game.key('keydown', 'KeyD', true);
  expect(page.heard).toEqual([]); expect(key).toEqual({ isDown: true, isUp: false });
  game.key('keyup', 'KeyD');
  expect(page.heard).toEqual([]); expect(key).toEqual({ isDown: false, isUp: true });
  game.press('KeyD');
  expect(page.heard).toEqual(['KeyD', 'KeyD up']);
});

it('a click that the page does not hear is not for the game below it either', () => {
  const below = play();
  const page = game.open(true);
  game.wait(100); game.click();
  expect([page.heard, below.heard]).toEqual([[], []]);
});

it('something dragged from one scene to another still arrives', () => {
  const field = play();
  game.press('Enter'); game.wait(600);
  const shelf = game.open(true); game.wait(600);
  game.click(100, () => { shelf.covers = false; });
  expect([shelf.heard, field.heard.slice(-1)]).toEqual([['click', 'let go'], ['let go']]);
});

it('a page the player opened answers at once, also from page to page with the same key', () => {
  play();
  game.key('keydown', 'Enter'); const first = game.open(); game.key('keyup', 'Enter');
  game.wait(100); game.key('keydown', 'Enter'); expect(first.heard).toEqual(['Enter']);
  first.stop(); const second = game.open(); game.key('keyup', 'Enter');
  game.wait(100); game.press('Enter'); expect(second.heard).toEqual(['Enter', 'Enter up']);
});

it('a page that one of a run of blows opened waits too', () => {
  play();
  game.press('KeyJ'); game.wait(100); game.key('keydown', 'KeyJ');
  const page = game.open(); game.key('keyup', 'KeyJ');
  game.wait(100); game.press('KeyJ'); expect(page.heard).toEqual([]);
  game.wait(500); game.press('KeyJ'); expect(page.heard).toEqual(['KeyJ', 'KeyJ up']);
});

it('the game hears the player at once after the page, after a restart and at the very start', () => {
  const title = game.open(); game.press('Enter'); expect(title.heard).toEqual(['Enter', 'Enter up']);
  const scene = play(); scene.paused = true;
  const page = game.open(); game.wait(600); game.press('Digit1'); page.stop(); scene.paused = false;
  game.press('Space'); expect(scene.heard).toEqual(['Space', 'Space up']);
});

it('a step just before the page comes up did not ask for it', () => {
  play();
  game.key('keydown', 'KeyD');
  const page = game.open(); game.key('keyup', 'KeyD');
  game.wait(100); game.press('Enter'); expect(page.heard).toEqual([]);
});

it('a page inside a running scene says so itself', () => {
  const scene = play();
  game.key('keydown', 'KeyJ'); game.key('keyup', 'KeyJ'); scene.heard.length = 0;
  pageOpens(scene);
  game.wait(200); game.press('Digit1'); expect(scene.heard).toEqual([]);
  game.wait(400); game.press('Digit1'); expect(scene.heard).toEqual(['Digit1', 'Digit1 up']);
});

it('is in the starters where agents do not drop it: before the game, and with one text', async () => {
  for (const id of ['phaser3-vite', 'phaser3-survivors']) {
    expect(await read(`${id}/files/index.html`)).toContain('<script type="module" src="/src/pages.ts"></script><script type="module" src="/src/main.ts"></script>');
    expect(await read(`${id}/files/src/pages.ts`)).toBe(await read('phaser3-vite/files/src/pages.ts'));
  }
  for (const id of ['godot4-2d', 'godot4-3d', 'godot4-story']) {
    expect(await read(`${id}/files/project.godot`)).toContain('Pages="*res://ui/pages.gd"');
    expect(await read(`${id}/files/ui/pages.gd`)).toBe(await read('godot4-2d/files/ui/pages.gd'));
  }
});
