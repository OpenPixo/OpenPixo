// SPDX-License-Identifier: Apache-2.0
/**
 * A small made-up fight that always goes the same, to look at a HUD before it is in a game. It knows nothing about numbers or
 * bars: it tells what was hit, and somebody else draws it. What the enemies do next comes from its own seeded lots, so a test
 * can show that drawing changes neither the health, nor the enemies, nor the lots.
 */
import type { Hit } from '../web/pixo-labels.js';

export type ScenarioId = 'duel' | 'flurry' | 'edge-cases' | 'boss' | 'hearts';
export interface Body { id: string; hp: number; max: number; armour: number; immune: boolean }
/** An enemy lifts its weapon at `fromMs` and strikes at `atMs`. This is what a player must still see. */
export interface Threat { by: string; fromMs: number; atMs: number }

const WARNING = 350;

interface Blow { atMs: number; on: string; raw?: number; critical?: boolean; heal?: number; immune?: boolean; max?: number }
interface Scenario { durationMs: number; bodies: Body[]; blows: Blow[] }

const body = (id: string, max: number, armour = 0, hp = max): Body => ({ id, hp, max, armour, immune: false });
const every = (from: number, gap: number, times: number, blow: Omit<Blow, 'atMs'>): Blow[] => Array.from({ length: times }, (_, i) => ({ ...blow, atMs: from + i * gap }));

const SCENARIOS: Record<ScenarioId, () => Scenario> = {
  // Armour takes 5 of 12, so 100 becomes 93.
  duel: () => ({ durationMs: 2400, bodies: [body('guard', 100, 5)], blows: [{ atMs: 400, on: 'guard', raw: 12 }, { atMs: 1300, on: 'guard', raw: 24, critical: true }] }),
  flurry: () => ({
    durationMs: 3600, bodies: [body('guard', 100, 5), body('scout', 60)],
    blows: [...every(400, 50, 9, { on: 'guard', raw: 8 }), ...every(425, 60, 7, { on: 'scout', raw: 4 }), { atMs: 620, on: 'guard', raw: 24, critical: true }, ...every(1700, 45, 12, { on: 'scout', raw: 2 }), ...every(1720, 90, 6, { on: 'guard', raw: 9 })],
  }),
  'edge-cases': () => ({
    // Immune, then 7 of the last 10, then 7 on the last 3.
    durationMs: 3600, bodies: [body('guard', 100, 5, 10), body('scout', 60, 0, 20)],
    blows: [{ atMs: 300, on: 'guard', immune: true }, { atMs: 400, on: 'guard', raw: 12 }, { atMs: 900, on: 'guard', immune: false }, { atMs: 1000, on: 'guard', raw: 12 }, { atMs: 1800, on: 'guard', raw: 12 }, { atMs: 2400, on: 'scout', heal: 15 }, { atMs: 2450, on: 'scout', raw: 4 }],
  }),
  boss: () => ({
    durationMs: 5800, bodies: [body('boss', 100, 5)],
    blows: [{ atMs: 400, on: 'boss', raw: 12 }, { atMs: 1500, on: 'boss', raw: 30 }, { atMs: 1700, on: 'boss', raw: 30 }, { atMs: 2700, on: 'boss', heal: 15 }, { atMs: 3300, on: 'boss', max: 120 }, { atMs: 3900, on: 'boss', raw: 45 }, { atMs: 4900, on: 'boss', raw: 80 }],
  }),
  hearts: () => ({ durationMs: 4200, bodies: [body('hero', 10), body('scout', 60)], blows: [{ atMs: 400, on: 'hero', raw: 1 }, { atMs: 1200, on: 'hero', raw: 2 }, { atMs: 1400, on: 'hero', raw: 3 }, { atMs: 2400, on: 'hero', heal: 2 }, { atMs: 3200, on: 'hero', raw: 5 }] }),
};

/** The lots of the enemies: the same seed gives the same fight. */
function lots(seed: number) {
  let at = seed >>> 0;
  return {
    at: () => at,
    draw(): number {
      at = (at + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(at ^ (at >>> 15), at | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export function createEncounter(id: ScenarioId, seed = 7) {
  const { durationMs, bodies, blows } = SCENARIOS[id](), lot = lots(seed), queue = blows.map((blow, i) => ({ ...blow, id: `${id}-${i + 1}` })).sort((a, b) => a.atMs - b.atMs);
  const threats: Threat[] = [], next = new Map(bodies.filter(one => one.id !== 'hero').map(one => [one.id, 700 + Math.round(lot.draw() * 300)]));
  let nowMs = 0, blocked = 0;

  /** Enemies choose their next blow while the fight goes on, as far ahead as their warning is long. */
  function plan(untilMs: number): void {
    for (;;) {
      const [by, atMs] = [...next].sort(([, a], [, b]) => a - b)[0]!;
      if (atMs - WARNING > untilMs) return;
      threats.push({ by, fromMs: atMs - WARNING, atMs });
      next.set(by, atMs + 900 + Math.round(lot.draw() * 500));
    }
  }

  return {
    id, durationMs,
    /** Lets the fight go on to this moment, and tells every hit that the game accepted until then, in order. */
    advance(toMs: number): Hit[] {
      const hits: Hit[] = [];
      while (queue.length && queue[0]!.atMs <= toMs) {
        const blow = queue.shift()!, on = bodies.find(one => one.id === blow.on)!, hpBefore = on.hp;
        if (blow.immune !== undefined) { on.immune = blow.immune; continue; }
        if (blow.max !== undefined) { on.max = blow.max; continue; }
        if (blow.heal) on.hp = Math.min(on.max, on.hp + blow.heal);
        else if (on.immune) blocked++;
        else on.hp = Math.max(0, on.hp - Math.max(0, blow.raw! - on.armour));
        hits.push({ id: blow.id, target: on.id, atMs: blow.atMs, kind: blow.heal ? 'heal' : blow.critical ? 'critical' : 'normal', hpBefore, hpAfter: on.hp, ...(blow.heal ? {} : { raw: on.immune ? 0 : blow.raw! }) });
      }
      nowMs = Math.max(nowMs, toMs);
      plan(nowMs);
      return hits;
    },
    bodies: (): readonly Readonly<Body>[] => bodies,
    /** The blows that an enemy is lifting its weapon for at this moment. */
    lifting: (): readonly Threat[] => threats.filter(one => one.fromMs <= nowMs && nowMs < one.atMs),
    /** Everything that counts in this fight, and where its lots stand. It is the same however the fight was drawn. */
    state: () => ({ nowMs, blocked, bodies: bodies.map(one => ({ ...one })), threats: threats.map(one => ({ ...one })), lot: lot.at() }),
  };
}
export type Encounter = ReturnType<typeof createEncounter>;
