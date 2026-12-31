// SPDX-License-Identifier: Apache-2.0
/** Painted light that travels with its owner, soft glows and contact shadows. */
import type { Motion } from './motion.js';
import type { Picture } from './picture.js';
import { clamp, point } from './geometry.js';
import { WHOLE, type Image, type Pt } from './types.js';

const { sin, hypot, abs, min, max } = Math;
const blend = (mode?: 'normal') => mode === 'normal' ? 'NORMAL' : 'ADD';

export class Light {
  private readonly picture: Picture;
  private readonly motion: Motion;
  private readonly glows = new Set<string>();

  constructor(picture: Picture, motion: Motion) {
    this.picture = picture;
    this.motion = motion;
  }

  // A light lies on everything behind its owner and under everything in front of him.
  // What the smooth light cannot say (fine reflections) is one still picture that is
  // only true for the painted moment: it goes as soon as any owner has left his place.
  painted(): void {
    const { scene, key, unit, data, images } = this.picture;
    if (!data.lights?.length) return;
    // It reaches the same distance past the picture on every side.
    const rest = scene.add.image(data.width / 2, data.height / 2, key + ':light-rest', WHOLE).setBlendMode(blend(data.restBlend));
    const used = new Set<string>();
    const owners = data.lights.flatMap(l => {
      if (!images.has(l.id) || used.has(l.id)) return [];
      used.add(l.id);
      const p = this.picture.part(l.id), i = this.picture.image(l.id);
      const light = scene.add.image(0, 0, key + ':light-' + l.id, WHOLE).setBlendMode(blend(l.blend));
      return [{ i, light, l, u: (l.x + l.w / 2 - p.x) / p.w, v: (l.y + l.h / 2 - p.y) / p.h }];
    });
    const follow = () => {
      const t = this.picture.reduced ? 0 : this.picture.seconds;
      const flicker = 1 - 0.035 * sin(5 * t) ** 2 - 0.015 * sin(12 * t) ** 2;
      let residual = 1, top = -1;
      for (const { i, light, l, u, v } of owners) {
        const at = point(i, i.flipX ? 1 - u : u, i.flipY ? 1 - v : v);
        light.setPosition(at.x, at.y).setRotation(i.rotation).setScale(i.scaleX, i.scaleY)
          .setFlip(i.flipX, i.flipY).setVisible(i.visible && i.active).setDepth(l.behind ? -0.9 : i.depth - 0.02)
          .setAlpha(i.alpha * flicker);
        top = max(top, light.depth);
        const travel = hypot(at.x - l.x - l.w / 2, at.y - l.y - l.h / 2);
        const home = light.visible && i.scaleX > 0 && !i.flipX;
        residual = min(residual, home ? i.alpha * clamp(1 - travel / (60 * unit), 0, 1) : 0);
      }
      rest.setAlpha(residual).setDepth(top + 0.01);
    };
    follow();
    this.motion.follow(follow);
  }

  private soft(color: number): Image {
    const { scene } = this.picture, key = this.picture.key + ':soft-' + color;
    if (!scene.textures.exists(key)) {
      const texture = scene.textures.createCanvas(key, 128, 128)!, ctx = texture.context;
      const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      const hex = '#' + color.toString(16).padStart(6, '0');
      gradient.addColorStop(0, hex); gradient.addColorStop(0.42, hex + '75'); gradient.addColorStop(1, hex + '00');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 128, 128);
      texture.refresh();
    }
    return scene.add.image(0, 0, key).setAlpha(0);
  }

  shadow(id: string, width: number): void {
    const i = this.picture.image(id), shadow = this.soft(0x070813);
    this.motion.follow(() => {
      const at = point(i, i.originY === 1 ? i.originX : 0.5, 0.98), w = abs(i.displayWidth) * width;
      shadow.setPosition(at.x, at.y).setDepth(i.depth - 0.05).setVisible(i.visible)
        .setDisplaySize(w, w * 0.2).setAlpha(min(1, this.picture.seconds * 3) * 0.38 * i.alpha);
    });
  }

  /** Once a part, and never on one whose light was painted. */
  glow(id: string, color: number, strength: number, pivot: Pt): void {
    if (this.glows.has(id) || this.picture.data.lights?.some(l => l.id === id)) return;
    const i = this.picture.image(id), glow = this.soft(color).setBlendMode('ADD'), start = this.picture.seconds;
    this.glows.add(id);
    this.motion.follow(() => {
      const at = point(i, ...pivot), t = this.picture.seconds - start, size = max(abs(i.displayWidth), abs(i.displayHeight));
      const pulse = this.picture.reduced ? 1 : 0.89 + 0.08 * sin(7 * t) + 0.03 * sin(17 * t);
      glow.setPosition(at.x, at.y).setDepth(i.depth + 0.05).setVisible(i.visible)
        .setDisplaySize(size, size).setAlpha(i.alpha * strength * min(1, t * 3) * pulse);
    });
  }
}
