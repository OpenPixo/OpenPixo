/** Turn-based encounters. The caller owns rendering, persistence and the turn clock. */
export const defaultConfig = {
  maxHp: 24, power: 4, mana: 3, abilityPower: 6, burnDamage: 2, burnDuration: 2,
  enemyHp: 11, enemyAttack: 4, encounters: 3, xpReward: 5, levelCost: 5,
};
export const demoSteps = ['encounter', 'ability', 'victory'];

export function createKit(config: Record<string, unknown> = {}) {
  const rules = { ...defaultConfig, ...config };
  for (const [key, value] of Object.entries(rules)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 100_000) throw new RangeError(key);
  }
  const fresh = () => ({
    hp: rules.maxHp, mana: rules.mana, encounter: 0, enemyHp: 0, burn: 0, xp: 0, turn: 0,
  });
  let s = fresh();
  function state() {
    const level = 1 + Math.floor(s.xp / rules.levelCost);
    const phase = !s.hp ? 'defeat' : s.enemyHp ? 'battle' : s.encounter === rules.encounters ? 'won' : 'camp';
    return { ...s, phase, level, power: rules.power + level - 1,
      enemyAttack: s.enemyHp ? rules.enemyAttack + s.encounter - 1 : 0, encounters: rules.encounters };
  }

  function actions() {
    const { phase, power } = state();
    if (phase === 'camp') return [{ id: 'encounter', label: 'Enter encounter ' + (s.encounter + 1) }];
    if (phase !== 'battle') return [{ id: 'restart', label: 'New run' }];
    const lethal = power + (s.burn ? rules.burnDamage : 0) >= s.enemyHp;
    const options = [{ id: lethal ? 'victory' : 'strike', label: lethal ? 'Finish encounter' : 'Strike' }];
    if (s.mana) options.push({ id: 'ability', label: 'Ignite · 1 mana' });
    if (s.mana < rules.mana) options.push({ id: 'focus', label: 'Guard and recover mana' });
    return options;
  }

  function act(id: string) {
    if (!actions().some(a => a.id === id)) throw new RangeError('Unavailable action ' + id);
    if (id === 'restart') { s = fresh(); return; }
    if (id === 'encounter') {
      s.enemyHp = rules.enemyHp + 4 * s.encounter;
      s.encounter++;
      s.mana = rules.mana;
      return;
    }
    const { power, enemyAttack } = state();
    s.turn++;
    if (id === 'ability') {
      s.mana--;
      s.enemyHp -= rules.abilityPower;
      s.burn = rules.burnDuration;
    } else if (id === 'focus') {
      s.mana++;
    } else {
      s.enemyHp -= power;
    }
    // Damage over time resolves before retaliation, including on a guard turn.
    if (s.burn) {
      s.burn--;
      s.enemyHp -= rules.burnDamage;
    }
    if (s.enemyHp <= 0) {
      s.enemyHp = 0;
      s.burn = 0;
      s.xp += rules.xpReward;
    } else {
      s.hp = Math.max(0, s.hp - (id === 'focus' ? Math.floor(enemyAttack / 2) : enemyAttack));
    }
  }

  function load(json: string) {
    const data = JSON.parse(json);
    const next = fresh();
    for (const key of Object.keys(next) as (keyof typeof next)[]) {
      const value = data?.state?.[key];
      if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid ' + key);
      next[key] = value;
    }
    if (data.kit !== 'rpg/1' || next.hp > rules.maxHp || next.mana > rules.mana
      || next.encounter > rules.encounters || next.burn > rules.burnDuration
      || next.enemyHp > rules.enemyHp + 4 * Math.max(0, next.encounter - 1)
      || next.xp !== (next.encounter - Number(next.enemyHp > 0)) * rules.xpReward
      || (!next.enemyHp && (next.burn || !next.hp))) throw new RangeError('Invalid RPG save');
    s = next;
  }

  return { title: 'Turn-based encounters', state, actions, act,
    save: () => JSON.stringify({ kit: 'rpg/1', state: s }), load };
}
