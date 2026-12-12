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
