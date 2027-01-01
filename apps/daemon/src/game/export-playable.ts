/**
 * A built web game as one HTML file that plays offline, opened straight from disk.
 *
 * Chromium refuses module scripts, `fetch` and XHR for files next to a page opened
 * from `file://`, so a build folder's index.html is blank there (2026-11-10 beginner
 * audit). Everything therefore goes inside the one page:
 *   - the game's scripts are inlined, still as modules when they were;
 *   - stylesheets and the page's own src/href references become data URIs;
 *   - every other built file is embedded, and a small loader that runs first answers
 *     the game's run-time requests for them (XHR, fetch, image, audio, worker and font URLs)
 *     with blob URLs, which a file:// page may load.
 * A game split into several script files is refused: an inline module cannot import a
 * sibling file under file://. The usual Vite build of a starter is one script.
 */
import type { GameExportErrorCode } from '@openpixo/contracts';
import { parse, tokTypes, type Token } from 'acorn';
import { load } from 'cheerio';
import { prependAfterDoctype } from '@openpixo/contracts/runtime/html-injection-points';

export class GameExportError extends Error {
  constructor(readonly code: GameExportErrorCode, message: string) { super(message); }
}

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  ico: 'image/x-icon', bmp: 'image/bmp', json: 'application/json', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', txt: 'text/plain',
  xml: 'application/xml', csv: 'text/csv', wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  bin: 'application/octet-stream', fnt: 'text/plain', atlas: 'text/plain', tmx: 'application/xml', tsx: 'application/xml',
};

