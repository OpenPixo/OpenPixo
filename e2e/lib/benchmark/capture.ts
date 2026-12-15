import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { join } from 'node:path';
import { type Browser, type Page } from '@playwright/test';
import { GAME_VISUAL_PROBE, isGameSnapshot, type GameSnapshot } from '@openpixo/contracts';
import { PNG } from 'pngjs';
import { T } from '../timeouts.ts';
import { layers } from './v1/layers.ts';
import { plan, viewport } from './v1/task.ts';

export const resources = join(import.meta.dirname, './v1');
export const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const dump = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value,null,2)+'\n', { flag: 'wx' });
export const read = (file: string) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
export const signature = hash(['v1/task.ts','court/build.ts','court/game.ts','capture.ts','score.ts','release.ts','blind.ts'].map(file =>
  readFileSync(join(import.meta.dirname,file), 'utf8').replaceAll('\r\n','\n')).join('\n'));

export async function makeSpecimen(browser: Browser, folder: string, includeGame = true) {
  mkdirSync(join(folder,'art'), { recursive: true });
  const page = await browser.newPage({ viewport });
  try {
    for (const [name, svg] of Object.entries(layers)) {
      await page.setContent('<style>body {margin:0;background:transparent}</style>'+svg);
      await page.locator('svg').screenshot({ omitBackground: true, path: join(folder,'art',name+'.png') });
    }
  } finally { await page.close(); }
  if (!includeGame) return;
  // Node 24 supplies type stripping. The workspace's Node 20 type declarations predate it.
  const { stripTypeScriptTypes } = nodeModule as unknown as { stripTypeScriptTypes: (source: string) => string };
  const script = stripTypeScriptTypes(readFileSync(join(resources,'specimen.ts'),'utf8'));
  const images = Object.keys(layers).map(id => '<img hidden id="'+id+'" src="art/'+id+'.png">').join('');
  writeFileSync(join(folder,'index.html'), `<!doctype html><meta charset="utf-8"><title>潮逆 · 离线校验样例</title>
<style>body{margin:0;background:#061022;display:grid;height:100vh;place-items:center}canvas{width:min(100vw,177.77778vh)}</style>
<canvas width="1280" height="720"></canvas>${images}<script>window.onload=()=>{${script}}</script>`,{ flag: 'wx' });
}

export function filesAt(folder: string, prefix = '', files = new Map<string,Buffer>()) {
  for (const entry of readdirSync(folder,{ withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isSymbolicLink() || entry.name.startsWith('.')) throw Error('Use a clean static export without links or hidden files.');
    if (entry.isDirectory()) filesAt(join(folder,entry.name),name+'/',files);
    else if (entry.isFile()) files.set(name,readFileSync(join(folder,entry.name)));
  }
  return files;
}
const mime: Record<string,string> = {
  html:'text/html; charset=utf-8', js:'text/javascript', mjs:'text/javascript', css:'text/css', json:'application/json',
  png:'image/png', webp:'image/webp', jpg:'image/jpeg', jpeg:'image/jpeg', svg:'image/svg+xml', woff2:'font/woff2',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', wasm:'application/wasm',
};
const origin = 'https://benchmark.invalid';
export type Recording = {
  snapshots: GameSnapshot[];
  frames: Record<string,string>;
  errors: string[];
  missing: string[];
  requested: string[];
  visible: string[] | null;
  browser: string;
  bundle: string;
};

async function play(browser: Browser, files: Map<string,Buffer>, out: string, recording: Recording, mask: boolean) {
  const context = await browser.newContext({ viewport, locale: 'zh-CN', timezoneId: 'UTC', deviceScaleFactor: 1,
    acceptDownloads: false, serviceWorkers: 'block', offline: true });
  const { errors, frames, snapshots, requested, missing } = recording;
  try {
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const file = decodeURIComponent(url.pathname.slice(1)) || 'index.html';
      const data = url.origin === origin && files.get(file);
      if (!data) {
        errors.push('资源不可用或非本地请求');
        return route.abort();
      }
      if (!mask && !requested.includes(file)) requested.push(file);
      const hide = mask && file === 'art/socket.png';
      return route.fulfill({ body: hide ? PNG.sync.write(new PNG({ width:80,height:80 })) : data,
        contentType: mime[file.split('.').pop()!] ?? 'application/octet-stream',
        headers: { 'Content-Security-Policy': "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; frame-src 'none'; base-uri 'none'" } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(T.medium);
    page.on('pageerror', err => errors.push(err.message.slice(0,180)));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text().slice(0,180)); });
    const epoch = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time:epoch });
    await page.clock.pauseAt(new Date(epoch.valueOf()+10000));
    await page.addInitScript(() => {
      let seed = 41021;
      Math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296);
    });
    await page.goto(origin+'/');
    for (const step of plan.playtest.script) {
      if ('wait' in step) await page.clock.runFor(step.wait);
      else if ('key' in step) {
        if ('down' in step) await page.keyboard[step.down ? 'down' : 'up'](step.key);
        else {
          await page.keyboard.down(step.key);
          await page.clock.runFor(step.holdMs ?? 80);
          await page.keyboard.up(step.key);
        }
      } else if ('capture' in step) {
        const label = mask ? 'masked' : step.capture;
        const png = await page.screenshot({ path: join(out,label+'.png') });
        frames[label] = hash(png);
        if (mask) return;
        const snap = await observe(page, label);
        if (snap) snapshots.push(snap);
        else missing.push('状态 '+label);
        const visual = await page.evaluate<string|null>(GAME_VISUAL_PROBE).catch(() => null);
        if (visual) {
          const { issues, visible } = JSON.parse(visual);
          if (label==='ready' && Array.isArray(visible)) recording.visible = visible.filter(v=>typeof v==='string');
          if (Array.isArray(issues)) for (const issue of issues) errors.push(label+' '+String(issue).slice(0,120));
        }
      } else throw Error('Unsupported input');
    }
  } finally { await context.close(); }
}

async function observe(page: Page, step: string) {
  const raw = await page.evaluate(`(() => {
    if (typeof window.openpixoState !== 'function') return null;
    const state = window.openpixoState();
    if (!state || typeof state.then === 'function') return null;
    const data = JSON.stringify(state);
    return data?.length <= 16384 ? data : null;
  })()`).catch(() => null);
  if (typeof raw !== 'string' || !raw || Buffer.byteLength(raw) > 16384) return;
  const snapshot = { step, state: JSON.parse(raw) };
  return isGameSnapshot(snapshot) ? snapshot : undefined;
}

export async function capture(browser: Browser, folder: string, out: string) {
  const files = filesAt(folder);
  const recording: Recording = { snapshots: [], frames: {}, errors: [], missing: [], requested: [], visible:null,
    browser: browser.version(), bundle: hash(JSON.stringify([...files].map(([path,bytes])=>[path,hash(bytes)]).sort())) };
  mkdirSync(out);
  if (!files.has('index.html')) recording.errors.push('缺少入口 index.html');
  else for (const mask of [false,true]) {
    try { await play(browser,files,out,recording,mask); }
    catch (error) {
      recording.missing.push((mask ? '遮罩' : '采证')+'中断 '+String(error).slice(0,180));
    }
  }
  return recording;
}

export function intact(path: string, digest: string | undefined) {
  if (!digest || !existsSync(path)) return;
  const data = readFileSync(path);
  return hash(data) === digest ? data : undefined;
}
