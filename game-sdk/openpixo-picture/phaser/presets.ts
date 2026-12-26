// SPDX-License-Identifier: Apache-2.0
/** What a part does by itself, from its `does` in scene.json. */
import type { Hud } from './hud.js';
import type { Motion } from './motion.js';
import type { Picture } from './picture.js';
import { clamp } from './geometry.js';
import type { Part } from './types.js';

const { sin, cos, min } = Math;

// Between 0 and 1 and always the same for a name, so neighbours do not move in step.
const phaseOf = (id: string): number => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 0) * 0.618 % 1;

export class Presets {
  private readonly picture: Picture;
  private readonly hud: Hud;
  private readonly motion: Motion;
  private readonly living = new Set<string>();
  private acted = Infinity; // when the player first did something

  constructor(picture: Picture, hud: Hud, motion: Motion) {
    this.picture = picture;
    this.hud = hud;
    this.motion = motion;
    const act = () => { this.acted = min(this.acted, picture.seconds); };
    picture.scene.input.once('pointerdown', act);
    picture.scene.input.keyboard?.once('keydown', act);
  }

  /** Once a part, however often it is asked for. All offsets are from the current game pose. */
  apply(p: Part): void {
    if (this.living.has(p.id)) return;
    this.living.add(p.id);
    if (p.does === 'button') this.picture.button(p.id);
    if (p.does === 'button' || p.does === 'panel') { this.hud.dock(p); return; }
    this.move(p, phaseOf(p.id));
    this.hud.stick(p);
  }

  private move(p: Part, phase: number): void {
    const { picture, motion } = this, { id } = p, { unit, data } = picture, i = picture.image(id);
    switch (p.does) {
      case 'player': case 'actor':
        picture.breathe(id, p.does === 'player' ? 0.012 : 0.019, 2.1 + phase);
        if (!data.shaded) picture.shadow(id, 0.6);
        if (p.poses) motion.walk(p, p.poses);
        break;
      case 'cloth':
        picture.sway(id, 2.6, 2.5 + phase, [p.x + p.w / 2 > data.width / 2 ? 0.94 : 0.06, 0.98]);
        break;
      case 'plant': {
        const edge = p.x <= unit ? 0 : p.x + p.w >= data.width - unit ? 1 : 0.5;
        picture.sway(id, 1.05, 3.3 + phase, [edge, 1]);
        if (edge !== 0.5) picture.pin(i, edge, this.hud.anchor(p)[1]);
        break;
      }
      case 'light': picture.glow(id, 0xffbd64, 0.18, [0.5, 0.34]); break;
      case 'pickup':
        picture.glow(id, 0xffcf68, 0.14);
        motion.set(id, t => motion.offset(i, 'y', sin(t * (2.1 + phase)) * 3 * unit));
        break;
      case 'effect':
        // The opening is the picture, marks and all. They go when the player starts to play.
        motion.set(id, t => motion.offset(i, 'alpha', -i.alpha * clamp((t - this.acted) / 0.6, 0, 1)));
        break;
      case 'glitter': // comes and goes for as long as the scene runs, first at its painted strength
        motion.set(id, t => {
          const wave = sin(t * (1.7 + phase * 1.4)), low = (1 - cos(t * (2.3 + phase * 1.6))) / 2;
          motion.offset(i, 'rotation', 0.12 * wave);
          motion.offset(i, 'alpha', -i.alpha * 0.8 * low);
          motion.offset(i, 'scaleX', -i.scaleX * 0.35 * low);
          motion.offset(i, 'scaleY', -i.scaleY * 0.35 * low);
        });
        break;
      case 'cloud': picture.drift(id, (3 + phase * 4) * unit); break;
    }
  }
}
