import { runInNewContext } from 'node:vm';
import type { WebContents } from 'electron';
import { GAME_DRAWING_HOOK, GAME_POINTER_LOCK, parseGamePlaytestRequest } from '@openpixo/contracts';
import { expect, it, vi } from 'vitest';
import { captureGamePlaytest } from '../../src/main/game-capture-playtest.js';

async function replay(state?: (coins: number) => unknown, checked = true) {
  let coins = 0;
  const page = { __openpixoPlaytest: { times: [] }, ...(state ? { openpixoState: () => state(coins) } : {}) };
  const contents = {
    debugger: {
      attach() {}, on() {}, removeListener() {}, detach() {}, isAttached() { return true; },
      async sendCommand(method: string, params?: { type?: string }) {
        if (method === 'Input.dispatchKeyEvent' && params?.type === 'keyDown') coins++;
      },
    },
    executeJavaScript: async (code: string) => runInNewContext(code, { window: page, TextEncoder }),
    capturePage: async () => ({ toJPEG: () => Buffer.from('frame'), getSize: () => ({ width: 10, height: 10 }) }),
  };
  const request = parseGamePlaytestRequest({
    durationMs: 100, script: [{ capture: 'start' }, { key: 'Enter', press: true, holdMs: 10 }, { capture: 'buy' }],
    ...(checked ? { assertions: [{ step: 'buy', path: 'coins', op: 'increased', from: 'start' }] } : {}),
  });
  const result = await captureGamePlaytest(contents as unknown as WebContents, request, async () => {});
  if (result.status !== 'passed') throw new Error('Capture failed');
  return result.playtest;
}

it('samples the game in script order, independent of periodic and final frames', async () => {
  const state = vi.fn((coins: number) => ({ coins }));
  expect((await replay(state))?.snapshots).toEqual([
    { step: 'start', state: { coins: 0 } }, { step: 'buy', state: { coins: 1 } },
  ]);
  expect(state).toHaveBeenCalledTimes(2);
  expect((await replay(state, false))?.snapshots).toBeUndefined();
  expect(state).toHaveBeenCalledTimes(2);
  expect((await replay())?.snapshots).toEqual([]);
});

it('rejects asynchronous hooks and oversized UTF-8 states before transport', async () => {
  await expect(replay(async () => ({ coins: 1 }))).rejects.toThrow(/synchronous/);
  await expect(replay(() => ({ name: '测'.repeat(6000) }))).rejects.toThrow(/oversized/);
});

it('plays a whole round on the fast clock through the debugger, muted, and gives keys back', async () => {
  const commands: Array<[string, Record<string, unknown>]> = [], events: string[] = [];
  let now = 0;
  const answer = (expression: string): unknown => {
    if (expression.includes('__pixoWalk.trace()')) return '{"ended":"time"}';
    if (expression.includes('__pixoWalk.play')) { now = 0; return undefined; }
    if (expression.includes('ready()')) return true;
    if (expression.includes('.load(')) return '';
    if (expression.includes('.state(')) return JSON.stringify({ hp: 60, foes: [[1, 2]] });
    if (!expression.includes('.run(')) return undefined;
    const until = Number(/run\(([\d.]+)/.exec(expression)![1]);
    now = Math.min(until, now + 40_000);
    return JSON.stringify({ now, notes: [['s', now, [], []]], ...(now === 40_000 && expression.includes(', true, ') ? { wish: { hold: ['D'], done: false } } : {}) });
  };
  const contents = {
    setAudioMuted: (muted: boolean) => { events.push('muted ' + muted); }, setFrameRate: (rate: number) => { events.push('rate ' + rate); },
    debugger: {
      attach() {}, on() {}, removeListener() {}, detach() {}, isAttached() { return true; },
      async sendCommand(method: string, params: Record<string, unknown> = {}) {
        commands.push([method, params]);
        return method === 'Runtime.evaluate' ? { result: { value: answer(String(params.expression)) } } : {};
      },
    },
    executeJavaScript: async () => { throw new Error('A fast run evaluates through the debugger, which answers when a page reloads'); },
    capturePage: async () => ({ toJPEG: () => Buffer.from('frame'), getSize: () => ({ width: 10, height: 10 }) }),
  };
  const request = parseGamePlaytestRequest({ fast: true, durationMs: 480_000, player: 'checks/player.js' });
  const result = await captureGamePlaytest(contents as unknown as WebContents, request, async () => { events.push('load'); }, () => 60_000);
  if (result.status !== 'passed') throw new Error('Capture failed');
  expect(events).toEqual(['muted true', 'load', 'rate 240']);
  const installed = commands.filter(([method]) => method === 'Page.addScriptToEvaluateOnNewDocument').map(([, params]) => params.source);
  // The clock, and a mouse lock a hidden window can grant: a first-person game's own request used to fail its playtest.
  expect(installed).toEqual([GAME_POINTER_LOCK, expect.stringContaining('__openpixoClock')]);
  expect(result.playtest).toMatchObject({ completed: true, durationMs: 480_000, fps: null, played: true });
  // What the page's watcher noted down reaches the report.
  expect(result.playtest!.watch).toMatchObject({ touches: [], clicks: [] }); expect(result.playtest!.watch!.looks).toBeGreaterThan(5);
  expect(result.playtest!.states!.at(-1)).toEqual({ atMs: 480_000, state: { hp: 60 } });
  expect(result.playtest!.frames.at(-1)).toMatchObject({ atMs: 480_000, label: 'final' });
  expect(commands.filter(([method]) => method === 'Input.dispatchKeyEvent').map(([, params]) => [params.type, params.key])).toEqual([['keyDown', 'D'], ['keyUp', 'D']]);

  // A walk looks at the pictures of the game, which only a script from before the game's first line can reach.
  commands.length = 0;
  const walked = await captureGamePlaytest(contents as unknown as WebContents, parseGamePlaytestRequest({ walk: true }), async () => {}, () => 60_000);
  expect(commands.filter(([method]) => method === 'Page.addScriptToEvaluateOnNewDocument').map(([, params]) => params.source)).toContain(GAME_DRAWING_HOOK);
  expect(walked).toMatchObject({ status: 'passed', playtest: { completed: true, durationMs: 180_000, walk: '{"ended":"time"}' } });
  expect(walked.status === 'passed' && walked.playtest).not.toHaveProperty('watch');
});
