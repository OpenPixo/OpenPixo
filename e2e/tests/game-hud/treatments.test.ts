import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { createEncounter, type ScenarioId } from '../../../game-sdk/openpixo-hud/preview/encounter.ts';
import { createHealthView, heartSockets, type HealthFrame, type HealthStyle } from '../../../game-sdk/openpixo-hud/web/pixo-health.ts';
import { createCombatLabels, formatAmount, type Hit, type LabelFrame, type LabelStyle } from '../../../game-sdk/openpixo-hud/web/pixo-labels.ts';

const hudSdk = fileURLToPath(new URL('../../../game-sdk/openpixo-hud/', import.meta.url));

interface Case<Step> { name: string; preset: string; style?: object; perHeart?: number; steps: Step[] }
type LabelStep = { push: Hit; told: string } | { sample: number; labels: Partial<LabelFrame>[] } | { reset: true };
type HealthStep = { set: [number | null, number | null]; at: number } | { sample: number; hearts?: [full: number, leaving: number][] } & Partial<HealthFrame> | { reset: true };

const read = async (...path: string[]) => JSON.parse(await readFile(join(hudSdk, ...path), 'utf8'));
const presets: { id: string; part: string; style: LabelStyle & HealthStyle & { perHeart?: number } }[] = (await read('presets.json')).presets;
const styleOf = (id: string) => presets.find(one => one.id === id)!.style;
const labels: { amounts: [number, string][]; cases: Case<LabelStep>[] } = await read('fixtures', 'labels.json'), health: { cases: Case<HealthStep>[] } = await read('fixtures', 'health.json');
/** The cases are written with four decimals, so the last one may be rounded either way. */
const near = (value: unknown): unknown => typeof value === 'number' ? expect.closeTo(value, 3.5) : Array.isArray(value) ? value.map(near)
  : value && typeof value === 'object' ? expect.objectContaining(Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, near(inner)]))) : value;

describe('the cases that every engine is held to', () => {
  test.each(labels.cases)('[P1] numbers: $name', ({ preset, style, steps }) => {
    const numbers = createCombatLabels({ ...styleOf(preset), ...style });
    for (const step of steps) {
      if ('push' in step) expect(numbers.push(step.push), step.push.id).toBe(step.told);
      else if ('sample' in step) expect(numbers.sample(step.sample), `at ${step.sample}`).toEqual(step.labels.map(near));
      else numbers.reset();
    }
  });
  test('[P1] numbers are written the same way', () => { for (const [amount, text] of labels.amounts) expect(formatAmount(amount), String(amount)).toBe(text); });
  test.each(health.cases)('[P1] health: $name', ({ preset, style, perHeart, steps }) => {
    const view = createHealthView({ ...styleOf(preset), ...style });
    for (const step of steps) {
      if ('set' in step) view.set(...step.set, step.at);
      else if ('sample' in step) {
        const { sample, hearts, ...wanted } = step, frame = view.sample(sample);
        expect(frame, `at ${sample}`).toEqual(near(wanted));
        if (hearts) expect(heartSockets(frame, perHeart ?? styleOf(preset).perHeart!).map(({ full, leaving }) => [full, leaving])).toEqual(near(hearts));
      } else view.reset();
    }
  });
});

describe('a fight and what is drawn of it', () => {
  const play = (id: ScenarioId, draw: boolean) => {
    const fight = createEncounter(id), numbers = createCombatLabels(styleOf('duel')), bars = new Map<string, ReturnType<typeof createHealthView>>(), states: unknown[] = [];
    for (let nowMs = 0; nowMs <= fight.durationMs; nowMs += 50) {
      const hits = fight.advance(nowMs);
      if (draw) {
        for (const hit of hits) numbers.push(hit);
        for (const { id: who, hp, max } of fight.bodies()) { if (!bars.has(who)) bars.set(who, createHealthView(styleOf('trail'))); bars.get(who)!.set(hp, max, nowMs); bars.get(who)!.sample(nowMs); }
        numbers.sample(nowMs);
      }
      states.push(fight.state());
    }
    return { states, told: numbers.counts(fight.durationMs) };
  };
  test.each(['duel', 'flurry', 'edge-cases', 'boss', 'hearts'] as const)('[P1] %s goes the same with a HUD and without', id => {
    const drawn = play(id, true), plain = play(id, false);
    expect(drawn.states).toEqual(plain.states);
    expect(drawn.told.lost).toBeGreaterThan(0);
    expect(plain.told.lost).toBe(0);
  });
  test('[P1] every preset for numbers shows the same total of the same hits', () => {
    const fight = createEncounter('flurry'), before = fight.bodies().map(one => one.hp), hits = fight.advance(fight.durationMs), took = fight.bodies().reduce((sum, one, i) => sum + before[i]! - one.hp, 0);
    for (const { id, style } of presets.filter(one => one.part === 'damage-numbers')) {
      // Each number is counted once, the moment before it goes.
      const numbers = createCombatLabels(style), shown = new Map<number, number>();
      for (const hit of hits) { numbers.push(hit); for (const label of numbers.sample(hit.atMs)) shown.set(label.key, label.amount); }
      expect(numbers.counts(fight.durationMs), id).toMatchObject({ lost: took, dropped: 0 });
      expect([...shown.values()].reduce((sum, amount) => sum + amount, 0), id).toBe(took);
      if (style.mergeMs) expect(shown.size, id).toBeLessThan(hits.length); else expect(shown.size, id).toBe(hits.length);
    }
  });
});
