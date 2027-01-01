import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { LIVE_PAGE, liveViteConfig } from '../../src/game/live-page.js';
import { GameRunManager } from '../../src/game/run.js';

// 2026-12-30: a first-time user played a game while the AI was still building it. Vite loaded the page again with every
// file the AI saved, so the game started over under their hands, without a word.

const STARTER = 'vite --configLoader native --host 127.0.0.1';
const templates = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));
/** The Vite this repository tests with. The starters ask for the same major version. */
const vite = path.dirname(createRequire(createRequire(import.meta.url).resolve('vitest/package.json')).resolve('vite/package.json'));

let root: string, game: string, data: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-live-page-'));
  game = path.join(root, 'game'); data = path.join(root, 'data');
  await Promise.all([mkdir(path.join(game, 'node_modules'), { recursive: true }), mkdir(data)]);
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const installVite = async (version: string) => {
  await mkdir(path.join(game, 'node_modules', 'vite'), { recursive: true });
  await writeFile(path.join(game, 'node_modules', 'vite', 'package.json'), JSON.stringify({ name: 'vite', version }));
};

describe('which games get a page that waits for its player', () => {
  it('is every starter, and the settings stay out of its folder', async () => {
    await installVite('7.1.12');
    for (const id of await readdir(templates)) {
      const manifest = await readFile(path.join(templates, id, 'files', 'package.json'), 'utf8').catch(() => null);
      if (!manifest) continue;
      const { scripts: { dev }, devDependencies } = JSON.parse(manifest);
      expect(devDependencies.vite, id).toMatch(/^7\./u);
      const config = await liveViteConfig(game, dev, data);
      expect(config, id).toBe(path.join(data, 'game-run', 'vite.config.mjs').replaceAll('\\', '/'));
    }
    expect(await readdir(game)).toEqual(['node_modules']);
    expect(await readdir(path.join(data, 'game-run'))).toEqual(['vite.config.mjs']);
  });

  it.each(['vite', 'vite dev --port 3000 --open', 'npx vite serve --host', 'node log.js dev & vite --host=0.0.0.0'])('is a plain dev server: %s', async script => {
    await installVite('7.0.0');
    expect(await liveViteConfig(game, script, data)).toBeTruthy();
  });

  it.each(['', 'vite build', 'vite preview --host 127.0.0.1', 'vite app', 'vite --config vite/config.dev.mjs', 'vite -c other.mjs', 'vite --mode test',
    'vite --host 127.0.0.1 app', 'next dev', 'webpack serve', 'node vite.js'])('is none that says more than that, or something else: %s', async script => {
    await installVite('7.1.12');
    expect(await liveViteConfig(game, script, data)).toBeNull();
  });

  it('is none with settings of its own, another Vite, or a data folder a shell could misread', async () => {
    expect(await liveViteConfig(game, STARTER, data)).toBeNull();
    for (const version of ['6.4.1', '8.0.0', 'none']) {
      await installVite(version);
      expect(await liveViteConfig(game, STARTER, data), version).toBeNull();
    }
    await installVite('7.1.12');
    expect(await liveViteConfig(game, STARTER, path.join(root, '100%TEMP%'))).toBeNull();
    expect(await liveViteConfig(game, STARTER, path.join(root, '我的 data (1)'))).toBeTruthy();
    await writeFile(path.join(game, 'vite.config.ts'), 'export default {}');
    expect(await liveViteConfig(game, STARTER, data)).toBeNull();
  });
});

