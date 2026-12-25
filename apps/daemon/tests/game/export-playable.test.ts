/**
 * A built web game as one HTML file that plays from `file://`.
 *
 * 2026-11-10 beginner audit: the game could not leave OpenPixo without a public link.
 * Its dist/index.html opened from disk was blank (an absolute `/assets/` module script,
 * which Chromium also refuses under file://), and the export menu offered PDF and image
 * exports from the design tool. The file this builds was played from file:// in GPU
 * Chromium during the fix (Phaser 3.90, WebGL and Web Audio).
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { buildPlayableHtml, GameExportError } from '../../src/game/export-playable.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const index = `<!doctype html><html><head><meta charset="UTF-8" /><title>火星农场</title>
<link rel="icon" href="/favicon.png" />
<link rel="modulepreload" crossorigin href="/assets/vendor.js">
<link rel="stylesheet" crossorigin href="/assets/index.css">
<script type="module" crossorigin src="/assets/index.js"></script>
</head><body><div id="game"></div><img src="./art/logo.png" alt=""></body></html>`;

function files(code: string): Map<string, Buffer> {
  return new Map([
    ['assets/index.js', Buffer.from(code)],
    ['assets/index.css', Buffer.from('body{background:url(../art/bg.png)}')],
    ['art/logo.png', png], ['art/bg.png', png], ['art/potato-sheet.png', png], ['favicon.png', png],
  ]);
}

describe('a playable single-file export', () => {
  it('only rewrites real elements, preserving inline strings, attributes, comments and CSS byte for byte', () => {
    const markup = '<img crossorigin src="art/logo.png"><link rel="modulepreload" href="vendor.js">';
    const code = `<script>const template = '${markup}';</script>`;
    const style = `<style>p:after{content:'${markup}'}</style>`;
    const other = `<!-- ${markup} --><div title='${markup}'></div>`;
    const page = `<html><head>${code}${style}</head><body>${other}<img alt="a > b" crossorigin src="art/logo.png"></body></html>`;
    const { html } = buildPlayableHtml(page, files(''));
    expect(html).toContain(code);
    expect(html).toContain(style);
    expect(html).toContain(other);
    expect(html).toContain('<img alt="a > b" src="data:image/png;base64,');
  });

  const { html, embedded } = buildPlayableHtml(index, files('this.load.image("potato","art/potato-sheet.png");const s="</script>";'));

  it('inlines the game script, keeping it a module, and loads nothing from disk', () => {
    expect(html).toContain('<script type="module">this.load.image("potato","art/potato-sheet.png")');
    expect(html).not.toMatch(/<script[^>]*\bsrc=/);
    expect(html).not.toContain('modulepreload');
    expect(html).not.toContain('crossorigin');
  });

  it('escapes a closing script tag inside the game code', () => {
    expect(html).toContain('const s="<\\/script>"');
  });

  it('embeds stylesheets and static references as data', () => {
    expect(html).toContain('<style>body{background:url(data:image/png;base64,');
    expect(html).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="">/);
    expect(html).toMatch(/<link rel="icon" href="data:image\/png;base64,/);
  });

  it('serves the files the game loads at run time from the page itself', () => {
    // Six built files: the script and the stylesheet are inline, the four images embedded.
    expect(embedded).toBe(4);
    expect(html).toContain('"art/potato-sheet.png":["image/png"');
    // The loader runs before the game script.
    expect(html.indexOf('XMLHttpRequest.prototype.open')).toBeLessThan(html.indexOf('this.load.image'));
  });

  it('executes a fixture offline and resolves a dynamic JSON request from the embedded bytes', async () => {
    const { JSDOM } = createRequire(import.meta.url)('jsdom');
    const page = '<script>window.result = fetch("levels/" + 1 + ".json").then(r => r.json())</script>';
    const exported = buildPlayableHtml(page, new Map([['levels/1.json', Buffer.from('{"score": 27}')]]));
    // Only the fixed test script runs. A network request would fail the test.
    const dom = new JSDOM(exported.html, {
      url: 'file:///game.html',
      runScripts: 'dangerously',
      beforeParse(window: { Blob: typeof Blob; URL: typeof URL; fetch: (url: string) => Promise<Response> }) {
        window.Blob = Blob;
        window.URL.createObjectURL = URL.createObjectURL;
        window.fetch = async url => {
          if (!url.startsWith('blob:')) throw new Error('Unexpected external resource');
          try { return await fetch(url); } finally { URL.revokeObjectURL(url); }
        };
      },
    });
    try { await expect(dom.window.result).resolves.toEqual({ score: 27 }); }
    finally { dom.window.close(); }
  });

  // Vite with `--base ./` (the starters' build) finds an imported picture from the script's own address.
  it('still finds the files a script looks for next to itself', () => {
    const page = '<html><head><script type="module" src="./assets/index.js"></script></head><body></body></html>';
    const { html } = buildPlayableHtml(page, files('const hero=""+new URL("hero.png",import.meta.url).href;'));
    const expression = /const hero=(.+?);<\/script>/u.exec(html)![1]!;
    expect(new Function('location', `return ${expression}`)({ href: 'file:///C:/Games/farm.html' })).toBe('file:///C:/Games/assets/hero.png');
  });

  // The address was put into the raw text, so its double quotes ended a string that only mentions it and the file opened blank.
  it('leaves the same words alone in a string, a regular expression and a comment', () => {
    const page = '<html><head><script type="module" src="./assets/index.js"></script></head><body></body></html>';
    const words = 'const note="needs import.meta.url",rule=/import.meta.url/,other=note.import?.meta.url;/* import.meta.url */';
    const { html } = buildPlayableHtml(page, files(`${words}const hero=\`import.meta.url ${'${new URL("hero.png",import.meta.url).href}'}\`;`));
    expect(html).toContain(words);
    const expression = /const hero=(.+?);<\/script>/u.exec(html)![1]!;
    expect(new Function('location', `return ${expression}`)({ href: 'file:///C:/Games/farm.html' })).toBe('import.meta.url file:///C:/Games/assets/hero.png');
  });

  it('still fills in the address in a script the parser cannot read', () => {
    const page = '<html><head><script type="module" src="./assets/index.js"></script></head><body></body></html>';
    const { html } = buildPlayableHtml(page, files('@sealed class Hero{};const at=import.meta.url;'));
    expect(html).toContain('const at=new URL("assets/index.js",location.href).href;');
  });

  it('refuses a game split into several script files, which file:// cannot load', () => {
    const split = files('import{a}from"./vendor.js";a();');
    split.set('assets/vendor.js', Buffer.from('export const a=()=>{};'));
    expect(() => buildPlayableHtml(index, split)).toThrow(GameExportError);
    try { buildPlayableHtml(index, split); } catch (error) { expect((error as GameExportError).code).toBe('GAME_EXPORT_SPLIT_SCRIPTS'); }
  });

  it('moves a deferred classic script to the end of the page, where it still finds the body', () => {
    const page = '<html><head><script defer src="game.js"></script></head><body><canvas></canvas></body></html>';
    const out = buildPlayableHtml(page, new Map([['game.js', Buffer.from('document.body.dataset.ok="1"')]])).html;
    expect(out.indexOf('document.body.dataset.ok')).toBeGreaterThan(out.indexOf('<canvas>'));
  });

  it('finds the real </body> and <head>, not the ones inside the game code', () => {
    const page = '<html><head><script type="module" src="main.js"></script></head><body><script defer src="late.js"></script></body></html>';
    const out = buildPlayableHtml(page, new Map([
      ['main.js', Buffer.from('const tpl = "<head></head><body></body>";')],
      ['late.js', Buffer.from('window.late = 1')],
    ])).html;
    expect(out).toContain('const tpl = "<head></head><body></body>";');
    expect(out.lastIndexOf('window.late = 1')).toBeGreaterThan(out.indexOf('const tpl'));
    expect(out.indexOf('XMLHttpRequest.prototype.open')).toBeLessThan(out.indexOf('const tpl'));
  });

  // 2026-11-28 review: the page's attribute rewrites ran after the game code was inlined, so they
  // rewrote the code too: a `src="…"` string became a data URI (the file then shipped twice), and
  // markup the game builds lost its `crossorigin` and its `<link>`.
  it('leaves the inlined game code and stylesheet exactly as they were built', () => {
    const code = 'el.innerHTML=\'<img src="art/logo.png" crossorigin="anonymous"><link rel="stylesheet" href="assets/index.css">\';';
    const css = 'body{background:url(../art/bg.png)} .x::after{content:\' src="art/logo.png"\'}';
    const built = files(code);
    built.set('assets/index.css', Buffer.from(css));
    const out = buildPlayableHtml(index, built).html;
    expect(out).toContain(`<script type="module">${code}</script>`);
    expect(out).toContain('.x::after{content:\' src="art/logo.png"\'}');
    // The page's own references are still rewritten.
    expect(out).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="">/);
    expect(out).not.toMatch(/<script[^>]*\bcrossorigin/);
  });
});
