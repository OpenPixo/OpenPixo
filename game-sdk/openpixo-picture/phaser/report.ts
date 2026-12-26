// SPDX-License-Identifier: Apache-2.0
/** Tells OpenPixo's screen check which picture is on the screen, and what of it is there. */
import type Phaser from 'phaser';
import type { Image } from './types.js';

interface Shown { name: string; images: ReadonlyMap<string, Image> }
interface Report { screen: string; visible: string[]; issues: string[] }
type Host = Window & { openpixoVisuals?: () => Report; openpixoFirstInput?: Report };

/** `screens` holds the screen itself, then its later moments. The last one that shows is what the player sees. */
export function report(scene: Phaser.Scene, screens: readonly Shown[]): void {
  const host = window as Host, shows = (i: Image) => i.active && i.visible && i.alpha > 0.3;
  const visible = ({ images }: Shown) => [...images].filter(([id, i]) => !id.includes('/') && shows(i)).map(([id]) => id).slice(0, 128);
  const inspect = (): Report => {
    const now = [...screens].reverse().find(one => visible(one).length) ?? screens[0]!;
    return { screen: now.name, visible: visible(now), issues: [] };
  };
  // What stood there when the player first did something, before that changed it.
  const remember = (event: Event) => { if (event.isTrusted && host.openpixoVisuals === inspect) host.openpixoFirstInput ??= inspect(); };
  host.openpixoVisuals = inspect;
  window.addEventListener('keydown', remember, true);
  window.addEventListener('pointerdown', remember, true);
  scene.events.once('shutdown', () => {
    window.removeEventListener('keydown', remember, true);
    window.removeEventListener('pointerdown', remember, true);
    if (host.openpixoVisuals === inspect) delete host.openpixoVisuals;
  });
}
