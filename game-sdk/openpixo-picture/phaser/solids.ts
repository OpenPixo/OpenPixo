// SPDX-License-Identifier: Apache-2.0
/** Matter bodies for the cuts. They hold the painted pose until what carries them breaks. */
import type { Motion } from './motion.js';
import type { Picture } from './picture.js';
import { distance, rect, touching } from './geometry.js';
import { frameOf, type Body, type Cut, type Image, type Part, type Solid, type SolidRule, type XY } from './types.js';

const { sin, cos, hypot, min, max, sqrt } = Math;
type Collisions = { pairs: { bodyA: Body; bodyB: Body; collision: { supports: XY[] } }[] };

// The convex pieces, never the compound body's enclosing hull.
const pieces = (b: Body): XY[][] => (b.parts.length > 1 ? b.parts.slice(1) : [b]).map(p => p.vertices!);
const gapTo = (s: Solid, x: number, y: number): number => min(...pieces(s.body).map(v => distance(v, x, y)));
const contact = (a: Body, b: Body, gap: number): boolean => pieces(a).some(v => pieces(b).some(w => touching(v, w, gap)));

export class Solids {
  private readonly picture: Picture;
  private readonly motion: Motion;
  private readonly byId = new Map<string, Solid>();
  private readonly byBody = new WeakMap<Body, Solid>();
  private readonly riders = new Map<string, { on: Solid; fall: () => void }>();
  private readonly hits: { solid: Solid; damage: number; x: number; y: number; push: number }[] = [];
  private rules: Record<string, SolidRule> = {};
  private ground = 0;

  constructor(picture: Picture, motion: Motion) {
    this.picture = picture;
    this.motion = motion;
  }

  add(rules: Record<string, SolidRule>, groundY: number): void {
    const { data, images, solids, unit, scene } = this.picture;
    this.ground = groundY;
    this.rules = rules;
    for (const p of data.parts) {
      const rule = rules[p.kind], image = this.picture.image(p.id);
      if (!rule || (p.with && images.has(p.with)) || !image.visible) continue;
      const s = this.make(p, p.id, p, rule, true, image);
      for (const n of solids) if (contact(s.body, n.body, 9 * unit)) { s.near.push(n); n.near.push(s); }
      solids.push(s);
      this.byId.set(p.id, s);
    }
    scene.matter.world.on('collisionstart', this.collide, this);
  }

  stop(): void { this.picture.scene.matter?.world?.off('collisionstart', this.collide, this); }

  /** Physics moves this part now, so it no longer sways. */
  falling(id: string): boolean {
    const s = this.byId.get(id);
    return !!s && !s.body.isStatic;
  }

  private make(from: Part, id: string, cut: Cut, rule: SolidRule, fixed: boolean, image: Image): Solid {
    const { matter } = this.picture.scene, { unit } = this.picture;
    const options = { friction: 0.75, frictionStatic: 1.1, restitution: rule.bounce ?? 0.1,
      density: (rule.density ?? 0.002) / unit ** 2, slop: 0.05 * unit };
    const outlines = cut.shapes?.length ? cut.shapes : [cut.outline ?? rect(cut.w, cut.h)];
    const parts = outlines.map(outline => {
      const v = matter.vertices.clockwiseSort(outline.map(([x, y]) => ({ x: x + cut.x, y: y + cut.y })));
      const centre = matter.vertices.centre(v);
      return matter.bodies.fromVertices(centre.x, centre.y, [v], options, false);
    });
    const body = parts.length === 1 ? parts[0]! : matter.body.create({ parts, ...options });
    if (fixed) matter.body.setStatic(body, true);
    const { x, y } = body.position;
    image.setOrigin((x - cut.x) / cut.w, (y - cut.y) / cut.h).setPosition(x, y);
    matter.world.add(body);
    const s: Solid = { id, kind: from.kind, image, body, health: rule.health, tough: rule.health,
      from, near: [], broken: false, bit: !fixed, dx: x, dy: y };
    this.byBody.set(body, s);
    return s;
  }