export function mimeForPath(relative: string): string {
  return MIME[relative.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

/** The type of a file in the page. An export packs its pictures as WebP and keeps their names (`export-pictures.ts`). */
function mimeOf(key: string, bytes: Buffer): string {
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : mimeForPath(key);
}

/** A page reference as a key of `files`, or null when it points outside the build. */
function localKey(reference: string, files: ReadonlyMap<string, Buffer>, from = ''): string | null {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu.test(reference)) return null;
  const clean = reference.replace(/[?#].*$/u, '');
  let decoded: string;
  try { decoded = decodeURIComponent(clean); } catch { return null; }
  const parts: string[] = decoded.startsWith('/') ? [] : from.split('/').filter(Boolean);
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(part);
  }
  const key = parts.join('/');
  return files.has(key) ? key : null;
}

function dataUri(key: string, files: ReadonlyMap<string, Buffer>): string {
  const bytes = files.get(key)!;
  return `data:${mimeOf(key, bytes)};base64,${bytes.toString('base64')}`;
}

/** Inline code must not end its own script element. */
function inlineScriptText(code: string): string {
  return code.replace(/<\/(script)/giu, '<\\/$1');
}

const LOCAL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'`]((?:\.{1,2})?\/[^"'`\s]+?\.m?js)["'`]/gu;

function dirOf(key: string): string {
  return key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';
}

/** A module with `address` in place of each `import.meta.url`. The same words in a string, a comment or a regular expression stay. */
function withScriptAddress(code: string, address: string): string {
  if (!code.includes('import.meta.url')) return code;
  const spans: { start: number; end: number }[] = [];
  const last: Token[] = [];
  try {
    parse(code, { ecmaVersion: 'latest', sourceType: 'module', onToken: token => {
      last.push(token);
      if (last.length > 6) last.shift();
      if (token.type !== tokTypes.name || code.slice(token.start, token.end) !== 'url') return;
      const words = last.slice(-5), before = last.at(-6)?.type;
      if (words.map(({ start, end }) => code.slice(start, end)).join('') !== 'import.meta.url') return;
      // After a dot, `import` is only the name of some object's property.
      if (before !== tokTypes.dot && before !== tokTypes.questionDot) spans.push({ start: words[0]!.start, end: token.end });
    } });
  } catch {
    // Syntax this parser does not know. A game that uses its address has to get it all the same.
    return code.replace(/\bimport\.meta\.url\b/gu, () => address);
  }
  let out = '', cursor = 0;
  for (const { start, end } of spans) {
    out += code.slice(cursor, start) + address;
    cursor = end;
  }
  return out + code.slice(cursor);
}

/**
 * The loader that runs before the game. Kept as source text so the page carries
 * no dependency; `F` maps a build-relative path to [mime, base64].
 *
 * A font is named inside CSS: in the source of a `FontFace`, a `<style>` or a rule. The
 * observer answers a `<style>` of the page before its scripts run, and a later one before
 * it is drawn. Only `document.fonts.load` can look at the rules sooner, so it answers first.
 */
const LOADER = `(()=>{const F=__FILES__;const U={};
const base=location.href.replace(/[#?].*$/,'').replace(/[^/]*$/,'');
const drive=/^file:\\/\\/\\/[A-Za-z]:\\//;
const key=(u)=>{try{let s=String(u);if(/^(blob|data):/i.test(s))return null;s=new URL(s,base).href.replace(/[#?].*$/,'');
let r=null;if(s.startsWith(base))r=s.slice(base.length);else if(s.startsWith('file:///'))r=s.replace(drive,'').replace(/^file:\\/\\/\\//,'');else if(s.startsWith(location.origin+'/'))r=s.slice(location.origin.length+1);
if(r===null)return null;r=decodeURIComponent(r);return F[r]?r:null}catch{return null}};
const url=(u)=>{const k=key(u);if(!k)return u;if(!U[k]){const b=atob(F[k][1]);const a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);U[k]=URL.createObjectURL(new Blob([a],{type:F[k][0]}))}return U[k]};
const o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...r){return o.call(this,m,url(u),...r)};
const f=window.fetch;window.fetch=(i,init)=>f(typeof i==='string'||i instanceof URL?url(i):i instanceof Request?new Request(url(i.url),i):i,init);
for(const [C,p] of [[HTMLImageElement,'src'],[HTMLMediaElement,'src'],[HTMLSourceElement,'src'],[HTMLLinkElement,'href'],[HTMLScriptElement,'src']]){const d=Object.getOwnPropertyDescriptor(C.prototype,p);if(d&&d.set)Object.defineProperty(C.prototype,p,{...d,set(v){d.set.call(this,url(v))}})}
const sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){return sa.call(this,n,/^(src|href)$/i.test(n)?url(v):v)};
const A=window.Audio;if(A){const P=function(s){return s===undefined?new A():new A(url(s))};P.prototype=A.prototype;window.Audio=P}
const W=window.Worker;if(W){window.Worker=class extends W{constructor(u,o){super(url(u),o)}}}
const css=(s)=>s.replace(/url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"')]+))\\s*\\)/gi,(w,a,b,c)=>{const u=a??b??c,v=url(u);return v===u?w:'url("'+v+'")'});
const N=window.FontFace;if(N)window.FontFace=new Proxy(N,{construct(T,a,t){if(typeof a[1]==='string')a[1]=css(a[1]);return Reflect.construct(T,a,t)}});
const C=CSSStyleSheet.prototype;for(const n of ['insertRule','replace','replaceSync']){const d=C[n];if(d)C[n]=function(r,...i){return d.call(this,css(String(r)),...i)}}
const style=(s)=>{const t=s.textContent,c=css(t);if(c!==t)s.textContent=c};
const added=(l)=>{for(const m of l)for(const n of [m.target,...m.addedNodes])if(n.localName==='style')style(n);else if(n!==m.target&&n.querySelectorAll)n.querySelectorAll('style').forEach(style)};
const M=new MutationObserver(added);M.observe(document,{childList:true,subtree:true});
const S=document.fonts;if(S){const d=S.load;S.load=function(...a){added(M.takeRecords());return d.apply(this,a)}}
})();`;

export interface PlayableHtml { html: string; embedded: number }

/**
 * Use the HTML parser's original offsets. Serializing the tree can alter game
 * code, whitespace, quoting and inline templates, so edit only real elements.
 */
export function buildPlayableHtml(indexHtml: string, files: ReadonlyMap<string, Buffer>): PlayableHtml {
  const $ = load(indexHtml, { sourceCodeLocationInfo: true });
  const inlined = new Set<string>();
  const atEnd: string[] = [];
  const edits: { start: number; end: number; text: string }[] = [];
  const replace = (span: { startOffset: number; endOffset: number }, text: string) => {
    edits.push({ start: span.startOffset, end: span.endOffset, text });
  };

  for (const element of $('*').toArray()) {
    if (!('attribs' in element)) continue;
    const location = element.sourceCodeLocation;
    if (!location?.startTag) continue;
    const attrs = element.attribs;
    const script = element.name === 'script';
    const link = element.name === 'link';
    const rel = attrs.rel?.toLowerCase().split(/\s+/u);
    if (link && rel?.includes('modulepreload')) {
      replace(location.startTag, '');
      continue;
    }
    if (script && attrs.src && location.endTag) {
      const key = localKey(attrs.src, files);
      if (key) {
        const module = attrs.type?.toLowerCase() === 'module';
        // A build with relative paths finds a file from the script that asks for it, and that script now is the page.
        const source = files.get(key)!.toString('utf8');
        const code = module ? withScriptAddress(source, `new URL(${JSON.stringify(key)},location.href).href`) : source;
        if (module) {
          for (const match of code.matchAll(LOCAL_IMPORT)) {
            if (localKey(match[1]!, files, dirOf(key))) {
              throw new GameExportError('GAME_EXPORT_SPLIT_SCRIPTS',
                'This game is built as several script files, and a single offline file can only hold one. Ask the agent to build it as one script (for Vite: no dynamic imports, or build.rollupOptions.output.inlineDynamicImports), then export again.');
            }
          }
        }
        inlined.add(key);
        const tag = `<script${module ? ' type="module"' : ''}>${inlineScriptText(code)}</script>`;
        if (!module && ('defer' in attrs || 'async' in attrs)) {
          atEnd.push(tag);
          replace(location, '');
        } else replace(location, tag);
        continue;
      }
    }
    if (link && attrs.href && rel?.includes('stylesheet')) {
      const key = localKey(attrs.href, files);
      if (key) {
        inlined.add(key);
        const css = files.get(key)!.toString('utf8').replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/giu, (whole, _quote: string, ref: string) => {
          const target = localKey(ref, files, dirOf(key));
          return target ? `url(${dataUri(target, files)})` : whole;
        });
        replace(location.startTag, `<style>${css.replace(/<\/(style)/giu, '<\\/$1')}</style>`);
        continue;
      }
    }
    // Cheerio uses parse5 here. Its per-attribute offsets extend the shared DOM location type.
    if (!('attrs' in location)) continue;
    const spans = location.attrs as Record<string, { startOffset: number; endOffset: number }> | undefined;
    for (const name of ['src', 'href', 'poster']) {
      const span = spans?.[name];
      const reference = attrs[name];
      const key = reference ? localKey(reference, files) : null;
      if (span && key) replace(span, `${name}="${dataUri(key, files)}"`);
    }
    const cross = spans?.crossorigin;
    if (cross) {
      let startOffset = cross.startOffset;
      while (startOffset > location.startTag.startOffset && /\s/u.test(indexHtml[startOffset - 1]!)) startOffset--;
      replace({ startOffset, endOffset: cross.endOffset }, '');
    }
  }

  // Everything else is served at run time by the loader, which runs first.
  const embedded: Record<string, [string, string]> = {};
  for (const [key, bytes] of files) {
    if (key === 'index.html' || inlined.has(key)) continue;
    embedded[key] = [mimeOf(key, bytes), bytes.toString('base64')];
  }
  const loader = `<script>${LOADER.replace('__FILES__', () => JSON.stringify(embedded).replace(/</gu, '\\u003c'))}</script>`;
  const head = $('head')[0]?.sourceCodeLocation?.startTag?.endOffset;
  if (head !== undefined) edits.push({ start: head, end: head, text: `\n${loader}` });
  if (atEnd.length) {
    const body = $('body')[0]?.sourceCodeLocation?.endTag?.startOffset ?? indexHtml.length;
    edits.push({ start: body, end: body, text: `${atEnd.join('\n')}\n` });
  }
  let cursor = 0;
  let html = '';
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    html += indexHtml.slice(cursor, start) + text;
    cursor = end;
  }
  html += indexHtml.slice(cursor);
  if (head === undefined) html = prependAfterDoctype(html, `${loader}\n`);
  return { html, embedded: Object.keys(embedded).length };
}
