import { describe, expect, it, vi } from 'vitest';
import { captureWithBrowserFallback } from '../../src/game/browser-capture.js';
import { auditVisualScreen } from '../../src/game/visual-check.js';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { draftVisualInventory } from '../../src/game/visual-inventory.js';

describe('visual verification', () => {
  it('sizes a deckbuilder draft to the setup and defers the reward, map and merchant', () => {
    const plan = draftVisualInventory('concept/reef.png', { genre: 'deckbuilder', display: { width: 960, height: 540 } });
    expect(plan.screens).toHaveLength(1);
    const first = plan.screens[0]!;
    expect(first.id).toBe('combat');
    expect(first.components[0]!.bounds).toEqual([0, 0, 960, 540]);
    expect(first.components.map(p => p.id)).toEqual(expect.arrayContaining(['card-frame', 'cost-orb', 'enemy-health', 'player-health']));
    expect(Object.keys(first.components.find(p => p.id === 'end-turn')!.states)).toEqual(['normal','hover','pressed','disabled']);
    expect(plan.deferred?.shop[0]?.id).toBe('merchant');
    expect(plan.deferred?.map[0]?.id).toBe('map-node');
  });
  it('only falls back on missing desktop capture, preserving input and the deadline', async () => {
    const fallback = vi.fn(async () => ({ status: 'passed' as const, width: 1, height: 1, pngBase64: 'test' }));
    const input = { url: 'http://127.0.0.1:5000/', waitMs: 0, timeoutMs: 5000, playtest: { script: [{ click: [2, 4] as [number, number] }] } };
    const failed = captureWithBrowserFallback(async () => ({ status: 'failed', message: 'page failed' }), fallback);
    expect((await failed(input)).status).toBe('failed');
    const capture = captureWithBrowserFallback(async () => ({ status: 'unavailable', message: 'no desktop', reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE' }), fallback);
    expect((await capture({ ...input, url: 'https://example.org' })).status).toBe('failed');
    expect(fallback).not.toHaveBeenCalled();
    expect((await capture(input)).status).toBe('passed');
    expect(fallback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ playtest: input.playtest, timeoutMs: expect.any(Number) }));
  });

  it('flags a fully transparent normal skin even when the game reports the component visible', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'visual-'));
    try {
      await mkdir(path.join(dir, 'public'));
      await mkdir(path.join(dir, 'src'));
      const icon = (background: string) => sharp({ create: { width: 32, height: 32, channels: 4, background } }).png().toBuffer();
      await writeFile(path.join(dir, 'public/blank.png'), await icon('#ff000000'));
      await writeFile(path.join(dir, 'public/glow.png'), await icon('#ffffff11'));
      const components = [
        { id: 'key', bounds: [0, 0, 32, 32], fit: 'contain', states: { normal: 'blank.png' } },
        { id: 'glow', bounds: [32, 0, 32, 32], fit: 'contain', states: { normal: 'glow.png', off: 'blank.png' } },
      ];
      await writeFile(path.join(dir, 'src/visuals.json'), JSON.stringify({
        version: 1, width: 1280, height: 720, screens: [{ id: 'bag', target: 'concept.png', components }],
      }));
      const probe = JSON.stringify({ screen: 'bag', visible: ['key', 'glow'], issues: [] });
      const result = await auditVisualScreen(dir, probe, 'concept.png');
      expect(result?.issues).toEqual([expect.stringMatching(/key.*transparent.*blank\.png/)]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('detects the lost skin, square art distortion, idle jump and overlong labels without a model', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'visual-'));
    try {
      await mkdir(path.join(dir, 'public'));
      await mkdir(path.join(dir, 'src'));
      const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: '#fff' } }).png();
      await png(32, 32).toFile(path.join(dir, 'public/card.png'));
      const crab = await png(20, 12).toBuffer();
      await sharp({ create: { width: 64, height: 32, channels: 4, background: '#0000' } })
        .composite([{ input: crab, left: 6, top: 1 }, { input: crab, left: 38, top: 19 },
          // A sliver of the row below bled into frame 1 in the actual game.
          { input: await png(4, 2).toBuffer(), left: 4, top: 30 }]).png().toFile(path.join(dir, 'public/crab.png'));
      const components = [
        { id: 'card', bounds: [0, 0, 130, 94], fit: 'exact', states: { normal: 'card.png' } },
        { id: 'plate', bounds: [0, 0, 240, 40], fit: 'nine', slice: [8, 8, 8, 8], states: { normal: 'missing.png' } },
        { id: 'crab', bounds: [0, 0, 32, 32], fit: 'contain', frames: 2, idle: 2, states: { normal: 'crab.png' } },
      ];
      const write = () => writeFile(path.join(dir, 'src/visuals.json'), JSON.stringify({
        version: 1, width: 1280, height: 720, screens: [{ id: 'fight', target: 'concept.png', components }],
      }));
      await write();
      const probe = { screen: 'fight', visible: ['card', 'crab'], issues: ['intent: text overflow'] };
      const result = await auditVisualScreen(dir, JSON.stringify(probe), 'concept.png');
      expect(result?.issues.join(' ')).toMatch(/distort/);
      expect(result?.issues.join(' ')).toMatch(/missing.png/);
      expect(result?.issues.join(' ')).toMatch(/baseline/);
      expect(result?.issues.join(' ')).toMatch(/overflow/);
      expect(result?.issues.join(' ')).toMatch(/plate.*visible/);
      expect((await auditVisualScreen(dir, undefined, 'concept.png'))?.issues.join(' ')).toMatch(/live/);
      components.splice(1);
      components[0]!.fit = 'contain';
      await write();
      const clean = JSON.stringify({ screen: 'fight', visible: ['card'], issues: [] });
      expect((await auditVisualScreen(dir, clean, 'concept.png'))?.issues).toEqual([]);
      expect((await auditVisualScreen(dir, clean, 'other.png'))?.issues.join(' ')).toMatch(/target/);
      components[0]!.states.normal = '../outside.png';
      await write();
      expect((await auditVisualScreen(dir, clean, 'concept.png'))?.issues.length).toBeGreaterThan(0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

it('accepts a BOM inventory and refuses a button that reuses the same file for four states', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'visual-state-'));
  try {
    await mkdir(path.join(dir, 'public')); await mkdir(path.join(dir, 'src'));
    const states = { normal: 'a.png', hover: 'a.png', pressed: 'a.png', disabled: 'a.png' };
    const components = [{ id: 'open', bounds: [0,0,32,32], fit: 'contain', kind: 'button', states }];
    const probe = JSON.stringify({ screen: 'menu', visible: ['open'], issues: [] });
    const save = () => writeFile(path.join(dir, 'src/visuals.json'), '\uFEFF' + JSON.stringify({
      version: 1, width: 320, height: 240, screens: [{ id: 'menu', target: 'concept.png', components }],
    }));
    await sharp({ create: { width: 32, height: 32, channels: 4, background: '#fff' } }).png().toFile(path.join(dir, 'public/a.png'));
    await save();
    expect((await auditVisualScreen(dir, probe))?.issues.join(' ')).toMatch(/distinct/);
    Object.assign(states, { hover: 'b.png', pressed: 'c.png', disabled: 'd.png' });
    for (const [i,name] of Object.values(states).entries()) {
      await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: i * 30, g: 0, b: 0 } } }).png().toFile(path.join(dir, 'public', name));
    }
    await save();
    expect((await auditVisualScreen(dir, probe))?.issues).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
