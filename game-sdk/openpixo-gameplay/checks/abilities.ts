// Node 24. Verify a cast, a timed effect and a saved fight without starting an engine.
import { abilityTargets, castAbility, resetSkills, unlockSkill } from '../abilities.ts';
import { applyStatus, statusBonus, tickStatuses } from '../status.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}

function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid ability or status data to be rejected');
}

const node = { id: 'ember', cost: 2, requires: ['spark'] };
const origin = { x: 0, y: 0 };
const foes = [{ id: 'c', x: 5, y: 0 }, { id: 'b', x: 3, y: 0 }, { id: 'a', x: 1, y: 0 }];
check(abilityTargets(origin, foes, 3).map(t => t.id).join() === 'a,b', 'area includes perimeter');
check(abilityTargets(origin, foes, 1, { chainRange: 2 }).map(t => t.id).join() === 'a,b,c', 'bounce from each previous hit');
check(abilityTargets(origin, foes, 1, { chainRange: 2, visible: (_, target) => target.id !== 'b' }).length === 1, 'blocked chain');
check(abilityTargets(origin, foes, 5, { limit: 1 })[0]?.id === 'a', 'closest first');
rejects(() => abilityTargets(origin, [...foes, foes[0]!], 3));
rejects(() => abilityTargets(origin, foes, NaN));
const spell = { cost: 3, cooldown: 2, requires: [node.id] };
check(!unlockSkill(node, [], 4).unlocked && !unlockSkill(node, ['spark'], 1).unlocked, 'prerequisite and point gates');
const tree = unlockSkill(node, ['spark'], 3);
const catalogue = [node, { id: 'spark', cost: 1 }, { id: 'ice', cost: 3 }];
const reset = resetSkills(catalogue, [...tree.learned, 'ice'], tree.points, 'spark');
check(reset.points === 4 && reset.learned.join() === 'ice', 'refund dependent skills only');
check(resetSkills(catalogue, reset.learned, reset.points, 'spark').points === 4, 'no duplicate refund');
check(resetSkills(catalogue, reset.learned, reset.points).points === 7, 'reset the remaining tree');
rejects(() => resetSkills(catalogue, ['spark', 'spark'], 0));
check(tree.unlocked && tree.points === 1 && tree.learned.join() === 'spark,ember', 'unlock and spend once');
check(unlockSkill(node, tree.learned, 4).points === 4, 'duplicate unlock costs nothing');
check(castAbility(spell, 1, 0, 8).reason === 'locked', 'cannot use a locked skill');
const cast = castAbility(spell, 1, 0, 5, tree.learned);
check(cast.used && cast.resource === 2 && cast.readyAt === 3, 'cast pays once and sets a deadline');
const early = castAbility(spell, 2.9, cast.readyAt, 4, tree.learned);
check(!early.used && early.reason === 'cooldown' && early.resource === 4 && early.readyAt === 3, 'no penalty for early input');
const tired = castAbility(spell, 3, cast.readyAt, cast.resource, tree.learned);
check(tired.reason === 'resource' && tired.readyAt === 3 && tired.resource === 2, 'insufficient resource');
check(castAbility(spell, 3, cast.readyAt, 3, tree.learned).resource === 0, 'exact time and cost');
check(castAbility({ cost: 0, cooldown: 0 }, 0, 0, 0).used, 'free action');
rejects(() => castAbility({ cost: -1, cooldown: 0 }, 0, 0, 1));
rejects(() => castAbility(spell, NaN, 0, 1));
rejects(() => unlockSkill({ ...node, cost: 0.5 }, [], 5));

const burn = { id: 'burn', duration: 2, interval: 0.5, damage: 2, maxStacks: 2, bonuses: { power: -1 } };
const first = applyStatus([], burn);
const partial = tickStatuses(first, 0.4);
const stack = applyStatus(applyStatus(partial.statuses, burn), burn);
check(partial.damage === 0 && first[0]!.stacks === 1 && first[0]!.remaining === 2, 'no mutation or early tick');
check(stack.length === 1 && stack[0]!.stacks === 2 && stack[0]!.remaining === 2, 'cap stacks and refresh duration');
const tick = tickStatuses(stack, 0.1);
check(tick.damage === 4, 'refresh keeps the next tick on schedule');
const mixed = applyStatus(tick.statuses, { id: 'focus', duration: 1, bonuses: { power: 4 } });
check(statusBonus(mixed, 'power') === 2 && statusBonus(mixed, 'constructor') === 0, 'independent modifiers');
const saved = JSON.stringify(mixed);
const later = tickStatuses(JSON.parse(saved), 1);
check(later.damage === 8 && statusBonus(later.statuses, 'power') === -2, 'one effect expires and one continues');
const final = tickStatuses(later.statuses, 100);
check(final.statuses.length === 0 && final.damage === 4, 'large advance stops at expiry');
check(tickStatuses(mixed, 0).damage === 0 && JSON.stringify(mixed) === saved, 'paused simulation');
for (const frames of [1, 10, 60, 120]) {
  let current = first, damage = 0;
  for (let i = 0; i < frames; i++) {
    const step = tickStatuses(current, 2 / frames);
    current = step.statuses;
    damage += step.damage;
  }
  check(damage === 8 && !current.length, 'final tick at expiry across ' + frames + ' frames');
}
rejects(() => applyStatus([], { ...burn, interval: 0 }));
rejects(() => applyStatus([], { ...burn, maxStacks: -2 }));
rejects(() => applyStatus([], { ...burn, damage: Infinity }));
rejects(() => tickStatuses(first, -1));
rejects(() => tickStatuses([{ ...first[0]!, stacks: 3 }], 1));
rejects(() => tickStatuses(JSON.parse(JSON.stringify([{ ...first[0]!, elapsed: '0' }])), 1));
rejects(() => tickStatuses(JSON.parse(JSON.stringify([{ ...first[0]!, remaining: '2' }])), 1));
console.log('Ability and status checks passed');
