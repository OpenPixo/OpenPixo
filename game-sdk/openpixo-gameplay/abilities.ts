/** Keep a separate readyAt for each ability and share the desired resource pool between them. */
export interface Ability {
  cost: number;
  cooldown: number;
  /** Skill ids required to cast. Omit for always available abilities. */
  requires?: readonly string[];
}

export interface SkillNode {
  id: string;
  /** Unlock cost in skill points, independent of the resource spent per cast. */
  cost: number;
  requires?: readonly string[];
}

interface Point { x: number; y: number }

/**
 * Return targets in hit order. Without a chain radius all hits originate at the caster.
 * For a chain, each successive hop starts at the last target. Ties keep input order.
 */
export function abilityTargets<T extends Point & { id: string }>(
  origin: Point, candidates: readonly T[], range: number,
  { limit = candidates.length, chainRange, visible }: {
    limit?: number; chainRange?: number; visible?: (from: Point, to: T) => boolean;
  } = {},
): T[] {
  const point = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
  if (!point(origin) || !Number.isFinite(range) || range < 0 || !Number.isSafeInteger(limit) || limit < 0
    || chainRange !== undefined && (!Number.isFinite(chainRange) || chainRange < 0)
    || candidates.some(c => !point(c) || !c.id.trim()) || new Set(candidates.map(c => c.id)).size !== candidates.length) {
    throw new RangeError('Invalid ability targets');
  }
  const targets: T[] = [];
  let from = origin;
  const remaining = new Set(candidates);
  while (targets.length < limit && remaining.size) {
    let closest: T | undefined;
    let distance = Infinity;
    for (const c of remaining) {
      const d = Math.hypot(c.x - from.x, c.y - from.y);
      if (d <= range && d < distance && (!visible || visible(from, c))) {
        closest = c;
        distance = d;
      }
    }
    if (!closest) break;
    targets.push(closest);
    remaining.delete(closest);
    if (chainRange !== undefined) { from = closest; range = chainRange; }
  }
  return targets;
}

function available(requires: readonly string[] | undefined, learned: readonly string[]) {
  return !requires || requires.every(id => learned.includes(id));
}

/** Prerequisites, cooldown and cost are evaluated before spending anything. Use one simulation time unit. */
export function castAbility(ability: Ability, now: number, readyAt: number, resource: number, learned: readonly string[] = []) {
  if (![now, readyAt, resource, ability.cost, ability.cooldown].every(n => Number.isFinite(n) && n >= 0)) {
    throw new RangeError('Ability cost, resource and times must be finite and non-negative');
  }
  const reason = !available(ability.requires, learned) ? 'locked'
    : now < readyAt ? 'cooldown'
    : resource < ability.cost ? 'resource' : null;
  if (reason) return { used: false, reason, resource, readyAt };
  const deadline = now + ability.cooldown;
  if (!Number.isFinite(deadline)) throw new RangeError('Invalid cooldown deadline');
  return { used: true, reason: null, resource: resource - ability.cost, readyAt: deadline };
}

/** Grant a node only once. Save the returned list and remaining points with the character. */
export function unlockSkill(node: SkillNode, learned: readonly string[], points: number) {
  if (!node.id.trim() || !Number.isSafeInteger(node.cost) || node.cost < 0 || !Number.isSafeInteger(points) || points < 0) {
    throw new RangeError('Expected a skill id and non-negative integer skill points');
  }
  if (learned.includes(node.id) || points < node.cost || !available(node.requires, learned)) {
    return { unlocked: false, learned: [...learned], points };
  }
  return { unlocked: true, learned: [...learned, node.id], points: points - node.cost };
}

/** Refund one learned node and every dependent, or the entire tree when no ID is supplied. */
export function resetSkills(nodes: readonly SkillNode[], learned: readonly string[], points: number, id?: string) {
  const tree = new Map(nodes.map(node => [node.id, node]));
  const known = new Set(learned);
  if (!Number.isSafeInteger(points) || points < 0 || tree.size !== nodes.length || known.size !== learned.length
    || nodes.some(node => !node.id.trim() || !Number.isSafeInteger(node.cost) || node.cost < 0)
    || learned.some(key => !tree.has(key) || !available(tree.get(key)!.requires, learned))) {
    throw new RangeError('Invalid learned skills or point balance');
  }
  const removed = new Set(id === undefined ? learned : known.has(id) ? [id] : []);
  for (const key of removed) {
    for (const other of learned) if (tree.get(other)!.requires?.includes(key)) removed.add(other);
    points += tree.get(key)!.cost;
    if (!Number.isSafeInteger(points)) throw new RangeError('Skill point overflow');
  }
  return { learned: learned.filter(key => !removed.has(key)), points, refunded: [...removed] };
}
