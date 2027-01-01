import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { lastScriptCommand } from './install-deps.js';

/**
 * In the page of a game that Run started, before anything of the game's. A page that loads itself again with every file the AI
 * saves starts the game over under the hands of whoever plays it. This one waits: until the changes have settled, and until
 * nobody has touched the game for five minutes. Reading the chat or writing in it is no end of a game. Who has only watched
 * keeps it for a minute, or 15 s once they turned to something else. Meanwhile it tells the view around it, which offers the
 * new version (`packages/contracts/src/api/game-page.ts`). `openpixo.change()` says that something changed. What the user
 * asked for after they last touched the game comes as soon as the AI is done.
 *
 * It never takes the keyboard by itself: Phaser asks for it when it starts, and what somebody was writing beside it went into
 * the game. The user's own click and the view (`giveKeysToGame`) give it.
 *
 * It never leaves a game that works for a half-made one: between two saves one file asks another for something that is not
 * there yet. `openpixo.whole` asks the server (true, false, or a rejection while no server answers). Only the end of an agent
 * run settles it: what does not fit together then is what the run left, and the user has to know. Files can all fit together
 * and still be half of a change, which only the daemon can tell (`mid-change.ts`): the server answers 503 then, and the page
 * asks again. A page on which nothing ever started has no game to keep and takes what fits.
 *
 * It also tells when an error has stopped the game. A game asks for its next picture while it draws one: after an error in
 * between, Phaser and three.js never ask again, and the player sees a game that seems to wait. So does one that asks first
 * and then fails in every picture. An error alone is none of this, and neither is a page that draws only when it is clicked.
 * A game that fails before its first picture never starts: its page is loaded, and nothing is on it.
 *
 * And it tells when there is something to see. A game draws from its first moment, and everything it draws is empty until its
 * pictures are loaded: the view around it leaves the last picture of the game in place until then.
 */
export const LIVE_PAGE = `const openpixo = (() => {
  const now = () => performance.now(), framed = parent !== window;
  let used = -Infinity, changed = null, wanted = -Infinity, held = false, asking = false, fits = null, told = Infinity, touched = false;
  const say = (news, more) => { if (framed) parent.postMessage({ openpixo: news, ...more }, '*'); };
  const again = () => { changed = now(); }, change = () => { again(); told = Infinity; };
  const live = { change, framed, whole: () => {
    const scripts = [...document.querySelectorAll('script[type="module"][src]')].map(script => new URL(script.src)).filter(({ origin }) => origin === location.origin);
    return fetch('/openpixo/whole?' + new URLSearchParams([...scripts.map(({ pathname }) => ['script', pathname]), ...(empty ? [['any', '']] : [])])).then(({ ok, status }) => {
      if (status === 503) throw new Error('The AI is in the middle of a change');
      return ok;
    });
  } };
  // A page that shows Vite's error, or nothing, is no game anybody plays.
  const played = () => (held || now() - used < (touched ? 300000 : document.hasFocus() ? 60000 : 15000)) && !empty && !document.querySelector('vite-error-overlay');
  const padUsed = () => { try { return [...navigator.getGamepads()].some(pad => pad && (pad.buttons.some(button => button.pressed) || pad.axes.some(axis => Math.abs(axis) > 0.25))); } catch { return false; } };
  for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel']) addEventListener(type, () => {
    if (type !== 'pointermove' || document.hasFocus()) used = now();
    if (type === 'keydown' || type === 'pointerdown') touched = true;
  }, { capture: true, passive: true });
  if (framed) {
    const own = window.focus?.bind(window), element = window.HTMLElement?.prototype, focus = element?.focus;
    let later = null;
    if (own) window.focus = () => { if (document.hasFocus()) own(); };
    if (focus) element.focus = function (options) { if (document.hasFocus()) focus.call(this, options); else later = () => focus.call(this, options); };
    addEventListener('focus', () => { later?.(); later = null; });
  }
  const draw = window.requestAnimationFrame?.bind(window), second = 60;
  let draws = false, asked = 0, faults = 0, error = null, stopped = false, early = null, empty = false;
  // Right after the game has drawn: a moment later the browser has emptied a WebGL canvas.
  let shown = false, looks = 0;
  const painted = canvas => {
    if (!canvas.width || !canvas.height) return false;
    const small = new OffscreenCanvas(32, 18).getContext('2d', { willReadFrequently: true });
    small.drawImage(canvas, 0, 0, 32, 18);
    const { data } = small.getImageData(0, 0, 32, 18);
    return data.some((part, at) => Math.abs(part - data[at % 4]) > 8);
  };
  const look = () => {
    if (shown) return;
    try { shown = Boolean(document.body?.innerText.trim() || document.querySelector('img, svg, video')) || [...document.querySelectorAll('canvas')].some(painted); } catch { shown = true; }
    if (shown) say('shows');
  };
  if (framed) say('loads');
  if (draw) window.requestAnimationFrame = picture => { draws = true; asked++; return draw(shown ? picture : at => { try { return picture(at); } finally { if (looks++ % 10 === 0) look(); } }); };
  const watch = left => draw(() => {
    if (left) { watch(left - 1); return; }
    const stands = !asked || faults > second / 2;
    if (stands !== stopped) { stopped = stands; say(stands ? 'stopped' : 'goes-on', stands ? { error } : {}); }
    asked = faults = 0;
    if (stands) watch(second); else error = null;
  });
  const neverStarts = says => { if (!draws) early ??= { says: String(says).slice(0, 4000), at: now() }; };
  addEventListener('error', fault => {
    faults++;
    if (error !== null) return;
    const says = String(fault.error?.stack ?? fault.message).slice(0, 4000);
    if (!draws) { neverStarts(says); return; }
    error = says;
    asked = 0; faults = 1;
    watch(second);
  });
  addEventListener('message', ({ source, data }) => {
    if (!framed || source !== parent || !data) return;
    if (data.openpixo === 'take') wanted = now();
    if (data.openpixo === 'hold') held = true;
    if (data.openpixo === 'free' && held) { held = false; used = now(); }
    if (data.openpixo === 'changed' && now() - used > data.asked) { used = -Infinity; touched = false; }
    if (data.openpixo === 'changed') { change(); told = now(); say(played() ? 'waiting' : 'taking'); }
  });
  setInterval(() => {
    if (padUsed()) { used = now(); touched = true; }
    look();
    const blank = early !== null && !draws && document.readyState === 'complete' && now() - early.at > 1000 && !document.querySelector('canvas, vite-error-overlay') && !document.body.innerText.trim();
    if (blank !== empty) { empty = blank; say(blank ? 'stopped' : 'goes-on', blank ? { error: early.says, neverStarted: true } : {}); }
    if (changed === null || asking) return;
    const asked = now() - wanted < 3000, saved = changed;
    if (!asked && now() - changed < 1500) return;
    if (!asked && played() && fits === changed) { say('waiting'); return; }
    asking = true;
    // A server that is just being started again would leave an error page where the game was.
    live.whole().then(whole => {
      asking = false;
      if (changed !== saved) return;
      if (!whole && !(now() - told > 5000)) { again(); return; }
      fits = saved;
      if (!asked && played()) { say('waiting'); return; }
      changed = null;
      location.reload();
    }, () => { asking = false; again(); });
  }, 250);
  return Object.assign(live, { played, neverStarts });
})();`;

