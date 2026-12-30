import { describe, expect, it } from 'vitest';
import { GAME_ENLARGED, checkedGameEnlargedReport, gameEnlargedLines, gameEnlargedPair, gameFollowsWindow, runGameEnlarged, type GameEnlargedReport, type GameWindowHost, type GameWindowPage } from '../src/index.js';
import { page } from './fast-page-fixture.js';

/** A Phaser game that draws at the size of its window, as `Scale.RESIZE` does, or always at 1280 by 720 when \`fits\`. */
const phaser = (width: number, height: number, fits = false) => `
  window.innerWidth = ${width}; window.innerHeight = ${height}; document.querySelectorAll = () => []; document.body = { dispatchEvent() {} }; document.elementFromPoint = () => ({ dispatchEvent: event => { if (event.type === 'mousedown') window.clicked?.([event.clientX, event.clientY]); } });
  window.PointerEvent = window.MouseEvent = window.KeyboardEvent = class { constructor(type, told) { Object.assign(this, told, { type }); } };
  document.createElement = () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4096).fill(255) }) }) });
  const it = (type, x, y, w, h, more) => ({ type, visible: true, alpha: 1, blendMode: 0, scrollFactorX: 1, scrollFactorY: 1, width: w, height: h, displayOriginX: w / 2, displayOriginY: h / 2, x, y, ...more });
  const image = (key, x, y, w = 80, h = 80, more = {}) => it('Image', x, y, w, h, { texture: { key }, frame: { name: '__BASE', source: { image: {} }, cutX: 0, cutY: 0, cutWidth: w, cutHeight: h, realWidth: w, realHeight: h }, ...more });
  const text = (words, x, y, more = {}) => it('Text', x, y, 120, 30, { text: words, ...more });
  const list = [], camera = { x: 0, y: 0, width: 0, height: 0, zoomX: 1, zoomY: 1, scrollX: 0, scrollY: 0, originX: 0.5, originY: 0.5 }, scale = { width: 0, height: 0 }, onResize = [];
  const show = (...things) => { list.splice(0, list.length, ...things); };
  const fit = () => { scale.width = camera.width = ${fits ? 1280 : 'innerWidth'}; scale.height = camera.height = ${fits ? 720 : 'innerHeight'}; }; fit();
  window.grow = (w, h) => { innerWidth = w; innerHeight = h; fit(); for (const listener of onResize) listener(); };
  window.__pixoPhaserGames = [{ renderer: { render() {} }, canvas: { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight }) }, scale,
    scene: { getScenes: () => [{ sys: { settings: { key: 'Counter', visible: true } }, children: { list }, cameras: { main: camera } }] } }];
  const start = performance.now(), age = () => performance.now() - start, every = tick => requestAnimationFrame(function loop() { tick(); requestAnimationFrame(loop); });
  window.openpixoState = () => ({ phase: window.phase || 'playing' });
`;
/** A counter with a jar, honey and a hint at its lower edge, and a score in the upper right corner. */
const COUNTER = `
  const sky = image('sky', 0, 0, 100, 100), jar = image('jam-jar', 0, 0, 90, 110, { input: { enabled: true } }), honey = image('honey', 0, 0), hint = text('点一下果酱', 0, 0), score = text('12', 0, 0);
  const place = () => { sky.x = scale.width / 2; sky.y = scale.height / 2; sky.scaleX = scale.width / 100; sky.scaleY = scale.height / 100;
    jar.x = 100; jar.y = scale.height - 70; honey.x = 220; honey.y = scale.height - 70; hint.x = 300; hint.y = 60; score.x = scale.width - 80; score.y = 30; };
  place(); const counter = [sky, jar, honey, hint, score];
`;

