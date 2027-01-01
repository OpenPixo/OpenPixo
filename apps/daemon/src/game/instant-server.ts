import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import nodeModule from 'node:module';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { resolveSafeReal } from '../projects.js';
import path from 'node:path';
import { pipeline, type Duplex } from 'node:stream';
import { findRealTagEnd, HTML_TAG_PATTERNS, prependAfterDoctype } from '@openpixo/contracts/runtime/html-injection-points';
import { isLoopbackHostname, normalizeLocalAuthority } from '../http/local-daemon-request.js';
import { mimeForPath } from './export-playable.js';
import { LIVE_PAGE } from './live-page.js';
import type { InstantPackages } from './templates.js';

const EVENTS_PATH = '/@openpixo/events';
const PACKAGES_PATH = '/@openpixo/packages/';
/** Where Vite looks for a path as the page asks for it: the public folder, the game, then a module's left-out extension. */
const LOOKUPS = [(file: string) => `public/${file}`, (file: string) => file, (file: string) => `${file}.ts`, (file: string) => `${file}.js`];
const RELOAD_DELAY_MS = 100;
const WARM_UP_MS = 30_000;
const WARM_UP_REQUESTS = 100;

/** Entry, manifest and module reads all follow the same visible-file rule. */
async function gameFile(root: string, relative: string): Promise<string> {
  const file = await resolveSafeReal(root, relative, { baseDir: root });
  if (path.relative(root, file).split(path.sep).some(part => part.toLowerCase() === 'node_modules')
    || !(await stat(file)).isFile()) throw new Error('not a game file');
  return file;
}

/**
 * In the page before anything of the game's: a change to a file it loaded reloads it once
 * nobody plays, as in every game that runs (`live-page.ts`). When the dev server is ready, a page
 * that plays is not touched; one that failed to load something only the dev server understands
 * tries again there.
 */
const PAGE_SCRIPT = `(() => {
  ${LIVE_PAGE}
  let broken = false;
  addEventListener('error', () => { broken = true; }, true);
  const events = new EventSource(${JSON.stringify(EVENTS_PATH)});
  events.addEventListener('changed', openpixo.change);
  events.addEventListener('ready', () => { if (broken) location.reload(); });
})();`;

export interface InstantServer {
  readonly url: string;
  readonly handedOver: boolean;
  /** Answers every later load from the dev server, at the same address. The page on screen keeps playing. */
  handOver(devServerUrl: string): void;
  close(): Promise<void>;
}

/**
 * Whether this game can play on the packages its template ships: a plain Vite page that
 * needs nothing else at run time. Build tools do not count, since nothing is built.
 */
export async function playsBeforeInstall(cwd: string, packages: InstantPackages): Promise<boolean> {
  try {
    const files = await readdir(cwd);
    if (!files.includes('index.html') || files.some(file => /^vite\.config\./u.test(file))) return false;
    const root = await realpath(cwd);
    await gameFile(root, 'index.html');
    const manifest = JSON.parse((await readFile(await gameFile(root, 'package.json'), 'utf8')).replace(/^\uFEFF/u, '')) as { dependencies?: Record<string, unknown> };
    return Object.entries(manifest.dependencies ?? {}).every(([name, version]) => Object.hasOwn(packages, name) && packages[name]!.version === version);
  } catch { return false; }
}

/**
 * Plays a game from its own source files while its packages are still being installed:
 * the few things Vite does for such a game (types removed, `?raw`, extensions and the
 * public folder), with the shipped packages in place of `node_modules`. It answers this
 * computer only, reads nothing outside the game and nothing hidden in it.
 */
