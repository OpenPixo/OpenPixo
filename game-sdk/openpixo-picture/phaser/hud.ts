// SPDX-License-Identifier: Apache-2.0
/** Whatever belongs to the window rather than the world: panels, buttons, icons and their words. */
import type Phaser from 'phaser';
import type { Motion } from './motion.js';
import type { Picture } from './picture.js';
import type { Stage } from './stage.js';
import { tiled } from './build.js';
import { onLetters } from './letters.js';
import { WHOLE, type Box, type Image, type Part, type Pt, type XY } from './types.js';

const { hypot, abs, min, max, round, floor } = Math;
const PRESS_SECONDS = 0.24, PRESS_DOWN = 0.09;
/** How much a button grows under the pointer, and how fast. */
const CHOSEN_GROWTH = 0.06, CHOSEN_SPEED = 18;

export class Hud {
  private readonly picture: Picture;
  private readonly stage: Stage;
  private readonly motion: Motion;
  private readonly pins = new Map<XY, { x: number; y: number; ax: number; ay: number; at: Pt }>();
  private readonly presses = new Map<Image, number>();
  private readonly pointed = new Map<Image, { on: boolean; amount: number }>();
  private answeredAt = 0;

  constructor(picture: Picture, stage: Stage, motion: Motion) {
    this.picture = picture;
    this.stage = stage;
    this.motion = motion;
  }

  pin<T extends XY>(item: T, ax: number, ay: number): T {
    const old = this.pins.get(item);
    // One that is docked already stands beside its painted place. Its painted place counts, unless the game has moved it since.
    const { x, y } = old && item.x === old.at[0] && item.y === old.at[1] ? old : item;
    this.pins.set(item, { x, y, ax, ay, at: [x, y] });
    this.layout();
    return item;
  }

  /** Pinned things keep their distance to their side of the window and stand still while the world shakes. */
  layout(): void {
    const { roomX, roomY, shakeX, shakeY } = this.stage.aim();
    for (const [item, p] of this.pins) {
      item.x = p.x + (p.ax - 0.5) * roomX + shakeX;
      item.y = p.y + (p.ay - 0.5) * roomY + shakeY;
      p.at = [item.x, item.y];
    }
  }

  /** The side of the window a painted box belongs to. */
  anchor(p: Box): Pt {
    const { width, height } = this.picture.data;
    const edge = (v: number) => v < 0.44 ? 0 : v > 0.56 ? 1 : 0.5;
    return [edge((p.x + p.w / 2) / width), edge((p.y + p.h / 2) / height)];
  }

  /** place() has put a part elsewhere. */
  moved(p: Part): void {
    const i = this.picture.image(p.id);
    if (this.pins.has(i)) this.pin(i, ...this.anchor(p));
  }

  /** A panel or button keeps to its side of the window, unless it hangs over somebody. */
  dock(p: Part): void {
    const i = this.picture.image(p.id), under = this.holder(p) ?? p;
    if (!this.overHead(under)) this.pin(i, ...this.anchor(under));
    i.setDepth(1000 + p.z / 100);
  }

  /** Anything else painted on a panel, such as an icon or a sparkle, stays on it. */
  stick(p: Part): void {
    const under = this.holder(p);
    if (under) this.pin(this.picture.image(p.id), ...this.anchor(under)).setDepth(1000 + p.z / 100);
  }

  // The panel a part is painted on. Buttons, dots and icons keep to it in every window.
  private holder(p: Part): Part | undefined {
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    return this.picture.data.parts.find(q => q !== p && q.does === 'panel' && q.z < p.z && p.w * p.h < q.w * q.h &&
      cx > q.x && cx < q.x + q.w && cy > q.y && cy < q.y + q.h);
  }

  // A name plate or a health bar hangs over somebody. It stays with him, not with the window. A panel in the
  // corner of the picture is the window's, whoever stands below it.
  private overHead(p: Part): boolean {
    const { width, height } = this.picture.data, close = min(width, height) * 0.06;
    if (min(p.x, width - p.x - p.w) < close && min(p.y, height - p.y - p.h) < close) return false;
    return p.does === 'panel' && this.picture.data.parts.some(a => (a.does === 'actor' || a.does === 'player') &&
      p.w < a.w * 1.4 && abs(p.x + p.w / 2 - a.x - a.w / 2) < a.w * 0.35 &&
      p.y + p.h > a.y - a.h * 0.8 && p.y + p.h < a.y + a.h * 0.25);
  }

