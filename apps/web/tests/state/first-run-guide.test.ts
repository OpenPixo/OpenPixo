// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advanceFirstRunGuide,
  closeFirstRunHint,
  declineFirstRunGuide,
  finishFirstRunGuide,
  publishFirstRunGuide,
  readFirstRunGuide,
  resetFirstRunGuideForTests,
  resumeFirstRunGuide,
  skipFirstRunGuide,
  startFirstRunGuide,
} from '../../src/state/first-run-guide';
import { hasUnsavedSettings, readSettings } from '../../src/state/settings-store';
import { settingsWrites } from '../helpers/settings-writes';

/** Keeps the settings it is sent. `hold` makes the saves wait until it is called again. */
function daemon() {
  let config: Record<string, unknown> = {};
  let held: Promise<void> | null = null;
  let release = () => {};
  vi.stubGlobal('fetch', vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      await held;
      config = { ...config, ...JSON.parse(String(init.body)) };
    }
    return Response.json({ config });
  }));
  return {
    saved: () => config.firstRunGuide,
    hold: () => { held = new Promise((resolve) => { release = resolve; }); },
    letGo: () => { held = null; release(); },
  };
}
const allSaved = () => vi.waitFor(() => expect(hasUnsavedSettings()).toBe(false));

beforeEach(() => resetFirstRunGuideForTests());
afterEach(() => { resetFirstRunGuideForTests(); vi.unstubAllGlobals(); });

describe('the walkthrough store', () => {
  it('tells "not read yet" from "never offered"', () => {
    expect(readFirstRunGuide()).toBeUndefined();
    publishFirstRunGuide(undefined);
    expect(readFirstRunGuide()).toBeNull();
  });

  it('walks to the end, showing and saving each move', async () => {
    const { saved } = daemon();
    startFirstRunGuide('sample');
    expect(readFirstRunGuide()).toEqual({ status: 'active', step: 'play', projectId: 'sample' });
    await allSaved();
    expect(settingsWrites()).toEqual([{ firstRunGuide: { status: 'active', step: 'play', projectId: 'sample' } }]);
    advanceFirstRunGuide();
    advanceFirstRunGuide();
    advanceFirstRunGuide();
    await allSaved();
    expect(saved()).toEqual({ status: 'active', step: 'make', projectId: 'sample' });
    advanceFirstRunGuide();
    expect(readFirstRunGuide()).toEqual({ status: 'done', step: 'make', projectId: 'sample' });
  });

  it('goes on from where it was skipped, and starts over once finished', () => {
    daemon();
    startFirstRunGuide('sample');
    advanceFirstRunGuide();
    skipFirstRunGuide();
    expect(readFirstRunGuide()).toMatchObject({ status: 'skipped', step: 'tune' });
    resumeFirstRunGuide();
    expect(readFirstRunGuide()).toMatchObject({ status: 'active', step: 'tune', projectId: 'sample' });
    finishFirstRunGuide();
    resumeFirstRunGuide();
    expect(readFirstRunGuide()).toMatchObject({ status: 'active', step: 'play' });
  });

  it('does not let settings read while a change is being saved undo it', async () => {
    const { hold, letGo, saved } = daemon();
    startFirstRunGuide('sample');
    await allSaved();
    hold();
    advanceFirstRunGuide();
    advanceFirstRunGuide();
    // App reads the settings again while both saves are still on their way.
    publishFirstRunGuide((await readSettings())?.firstRunGuide);
    expect(readFirstRunGuide()).toMatchObject({ step: 'ask' });
    letGo();
    await allSaved();
    expect(saved()).toMatchObject({ step: 'ask' });
    // With nothing left to save, what the daemon has is what shows (`pixo config set`).
    publishFirstRunGuide('skipped');
    expect(readFirstRunGuide()).toMatchObject({ status: 'skipped' });
  });

  it('keeps going in this window when the daemon cannot save', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    startFirstRunGuide('sample');
    await Promise.resolve();
    advanceFirstRunGuide();
    expect(readFirstRunGuide()).toMatchObject({ status: 'active', step: 'tune' });
  });

  it('closes each hint once, and gives an experienced user none', () => {
    daemon();
    closeFirstRunHint('plan');
    expect(hasUnsavedSettings()).toBe(false);
    startFirstRunGuide('sample');
    closeFirstRunHint('share');
    closeFirstRunHint('plan');
    closeFirstRunHint('plan');
    expect(readFirstRunGuide()).toMatchObject({ status: 'active', hintsSeen: ['plan', 'share'] });
    declineFirstRunGuide();
    expect(readFirstRunGuide()).toEqual({ status: 'skipped', step: 'play', hintsSeen: ['plan', 'art', 'stage', 'share'] });
  });
});