export async function startInstantServer({ port, root: folder, packages, watch, midChange, log }: {
  port: number;
  root: string;
  packages: InstantPackages;
  /** Calls back with the game's changed files, relative to `root` with `/`. */
  watch: (onChange: (file: string) => void) => () => unknown;
  /** See `GameRunStatus.midChange`. */
  midChange?: (() => Promise<boolean>) | undefined;
  log: (line: string) => void;
}): Promise<InstantServer> {
  const root = await realpath(folder);
  const loaded = new Set<string>();
  const pages = new Set<ServerResponse>();
  const upgraded = new Set<Duplex>();
  let devServer: string | null = null;
  let reload: ReturnType<typeof setTimeout> | undefined;

  const announce = (event: 'changed' | 'ready') => { for (const page of pages) page.write(`event: ${event}\ndata: 1\n\n`); };
  const unwatch = watch(file => {
    if (!loaded.has(file.toLowerCase())) return;
    clearTimeout(reload);
    reload = setTimeout(() => announce('changed'), RELOAD_DELAY_MS);
  });

  /** The game's file this path names, or null for anything that is not plainly one of its own. */
  async function find(pathname: string): Promise<{ relative: string; contents: Buffer } | null> {
    const asked = pathname.slice(1);
    if (/[\\:\0]/u.test(asked)) return null;
    for (const lookup of LOOKUPS) {
      const relative = path.posix.normalize(lookup(asked));
      // Also when it is not there: the page wants to know when it is.
      loaded.add(relative.toLowerCase());
      try {
        const file = await gameFile(root, relative);
        return { relative, contents: await readFile(file) };
      } catch { /* the next place */ }
    }
    return null;
  }

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(body);
    };
    const refuse = (status: number, reason: string) => send(status, 'text/plain; charset=utf-8', reason);
    const script = (body: string | Buffer) => send(200, 'text/javascript', body);
    if (!asksThisComputer(req)) return refuse(403, 'Forbidden');
    if (!devServer && req.method !== 'GET' && req.method !== 'HEAD') return refuse(405, 'Method not allowed');
    const [rawPath = '', query = ''] = (req.url ?? '').split(/\?(.*)/su);
    let pathname: string;
    try { pathname = decodeURIComponent(rawPath); } catch { return refuse(400, 'Bad request'); }

    if (pathname === EVENTS_PATH) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write(devServer ? 'event: ready\ndata: 1\n\n' : ':\n\n');
      pages.add(res);
      res.once('close', () => pages.delete(res));
      return;
    }
    if (pathname.startsWith(PACKAGES_PATH)) {
      const { name, file } = /^(?<name>.+?)(?<file>\.module)?\.js$/u.exec(pathname.slice(PACKAGES_PATH.length))?.groups ?? {};
      if (!name || !Object.hasOwn(packages, name)) return refuse(404, 'Not found');
      if (file) return script(await readFile(packages[name]!.file));
      // `import Phaser from 'phaser'` is how games write it; the shipped file has named exports only.
      const module = JSON.stringify(`./${encodeURIComponent(name)}.module.js`);
      return script(`import * as all from ${module};\nexport * from ${module};\nexport default all.default ?? all;\n`);
    }
    if (devServer) {
      const onward = request(devServer, { path: req.url, method: req.method, headers: req.headers }, response => {
        res.writeHead(response.statusCode!, response.headers);
        pipeline(response, res, () => {});
      });
      onward.on('error', () => { if (res.headersSent) res.destroy(); else refuse(502, 'The game server did not answer'); });
      res.once('close', () => onward.destroy());
      req.pipe(onward);
      return;
    }
    // As the dev server answers it later (`live-page.ts`), without a look at whether the files fit together.
    if (pathname === '/openpixo/whole') {
      res.writeHead(!new URLSearchParams(query).has('any') && await midChange?.() ? 503 : 204).end();
      return;
    }
    if (pathname === '/' || pathname === '/index.html') {
      loaded.add('index.html');
      const entry = await gameFile(root, 'index.html').catch(() => null);
      if (!entry) return refuse(404, 'Not found');
      return send(200, 'text/html; charset=utf-8', withPageScript(await readFile(entry, 'utf8'), packages));
    }
    const found = await find(pathname);
    if (!found) return refuse(404, 'Not found');
    if (query.split('&').includes('raw')) return script(`export default ${JSON.stringify(found.contents.toString('utf8'))};\n`);
    if (!/\.m?ts$/u.test(found.relative)) return send(200, mimeForPath(found.relative), found.contents);
    try { return script(withoutTypes(found.contents.toString('utf8'))); }
    catch (error) {
      const reason = `${found.relative}: ${error instanceof Error ? error.message : String(error)}`;
      log(reason);
      return refuse(500, reason);
    }
  }

  const server = createServer((req, res) => {
    answer(req, res).catch(error => { if (!res.headersSent) res.writeHead(500); res.end(); log(error instanceof Error ? error.message : String(error)); });
  });
  // The dev server tells its page about changed files over a WebSocket, which the page opens at this address.
  server.on('upgrade', (req, socket, head) => {
    if (!devServer || !asksThisComputer(req)) { socket.destroy(); return; }
    const { hostname, port } = new URL(devServer);
    const onward = connect(Number(port), hostname.replace(/^\[|\]$/gu, ''));
    const headers = req.rawHeaders.map((value, index) => index % 2 ? `${value}\r\n` : `${value}: `).join('');
    onward.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n`);
    onward.write(head);
    for (const [from, to] of [[socket, onward], [onward, socket]] as const) {
      upgraded.add(from);
      from.on('error', () => {}).once('close', () => { upgraded.delete(from); to.destroy(); });
      from.pipe(to);
    }
  });
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  } catch (error) { await unwatch(); throw error; }
  let closing: Promise<void> | undefined;
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
    get handedOver() { return devServer !== null; },
    handOver(devServerUrl) { devServer = devServerUrl; announce('ready'); },
    close: () => closing ??= (async () => {
      clearTimeout(reload);
      server.closeAllConnections();
      for (const socket of upgraded) socket.destroy();
      await Promise.all([unwatch(), new Promise<void>(resolve => server.close(() => resolve()))]);
    })(),
  };
}

/** A website that points its own name at this computer still sends that name. */
function asksThisComputer(req: IncomingMessage): boolean {
  const host = normalizeLocalAuthority(req.headers.host);
  return !!host && isLoopbackHostname(host.hostname);
}

function withPageScript(html: string, packages: InstantPackages): string {
  const imports = Object.fromEntries(Object.keys(packages).map(name => [name, `${PACKAGES_PATH}${encodeURIComponent(name)}.js`]));
  const head = `<script type="importmap">${JSON.stringify({ imports })}</script><script>${PAGE_SCRIPT}</script>`;
  const at = findRealTagEnd(html, HTML_TAG_PATTERNS.headOpen);
  return at < 0 ? prependAfterDoctype(html, head) : html.slice(0, at) + head + html.slice(at);
}

function withoutTypes(source: string): string {
  const { stripTypeScriptTypes } = nodeModule as unknown as { stripTypeScriptTypes?: (code: string, options: { mode: 'transform' }) => string };
  if (!stripTypeScriptTypes) throw new Error('This version of Node cannot run TypeScript directly');
  return stripTypeScriptTypes(source, { mode: 'transform' });
}

/**
 * Loads the page the way a browser would. Vite prepares a module when it is first asked
 * for, and Phaser takes it a few seconds; done here, the next reload is as quick as the last.
 */
export async function warmUpDevServer(url: string): Promise<void> {
  const signal = AbortSignal.timeout(WARM_UP_MS);
  const { origin } = new URL(url);
  const asked = new Set<string>([url]);
  for (const next of asked) {
    if (asked.size > WARM_UP_REQUESTS) return;
    try {
      const response = await fetch(next, { signal });
      // A package is one prepared file: having it answered is enough.
      if (next.includes('/node_modules/')) { await response.arrayBuffer(); continue; }
      const text = await response.text();
      const references = next === url ? text.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gu) : text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/gu);
      for (const [, reference] of references) {
        const absolute = new URL(reference!, next);
        if (absolute.origin === origin) asked.add(absolute.href);
      }
    } catch { /* it will be prepared when the page asks */ }
  }
}
