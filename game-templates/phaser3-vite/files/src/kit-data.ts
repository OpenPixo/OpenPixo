import type { KitId, State } from './kit.js';

type Row = Record<string, string | number | boolean>;
type Content = { version: number; tables: { kind: string; rows: Row[] }[] };

/** The editor owns its tables. A project can also supply a partial rules object in kit-data.json. */
export function kitConfig(id: KitId | 'action-rpg' | 'platformer', overrides: State = {}, content?: Content): State {
  const { contentRows = {}, ...result } = overrides;
  if (!contentRows || typeof contentRows !== 'object' || Array.isArray(contentRows)) {
    throw new Error('kit-data.json contentRows must map table names to row IDs');
  }
  const selectors = new Map<string, unknown>(Object.entries(contentRows));
  if (content && (content.version !== 1 || !Array.isArray(content.tables))) throw new Error('Unsupported game content document');
  const rows = (kind: string) => content?.tables.find(table => table.kind === kind)?.rows ?? [];
  function applyRow(kind: string, ...keys: string[]) {
    const table = rows(kind);
    const selected = selectors.get(kind);
    let row = table[0];
    if (selectors.delete(kind)) {
      if (typeof selected !== 'string' || !selected.trim()) throw new Error(`contentRows.${kind} must be a row ID`);
      const match = table.find(candidate => candidate.id === selected);
      if (!match) throw new Error(`contentRows.${kind} refers to missing row "${selected}" in openpixo-content.json`);
      row = match;
    }
    if (row) for (const key of keys) if (row[key] !== undefined) result[key] = row[key];
    return row;
  }
  if (id === 'deckbuilder') {
    const cards = rows('cards');
    if (cards.length) {
      result.cards = cards;
      // Repeat the first two available cards to provide a playable opening hand even in a small catalogue.
      result.deck ??= Array.from({ length: 5 }, (_, i) => cards[i % Math.min(2, cards.length)]!.id);
    }
    if (rows('encounters').length) result.encounters = rows('encounters');
  } else if (id === 'farming') {
    const crops = rows('crops');
    if (crops.length) result.crops = crops.map(crop => ({
      ...crop,
      seasons: crop.season === 'All' ? ['Spring', 'Summer', 'Autumn', 'Winter'] : [crop.season],
      recipe: { name: `${crop.name} preserves`, amount: 2, price: Number(crop.price) * 3 },
    }));
  } else if (id === 'tower-defense') {
    applyRow('towers', 'towerCost', 'upgradeCost', 'damage', 'range');
    applyRow('waves', 'enemyHp', 'enemiesPerWave', 'bounty');
  } else if (id === 'action-rpg') {
    applyRow('enemies', 'enemyHp', 'enemyAttack');
    const power = applyRow('items')?.power;
    if (typeof power === 'number' && power > 0) result.startingPower = power;
  } else if (id === 'rpg') {
    applyRow('enemies', 'enemyHp', 'enemyAttack', 'xpReward');
    applyRow('skills', 'abilityPower', 'burnDamage', 'burnDuration');
    applyRow('items', 'power');
  } else if (id === 'tactics') {
    const enemy = applyRow('enemies', 'enemyHp');
    if (enemy) result.enemyPower = enemy.enemyAttack;
    applyRow('items', 'power');
  } else if (id === 'management') {
    applyRow('production', 'capacity', 'supplyCost', 'unitCost', 'price', 'demand', 'dailyRent');
  }
  if (selectors.size) throw new Error(`Unsupported contentRows table for ${id}: ${[...selectors.keys()].join(', ')}`);
  return result;
}