/** The script in a page of its own, with a clock and a server the test controls. */
function page({ framed = true, script = LIVE_PAGE, ...more }: { framed?: boolean; script?: string; hot?: object } = {}) {
  let clock = 0, focused = true, answers = true, whole = true, half = false;
  const listeners = new Map<string, (event: object) => void>(), ticks: (() => void)[] = [], said: string[] = [], asked: string[] = [], errors: string[] = [], overlays = [{ remove: vi.fn() }];
  let drawing: (() => void)[] = [];
  const parent = { postMessage: ({ openpixo, error }: { openpixo: string; error?: string }) => { (more as { tells?: string[] }).tells?.push(openpixo); if (openpixo === 'loads' || openpixo === 'shows') return; said.push(openpixo); if (error) errors.push(error); } };
  const reload = vi.fn(), pads = vi.fn((): object[] => []);
  const shows = { canvas: false, body: { innerText: '\n  ' }, readyState: 'loading' };
  const scope: Record<string, unknown> = { ...more, setTimeout: (run: () => void) => setImmediate(run), performance: { now: () => clock }, document: Object.assign(shows, { hasFocus: () => focused, querySelector: (what: string) => what.startsWith('canvas') && shows.canvas ? {} : null, querySelectorAll: (what: string) => what === 'vite-error-overlay' ? overlays : what === 'canvas' ? (more as { canvases?: object[] }).canvases ?? [] : [{ src: 'http://127.0.0.1:5173/src/main.ts?t=1' }, { src: 'https://elsewhere.example/a.js' }] }),
    navigator: { getGamepads: pads }, location: { href: 'http://127.0.0.1:5173/', origin: 'http://127.0.0.1:5173', reload }, URL, URLSearchParams, setInterval: (tick: () => void) => ticks.push(tick),
    requestAnimationFrame: (draw: () => void) => drawing.push(draw),
    fetch: async (url: string) => { if (!answers) throw new TypeError('Failed to fetch'); asked.push(url); return half && !url.includes('any=') ? { ok: false, status: 503 } : { ok: whole, status: whole ? 204 : 409 }; },
    addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener) };
  scope.window = scope; scope.parent = framed ? parent : scope;
  const live = runInNewContext(`${script}; openpixo`, scope) as { change: () => void; played: () => boolean };
  /** The browser draws so many pictures. An error in one is reported to the page and ends only what threw it. */
  const draw = (pictures: number) => { for (; pictures > 0; pictures--) { const now = drawing; drawing = []; for (const picture of now) { try { picture(); } catch (error) { fail(error as Error); } } } };
  const fail = (error: Error) => listeners.get('error')?.({ error, message: `Uncaught ${error}` });
  const ask = (picture: () => void) => (scope.requestAnimationFrame as (draw: () => void) => void)(picture);
  return { live, reload, pads, shows, said, asked, errors, draw, ask, fail, overlay: overlays[0]!, load: () => listeners.get('load')!({}), focus: (value: boolean) => { focused = value; }, server: (value: boolean) => { answers = value; }, fits: (value: boolean) => { whole = value; }, midChange: (value: boolean) => { half = value; },
    press: (type = 'keydown') => listeners.get(type)!({ type }),
    hear: (openpixo: string, source: object = parent, more: object = {}) => listeners.get('message')!({ source, data: { openpixo, ...more } }), scope, comes: () => { focused = true; listeners.get('focus')?.({}); },
    wait: async (ms: number) => { for (let left = ms; left > 0; left -= 250) { clock += 250; for (const tick of ticks) tick(); await new Promise(resolve => setImmediate(resolve)); } } };
}