function browser(game: string, fits = false) {
  let opened = 0; const closed: number[] = [], viewports: string[] = [];
  const host: GameWindowHost = { delay: ms => new Promise(resolve => setTimeout(resolve, ms)), remainingMs: () => 30_000,
    open: async ({ width, height }, scripts): Promise<GameWindowPage> => {
      const id = ++opened, world = page(`${scripts.find(script => script.includes('Math.random'))}\n${phaser(width, height, fits)}\n${game}`, 0); viewports.push(`${width}x${height}`);
      return { evaluate: world.evaluate, resize: async to => { await world.evaluate(`grow(${to.width}, ${to.height})`); }, picture: async () => `${id}`, close: async () => { closed.push(id); } };
    } };
  return { host, viewports, closed };
}
const check = (game: string) => runGameEnlarged(browser(game).host);
/** Nothing to say, and not because the check gave up: every thing was there to be compared. */
async function quiet(game: string) {
  const [opening] = await gameEnlargedPair(browser(game).host, 1);
  expect(opening).toMatchObject({ after: expect.any(String) });
  expect(await check(game)).toBeNull();
  return opening!.losses.map(({ name }) => name);
}

describe('a game whose window is enlarged while it runs', { timeout: 60_000 }, () => {
  // my-game-3, 2026-12-30: the jars were below the window after the preview had been enlarged, and every check had passed.
  it('names what is no longer in the window, and what kept the place or size of the small one', async () => {
    const found = await check(`${COUNTER} show(...counter);`);
    expect(found?.report).toEqual({ from: [520, 820], to: [1280, 720], screens: [{ where: 'opening', things: [
      { kind: 'gone', name: 'jam-jar', count: 1 }, { kind: 'size', name: 'sky', count: 1 }, { kind: 'gone', name: 'honey', count: 1 }, { kind: 'elsewhere', name: '12', count: 1, words: true },
    ] }] });
    expect(gameEnlargedLines(found!.report)).toEqual([expect.stringMatching(/^Enlarged while it runs \(520x820 to 1280x720\), jam-jar and honey are no longer in the window; sky is much smaller; "12" stands somewhere else\. A fresh start at that size shows them in place\. .*this\.scale\.on\("resize", \.\.\.\)/)]);
    // One picture of each, of the same moment.
    expect(new Set([found!.after, found!.fresh]).size).toBe(2);
  });
  it('has nothing to say when the game places everything again', async () => {
    expect(await quiet(`${COUNTER} show(...counter); onResize.push(place);`)).toEqual([]);
  });
  it('leaves out what moves, comes and goes, is covered, or stands where the dice put it', async () => {
    // The tree looks lost in the first two windows. In the second two it stands elsewhere, so it is the dice.
    expect(await quiet(`${COUNTER} onResize.push(place);
      const ball = image('ball', 0, 0, 30, 30), tree = image('tree', scale.width * (0.1 + Math.random() * 0.8), 200), toast = text('+5', scale.width - 200, 300), lid = image('lid', scale.width - 300, 500, 200, 200), coin = image('coin', scale.width - 300, 500, 40, 40);
      every(() => { ball.x = 40 + age() / 5; ball.y = scale.height - 300; show(...counter, tree, ball, coin, lid, ...(age() < 4200 ? [toast] : [])); });
      onResize.push(() => { lid.x = scale.width - 300; });`)).toEqual(['tree']);
  });
  it('gives a game that builds its screen anew the time to do so', async () => {
    expect(await quiet(`${COUNTER} let since = 0; const slide = () => { hint.y = age() - since < 2000 ? -80 : 60; }; every(slide); show(...counter); onResize.push(() => { since = age(); place(); });`)).toEqual([]);
  });
  it('does not mind a game that shows less in a small window, as long as the large one has everything', async () => {
    expect(await quiet(`${COUNTER} const map = image('map', 0, 200); const lay = () => { place(); map.x = scale.width - 100; show(...counter, ...(scale.width > 900 ? [map] : [])); }; lay(); onResize.push(lay);`)).toEqual([]);
  });
  it('gets past a title and looks at the game behind it', async () => {
    const { host, viewports, closed } = browser(`window.phase = 'title'; const go = text('开始游戏', scale.width / 2, 400, { input: { enabled: true } }); onResize.push(() => { go.x = scale.width / 2; }); show(go);
      window.clicked = ([x, y]) => { if (phase !== 'title' || Math.abs(x - go.x) > 60 || Math.abs(y - go.y) > 15) return; phase = 'playing'; begin(); };
      const begin = () => { ${COUNTER} onResize.push(() => { const { x, y } = honey; place(); honey.x = x; honey.y = y; }); show(...counter); };`);
    const found = await runGameEnlarged(host);
    expect(found?.report.screens).toEqual([{ where: 'inside', things: [{ kind: 'gone', name: 'honey', count: 1 }] }]);
    expect(gameEnlargedLines(found!.report)[0]).toContain('(520x820 to 1280x720, past its title or a menu), honey is no longer in the window. A fresh start at that size shows it in place.');
    // The title was in order, so the second look is only at the game: three windows, then two.
    expect(viewports.sort()).toEqual(['1280x720', '1280x720', '520x820', '520x820', '520x820']);
    expect(closed.length).toBeGreaterThanOrEqual(3);
  });
  it('still sees what a choice covers a moment later', async () => {
    const found = await check(`${COUNTER} const veil = image('veil', scale.width / 2, scale.height / 2, 3000, 3000); every(() => { show(...counter, ...(age() > 5200 ? [veil] : [])); }); onResize.push(() => { const { y } = jar; place(); jar.y = y; });`);
    expect(found?.report.screens).toEqual([{ where: 'opening', things: [{ kind: 'gone', name: 'jam-jar', count: 1 }] }]);
  });
  it('is not judged when it never gets ready', async () => {
    const { host } = browser('window.__pixoPhaserGames = []; delete window.openpixoState;');
    expect(await runGameEnlarged({ ...host, remainingMs: () => 1500 })).toBeNull();
  });
  it('is only looked at when its own size follows the window', async () => {
    const follows = async (game: string, fits: boolean) => gameFollowsWindow(await browser(game, fits).host.open(GAME_ENLARGED.to, ['Math.random']));
    expect(await follows(`${COUNTER} show(...counter);`, false)).toBe(true);
    expect(await follows(`${COUNTER} show(...counter);`, true)).toBe(false);
    expect(await follows('window.__pixoPhaserGames = [];', false)).toBe(false);
  });
});

