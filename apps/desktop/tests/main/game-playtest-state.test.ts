import { runInNewContext } from 'node:vm';
import type { WebContents } from 'electron';
import { parseGamePlaytestRequest } from '@openpixo/contracts';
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
    capturePage: async () => ({ toPNG: () => Buffer.from('frame'), getSize: () => ({ width: 10, height: 10 }) }),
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