  private collide(event: Collisions): void {
    const seen = new Set<string>();
    for (const { bodyA, bodyB, collision } of event.pairs) {
      const a = bodyA.parent, b = bodyB.parent;
      const key = min(a.id, b.id) + '/' + max(a.id, b.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const speed = hypot(a.velocity.x - b.velocity.x, a.velocity.y - b.velocity.y) / this.picture.unit;
      const force = speed * sqrt(min(99, a.mass, b.mass)), at = collision.supports[0] ?? a.position;
      this.picture.emit('touch', a, b, force, at);
      if (speed > 3.2 && force > 5) for (const body of [a, b]) {
        const s = this.byBody.get(body);
        if (s && !s.bit) this.hurt(s, force, at.x, at.y, 4);
      }
    }
  }

  ride(id: string, kind: string, fall: () => void): void {
    const p = this.picture.part(id), x = p.x + p.w / 2, y = p.y + p.h;
    const on = this.picture.solids.filter(s => !s.bit && (!kind || s.kind === kind || s.id === kind))
      .sort((a, b) => gapTo(a, x, y) - gapTo(b, x, y))[0];
    if (on) this.riders.set(id, { on, fall });
  }

  /** Counted at the end of the frame: a body must not leave the world while Matter is stepping it. */
  hurt(solid: Solid, damage: number, x: number, y: number, push: number): void {
    this.hits.push({ solid, damage, x, y, push });
  }

  blast(x: number, y: number, radius: number, damage: number, push: number): void {
    const { solids, scene, unit } = this.picture;
    for (const s of solids) {
      if (s.broken) continue;
      const gap = gapTo(s, x, y), b = s.body;
      if (gap < radius && !s.bit) this.hurt(s, (1 - gap / radius) * damage, x, y, push);
      if (b.isStatic) continue;
      const dx = b.position.x - x, dy = b.position.y - y, far = hypot(dx, dy) || 1;
      const k = push * unit * 0.65 * max(0, 1 - far / (radius * 1.5));
      if (k) scene.matter.body.setVelocity(b, { x: b.velocity.x + dx / far * k, y: b.velocity.y + (dy / far - 0.2) * k });
    }
  }

  // The shards start where they were painted on the whole cut, turned with it, and fly away from the hit.
  private crack(s: Solid, x: number, y: number, push: number): void {
    s.broken = true;
    const { scene, key, unit, solids } = this.picture, { matter } = scene, { angle, position: p, velocity: v } = s.body;
    matter.world.remove(s.body);
    s.image.setVisible(false);
    const texture = s.image.texture.key, repeated = texture !== key + ':parts', c = cos(angle), n = sin(angle);
    (s.from.bits ?? []).forEach((cut, j) => {
      const image = scene.add.image(0, 0, texture, repeated ? String(j) : frameOf(s.from) + '.' + j).setDepth(s.image.depth + 0.1);
      const bit = this.make(s.from, s.id + '.' + j, cut, this.rules[s.kind]!, false, image);
      const rx = bit.dx - s.dx, ry = bit.dy - s.dy;
      matter.body.setPosition(bit.body, { x: p.x + rx * c - ry * n, y: p.y + rx * n + ry * c });
      matter.body.setAngle(bit.body, angle);
      const dx = bit.body.position.x - x, dy = bit.body.position.y - y, far = hypot(dx, dy) || 1;
      const k = push * max(0.12, 1 - far / (230 * unit));
      matter.body.setVelocity(bit.body, { x: v.x + dx / far * k * unit, y: v.y + (dy / far - 0.35) * k * unit });
      matter.body.setAngularVelocity(bit.body, sin(j * 7 + 1) * 0.01 * k);
      solids.push(bit);
    });
    this.picture.emit('broke', s, p.x, p.y);
  }

  /** Whatever no longer stands on the ground, through others or by hanging on them, falls. */
  settle(): void {
    const { solids, scene, unit } = this.picture, fixed = solids.filter(s => !s.bit && !s.broken && s.body.isStatic);
    const foot = (s: Solid) => s.from.y + s.from.h;
    const stands = new Set(fixed.filter(s => foot(s) >= this.ground - 14 * unit));
    let count;
    do {
      count = stands.size;
      for (const s of fixed) {
        if (s.near.some(n => stands.has(n) && (this.rules[s.kind]!.hangs || foot(n) > foot(s) + 6 * unit))) stands.add(s);
      }
    } while (count !== stands.size);
    for (const s of fixed) if (!stands.has(s)) {
      scene.matter.body.setStatic(s.body, false);
      this.picture.emit('loose', s);
    }
    for (const [id, rider] of this.riders) if (!stands.has(rider.on)) {
      this.riders.delete(id);
      this.motion.stop(id);
      rider.fall();
    }
  }

  /** Once a frame, after Matter: break what was hit, then put every loose image on its body. */
  update(): void {
    let broke = false;
    if (!this.picture.paused) for (const { solid: s, damage, x, y, push } of this.hits.splice(0)) {
      if (s.broken || s.bit) continue;
      s.health -= damage;
      if (s.health <= 0) { this.crack(s, x, y, push); broke = true; }
      else if (damage > s.tough * 0.2) this.picture.emit('shaken', s, x, y);
    }
    if (broke) this.settle();
    for (const { body, image, broken } of this.picture.solids) {
      if (!broken && !body.isStatic) image.setPosition(body.position.x, body.position.y).setRotation(body.angle);
    }
  }
}