/**
 * The same with Vite, whose page loads itself again when a module it uses was saved, and when its server comes back.
 * A reload that no file caused, right after loading, is let through: Vite has found another package and what it sent so far
 * does not fit together (a three.js game with a new loader had two copies of three.js). `server.hmr: false` would drop that too.
 */
const VITE_PAGE = `${LIVE_PAGE}
let up = Infinity;
addEventListener('load', () => { up = performance.now(); });
import.meta.hot.on('vite:beforeFullReload', reload => {
  if (reload.path === '*' && !reload.triggeredBy && performance.now() - up < 10000) return;
  openpixo.change();
  // Meant for a page that this is not, so Vite leaves it alone. A promise would keep it from hearing of the next file.
  reload.path = '/openpixo/waits.html';
});
// Vite ends when it looks at a file that is just being written, and is started again. What was saved meanwhile is news too.
import.meta.hot.on('vite:ws:disconnect', async () => {
  while (!await fetch(location.href).then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 1000));
  openpixo.change();
  return new Promise(() => {});
});
// Another page of the game asked for a file that is broken just now, and the one that is played has what it needs. Or this one
// could not start: the view around it says so in words anybody understands. In a browser of its own Vite's page of code stays.
import.meta.hot.on('vite:error', ({ err } = {}) => {
  if (!openpixo.framed && !openpixo.played()) return;
  setTimeout(() => { for (const overlay of document.querySelectorAll('vite-error-overlay')) overlay.remove(); });
  openpixo.neverStarts([err?.message, err?.id, err?.frame].filter(Boolean).join('\\n'));
});
`;

/**
 * The cache is our own: Vite builds the packages anew when the list of plugins differs, also under a server that runs.
 * `GameRunManager.refresh` touches what an agent run changed, in case Vite missed it. What Vite has already reported as it is
 * now is no news: whoever plays the newest version would be told that there is a newer one.
 *
 * `/openpixo/whole?script=…` goes through the game's own modules from these on: each can be read, and has what the others ask
 * it for by name. What the look at the text cannot tell counts as there. Before that it asks the daemon whether an AI is in
 * the middle of a change, unless the page takes `any`. A daemon that does not answer is asked again.
 */
