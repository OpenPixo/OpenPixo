import { createGameContent, validateGameContent } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';
import { kitConfig } from '../../game-templates/phaser3-vite/files/src/kit-data.ts';

function catalogue() {
  const content = createGameContent();
  for (const table of content.tables) {
    if (!['enemies', 'items', 'skills', 'production', 'towers', 'waves'].includes(table.kind)) continue;
    table.rows = ['basic', 'advanced'].map((id, index) => ({
      ...Object.fromEntries(table.columns.filter(col => col.type === 'number').map(col => [col.key, index + 1])),
      id, name: id,
    }));
  }
  expect(validateGameContent(content)).toEqual([]);
  return content;
}

describe('Phaser starter content selection', () => {
  it('uses the first row by default and preserves overrides where no data is available', () => {
    expect(kitConfig('rpg', { power: 10 }, catalogue())).toMatchObject({ enemyHp: 1, power: 1 });
    expect(kitConfig('rpg', { power: 10 })).toEqual({ power: 10 });
  });

  it.each([
    ['rpg', { enemies: 'advanced', skills: 'advanced' }, { enemyHp: 2, abilityPower: 2, power: 1 }],
    ['action-rpg', { enemies: 'advanced', items: 'basic' }, { enemyHp: 2, enemyAttack: 2, startingPower: 1 }],
    ['tactics', { enemies: 'advanced', items: 'advanced' }, { enemyHp: 2, enemyPower: 2, power: 2 }],
    ['tower-defense', { towers: 'advanced', waves: 'basic' }, { damage: 2, enemiesPerWave: 1 }],
    ['management', { production: 'advanced' }, { capacity: 2, price: 2 }],
  ] as const)('selects %s rows by ID independently of table order', (kit, contentRows, expected) => {
    const content = catalogue();
    const options = { contentRows };
    const rules = kitConfig(kit, options, content);
    expect(rules).toMatchObject(expected);
    expect(rules).not.toHaveProperty('contentRows');
    for (const table of content.tables) if (table.kind in contentRows) table.rows.reverse();
    expect(kitConfig(kit, options, content)).toEqual(rules);
  });

  it('keeps the configured action power for a non-combat item and ignores turn-based skill fields', () => {
    const content = catalogue();
    content.tables.find(t => t.kind === 'items')!.rows[0]!.power = 0;
    expect(kitConfig('action-rpg', { startingPower: 8 }, content)).toEqual({
      enemyHp: 1, enemyAttack: 1, startingPower: 8,
    });
    expect(() => kitConfig('action-rpg', { contentRows: { skills: 'advanced' } }, content)).toThrow(/skills/);
  });

  it('identifies stale, malformed and unsupported selectors instead of reverting to defaults', () => {
    const options = { contentRows: { enemies: 'gone' } };
    expect(() => kitConfig('rpg', options, catalogue())).toThrow(/enemies.*gone/);
    expect(() => kitConfig('rpg', options)).toThrow(/enemies.*gone/);
    expect(() => kitConfig('rpg', { contentRows: [] }, catalogue())).toThrow(/contentRows/);
    expect(() => kitConfig('rpg', { contentRows: { enemies: 2 } }, catalogue())).toThrow(/enemies/);
    expect(() => kitConfig('management', options, catalogue())).toThrow(/enemies/);
  });
});
