// SPDX-License-Identifier: Apache-2.0
/**
 * Movement laid over the game's own pose. Every offset is taken off again before the next frame,
 * so a game moves, turns and scales its images as if nothing swayed or breathed.
 */
import type { Picture } from './picture.js';
import { point } from './geometry.js';
import { frameOf, type Image, type Part, type Pt } from './types.js';

const { sin, hypot, abs, min, max, floor, PI } = Math;
type Animate = (seconds: number) => void;

export class Motion {
  private readonly picture: Picture;
  private readonly moves = new Map<string, Animate>();
  private readonly followers: (() => void)[] = [];
  private readonly undo: (() => void)[] = [];

  constructor(picture: Picture) { this.picture = picture; }

  /** One movement a part. A new one takes the place of the old one. */
  set(id: string, animate: Animate): void { this.moves.set(id, animate); }
  stop(id: string): void { this.moves.delete(id); }

  /** Runs last in every frame, in the order it was asked for: lights, shadows, depth and steps read the final pose. */
  follow(update: () => void): void { this.followers.push(update); }

  offset(image: Image, key: 'x' | 'y' | 'scaleX' | 'scaleY' | 'rotation' | 'alpha', delta: number): void {
    const base = image[key];
    image[key] += delta;
    const applied = image[key];
    this.undo.push(() => { if (image.active && image[key] === applied) image[key] = base; });
  }

  /** Return the game its unanimated transform before it processes input. */
  restore(): void { for (const undo of this.undo.splice(0)) undo(); }

  /** Parts that physics or a tween moves are left alone. */
  play(falling: (id: string) => boolean): void {
    const { scene, seconds, reduced } = this.picture;
    for (const [id, animate] of this.moves) {
      const i = this.picture.image(id);
      if (!i.visible || !i.active || i.body || falling(id) || scene.tweens.isTweening(i)) continue;
      if (reduced && this.picture.part(id).does !== 'effect') continue;
      animate(seconds);
    }
  }

  runFollowers(): void { for (const update of this.followers) update(); }

  /** Parts fixed `with` another take its pose, owners before what hangs on them. */
  attach(): void {
    const { data, images } = this.picture, seen = new Set<string>();
    const settle = (p: Part): void => {
      if (!p.with || seen.has(p.id) || !images.has(p.with)) return;
      seen.add(p.id);
      const owner = this.picture.part(p.with), i = this.picture.image(p.id), o = this.picture.image(owner.id);
      settle(owner);
      const at = point(o, (p.x + p.w * i.originX - owner.x) / owner.w, (p.y + p.h * i.originY - owner.y) / owner.h);
      i.setPosition(at.x, at.y).setRotation(o.rotation).setScale(o.scaleX, o.scaleY)
        .setVisible(o.visible && o.active).setAlpha(o.alpha);
    };
    for (const p of data.parts) settle(p);
  }

  private pivot(id: string, [u, v]: Pt): Image {
    const i = this.picture.image(id), at = point(i, u, v);
    return i.setOrigin(u, v).setPosition(at.x, at.y);
  }

  sway(id: string, degrees: number, seconds: number, pivot: Pt): void {
    const i = this.pivot(id, pivot);
    this.set(id, t => this.offset(i, 'rotation', sin(2 * PI * t / seconds) * PI / 180 * degrees));
  }

  breathe(id: string, amount: number, seconds: number): void {
    const i = this.pivot(id, [0.5, 1]);
    this.set(id, t => this.offset(i, 'scaleY', i.scaleY * sin(2 * PI * t / seconds) * amount));
  }

  drift(id: string, pxPerSecond: number): void {
    const i = this.picture.image(id), span = this.picture.data.width + i.width;
    this.set(id, t => {
      const x = i.x + i.width / 2 + pxPerSecond * t;
      this.offset(i, 'x', ((x % span + span) % span) - i.width / 2 - i.x);
    });
  }

  /** Steps follow the ground covered, so feet do not slide. Standing still is the painted pose. */
  walk(p: Part, poses: number): void {
    const { scene, key } = this.picture, i = this.picture.image(p.id), own = frameOf(p), step = p.h * 0.2;
    let { x, y } = i, went = 0, still = 1;
    this.follow(() => {
      const d = hypot(i.x - x, i.y - y) / max(0.01, abs(i.scaleY)), dt = min(0.1, scene.game.loop.delta / 1000);
      x = i.x; y = i.y;
      if (d > p.h) return; // placed somewhere else, not walked
      still = d > p.h * 0.12 * dt ? 0 : still + dt;
      if (still === 0) went += d; else if (still > 0.12) went = 0;
      if (i.texture.key !== key + ':parts' || i.frame.name.split('#')[0] !== own) return;
      i.setFrame(went ? own + '#' + (1 + floor(went / step) % poses) : own, false, false);
    });
  }

  sortByFeet(ids: string[]): void {
    this.follow(() => {
      for (const id of ids) {
        const i = this.picture.image(id);
        i.setDepth(200 + point(i, 0.5, 1).y / this.picture.data.height * 100);
      }
    });
  }
}
