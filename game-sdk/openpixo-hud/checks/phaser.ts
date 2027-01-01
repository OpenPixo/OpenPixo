// SPDX-License-Identifier: Apache-2.0
/**
 * What a game writes, against the real typings of Phaser 3. The adapters import nothing, so only this shows that a real scene
 * fits them. `apps/daemon/tests/game/hud/phaser.test.ts` checks it when `PIXO_TEST_PHASER` names a Phaser package.
 */
import type Phaser from 'phaser';
import { phaserLabels, type LabelStyle, type PhaserLabels } from '../web/pixo-labels.js';
import { phaserHealthBar, phaserHearts, type HealthStyle, type PhaserHealth } from '../web/pixo-health.js';

declare const scene: Phaser.Scene, heads: Map<string, Phaser.GameObjects.Sprite>, duel: LabelStyle, trail: HealthStyle, hearts: HealthStyle & { perHeart: number };
declare const words: Phaser.Types.GameObjects.Text.TextStyle;

export const numbers: PhaserLabels = phaserLabels(scene, duel, { at: target => heads.get(target)?.getTopCenter() ?? null, clock: () => scene.time.now, reducedMotion: () => false, text: words, colours: { normal: '#ffffff', critical: 0xffcc00 }, depth: 50 });
numbers.push({ id: 'a', target: 'guard', kind: 'normal', hpBefore: 100, hpAfter: 93 });
export const bars: PhaserHealth[] = [
  phaserHealthBar(scene, trail, { x: 640, y: 40, width: 400, height: 18, fixed: true, text: words, art: { fill: 'fill', track: { key: 'atlas', frame: 'track' } } }),
  phaserHealthBar(scene, trail, { x: 0, y: -12, width: 60, height: 8, follow: () => heads.get('guard')?.getTopCenter() ?? null }),
  phaserHearts(scene, hearts, { x: 40, y: 40, size: 32, art: { full: 'heart', empty: 'socket' } }),
];
for (const bar of bars) bar.set(93, 100);