describe('the page of a running game', () => {
  it('takes what the AI saved once it has settled, not with every file', async () => {
    const { live, reload, said, wait } = page();
    for (let file = 0; file < 5; file++) { live.change(); await wait(1000); }
    expect(reload).not.toHaveBeenCalled();
    await wait(1000);
    expect(reload).toHaveBeenCalledOnce();
    await wait(5000);
    expect(reload).toHaveBeenCalledOnce();
    expect(said).toEqual([]);
  });

  it.each([['keydown', 300], ['pointerdown', 300], ['pointermove', 60], ['wheel', 60]] as const)('waits under the hands of somebody who plays, and says so (%s)', async (type, seconds) => {
    const { live, reload, said, press, wait } = page();
    press(type); live.change();
    for (let second = 0; second < 90; second++) { await wait(1000); press(type); }
    expect(reload).not.toHaveBeenCalled();
    expect(new Set(said)).toEqual(new Set(['waiting']));
    await wait(seconds * 1000 - 1000);
    expect(reload).not.toHaveBeenCalled();
    await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
  });

  // 2026-12-31: somebody looked from the last page of a won game to the chat, for 24 seconds, and it was dealt anew. Later
  // the same in the sixth turn of a fight, with the click into the message box.
  it('keeps a game somebody has played while they read or write beside it', async () => {
    const { live, reload, said, press, focus, wait } = page();
    press(); live.change(); focus(false);
    await wait(298_000);
    expect(reload).not.toHaveBeenCalled();
    expect(said.at(-1)).toBe('waiting');
    await wait(3000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('comes at once when the AI is done with what they asked for after playing', async () => {
    const { reload, said, press, focus, hear, wait } = page();
    press(); focus(false); await wait(40_000);
    // It was at work before they played: nobody asked for this one.
    hear('changed', undefined, { asked: 60_000 });
    expect(said).toEqual(['waiting']);
    hear('changed', undefined, { asked: 20_000 });
    expect(said).toEqual(['waiting', 'taking']);
    await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
  });

  // The ten sentences somebody then wrote went into the new game, and the message box stayed empty.
  it('never takes the keyboard by itself, and has it once the user comes', () => {
    const took: string[] = [], canvas = class { focus() { took.push('canvas'); } };
    const { scope, focus, comes } = page({ focus: () => took.push('window'), HTMLElement: canvas } as object);
    const game = scope as unknown as { focus: () => void };
    focus(false); game.focus(); new canvas().focus();
    expect(took).toEqual([]);
    comes();
    expect(took).toEqual(['canvas']);
    game.focus(); new canvas().focus();
    expect(took).toEqual(['canvas', 'window', 'canvas']);
    const alone = page({ framed: false, focus: () => took.push('alone') } as object);
    alone.focus(false); (alone.scope as unknown as { focus: () => void }).focus();
    expect(took.at(-1)).toBe('alone');
  });

  it('gives somebody who only watched and turned away a moment to come back', async () => {
    const { live, reload, press, focus, wait } = page();
    press('wheel'); live.change(); focus(false);
    await wait(14_000);
    expect(reload).not.toHaveBeenCalled();
    // The pointer on its way across the game is nobody playing.
    press('pointermove');
    await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('waits for a controller too, and does without one where a browser forbids it', async () => {
    const { live, reload, pads, wait } = page();
    pads.mockReturnValue([null as unknown as object, { buttons: [{ pressed: false }], axes: [0, -0.9] }]);
    live.change();
    await wait(10_000);
    expect(reload).not.toHaveBeenCalled();
    pads.mockImplementation(() => { throw new Error('blocked by policy'); });
    await wait(301_000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('answers the view at once after an agent run, and nobody else', async () => {
    const { reload, said, press, hear, wait } = page();
    hear('changed', {}); hear('changed');
    expect(said).toEqual(['taking']);
    await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
    press(); hear('changed');
    expect(said).toEqual(['taking', 'waiting']);
  });

  // The user draws on a picture of the game, and it has neither the keys nor the pointer.
  it('waits while the view holds it, and gives them a moment to come back', async () => {
    const { live, reload, said, press, focus, hear, wait } = page();
    press('wheel'); focus(false); hear('hold', {}); live.change();
    await wait(18_000);
    expect(reload).toHaveBeenCalledOnce();
    hear('hold'); live.change();
    await wait(300_000);
    expect(reload).toHaveBeenCalledOnce();
    expect(said.at(-1)).toBe('waiting');
    hear('free');
    await wait(14_000);
    expect(reload).toHaveBeenCalledOnce();
    await wait(3000);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  // Tuning: the user drags a slider right after playing and wants to see it.
  it('shows a value the user saved without waiting', async () => {
    const { live, reload, press, hear, wait } = page();
    press(); hear('take'); await wait(500); live.change(); await wait(250);
    expect(reload).toHaveBeenCalledOnce();
    // The next change is the AI's again.
    await wait(5000); live.change(); await wait(5000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('never leaves the game for the error page of a server that is just being started again', async () => {
    const { live, reload, server, wait } = page();
    server(false); live.change();
    await wait(10_000);
    expect(reload).not.toHaveBeenCalled();
    server(true);
    await wait(3000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('keeps to the same rule in a browser of its own, where nobody can be told', async () => {
    const { live, reload, said, press, wait } = page({ framed: false });
    press(); live.change();
    await wait(290_000);
    expect([reload.mock.calls.length, said]).toEqual([0, []]);
    await wait(12_000);
    expect(reload).toHaveBeenCalledOnce();
  });
});

// 2026-12-31: a tower game died in its boss fight. An effect changed the picture of something that was gone, Phaser asked for
// no further picture, and nothing worked any more. The app went on saying that the game runs and that its check had passed.
describe('a game that an error stops', () => {
  /** A game that draws all the time. `asksFirst`: it asks for the next picture before it does its work, as many three.js games do. */
  const game = (shown: ReturnType<typeof page>, asksFirst = false) => {
    const state = { broken: false };
    const loop = () => { if (asksFirst) shown.ask(loop); if (state.broken) throw new TypeError("Cannot read properties of undefined (reading 'sys')"); if (!asksFirst) shown.ask(loop); };
    shown.ask(loop);
    return state;
  };

  it.each([['asks for no further picture', false], ['fails in every picture', true]])('says so, once and with the error, when it %s', (_, asksFirst) => {
    const shown = page(), state = game(shown, asksFirst);
    shown.draw(500);
    expect(shown.said).toEqual([]);
    state.broken = true;
    shown.draw(500);
    expect(shown.said).toEqual(['stopped']);
    expect(shown.errors).toHaveLength(1);
    expect(shown.errors[0]).toContain("TypeError: Cannot read properties of undefined (reading 'sys')");
    expect(shown.errors[0]).toContain('live-page.test.ts');
  });

  it('is none that goes on after an error, or that never draws by itself', () => {
    const shown = page(); game(shown);
    shown.draw(10); shown.fail(new Error('a sound that is not there')); shown.draw(500);
    expect(shown.said).toEqual([]);
    const still = page();
    still.fail(new Error('a button of a page')); still.draw(500);
    expect(still.said).toEqual([]);
  });

  // 2026-12-31: half of the game's files were older than the other half. One asked another for something it did not have, so
  // nothing of the game ran, and the window stayed dark without a word.
  it('says so of a game that never starts, once its page is loaded and still empty', async () => {
    const shown = page();
    shown.fail(new SyntaxError("The requested module '/src/art.ts' does not provide an export named 'boulder'"));
    await shown.wait(5000);
    expect(shown.said).toEqual([]);
    shown.shows.readyState = 'complete';
    await shown.wait(3000);
    expect(shown.said).toEqual(['stopped']);
    expect(shown.errors[0]).toContain("'boulder'");
  });

  it.each<[string, (shown: ReturnType<typeof page>) => void]>([
    ['shows words', shown => { shown.shows.body.innerText = 'Tap to start'; }],
    ['shows its canvas', shown => { shown.shows.canvas = true; }],
    ['starts to draw', shown => { game(shown); shown.draw(5); }],
  ])('says nothing of a page that %s in spite of an early error, and takes it back when that comes late', async (_, comes) => {
    const early = page();
    early.shows.readyState = 'complete';
    early.fail(new Error('a sound that is not there')); comes(early);
    await early.wait(5000);
    expect(early.said).toEqual([]);
    const late = page();
    late.shows.readyState = 'complete';
    late.fail(new Error('a sound that is not there'));
    await late.wait(3000);
    comes(late);
    await late.wait(1000);
    expect(late.said).toEqual(['stopped', 'goes-on']);
  });

  it('takes it back when the game draws again after all', () => {
    const shown = page(), state = game(shown, true);
    shown.draw(10); state.broken = true; shown.draw(200); state.broken = false; shown.draw(200);
    expect(shown.said).toEqual(['stopped', 'goes-on']);
  });
});

// Read from the client of Vite 7.1.12 and 7.3.3: it works its messages off one by one, waits for every listener, then reloads
// unless the message names another page.
async function openVitePage(framed = true) {
  await installVite('7.1.12');
  const { default: { plugins: [plugin] } } = await import(`${pathToFileURL((await liveViteConfig(game, STARTER, data))!).href}?${root}`);
  const [{ children }] = plugin.transformIndexHtml.handler();
  const on = new Map<string, (payload: object) => unknown>();
  const shown = page({ framed, script: children.replaceAll('import.meta.hot', 'hot'), hot: { on: (event: string, listener: (payload: object) => unknown) => on.set(event, listener) } });
  const tell = async (event: string, payload: { path?: string; triggeredBy?: string; err?: object } = {}) => {
    const worked = await Promise.race([Promise.resolve(on.get(event)!(payload)).then(() => true), new Promise(resolve => setTimeout(resolve, 50, false))]);
    return { worked, reloads: !payload.path?.endsWith('.html') || payload.path === '/index.html' };
  };
  return { ...shown, tell };
}

describe('the page of a game that Vite runs', () => {
  it('hears every save of a burst, and takes the last one in too', async () => {
    const { tell, load, wait, reload } = await openVitePage();
    load();
    for (const saved of [{ path: '*', triggeredBy: '/game/src/main.ts' }, { path: '/index.html' }, { path: '*', triggeredBy: '/game/src/hero.ts' }]) {
      expect(await tell('vite:beforeFullReload', saved)).toEqual({ worked: true, reloads: false });
      await wait(1000);
    }
    expect(reload).not.toHaveBeenCalled();
    await wait(1000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('lets the reload through that Vite needs for a package it has just found', async () => {
    const { tell, load, wait } = await openVitePage();
    expect(await tell('vite:beforeFullReload', { path: '*' })).toEqual({ worked: true, reloads: true });
    load(); await wait(5000);
    expect(await tell('vite:beforeFullReload', { path: '*' })).toEqual({ worked: true, reloads: true });
    await wait(6000);
    expect(await tell('vite:beforeFullReload', { path: '*' })).toEqual({ worked: true, reloads: false });
  });

  it('keeps the game on screen when the server ends or a file is broken, while somebody plays', async () => {
    const { tell, press, wait, reload, overlay, said } = await openVitePage();
    press();
    expect(await tell('vite:error')).toMatchObject({ worked: true });
    await wait(250);
    expect(overlay.remove).toHaveBeenCalledOnce();
    // Vite loads the page again as soon as this listener is done.
    expect(await tell('vite:ws:disconnect')).toMatchObject({ worked: false });
    await wait(5000);
    expect([reload.mock.calls.length, said.at(-1)]).toEqual([0, 'waiting']);
    await wait(300_000);
    expect(reload).toHaveBeenCalledOnce();
  });
});

// 2026-12-31: a first-time user asked for rocks in the ground. Three minutes later a black page of red code stood where their
// game had been: one file asked for another that the AI wrote half a minute later. "I think I broke it."
describe('a version that is half made', () => {
  const missing = { err: { message: 'Failed to resolve import "./Rocks" from "src/Game.ts". Does the file exist?', id: '/game/src/Game.ts', frame: '7 | import { Rocks }' } };

  it('leaves the game on screen, played or not, and comes once it fits together', async () => {
    const { tell, load, press, focus, fits, wait, reload, said, asked } = await openVitePage();
    load(); fits(false);
    await tell('vite:beforeFullReload', { path: '*', triggeredBy: '/game/src/Game.ts' });
    await wait(30_000);
    expect(reload).not.toHaveBeenCalled();
    expect(new Set(asked)).toEqual(new Set(['/openpixo/whole?script=%2Fsrc%2Fmain.ts']));
    // Nothing is offered either that would not start.
    press(); await wait(10_000);
    expect(said).toEqual([]);
    fits(true); await wait(2000);
    expect([reload.mock.calls.length, new Set(said)]).toEqual([0, new Set(['waiting'])]);
    focus(false); await wait(290_000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('is taken after all when the AI ends with it, but not when it goes on with another', async () => {
    const left = await openVitePage();
    left.load(); left.fits(false); left.hear('changed');
    await left.wait(4000);
    expect(left.reload).not.toHaveBeenCalled();
    await left.wait(4000);
    expect(left.reload).toHaveBeenCalledOnce();
    const goesOn = await openVitePage();
    goesOn.load(); goesOn.fits(false); goesOn.hear('changed'); await goesOn.wait(1000);
    await goesOn.tell('vite:beforeFullReload', { path: '*', triggeredBy: '/game/src/Game.ts' });
    await goesOn.wait(60_000);
    expect(goesOn.reload).not.toHaveBeenCalled();
  });

  it('says that it cannot start instead of showing its code, and comes when it can', async () => {
    const { tell, shows, overlay, press, fits, wait, reload, said, errors } = await openVitePage();
    fits(false); shows.readyState = 'complete';
    await tell('vite:error', missing); press();
    await wait(3000);
    expect(overlay.remove).toHaveBeenCalled();
    expect(said).toEqual(['stopped']);
    expect(errors[0]).toContain('Failed to resolve import "./Rocks"');
    await tell('vite:beforeFullReload', { path: '*', triggeredBy: '/game/src/Rocks.ts' });
    fits(true); await wait(3000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps Vite's own page in a browser of its own", async () => {
    const { tell, overlay, wait } = await openVitePage(false);
    await tell('vite:error', missing); await wait(3000);
    expect(overlay.remove).not.toHaveBeenCalled();
  });
});

// 2027-01-01: a version whose files all fit together had no pictures, as the AI was still moving where they are loaded.
// The daemon knows whether the AI has run what is there now (`GameRunStatus.midChange`).
describe('a version that the AI has not run yet', () => {
  const saves = { path: '*', triggeredBy: '/game/src/pictures.ts' };

  it('is not offered to somebody who plays until the AI has run it, nor the next one', async () => {
    const { tell, load, press, midChange, hear, wait, reload, said } = await openVitePage();
    load(); press(); midChange(true);
    await tell('vite:beforeFullReload', { ...saves });
    await wait(20_000);
    expect(said).toEqual([]);
    midChange(false); await wait(2000);
    expect(new Set(said)).toEqual(new Set(['waiting']));
    midChange(true); await tell('vite:beforeFullReload', { ...saves });
    said.length = 0; await wait(20_000);
    expect(said).toEqual([]);
    // The end of another run settles nothing while this AI works.
    hear('changed'); said.length = 0; await wait(20_000);
    expect([said, reload.mock.calls.length]).toEqual([[], 0]);
    midChange(false); await wait(2000);
    expect([new Set(said), reload.mock.calls.length]).toEqual([new Set(['waiting']), 0]);
  });

  it('does not come by itself either when nobody plays, also not after Vite was started again', async () => {
    const { tell, load, midChange, wait, reload } = await openVitePage();
    load(); midChange(true); await wait(11_000);
    await tell('vite:beforeFullReload', { ...saves });
    await tell('vite:ws:disconnect');
    await wait(400_000);
    expect(reload).not.toHaveBeenCalled();
    midChange(false); await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
  });

  // There is no good version to keep.
  it('comes to a page on which nothing ever started', async () => {
    const { fail, shows, live, midChange, wait, reload } = page();
    midChange(true); shows.readyState = 'complete'; fail(new SyntaxError("does not provide an export named 'boulder'"));
    await wait(3000);
    live.change(); await wait(2000);
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('with a real Vite', () => {
  let runs: GameRunManager, tool: string;
  beforeEach(async () => {
    runs = new GameRunManager(data);
    await cp(path.join(templates, 'phaser3-vite', 'files', 'tsconfig.json'), path.join(game, 'tsconfig.json'));
    await writeFile(path.join(game, 'package.json'), JSON.stringify({ type: 'module', scripts: { dev: STARTER }, devDependencies: { vite: '7' } }));
    await writeFile(path.join(game, 'index.html'), '<!doctype html><html><head></head><body><script type="module" src="/src/main.ts"></script></body></html>');
    await mkdir(path.join(game, 'src'));
    await writeFile(path.join(game, 'src', 'main.ts'), 'export const hero: string = "square";\n');
    await symlink(vite, path.join(game, 'node_modules', 'vite'), 'junction');
    // npm, for this one script: what follows `--` goes behind it.
    const script = path.join(root, 'npm.cts');
    await writeFile(script, `
      const args = process.argv.slice(process.argv.indexOf('--') + 1);
      require('node:child_process').spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...${JSON.stringify(STARTER.split(' ').slice(1))}, ...args], { stdio: 'inherit', windowsHide: true })
        .on('exit', code => process.exit(code ?? 1));`);
    tool = path.join(root, `npm${process.platform === 'win32' ? '.cmd' : ''}`);
    await writeFile(tool, process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  });
  afterEach(() => runs.dispose());

  const start = async (statusUrl?: string) => {
    const profile = { engine: 'phaser', commands: { run: { argv: ['npm', 'run', 'dev'], cwd: '.', timeoutMs: 60_000 } } } as unknown as EngineProfile;
    await runs.start('game', async () => ({ profile, projectDir: game, ...(statusUrl ? { statusUrl } : {}), resolveTool: id => id === 'npm' ? tool : id === 'node' ? process.execPath : null }));
    await vi.waitFor(() => expect(runs.status('game').status, runs.status('game').logTail).toBe('running'), { timeout: 60_000 });
    return runs.status('game').url!;
  };
  const text = async (url: string) => (await fetch(url)).text();

  it('puts the script into the page ahead of the game and serves what was saved to the next one', async () => {
    const url = await start(), html = await text(url);
    const [first, ...others] = [...html.matchAll(/<script type="module" src="([^"]*html-proxy[^"]*)"/gu)].map(match => match[1]!);
    expect(others).toEqual([]);
    expect(html.indexOf(first!)).toBeLessThan(html.indexOf('/src/main.ts'));
    const script = await text(new URL(first!.replaceAll('&amp;', '&'), url).href);
    expect(script).toContain('openpixo');
    expect(script).toContain('import.meta.hot = ');
    expect(await text(`${url}src/main.ts`)).toContain('"square"');
    await writeFile(path.join(game, 'src', 'main.ts'), 'export const hero: string = "knight";\n');
    await vi.waitFor(async () => expect(await text(`${url}src/main.ts`)).toContain('"knight"'), { timeout: 10_000 });
    expect((await readdir(game)).sort()).toEqual(['index.html', 'node_modules', 'package.json', 'src', 'tsconfig.json']);
  }, 90_000);

  it('knows whether the files that are there now fit together', async () => {
    const url = await start(), whole = async () => (await fetch(`${url}openpixo/whole?script=%2Fsrc%2Fmain.ts`)).ok;
    const save = async (files: Record<string, string>) => {
      for (const [file, code] of Object.entries(files)) await writeFile(path.join(game, 'src', file), code);
      await new Promise(resolve => setTimeout(resolve, 700));
    };
    expect(await whole()).toBe(true);
    await save({ 'main.ts': `import { Rocks, type Rock } from './rocks';\nimport hero, { SPEED as fast } from './hero';\nexport const rock: Rock = new Rocks(hero, fast);\n` });
    expect(await whole(), 'files that are not there').toBe(false);
    await save({ 'rocks.ts': 'export interface Rock {}\nexport class Rocks { constructor(..._: unknown[]) {} }\n', 'hero.ts': 'export default "knight";\nexport const SIZE = 1;\n' });
    expect(await whole(), 'a name that is not there').toBe(false);
    await save({ 'hero.ts': 'export default "knight";\nconst SPEED = 2;\nexport const SIZE = 1;\nexport { SPEED };\n' });
    expect(await whole()).toBe(true);
    await save({ 'rocks.ts': 'export interface Rock {}\nexport class Rocks { constructor(..._: unknown[]) {}\n' });
    expect(await whole(), 'half a file').toBe(false);
    await save({ 'rocks.ts': "export * from './stone';\n", 'stone.ts': 'export interface Rock {}\nexport class Rocks { constructor(..._: unknown[]) {} }\n' });
    expect(await whole()).toBe(true);
    // The page of a game says the same of files that nothing has read yet.
    await save({ 'stone.ts': "import './moss';\nexport interface Rock {}\nexport class Rocks {}\n", 'moss.ts': 'export const green = ;\n' });
    expect(await whole(), 'a fault two files away').toBe(false);
  }, 90_000);

  it('asks the daemon whether the AI is in the middle of a change', async () => {
    let answer: (res: import('node:http').ServerResponse) => void = res => res.end('{"status":"running"}');
    const daemon = createServer((_req, res) => answer(res));
    await new Promise<void>(resolve => daemon.listen(0, '127.0.0.1', resolve));
    try {
      const url = await start(`http://127.0.0.1:${(daemon.address() as { port: number }).port}/api/projects/game/game/run`);
      const whole = async (more = '') => (await fetch(`${url}openpixo/whole?script=%2Fsrc%2Fmain.ts${more}`)).status;
      expect(await whole()).toBe(204);
      answer = res => res.end('{"status":"running","midChange":true}');
      expect(await whole()).toBe(503);
      expect(await whole('&any=')).toBe(204);
      // A daemon that knows nothing of it leaves it at what the files say. One that does not answer is asked again.
      answer = res => { res.statusCode = 404; res.end('{"error":"gone"}'); };
      expect(await whole()).toBe(204);
      answer = res => res.destroy();
      expect(await whole()).toBe(503);
    } finally { daemon.closeAllConnections(); await new Promise(resolve => daemon.close(resolve)); }
  }, 90_000);

  it('reports a change once, not again when the end of the agent run touches the file', async () => {
    const url = await start(), reloads: { path: string; triggeredBy?: string }[] = [];
    await text(url); await text(`${url}src/main.ts`);
    const token = /wsToken = "([^"]+)"/u.exec(await text(`${url}@vite/client`))![1];
    const socket = new WebSocket(`${url.replace('http', 'ws')}?token=${token}`, 'vite-hmr');
    socket.addEventListener('message', ({ data }) => { const message = JSON.parse(String(data)); if (message.type === 'full-reload') reloads.push(message); });
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    try {
      const html = await readFile(path.join(game, 'index.html'), 'utf8');
      for (const round of ['first', 'second']) {
        reloads.length = 0;
        await writeFile(path.join(game, 'src', 'main.ts'), `export const hero = "${round}";\n`);
        await writeFile(path.join(game, 'index.html'), html.replace('<body>', `<body><!-- ${round} -->`));
        // What the page goes by: a reload with no file behind it is one that Vite itself needs.
        await vi.waitFor(() => expect(new Set(reloads.map(({ triggeredBy }) => path.basename(triggeredBy!)))).toEqual(new Set(['main.ts', 'index.html'])), { timeout: 10_000 });
        await new Promise(resolve => setTimeout(resolve, 500));
        reloads.length = 0;
        expect(await runs.refresh('game', ['src/main.ts', 'index.html'])).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 1000));
        expect(reloads).toEqual([]);
      }
    } finally { socket.close(); }
  }, 90_000);

  it('leaves a game with settings of its own as it is', async () => {
    await writeFile(path.join(game, 'vite.config.mjs'), 'export default { define: { OWN: "1" } };\n');
    const url = await start();
    expect(await text(url)).not.toContain('html-proxy');
    await expect(readdir(path.join(data, 'game-run'))).rejects.toThrow();
  }, 90_000);
});

// 2026-12-31: for up to ten seconds after Run the first-time user looked at a dark field. The page was there, the game was not.
describe('a game that is still loading', () => {
  /** `paint`: what the game's canvas shows, as the colour of its left and its right half. */
  const canvas = { width: 1280, height: 720 };
  const shown = (paint: { left: number; right: number }, told: string[] = []) => {
    class Small { constructor(readonly width: number, readonly height: number) {}
      getContext = () => ({ drawImage: () => undefined, getImageData: () => ({ data: Uint8ClampedArray.from({ length: this.width * this.height * 4 }, (_, at) => (at >> 2) % this.width < this.width / 2 ? paint.left : paint.right) }) }); }
    const one = page({ OffscreenCanvas: Small, canvases: [canvas], tells: told } as object);
    const loop = () => one.ask(loop);
    one.ask(loop);
    return { ...one, told };
  };

  it('says so first, and then once that there is something to see', () => {
    const paint = { left: 20, right: 20 }, { draw, told } = shown(paint);
    draw(200);
    expect(told).toEqual(['loads']);
    paint.right = 90;
    draw(200);
    expect(told).toEqual(['loads', 'shows']);
  });

  it('is there as soon as its page has words or a picture, without a canvas', async () => {
    const told: string[] = [], one = page({ tells: told } as object);
    await one.wait(1000);
    expect(told).toEqual(['loads']);
    one.shows.body.innerText = 'Once upon a time';
    await one.wait(1000);
    expect(told).toEqual(['loads', 'shows']);
  });
});