describe('the report of it', () => {
  const report: GameEnlargedReport = { from: [520, 820], to: [1280, 720], screens: [
    { where: 'opening', things: [{ kind: 'gone', name: 'Press Enter', count: 1, words: true }] },
    { where: 'inside', things: [{ kind: 'gone', name: 'flame', count: 3 }, { kind: 'gone', name: 'seed', count: 1 }, { kind: 'gone', name: 'orb', count: 2 }, { kind: 'gone', name: 'lamp', count: 1 }, { kind: 'size', name: 'sky', count: 1, larger: true }] }],
    image: { ref: 'x', width: 1, height: 1, path: 'C:/proof.jpg' } };
  it('says each screen in a sentence, three things by name, and what to do once at the end', () => {
    const [opening, inside] = gameEnlargedLines(report);
    expect(opening).toBe('Enlarged while it runs (520x820 to 1280x720), "Press Enter" is no longer in the window. A fresh start at that size shows it in place.');
    expect(inside).toMatch(/flame \(3\), seed, orb \(2\) and 1 more are no longer in the window; sky is much larger\. .*Enlarged on the left, a fresh start on the right: C:\/proof\.jpg$/);
  });
  it('is rebuilt field by field, without its picture', () => {
    const { image: _image, ...plain } = report;
    expect(checkedGameEnlargedReport({ ...report, more: 1 })).toEqual(plain);
    for (const wrong of [null, {}, { ...plain, screens: [] }, { ...plain, from: [0, 820] }, { ...plain, screens: [{ where: 'else', things: report.screens[0]!.things }] },
      { ...plain, screens: [{ where: 'inside', things: [{ kind: 'gone', name: 'x'.repeat(61), count: 1 }] }] }, { ...plain, screens: [{ where: 'inside', things: [{ kind: 'broken', name: 'x', count: 1 }] }] }]) expect(checkedGameEnlargedReport(wrong)).toBeNull();
  });
});
