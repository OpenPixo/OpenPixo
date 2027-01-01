import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { checkedGameHudManifest, type GameHudPreviewSide } from '@openpixo/contracts';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { hudPreview, hudScript } from '../../../src/game/hud/preview.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const sdkDir = fileURLToPath(new URL('../../../../../game-sdk', import.meta.url));
const manifest = checkedGameHudManifest(JSON.parse(readFileSync(`${sdkDir}/openpixo-hud/presets.json`, 'utf8')));
const side = (id: string): GameHudPreviewSide => { const { part, name, style } = manifest.presets.find(one => one.id === id)!; return { preset: id, part, name, style }; };
const preview = (presets: string[], more = {}) => hudPreview({ sdkDir, manifest, sides: presets.map(side), request: { presets, ...more } });

it('shows 7 where armour left 7 of 12, and the health that the game has', async () => {
  const { moments, fixture, scenario } = await preview(['duel']);
  expect({ fixture, scenario }).toEqual({ fixture: true, scenario: 'duel' });
  const hit = moments.find(one => one.why === 'hit')!;
  expect(hit.bodies).toEqual([{ id: 'guard', hp: 93, max: 100 }]);
  expect(hit.sides).toEqual([{ texts: [{ target: 'guard', text: '7' }] }]);
});

it('plays one fight for all sides: the same health, and the same sum in fewer numbers', async () => {
  const both = await preview(['duel', 'crowd'], { scenario: 'flurry' });
  // Halfway through the second bout nothing has gone yet.
  const moment = both.moments.find(one => one.atMs > 500 && one.sides[0]!.texts.length)!;
  const sums = moment.sides.map(({ texts }) => texts.reduce((sum, { text }) => sum + Number(text), 0));
  expect(sums[0]).toBe(sums[1]);
  expect(moment.sides[1]!.texts.length).toBeLessThan(moment.sides[0]!.texts.length);
  for (const id of ['duel', 'crowd']) expect((await preview([id], { scenario: 'flurry' })).moments.at(-1)!.bodies).toEqual(both.moments.at(-1)!.bodies);
});

it('has the fill right at once while the trail waits', async () => {
  const { moments } = await preview(['crisp', 'trail']);
  expect(moments.find(one => one.why === 'hit')!.sides.map(one => one.bar)).toEqual([{ fill: 0.93, trail: 0.93, text: '93 / 100' }, { fill: 0.93, trail: 1, text: '93 / 100' }]);
});

it('draws every scenario, always the same way, with at most a dozen moments', async () => {
  for (const { id } of manifest.scenarios) {
    const made = [await preview([id === 'hearts' ? 'hearts' : 'duel'], { scenario: id, picture: true }), await preview([id === 'hearts' ? 'hearts' : 'duel'], { scenario: id, picture: true })];
    expect(made[0]).toEqual(made[1]);
    expect(made[0]!.moments.length).toBeGreaterThan(2);
    expect(made[0]!.moments.length).toBeLessThanOrEqual(12);
    const { width, height } = await sharp(Buffer.from(made[0]!.picture!, 'base64')).metadata();
    expect(width! * height!).toBeGreaterThan(300_000);
  }
});

it('says what it does not know', async () => {
  await expect(preview(['duel'], { scenario: 'nowhere' })).rejects.toThrow('There is no scenario "nowhere"');
});

it('gives a page that needs nothing from outside, and takes names and settings as data', async () => {
  const sides = [{ ...side('duel'), name: { en: '</script><img src=x onerror=alert(1)>', zh: '我的' }, style: { ...side('duel').style, note: '</script><script>alert(1)</script>' } }];
  const { page } = await hudPreview({ sdkDir, manifest, sides, request: { presets: ['duel'] } });
  const { document } = new JSDOM(page).window;
  expect(document.querySelectorAll('script')).toHaveLength(1);
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('figcaption').textContent).toBe('</script><img src=x onerror=alert(1)>');
  expect(page).not.toMatch(/https?:|\bimport\b\s*[({'"]/u);
  // The app is light whatever Windows is, and the page stands in the middle of it.
  expect(page).not.toContain('prefers-color-scheme');
  expect(document.body.textContent).toContain('A made-up fight, not your game.');
});

it('runs in a page: plays, stops, steps and goes back to the same picture', async () => {
  const { page } = await preview(['duel', 'crowd'], { scenario: 'flurry', language: 'zh' });
  const { window } = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true }), { document } = window;
  const press = (id: string) => document.getElementById(id).click(), seen = () => document.querySelector('svg').innerHTML, clock = () => document.getElementById('clock').textContent;
  expect(document.getElementById('play').textContent).toBe('暂停');
  press('play');
  expect(document.getElementById('play').textContent).toBe('播放');
  const time = document.getElementById('time');
  time.value = '33'; time.dispatchEvent(new window.Event('input'));
  const before = seen();
  expect(clock()).toBe('0.55 s');
  press('on');
  expect(clock()).toBe('0.57 s');
  expect(seen()).not.toBe(before);
  press('back');
  expect(seen()).toBe(before);
  window.close();
});

it('is the code of the SDK, without types and module lines', async () => {
  const script = await hudScript(sdkDir);
  expect(script).toContain('function createCombatLabels');
  expect(script).not.toMatch(/^\s*(?:import|export|interface)\b/mu);
});
