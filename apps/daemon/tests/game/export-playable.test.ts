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

/** The exported page, opened from disk with its scripts running. Only a request for a file inside the page is answered. */
function open(html: string) {
  const { JSDOM } = createRequire(import.meta.url)('jsdom');
  // Only the fixed test scripts run. A network request would fail the test.
  return new JSDOM(html, {
    url: 'file:///game.html',
    runScripts: 'dangerously',
    beforeParse(window: Record<string, unknown> & { document: { querySelectorAll(tag: string): Iterable<{ textContent: string }> }; URL: typeof URL }) {
      window.Blob = Blob;
      window.URL.createObjectURL = URL.createObjectURL;
      window.fetch = async (url: string) => {
        if (!url.startsWith('blob:')) throw new Error('Unexpected external resource');
        try { return await fetch(url); } finally { URL.revokeObjectURL(url); }
      };
      // jsdom has no fonts and forgets the address in an @font-face rule. These keep what the browser would be asked to load.
      window.FontFace = window.NativeFontFace = class FontFace {
        source: unknown; descriptors: unknown;
        constructor(...given: unknown[]) {
          if (given.length < 2) throw new TypeError('2 arguments required');
          [, this.source, this.descriptors] = given;
        }
      };
      (window.CSSStyleSheet as { prototype: Record<string, unknown> }).prototype.insertRule = (...given: unknown[]) => given;
      Object.defineProperty(window.document, 'fonts', { value: {
        load: () => [...window.document.querySelectorAll('style')].map(style => style.textContent).join(''),
      } });
    },
  }).window;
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
    const page = '<script>window.result = fetch("levels/" + 1 + ".json").then(r => r.json())</script>';
    const window = open(buildPlayableHtml(page, new Map([['levels/1.json', Buffer.from('{"score": 27}')]])).html);
    try { await expect(window.result).resolves.toEqual({ score: 27 }); }
    finally { window.close(); }
  });

  // 2027-01-02: Phaser's `load.font` and a game's own `new FontFace` asked for the font next to the
  // exported file, where nothing is, so exported games showed their Chinese text in a system font.
  describe('fonts', () => {
    const fonts = new Map([
      ['fonts/title.ttf', Buffer.from('title ttf')], ['fonts/title.woff2', Buffer.from('title woff2')], ['fonts/标题 (1).ttf', Buffer.from('chinese')],
    ]);
    /** What the browser is asked to load: an embedded file by its bytes, anything else as written. */
    async function loaded(css: string): Promise<string> {
      let out = css;
      for (const [address] of css.matchAll(/blob:nodedata:[\w-]+/gu)) out = out.replace(address, await (await fetch(address)).text());
      return out;
    }
    function page(head = '') { return open(buildPlayableHtml(`<html><head>${head}</head><body></body></html>`, fonts).html); }

    it.each([
      // As Phaser 3.90 writes it.
      ['url(fonts/title.ttf) format("truetype")', 'url("title ttf") format("truetype")'],
      ['url("./fonts/title.ttf")', 'url("title ttf")'],
      ["URL( 'fonts/title.ttf?v=2' )", 'url("title ttf")'],
      ['url("fonts/标题 (1).ttf")', 'url("chinese")'],
      ['url(fonts/%E6%A0%87%E9%A2%98%20%281%29.ttf)', 'url("chinese")'],
      ['local("Title"), url(fonts/title.woff2) format("woff2"), url("fonts/title.ttf") format("truetype")',
        'local("Title"), url("title woff2") format("woff2"), url("title ttf") format("truetype")'],
      ['url("https://example.com/a.ttf"), url(fonts/title.ttf)', 'url("https://example.com/a.ttf"), url("title ttf")'],
    ])('answers new FontFace(…, %j)', async (source, expected) => {
      const window = page();
      try { expect(await loaded(new window.FontFace('Title', source).source)).toBe(expected); }
      finally { window.close(); }
    });

    it.each([
      'url(data:font/ttf;base64,AAEAAA==) format("truetype")', "url('data:font/ttf;base64,AAEAAA==')", 'url(blob:null/5d0c)', 'url("blob:null/5d0c")',
      'url(https://example.com/a.ttf)', 'url("fonts/missing.ttf")', 'local("Noto Sans SC")',
    ])('leaves %j as it is', source => {
      const window = page();
      try { expect(new window.FontFace('Title', source).source).toBe(source); }
      finally { window.close(); }
    });

    it('hands over a font given as bytes, its descriptors and the class itself unchanged', () => {
      const window = page();
      try {
        const bytes = new ArrayBuffer(8), view = new Uint8Array(bytes), descriptors = { weight: '900' };
        expect(new window.FontFace('Title', bytes).source).toBe(bytes);
        const face = new window.FontFace('Title', view, descriptors);
        expect(face.source).toBe(view);
        expect(face.descriptors).toBe(descriptors);
        expect(face).toBeInstanceOf(window.FontFace);
        // A face the browser made itself, for an @font-face rule.
        expect(new window.NativeFontFace('Title', 'local("Title")')).toBeInstanceOf(window.FontFace);
        const Base: new (...given: unknown[]) => { source: unknown } = window.FontFace;
        class Named extends Base {}
        const named = new Named('Title', 'url("https://example.com/a.ttf")');
        expect(named).toBeInstanceOf(Named);
        expect(named.source).toBe('url("https://example.com/a.ttf")');
        expect(() => new window.FontFace('Title')).toThrow('2 arguments required');
      } finally { window.close(); }
    });

    const rule = "@font-face{font-family:Title;src:url('./fonts/title.ttf')}";
    const answered = '@font-face{font-family:Title;src:url("title ttf")}';

    // A game that waits for `document.fonts.load` before it starts stayed blank here.
    it('answers an @font-face rule in the <style> of the page', async () => {
      const window = page(`<style>${rule} body{fill:url(#sky)}</style>`);
      try {
        await Promise.resolve();
        expect(await loaded(window.document.querySelector('style').textContent)).toBe(`${answered} body{fill:url(#sky)}`);
      } finally { window.close(); }
    });

    it('answers an @font-face rule that the game adds while it runs, also when it asks for the font at once', async () => {
      const window = page();
      try {
        const { document } = window;
        const style = document.createElement('style');
        style.textContent = rule;
        document.head.append(style);
        // The browser looks at the rules right away here, before any observer is called.
        expect(await loaded(document.fonts.load('24px Title'))).toBe(answered);
        document.body.innerHTML = `<div><style>${rule}</style></div>`;
        await Promise.resolve();
        expect(await loaded(document.querySelector('div style').textContent)).toBe(answered);
        const [inserted, index] = style.sheet.insertRule(rule, 0);
        expect(await loaded(inserted)).toBe(answered);
        expect(index).toBe(0);
      } finally { window.close(); }
    });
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