const VITE_CONFIG = `// Written by OpenPixo, which starts games without a Vite config of their own with it (apps/daemon/src/game/live-page.ts).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const page = ${JSON.stringify(VITE_PAGE)};
const same = (reported, file) => {
  try {
    const content = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (reported.get(file) === content) return true;
    reported.set(file, content);
  } catch { reported.delete(file); }
  return false;
};
const has = (code, name) => /\\bexport\\s*\\*|\\bexport\\s+(?:const|let|var)\\s*[{[]/u.test(code) || (name === 'default' ? /\\bexport\\s+default\\b|\\bexport\\s*\\{[^}]*\\bdefault\\b/u
  : new RegExp('\\\\bexport\\\\s+(?:(?:const|let|var)\\\\b[^;]*|(?:async\\\\s+)?function\\\\s*\\\\*?\\\\s*|class\\\\s+|\\\\{[^}]*)(?<![\\\\w$])' + name.replaceAll('$', '\\\\$') + '(?![\\\\w$])', 'u')).test(code);
const own = url => url.startsWith('/') && !url.startsWith('/@') && !url.includes('/node_modules/') && /\\.[cm]?[jt]sx?(?:\\?|$)/u.test(url);
const fits = async (client, scripts) => {
  const plain = url => url.replace(/([?&])t=\\d+&?/u, '$1').replace(/[?&]$/u, ''), codes = new Map(), asks = [];
  const visit = async url => {
    if (codes.has(url) || !own(url)) return;
    codes.set(url, null);
    const { code } = await client.transformRequest(url);
    codes.set(url, code);
    for (const [, whole, names = '', from] of code.matchAll(/^\\s*import\\s+(?:([\\w$]+)\\s*,?\\s*)?(?:\\{([^}]*)\\}\\s*)?from\\s*"([^"]+)"/gmu)) {
      for (const name of [whole ? 'default' : '', ...names.split(',')]) if (name.trim()) asks.push([plain(from), name.trim().split(/\\s+as\\s+/u)[0]]);
    }
    await Promise.all([...(await client.moduleGraph.getModuleByUrl(url))?.importedModules ?? []].map(module => visit(plain(module.url))));
  };
  await Promise.all(scripts.map(visit));
  return asks.every(([from, name]) => !codes.get(from) || has(codes.get(from), name));
};
const midChange = async () => {
  const url = process.env.PIXO_GAME_STATUS_URL;
  return url ? fetch(url).then(response => response.json()).then(status => status.midChange === true, () => true) : false;
};
export default {
  cacheDir: 'node_modules/.vite/openpixo',
  plugins: [{
    name: 'openpixo',
    configureServer({ watcher, middlewares, environments }) {
      middlewares.use('/openpixo/whole', async (request, response) => {
        const { searchParams } = new URL(request.url, 'http://localhost');
        if (!searchParams.has('any') && await midChange()) { response.writeHead(503).end(); return; }
        const whole = await fits(environments.client, searchParams.getAll('script')).catch(() => false);
        response.writeHead(whole ? 204 : 409).end();
      });
      const reported = new Map(), emit = watcher.emit;
      watcher.emit = function (event, file, ...rest) {
        if (event === 'unlink') reported.delete(file);
        return event === 'change' && same(reported, file) ? false : emit.call(this, event, file, ...rest);
      };
    },
    transformIndexHtml: { order: 'pre', handler: () => [{ tag: 'script', attrs: { type: 'module' }, children: page, injectTo: 'head-prepend' }] },
  }],
};
`;

/** Vite's dev server for the folder it is started in, with nothing said about its settings. */
const PLAIN_VITE = /^vite(?:\s+(?:dev|serve))?(?:\s+--(?:host|port|configLoader)(?:[\s=][\w.:]+)?|\s+--(?:open|strictPort))*$/u;
/** The package manager hands the path to a shell. Nothing in here means anything to one inside quotes. */
const PLAIN_PATH = /^[\p{L}\p{M}\p{N}\s_.:/\\()~@+,=#-]+$/u;

/**
 * The settings to start a game's Vite with so that its page waits for somebody who plays, or null for a game that must run as
 * it is: one with settings of its own, or a Vite this was not written for. They are kept with the daemon's data, not in the game.
 */
export async function liveViteConfig(cwd: string, script: string, dataDir: string): Promise<string | null> {
  if (!PLAIN_VITE.test(lastScriptCommand(script)) || !PLAIN_PATH.test(dataDir)) return null;
  try {
    if ((await readdir(cwd)).some(file => /^vite\.config\./u.test(file))) return null;
    const vite = JSON.parse(await readFile(path.join(cwd, 'node_modules', 'vite', 'package.json'), 'utf8')) as { version: string };
    if (!/^7\./u.test(vite.version)) return null;
    const file = path.join(dataDir, 'game-run', 'vite.config.mjs');
    if (await readFile(file, 'utf8').catch(() => null) !== VITE_CONFIG) await replaceFile(file, VITE_CONFIG);
    return file.replaceAll('\\', '/');
  } catch { return null; }
}

/** Another game may be reading it. */
async function replaceFile(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, content); await rename(temporary, file); }
  finally { await rm(temporary, { force: true }); }
}