  write(at: Pt, value: string, style: Phaser.Types.GameObjects.Text.TextStyle): Phaser.GameObjects.Text {
    const { scene, data, unit } = this.picture;
    const gap = (p: Box) => hypot(p.x + p.w / 2 - at[0], p.y + p.h / 2 - at[1]);
    const nearest = [...(data.writing ?? [])].sort((a, b) => gap(a) - gap(b))[0];
    const ink = nearest && gap(nearest) < max(nearest.w, nearest.h) ? nearest : undefined; // the words painted here
    const x = ink ? ink.x + ink.w / 2 : at[0], y = ink ? ink.y + ink.h / 2 : at[1], h = ink ? ink.h : 40 * unit;
    const label = scene.add.text(x, y, value, {
      fontSize: round(ink?.size ? ink.size / 0.72 : h * 0.8), fontStyle: '900', color: ink?.color ?? '#ffffff',
      ...(ink?.edge ? { stroke: ink.edge, strokeThickness: round(h * 0.12) } : {}), ...style
    }).setOrigin(0.5).setDepth(1100);
    // Another typeface may run wider than the painted words. It must not cover what stands beside them.
    if (ink && !style.fontSize && label.width > ink.w * 1.06) {
      label.setFontSize(floor(parseFloat(String(label.style.fontSize)) * max(0.6, ink.w * 1.04 / label.width)));
    }
    onLetters(label);
    const panel = data.parts.find(p => this.pins.has(this.picture.image(p.id)) &&
      x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
    return panel ? this.pin(label, ...this.anchor(this.holder(panel) ?? panel)) : label;
  }

  panel(id: string, x: number, y: number, w: number, h: number): Image {
    const p = this.picture.part(id), u = floor(p.w / 2), v = floor(p.h / 2);
    return this.picture.scene.add.image(x, y, tiled(this.picture, p, w, h, [u - 2, u + 2], [v - 2, v + 2]), WHOLE).setDepth(1200);
  }

  button(target: string | Image, press: () => void): void {
    const i = typeof target === 'string' ? this.picture.image(target) : target;
    if (!i.input) {
      i.setInteractive({ useHandCursor: true })
        .on('pointerdown', (_pointer: unknown, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
          event.stopPropagation();
          this.presses.set(i, this.picture.seconds);
          i.emit('press');
        })
        .on('pointerover', () => this.point(i, true)).on('pointerout', () => this.point(i, false));
    }
    i.on('press', press);
  }

  /** Marks a button as the chosen one. The pointer does it by itself; call it for keys or a gamepad. */
  point(target: string | Image, on: boolean): void {
    const i = typeof target === 'string' ? this.picture.image(target) : target;
    this.pointed.set(i, { on, amount: this.pointed.get(i)?.amount ?? 0 });
  }

  /** A chosen button grows, and a pressed one gives way for a moment. */
  playAnswers(): void {
    const { seconds, reduced } = this.picture;
    const step = reduced ? 1 : 1 - Math.exp(-CHOSEN_SPEED * max(0, seconds - this.answeredAt));
    this.answeredAt = seconds;
    for (const [i, state] of this.pointed) {
      state.amount += ((state.on ? 1 : 0) - state.amount) * step;
      if (!i.active || (!state.on && state.amount < 0.01)) { this.pointed.delete(i); continue; }
      this.motion.offset(i, 'scaleX', i.scaleX * CHOSEN_GROWTH * state.amount);
      this.motion.offset(i, 'scaleY', i.scaleY * CHOSEN_GROWTH * state.amount);
    }
    for (const [i, start] of this.presses) {
      const age = seconds - start;
      if (age >= PRESS_SECONDS || !i.active || reduced) { this.presses.delete(i); continue; }
      const shrink = -0.09 * (age < PRESS_DOWN ? age / PRESS_DOWN : (PRESS_SECONDS - age) / 0.15);
      this.motion.offset(i, 'scaleX', i.scaleX * shrink);
      this.motion.offset(i, 'scaleY', i.scaleY * shrink);
    }
  }
}
