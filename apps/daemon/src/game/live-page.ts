import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { lastScriptCommand } from './install-deps.js';

/**
 * In the page of a game that Run started, before anything of the game's. A page that loads itself again with every file the AI
 * saves starts the game over under the hands of whoever plays it. This one waits: until the changes have settled, and until
 * nobody has touched the game for a minute (15 s once they turned to something else). Meanwhile it tells the view around it,
 * which offers the new version (`packages/contracts/src/api/game-page.ts`). `openpixo.change()` says that something changed.
 *
 * It also tells when an error has stopped the game. A game asks for its next picture while it draws one: after an error in
 * between, Phaser and three.js never ask again, and the player sees a game that seems to wait. So does one that asks first
 * and then fails in every picture. An error alone is none of this, and neither is a page that draws only when it is clicked.
 * A game that fails before its first picture never starts: its page is loaded, and nothing is on it.
 */
export const LIVE_PAGE = `const openpixo = (() => {
  const now = () => performance.now(), framed = parent !== window;
  let used = -Infinity, changed = null, wanted = -Infinity, held = false;
  const say = (news, more) => { if (framed) parent.postMessage({ openpixo: news, ...more }, '*'); };
  const change = () => { changed = now(); };
  // A page that shows Vite's error is no game anybody plays.
  const played = () => (held || now() - used < (document.hasFocus() ? 60000 : 15000)) && !document.querySelector('vite-error-overlay');
  const padUsed = () => { try { return [...navigator.getGamepads()].some(pad => pad && (pad.buttons.some(button => button.pressed) || pad.axes.some(axis => Math.abs(axis) > 0.25))); } catch { return false; } };
  for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel']) addEventListener(type, () => { if (type !== 'pointermove' || document.hasFocus()) used = now(); }, { capture: true, passive: true });
  const draw = window.requestAnimationFrame?.bind(window), second = 60;
  let draws = false, asked = 0, faults = 0, error = null, stopped = false, early = null, empty = false;
  if (draw) window.requestAnimationFrame = picture => { draws = true; asked++; return draw(picture); };
  const watch = left => draw(() => {
    if (left) { watch(left - 1); return; }
    const stands = !asked || faults > second / 2;
    if (stands !== stopped) { stopped = stands; say(stands ? 'stopped' : 'goes-on', stands ? { error } : {}); }
    asked = faults = 0;
    if (stands) watch(second); else error = null;
  });
  addEventListener('error', fault => {
    faults++;
    if (error !== null) return;
    const says = String(fault.error?.stack ?? fault.message).slice(0, 4000);
    if (!draws) { early ??= { says, at: now() }; return; }
    error = says;
    asked = 0; faults = 1;
    watch(second);
  });
  addEventListener('message', ({ source, data }) => {
    if (!framed || source !== parent || !data) return;
    if (data.openpixo === 'take') wanted = now();
    if (data.openpixo === 'hold') held = true;
    if (data.openpixo === 'free' && held) { held = false; used = now(); }
    if (data.openpixo === 'changed') { change(); say(played() ? 'waiting' : 'taking'); }
  });
  setInterval(() => {
    if (padUsed()) used = now();
    const blank = early !== null && !draws && document.readyState === 'complete' && now() - early.at > 1000 && !document.querySelector('canvas, vite-error-overlay') && !document.body.innerText.trim();
    if (blank !== empty) { empty = blank; say(blank ? 'stopped' : 'goes-on', blank ? { error: early.says } : {}); }
    if (changed === null) return;
    const asked = now() - wanted < 3000;
    if (!asked && now() - changed < 1500) return;
    if (!asked && played()) { say('waiting'); return; }
    changed = null;
    // A server that is just being started again would leave an error page where the game was.
    fetch(location.href).then(() => location.reload(), change);
  }, 250);
  return { change, played };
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
// Another page of the game asked for a file that is broken just now. The one that is played has what it needs.
import.meta.hot.on('vite:error', () => { if (openpixo.played()) setTimeout(() => { for (const overlay of document.querySelectorAll('vite-error-overlay')) overlay.remove(); }); });
`;

/**
 * The cache is our own: Vite builds the packages anew when the list of plugins differs, also under a server that runs.
 * `GameRunManager.refresh` touches what an agent run changed, in case Vite missed it. What Vite has already reported as it is
 * now is no news: whoever plays the newest version would be told that there is a newer one.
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
export default {
  cacheDir: 'node_modules/.vite/openpixo',
  plugins: [{
    name: 'openpixo',
    configureServer({ watcher }) {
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
